"""Connector registry + default source seeding."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models
from app.connectors.base import BaseConnector
from app.connectors.china import Ali1688Connector, AlibabaConnector, GenericChinaConnector
from app.connectors.nepal import DarazNepalConnector, GenericNepalConnector, GyapuConnector, ThuloConnector
from app.connectors.trends import GoogleTrendsConnector

CONNECTOR_CLASSES: dict[str, type[BaseConnector]] = {
    "daraz_np": DarazNepalConnector,
    "gyapu": GyapuConnector,
    "thulo": ThuloConnector,
    "generic_np": GenericNepalConnector,
    "alibaba": AlibabaConnector,
    "1688": Ali1688Connector,
    "generic_cn": GenericChinaConnector,
    "google_trends": GoogleTrendsConnector,
}

DEFAULT_SOURCES = [
    {"key": "daraz_np", "name": "Daraz Nepal", "kind": "nepal_market", "base_url": "https://www.daraz.com.np",
     "access_mode": "public_browser", "enabled": True,
     "notes": "Public search pages embed JSON results. Collection gated by robots.txt + ALLOW_PUBLIC_SCRAPING policy. CSV import fallback always available."},
    {"key": "gyapu", "name": "Gyapu", "kind": "nepal_market", "base_url": "https://www.gyapu.com",
     "access_mode": "public_browser", "enabled": True,
     "notes": "JSON-LD Product extraction attempted; verify robots.txt and terms before enabling collection."},
    {"key": "thulo", "name": "Thulo", "kind": "nepal_market", "base_url": "https://www.thulo.com",
     "access_mode": "public_browser", "enabled": True,
     "notes": "JSON-LD Product extraction attempted; verify robots.txt and terms before enabling collection."},
    {"key": "alibaba", "name": "Alibaba.com", "kind": "china_supplier", "base_url": "https://www.alibaba.com",
     "access_mode": "public_browser", "enabled": True,
     "notes": "Frequently presents anti-bot walls; official open-platform API access requires an approved developer account. Manual quotations supported."},
    {"key": "1688", "name": "1688.com", "kind": "china_supplier", "base_url": "https://www.1688.com",
     "access_mode": "public_browser", "enabled": True,
     "notes": "Typically requires login/CAPTCHA for search. Marked restricted when walls detected — never bypassed. Use manual URL + quotation entry."},
    {"key": "google_trends", "name": "Google Trends (unofficial)", "kind": "trends", "base_url": "https://trends.google.com",
     "access_mode": "public_browser", "enabled": True, "is_unofficial": True,
     "notes": "UNOFFICIAL public-widget client; may break when Google changes endpoints. Authorized alternative: import Google Trends CSV exports."},
    {"key": "csv_import", "name": "CSV Import", "kind": "import", "base_url": "",
     "access_mode": "csv", "enabled": True,
     "notes": "Always-available fallback: import marketplace listings, supplier listings, trends, FX, customs and shipping CSVs."},
    {"key": "manual", "name": "Manual Entry", "kind": "import", "base_url": "",
     "access_mode": "manual", "enabled": True,
     "notes": "Manual listings, supplier URLs and verified quotations."},
]


def seed_sources(db: Session) -> None:
    for spec in DEFAULT_SOURCES:
        existing = db.execute(select(models.ResearchSource).where(models.ResearchSource.key == spec["key"])).scalar_one_or_none()
        if existing is None:
            db.add(models.ResearchSource(**spec))
    db.flush()
    # Import/manual sources are always locally available.
    for key in ("csv_import", "manual"):
        row = db.execute(select(models.ResearchSource).where(models.ResearchSource.key == key)).scalar_one_or_none()
        if row and row.access_status == "unknown":
            row.access_status = "ok"
    db.commit()


def get_connector(db: Session, key: str) -> BaseConnector | None:
    source = db.execute(select(models.ResearchSource).where(models.ResearchSource.key == key)).scalar_one_or_none()
    if source is None:
        return None
    cls = CONNECTOR_CLASSES.get(key)
    if cls is None:
        return None
    conf = db.execute(select(models.SourceConfiguration).where(models.SourceConfiguration.source_id == source.id)).scalar_one_or_none()
    return cls(db, source, conf.config if conf else {})
