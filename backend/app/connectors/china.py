"""China sourcing connectors: 1688, Alibaba + generic supplier sites.

1688 and Alibaba typically present login/CAPTCHA walls to automated clients.
We detect and report 'restricted' honestly — never bypass. Manual URL entry,
verified quotations, and CSV import are the supported fallbacks.
"""
from __future__ import annotations

import json
import re
from urllib.parse import quote

import httpx

from app.connectors.base import AccessResult, FetchResult, HttpConnector
from app.core.ssrf import UnsafeUrlError
from app.services.ingest import ingest_supplier_listing


class ChinaSupplierConnector(HttpConnector):
    kind = "china_supplier"

    def _search_url(self, keyword: str, page: int) -> str:
        template = self.config.get("search_url_template") or self.search_url_template
        return template.format(query=quote(keyword, safe=""), page=page)

    def _parse_items(self, html: str) -> list[dict]:
        # Generic JSON-LD extraction; overridden where a site embeds structured data.
        items = []
        for block in re.findall(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', html, re.S | re.I):
            try:
                data = json.loads(block.strip())
            except json.JSONDecodeError:
                continue
            nodes = data if isinstance(data, list) else [data]
            for node in nodes:
                if isinstance(node, dict) and node.get("@type") == "Product":
                    items.append(node)
        return items

    def fetch(self, keyword: str, cursor: dict | None = None, limit: int = 40) -> FetchResult:
        page = int((cursor or {}).get("page", 1))
        url = self._search_url(keyword, page)
        policy = self._policy_check(url)
        if policy is not None:
            self.mark_status(policy)
            return FetchResult(restricted=True, message=policy.message)
        try:
            resp = self._http_get(url)
        except UnsafeUrlError as e:
            return FetchResult(restricted=True, message=f"SSRF guard: {e}")
        except httpx.HTTPError as e:
            self.report_error(f"{type(e).__name__}: {e}")
            return FetchResult(message=f"unreachable: {type(e).__name__}", requests_used=1)
        block = self._detect_block(resp)
        if block is not None:
            self.mark_status(block)
            return FetchResult(restricted=True, message=block.message, requests_used=1)
        raw = self._parse_items(resp.text)
        items = self.normalize(raw, keyword)
        valid, errors = self.validate_data(items)
        return FetchResult(items=valid, next_cursor={"page": page + 1} if len(raw) >= limit else None, requests_used=1)

    def normalize(self, raw_items: list[dict], keyword: str) -> list[dict]:
        out = []
        for it in raw_items:
            offers = it.get("offers") or {}
            if isinstance(offers, list):
                offers = offers[0] if offers else {}
            seller = offers.get("seller") if isinstance(offers.get("seller"), dict) else {}
            out.append({
                "title": it.get("name") or "",
                "url": it.get("url") or offers.get("url"),
                "image_url": it.get("image") if isinstance(it.get("image"), str) else None,
                "indicative_price": offers.get("price") or offers.get("lowPrice"),
                "currency": offers.get("priceCurrency") or "CNY",
                "moq": offers.get("eligibleQuantity", {}).get("minValue") if isinstance(offers.get("eligibleQuantity"), dict) else None,
                "supplier_name": seller.get("name") or "Unknown supplier",
                "material": it.get("material"),
                "specs": {"description": (it.get("description") or "")[:500]},
                "data_kind": "indicative",
                "verification_status": "indicative",
                "confidence": 0.5,
                "raw": {"search_keyword": keyword},
            })
        return out

    def save(self, items: list[dict], scan_id: int | None = None, category_id: int | None = None) -> int:
        saved = 0
        for item in items:
            try:
                ingest_supplier_listing(self.db, source_key=self.source.key, source_name=self.source.name, **item)
                saved += 1
            except ValueError as e:
                self.report_error(f"save skipped: {e}")
        if saved:
            self.mark_success()
        return saved


class AlibabaConnector(ChinaSupplierConnector):
    key = "alibaba"
    search_url_template = "https://www.alibaba.com/trade/search?SearchText={query}&page={page}"


class Ali1688Connector(ChinaSupplierConnector):
    key = "1688"
    search_url_template = "https://s.1688.com/selloffer/offer_search.htm?keywords={query}&beginPage={page}"

    def check_access(self) -> AccessResult:
        result = super().check_access()
        if result.status == "ok":
            result.message += " Note: 1688 frequently requires login; manual quotation entry is the reliable path."
        return result


class GenericChinaConnector(ChinaSupplierConnector):
    key = "generic_cn"
