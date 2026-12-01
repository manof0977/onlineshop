"""Connector framework: independent, replaceable source interfaces.

Every connector implements: validate_configuration, check_access, fetch,
normalize, validate_data, save, get_status, get_last_success, report_error.
Failures are isolated per source; nothing bypasses access controls.
"""
from __future__ import annotations

import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime, timezone
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models
from app.core.config import get_settings
from app.core.logging import get_logger, redact
from app.core.rate_limit import DomainRateLimiter
from app.core.ssrf import UnsafeUrlError, validate_public_url

log = get_logger("connectors")

_domain_limiter = DomainRateLimiter(get_settings().per_domain_min_interval_seconds)
_robots_cache: dict[str, tuple[float, RobotFileParser | None]] = {}
ROBOTS_TTL = 3600


@dataclass
class AccessResult:
    status: str  # ok | restricted | unavailable | error
    message: str = ""


@dataclass
class FetchResult:
    items: list[dict] = field(default_factory=list)
    next_cursor: dict | None = None
    requests_used: int = 0
    restricted: bool = False
    message: str = ""


class BaseConnector(ABC):
    key: str = "base"
    kind: str = "nepal_market"

    def __init__(self, db: Session, source: models.ResearchSource, config: dict | None = None):
        self.db = db
        self.source = source
        self.config = config or {}
        self.settings = get_settings()

    # ---- interface ----
    def validate_configuration(self) -> list[str]:
        problems = []
        if self.source.base_url:
            try:
                validate_public_url(self.source.base_url, resolve=False)
            except UnsafeUrlError as e:
                problems.append(str(e))
        return problems

    @abstractmethod
    def check_access(self) -> AccessResult: ...

    @abstractmethod
    def fetch(self, keyword: str, cursor: dict | None = None, limit: int = 40) -> FetchResult: ...

    @abstractmethod
    def normalize(self, raw_items: list[dict], keyword: str) -> list[dict]: ...

    def validate_data(self, items: list[dict]) -> tuple[list[dict], list[str]]:
        valid, errors = [], []
        for i, item in enumerate(items):
            if not item.get("title"):
                errors.append(f"row {i}: missing title")
                continue
            price = item.get("price_npr", item.get("indicative_price"))
            if price is not None:
                try:
                    if float(price) <= 0:
                        errors.append(f"row {i}: non-positive price")
                        continue
                except (TypeError, ValueError):
                    errors.append(f"row {i}: invalid price")
                    continue
            valid.append(item)
        return valid, errors

    @abstractmethod
    def save(self, items: list[dict], scan_id: int | None = None, category_id: int | None = None) -> int: ...

    def get_status(self) -> dict:
        return {
            "key": self.source.key, "access_status": self.source.access_status,
            "enabled": self.source.enabled, "last_error": self.source.last_error,
            "last_success_at": self.source.last_success_at.isoformat() if self.source.last_success_at else None,
        }

    def get_last_success(self) -> datetime | None:
        return self.source.last_success_at

    def report_error(self, message: str) -> None:
        self.source.last_error = redact(message)[:2000]
        self.source.last_failure_at = datetime.now(timezone.utc)
        self.db.flush()
        log.warning("source %s error: %s", self.source.key, redact(message))

    def mark_success(self) -> None:
        self.source.last_success_at = datetime.now(timezone.utc)
        self.source.access_status = "ok"
        self.source.last_error = None
        self.db.flush()

    def mark_status(self, result: AccessResult) -> None:
        self.source.access_status = result.status
        if result.status != "ok":
            self.source.last_error = redact(result.message)[:2000]
            self.source.last_failure_at = datetime.now(timezone.utc)
        self.db.flush()


