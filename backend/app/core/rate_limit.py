"""Simple in-process rate limiting middleware (per-IP token bucket) + per-domain limiter."""
from __future__ import annotations

import threading
import time
from collections import defaultdict

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Global coarse limit; stricter bucket for auth endpoints.

    For multi-replica production deployments, replace with a Redis-backed limiter
    (documented in docs/SECURITY.md).
    """

    def __init__(self, app, global_per_minute: int = 600, auth_per_minute: int = 20):
        super().__init__(app)
        self.global_per_minute = global_per_minute
        self.auth_per_minute = auth_per_minute
        self._hits: dict[tuple[str, str], list[float]] = defaultdict(list)
        self._lock = threading.Lock()

    async def dispatch(self, request: Request, call_next):
        ip = request.client.host if request.client else "unknown"
        is_auth = request.url.path.startswith("/api/auth")
        bucket = "auth" if is_auth else "global"
        limit = self.auth_per_minute if is_auth else self.global_per_minute
        now = time.monotonic()
        key = (ip, bucket)
        with self._lock:
            hits = [t for t in self._hits[key] if now - t < 60]
            if len(hits) >= limit:
                self._hits[key] = hits
                return JSONResponse(
                    {"detail": "Rate limit exceeded. Try again shortly."},
                    status_code=429,
                    headers={"Retry-After": "30"},
                )
            hits.append(now)
            self._hits[key] = hits
        return await call_next(request)


class DomainRateLimiter:
    """Thread-safe minimum interval between requests to the same domain."""

    def __init__(self, min_interval_seconds: float):
        self.min_interval = min_interval_seconds
        self._last: dict[str, float] = {}
        self._lock = threading.Lock()

    def wait(self, domain: str) -> None:
        while True:
            with self._lock:
                now = time.monotonic()
                last = self._last.get(domain, 0.0)
                delta = now - last
                if delta >= self.min_interval:
                    self._last[domain] = now
                    return
                sleep_for = self.min_interval - delta
            time.sleep(min(sleep_for, 1.0))
