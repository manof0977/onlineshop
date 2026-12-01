"""Google Trends connector — UNOFFICIAL public-widget client + CSV export import.

Clearly labelled unofficial: Google has no general public Trends API; this
client uses the public widget endpoints and may break when Google changes them.
The authorized alternative is importing Google Trends CSV exports
(explore -> download CSV), handled by /api/import/csv?type=trends.

Trends values are RELATIVE interest (0-100), never absolute volumes or sales.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone

import httpx
from sqlalchemy import select

from app import models
from app.connectors.base import AccessResult, BaseConnector, FetchResult
from app.core.logging import redact
from app.core.ssrf import UnsafeUrlError, validate_public_url

EXPLORE_URL = "https://trends.google.com/trends/api/explore"
MULTILINE_URL = "https://trends.google.com/trends/api/widgetdata/multiline"


class GoogleTrendsConnector(BaseConnector):
    key = "google_trends"
    kind = "trends"

    def check_access(self) -> AccessResult:
        try:
            validate_public_url("https://trends.google.com/", resolve=True)
            with httpx.Client(timeout=self.settings.http_timeout_seconds,
                              headers={"User-Agent": self.settings.user_agent}, follow_redirects=True) as client:
                resp = client.get("https://trends.google.com/trends/")
            if resp.status_code in (401, 403, 429):
                return AccessResult("restricted", f"HTTP {resp.status_code} — unofficial access rate-limited/restricted. Use CSV export import.")
            if resp.status_code >= 500:
                return AccessResult("error", f"HTTP {resp.status_code}")
            return AccessResult("ok", "Unofficial public endpoint reachable (may change without notice)")
        except UnsafeUrlError as e:
            return AccessResult("unavailable", f"SSRF guard: {e}")
        except httpx.HTTPError as e:
            return AccessResult("unavailable", f"Unreachable: {type(e).__name__}. Use Google Trends CSV export import instead.")

    def fetch(self, keyword: str, cursor: dict | None = None, limit: int = 1) -> FetchResult:
        region = self.config.get("region", "NP")
        timeframe = self.config.get("timeframe", "today 12-m")
        try:
            validate_public_url(EXPLORE_URL, resolve=True)
            with httpx.Client(timeout=self.settings.http_timeout_seconds,
                              headers={"User-Agent": self.settings.user_agent}, follow_redirects=True) as client:
                req = {"comparisonItem": [{"keyword": keyword, "geo": region, "time": timeframe}],
                       "category": 0, "property": ""}
                resp = client.get(EXPLORE_URL, params={"hl": "en", "tz": "-345", "req": json.dumps(req)})
                if resp.status_code == 429:
                    self.mark_status(AccessResult("restricted", "Google Trends rate-limited the unofficial client (429). Import CSV exports instead."))
                    return FetchResult(restricted=True, message="rate limited", requests_used=1)
                if resp.status_code != 200:
                    return FetchResult(message=f"explore HTTP {resp.status_code}", requests_used=1, restricted=True)
                payload = json.loads(resp.text[resp.text.index("{"):])
                widgets = {w["id"]: w for w in payload.get("widgets", [])}
                ts = widgets.get("TIMESERIES")
                if not ts:
                    return FetchResult(message="no TIMESERIES widget", requests_used=1)
                resp2 = client.get(MULTILINE_URL, params={
                    "hl": "en", "tz": "-345",
                    "req": json.dumps(ts["request"]), "token": ts["token"],
                })
                if resp2.status_code != 200:
                    return FetchResult(message=f"multiline HTTP {resp2.status_code}", requests_used=2, restricted=resp2.status_code == 429)
                data = json.loads(resp2.text[resp2.text.index("{"):])
                points = data.get("default", {}).get("timelineData", [])
        except (httpx.HTTPError, UnsafeUrlError, ValueError, KeyError) as e:
            self.report_error(f"unofficial client failed: {type(e).__name__}: {redact(str(e))[:200]}")
            return FetchResult(message=f"unofficial client failed: {type(e).__name__}", requests_used=1)

        values = [p.get("value", [0])[0] for p in points if p.get("value")]
        if not values:
            return FetchResult(message="empty timeline", requests_used=2)
        recent = values[-8:]
        earlier = values[:-8] or values
        avg_recent = sum(recent) / len(recent)
        avg_earlier = sum(earlier) / len(earlier)
        if avg_recent > avg_earlier * 1.15:
            direction = "rising"
        elif avg_recent < avg_earlier * 0.85:
            direction = "declining"
        else:
            direction = "stable"
        item = {
            "keyword_text": keyword, "region": region, "timeframe": timeframe,
            "interest": avg_recent, "direction": direction,
            "is_seasonal": (max(values) - min(values)) > 60,
            "related_queries": {"timeline_points": len(points)},
        }
        return FetchResult(items=[item], requests_used=2)

    def normalize(self, raw_items: list[dict], keyword: str) -> list[dict]:
        return raw_items

    def save(self, items: list[dict], scan_id: int | None = None, category_id: int | None = None) -> int:
        saved = 0
        for it in items:
            row = models.SearchTrendHistory(
                keyword_text=it["keyword_text"], region=it.get("region", "NP"),
                timeframe=it.get("timeframe", "today 12-m"), interest=it.get("interest"),
                direction=it.get("direction"), is_seasonal=bool(it.get("is_seasonal")),
                related_queries=it.get("related_queries", {}), category_id=category_id,
                source_name="google_trends_unofficial", source_url="https://trends.google.com/",
                collected_at=datetime.now(timezone.utc), observed_at=datetime.now(timezone.utc),
                data_kind="observed", verification_status="observed", confidence=0.6,
                is_unofficial=True,
            )
            self.db.add(row)
            saved += 1
        if saved:
            self.mark_success()
        self.db.flush()
        return saved


def import_trends_csv(db: Session, rows: list[dict], keyword_hint: str | None, region: str = "NP",
                      source_name: str = "google_trends_csv_export", is_demo: bool = False) -> int:
    """Import a Google Trends 'Interest over time' CSV export.

    Accepts rows like {"Week": "2025-01-05", "<keyword>": "54"} or a generic
    {"date": ..., "interest": ...} with keyword_hint.
    """
    saved = 0
    series: dict[str, list[tuple[str, float]]] = {}
    for row in rows:
        date_key = next((k for k in row if k.lower() in ("week", "date", "month", "day")), None)
        if date_key is None:
            continue
        for k, v in row.items():
            if k == date_key:
                continue
            kw = keyword_hint if k.lower() == "interest" and keyword_hint else k
            try:
                val = float(str(v).replace("%", ""))
            except (TypeError, ValueError):
                continue  # "<1" etc. skipped honestly
            series.setdefault(kw, []).append((row[date_key], val))
    for kw, points in series.items():
        points.sort(key=lambda p: p[0])
        values = [v for _, v in points]
        recent, earlier = values[-8:], values[:-8] or values
        ar, ae = sum(recent) / len(recent), sum(earlier) / len(earlier)
        direction = "rising" if ar > ae * 1.15 else ("declining" if ar < ae * 0.85 else "stable")
        db.add(models.SearchTrendHistory(
            keyword_text=kw, region=region, timeframe="csv_export", interest=ar,
            direction=direction, is_seasonal=(max(values) - min(values)) > 60 if values else False,
            related_queries={"points": len(points), "first_date": points[0][0], "last_date": points[-1][0]},
            source_name=source_name, collected_at=datetime.now(timezone.utc),
            observed_at=datetime.now(timezone.utc), data_kind="observed",
            verification_status="observed", confidence=0.8 if not is_demo else 0.3,
            is_unofficial=False, is_demo=is_demo,
        ))
        saved += 1
    db.flush()
    return saved