class HttpConnector(BaseConnector):
    """HTTP-based collector with robots.txt respect, rate limits, retries, SSRF guards.

    Public collection is disabled by default (ALLOW_PUBLIC_SCRAPING=false) and
    additionally requires robots.txt to permit the path for our user agent.
    CAPTCHA / login walls are detected and reported as 'restricted' — never bypassed.
    """

    search_url_template: str = ""
    requires_js: bool = False

    def _client(self) -> httpx.Client:
        return httpx.Client(
            timeout=self.settings.http_timeout_seconds,
            headers={"User-Agent": self.settings.user_agent, "Accept-Language": "en-US,en;q=0.8"},
            follow_redirects=True,
        )

    def _robots_allowed(self, url: str) -> tuple[bool, str]:
        if not self.settings.respect_robots:
            return True, "robots checking disabled by configuration"
        parsed = urlparse(url)
        root = f"{parsed.scheme}://{parsed.netloc}"
        now = time.monotonic()
        cached = _robots_cache.get(root)
        if cached and now - cached[0] < ROBOTS_TTL:
            rp = cached[1]
        else:
            rp = RobotFileParser()
            robots_url = root + "/robots.txt"
            try:
                _domain_limiter.wait(parsed.netloc)
                with self._client() as client:
                    resp = client.get(robots_url)
                if resp.status_code in (401, 403):
                    _robots_cache[root] = (now, None)
                    return False, "robots.txt itself is access-restricted"
                if resp.status_code >= 500 or resp.status_code == 404:
                    # No usable robots.txt: 404 => nothing disallowed (RFC 9309); 5xx => conservative deny.
                    if resp.status_code == 404:
                        rp.parse([])
                        _robots_cache[root] = (now, rp)
                        return True, "no robots.txt (404) — nothing disallowed"
                    _robots_cache[root] = (now, None)
                    return False, f"robots.txt returned {resp.status_code}; conservatively treating as restricted"
                rp.parse(resp.text.splitlines())
                _robots_cache[root] = (now, rp)
            except (httpx.HTTPError, UnsafeUrlError) as e:
                _robots_cache[root] = (now, None)
                return False, f"robots.txt unreachable: {type(e).__name__}"
        if rp is None:
            return False, "robots.txt unavailable; conservatively treating as restricted"
        allowed = rp.can_fetch(self.settings.user_agent, url) or rp.can_fetch("*", url)
        return allowed, "allowed by robots.txt" if allowed else "disallowed by robots.txt"

    def _http_get(self, url: str, budget_check=None) -> httpx.Response:
        validate_public_url(url, resolve=True)
        domain = urlparse(url).netloc
        last_exc: Exception | None = None
        for attempt in range(3):
            if budget_check:
                budget_check()
            _domain_limiter.wait(domain)
            try:
                with self._client() as client:
                    resp = client.get(url)
                if resp.status_code == 429:
                    self.source.rate_limit_state = {"last_429_at": datetime.now(timezone.utc).isoformat()}
                    raise httpx.HTTPStatusError("rate limited (429)", request=resp.request, response=resp)
                return resp
            except (httpx.HTTPError, UnsafeUrlError) as e:
                last_exc = e
                if isinstance(e, UnsafeUrlError):
                    raise
                time.sleep(min(2 ** attempt, 8))
        raise last_exc if last_exc else RuntimeError("request failed")

    def check_access(self) -> AccessResult:
        url = self.config.get("search_url_template") or self.search_url_template or self.source.base_url
        if not url:
            return AccessResult("unavailable", "No URL configured for this source")
        probe_url = url.format(query="test", page=1) if "{query}" in url else url
        policy = self._policy_check(probe_url)
        if policy is not None:
            return policy
        try:
            resp = self._http_get(probe_url)
        except UnsafeUrlError as e:
            return AccessResult("unavailable", f"URL rejected by SSRF guard: {e}")
        except httpx.HTTPError as e:
            return AccessResult("unavailable", f"Source unreachable: {type(e).__name__}: {redact(str(e))[:300]}")
        block = self._detect_block(resp)
        if block is not None:
            return block
        return AccessResult("ok", "Public page reachable and permitted by robots.txt")

    def _policy_check(self, url: str) -> AccessResult | None:
        if not self.settings.allow_public_scraping:
            return AccessResult("restricted", "Public HTML collection is disabled by policy (ALLOW_PUBLIC_SCRAPING=false). Use CSV import or authorized API access.")
        allowed, why = self._robots_allowed(url)
        if not allowed:
            return AccessResult("restricted", why)
        return None

    def _detect_block(self, resp: httpx.Response) -> AccessResult | None:
        text = resp.text[:20000].lower()
        if resp.status_code in (401, 403):
            return AccessResult("restricted", f"HTTP {resp.status_code} — access restricted; no bypass attempted.")
        if any(marker in text for marker in ("captcha", "verify you are human", "access denied", "punish", "security check", "请登录", "验证")):
            return AccessResult("restricted", "CAPTCHA / login / anti-bot wall detected. Marked restricted; no bypass attempted.")
        if resp.status_code >= 500:
            return AccessResult("error", f"HTTP {resp.status_code} from source")
        return None
