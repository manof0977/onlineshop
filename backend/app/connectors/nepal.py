"""Nepal marketplace connectors: Daraz, Gyapu, Thulo + generic configurable sites.

Daraz embeds search results as JSON (window.pageData). Gyapu/Thulo connectors
look for JSON-LD Product markup. All are gated by robots.txt + policy and
report honest restricted/unavailable statuses. No anti-bot bypass is attempted.
"""
from __future__ import annotations

import json
import re
from urllib.parse import quote

import httpx

from app.connectors.base import AccessResult, FetchResult, HttpConnector
from app.core.logging import redact
from app.core.ssrf import UnsafeUrlError
from app.services.ingest import ingest_marketplace_listing


class NepalMarketConnector(HttpConnector):
    kind = "nepal_market"

    def _search_url(self, keyword: str, page: int) -> str:
        template = self.config.get("search_url_template") or self.search_url_template
        return template.format(query=quote(keyword, safe=""), page=page)

    def _parse_items(self, html: str) -> list[dict]:
        raise NotImplementedError

    def fetch(self, keyword: str, cursor: dict | None = None, limit: int = 40) -> FetchResult:
        page = int((cursor or {}).get("page", 1))
        url = self._search_url(keyword, page)
        policy = self._policy_check(url)
        if policy is not None:
            self.mark_status(policy)
            return FetchResult(restricted=True, message=policy.message, requests_used=0)
        try:
            resp = self._http_get(url)
        except UnsafeUrlError as e:
            return FetchResult(restricted=True, message=f"SSRF guard: {e}", requests_used=1)
        except httpx.HTTPError as e:
            self.report_error(f"{type(e).__name__}: {e}")
            return FetchResult(message=f"unreachable: {type(e).__name__}", requests_used=1)
        block = self._detect_block(resp)
        if block is not None:
            self.mark_status(block)
            return FetchResult(restricted=True, message=block.message, requests_used=1)
        raw_items = self._parse_items(resp.text)
        items = self.normalize(raw_items, keyword)
        valid, errors = self.validate_data(items)
        if errors:
            self.report_error(f"{len(errors)} rows failed validation; first: {errors[0]}")
        next_cursor = {"page": page + 1} if len(raw_items) >= limit else None
        return FetchResult(items=valid, next_cursor=next_cursor, requests_used=1)

    def save(self, items: list[dict], scan_id: int | None = None, category_id: int | None = None) -> int:
        saved = 0
        for item in items:
            try:
                ingest_marketplace_listing(
                    self.db, source_key=self.source.key, scan_id=scan_id, category_id=category_id,
                    confidence=0.7, verification_status="observed", data_kind="observed",
                    source_name=self.source.name, **item,
                )
                saved += 1
            except ValueError as e:
                self.report_error(f"save skipped: {e}")
        if saved:
            self.mark_success()
        return saved


class DarazNepalConnector(NepalMarketConnector):
    key = "daraz_np"
    search_url_template = "https://www.daraz.com.np/catalog/?q={query}&page={page}"
    requires_js = False  # results are embedded as JSON in the HTML payload

    def _parse_items(self, html: str) -> list[dict]:
        # Daraz embeds `window.pageData = {...}` containing mods.listItems.
        match = re.search(r"window\.pageData\s*=\s*(\{.*?\})\s*;?\s*</script>", html, re.S)
        if not match:
            match = re.search(r"window\.pageData\s*=\s*(\{.*\})", html)
        if not match:
            return []
        try:
            data = json.loads(match.group(1))
        except json.JSONDecodeError:
            return []
        mods = data.get("mods") or {}
        return mods.get("listItems") or []

    def normalize(self, raw_items: list[dict], keyword: str) -> list[dict]:
        out = []
        for position, it in enumerate(raw_items, start=1):
            url = it.get("itemUrl") or it.get("productUrl") or ""
            if url.startswith("//"):
                url = "https:" + url
            rating = it.get("ratingScore") or None
            try:
                rating = float(rating) if rating not in (None, "", "0") else None
            except (TypeError, ValueError):
                rating = None
            out.append({
                "title": it.get("name") or it.get("title") or "",
                "url": url or None,
                "image_url": it.get("image"),
                "price_npr": it.get("price"),
                "original_price_npr": it.get("originalPrice"),
                "discount_pct": (it.get("discount") or "").replace("%", "").replace("-", "") or None,
                "seller_name": it.get("sellerName") or it.get("seller") or None,
                "brand": it.get("brandName") or None,
                "category_text": it.get("categories", [None])[-1] if isinstance(it.get("categories"), list) and it.get("categories") else None,
                "rating": rating,
                "review_count": it.get("review"),
                "availability": "listed",
                "search_keyword": keyword,
                "search_position": position,
                "specs": {"model": it.get("model")} if it.get("model") else {},
                "raw": {k: it.get(k) for k in ("nid", "itemId", "skuId", "location", "priceShow", "icons") if k in it},
            })
        return out


class JsonLdNepalConnector(NepalMarketConnector):
    """Generic connector for sites exposing schema.org Product JSON-LD."""

    def _parse_items(self, html: str) -> list[dict]:
        items: list[dict] = []
        for block in re.findall(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', html, re.S | re.I):
            try:
                data = json.loads(block.strip())
            except json.JSONDecodeError:
                continue
            nodes = data if isinstance(data, list) else [data]
            for node in nodes:
                if isinstance(node, dict) and node.get("@type") in ("Product", "ItemList"):
                    if node.get("@type") == "ItemList":
                        nodes.extend(node.get("itemListElement", []))
                    else:
                        items.append(node)
        return items

    def normalize(self, raw_items: list[dict], keyword: str) -> list[dict]:
        out = []
        for position, it in enumerate(raw_items, start=1):
            offers = it.get("offers") or {}
            if isinstance(offers, list):
                offers = offers[0] if offers else {}
            agg = it.get("aggregateRating") or {}
            out.append({
                "title": it.get("name") or "",
                "url": it.get("url") or offers.get("url"),
                "image_url": it.get("image") if isinstance(it.get("image"), str) else (it.get("image") or [None])[0] if isinstance(it.get("image"), list) else None,
                "price_npr": offers.get("price") or offers.get("lowPrice"),
                "seller_name": (offers.get("seller") or {}).get("name") if isinstance(offers.get("seller"), dict) else None,
                "brand": (it.get("brand") or {}).get("name") if isinstance(it.get("brand"), dict) else it.get("brand"),
                "rating": agg.get("ratingValue"),
                "review_count": agg.get("reviewCount") or agg.get("ratingCount"),
                "availability": (offers.get("availability") or "").split("/")[-1] or None,
                "search_keyword": keyword,
                "search_position": position,
                "raw": {"jsonld_type": it.get("@type")},
            })
        return out


class GyapuConnector(JsonLdNepalConnector):
    key = "gyapu"
    search_url_template = "https://www.gyapu.com/search?q={query}"


class ThuloConnector(JsonLdNepalConnector):
    key = "thulo"
    search_url_template = "https://www.thulo.com/search?q={query}"


class GenericNepalConnector(JsonLdNepalConnector):
    """Configurable additional Nepal sites: set search_url_template in source config."""
    key = "generic_np"
