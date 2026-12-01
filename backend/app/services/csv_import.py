"""CSV import fallback: marketplace listings, supplier listings, trends, FX,
customs and shipping rates. Preview + commit with row-level validation errors.
"""
from __future__ import annotations

import csv
import io
from datetime import date, datetime, timezone

from sqlalchemy.orm import Session

from app import models
from app.connectors.trends import import_trends_csv
from app.services.ingest import ingest_marketplace_listing, ingest_supplier_listing

IMPORT_TYPES = ("marketplace", "suppliers", "trends", "fx", "customs", "shipping")

REQUIRED_COLUMNS = {
    "marketplace": ["title"],
    "suppliers": ["supplier_name", "title"],
    "trends": [],
    "fx": ["base", "quote", "rate", "rate_date"],
    "customs": ["hs_code", "duty_pct", "vat_pct", "effective_date"],
    "shipping": ["mode", "rate_per_kg", "currency", "effective_date"],
}


def parse_csv(content: bytes) -> list[dict]:
    text = content.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    return [{(k or "").strip(): (v.strip() if isinstance(v, str) else v) for k, v in row.items()} for row in reader]


def preview_import(rows: list[dict], import_type: str) -> dict:
    if import_type not in IMPORT_TYPES:
        raise ValueError(f"Unknown import type '{import_type}'. Valid: {', '.join(IMPORT_TYPES)}")
    required = REQUIRED_COLUMNS[import_type]
    errors = []
    if rows and required:
        missing = [c for c in required if c not in rows[0]]
        if missing:
            errors.append(f"Missing required columns: {', '.join(missing)}")
    for i, row in enumerate(rows[:1000]):
        if import_type == "marketplace" and not row.get("title"):
            errors.append(f"row {i + 1}: title is required")
        if import_type == "suppliers" and (not row.get("title") or not row.get("supplier_name")):
            errors.append(f"row {i + 1}: supplier_name and title are required")
        if import_type == "fx":
            try:
                if float(row.get("rate", 0)) <= 0:
                    errors.append(f"row {i + 1}: rate must be > 0")
            except (TypeError, ValueError):
                errors.append(f"row {i + 1}: invalid rate")
    return {"import_type": import_type, "row_count": len(rows), "preview": rows[:10],
            "errors": errors, "valid": not errors}


def commit_import(db: Session, rows: list[dict], import_type: str, *, source_name: str,
                  is_demo: bool = False, user_id: int | None = None, region: str = "NP") -> dict:
    result = {"imported": 0, "created": 0, "updated": 0, "errors": []}
    now = datetime.now(timezone.utc)
    for i, row in enumerate(rows):
        try:
            if import_type == "marketplace":
                _, created = ingest_marketplace_listing(
                    db, source_key=row.get("source_key") or "csv_import",
                    title=row["title"], url=row.get("url"), image_url=row.get("image_url"),
                    price_npr=row.get("price_npr") or row.get("price"),
                    original_price_npr=row.get("original_price_npr"),
                    seller_name=row.get("seller_name"), brand=row.get("brand"),
                    category_text=row.get("category"), rating=row.get("rating"),
                    review_count=row.get("review_count"), availability=row.get("availability"),
                    search_keyword=row.get("search_keyword"), search_position=row.get("search_position"),
                    specs={k[5:]: v for k, v in row.items() if k.startswith("spec_") and v},
                    raw={"csv_row": row}, source_name=source_name, collected_at=now,
                    confidence=0.75 if not is_demo else 0.3,
                    verification_status="observed", data_kind="observed", is_demo=is_demo,
                )
                result["created" if created else "updated"] += 1
            elif import_type == "suppliers":
                _, created = ingest_supplier_listing(
                    db, supplier_name=row["supplier_name"], title=row["title"],
                    source_key=row.get("source_key") or "csv_import", url=row.get("url"),
                    image_url=row.get("image_url"), indicative_price=row.get("indicative_price") or row.get("price"),
                    currency=row.get("currency") or "CNY", moq=row.get("moq"),
                    material=row.get("material"), dimensions=row.get("dimensions"),
                    weight_kg=row.get("weight_kg"), packaging=row.get("packaging"),
                    location=row.get("location"), lead_time_days=row.get("lead_time_days"),
                    shipping_info=row.get("shipping_info"),
                    specs={k[5:]: v for k, v in row.items() if k.startswith("spec_") and v},
                    raw={"csv_row": row}, source_name=source_name, collected_at=now,
                    confidence=0.6 if not is_demo else 0.3, is_demo=is_demo,
                )
                result["created" if created else "updated"] += 1
            elif import_type == "fx":
                rate_date = row.get("rate_date") or date.today().isoformat()
                date.fromisoformat(rate_date)  # validate
                existing = db.query(models.CurrencyRate).filter_by(
                    base=row["base"].upper(), quote=row["quote"].upper(),
                    rate_date=rate_date, source_name=source_name).first()
                if existing:
                    existing.rate = float(row["rate"])
                    existing.verified = str(row.get("verified", "")).lower() in ("true", "1", "yes")
                else:
                    db.add(models.CurrencyRate(
                        base=row["base"].upper(), quote=row["quote"].upper(), rate=float(row["rate"]),
                        rate_date=rate_date, source_name=source_name, source_url=row.get("source_url"),
                        verified=str(row.get("verified", "")).lower() in ("true", "1", "yes")))
                    result["created"] += 1
            elif import_type == "customs":
                hs = db.query(models.HsCode).filter_by(code=row["hs_code"]).first()
                if hs is None:
                    hs = models.HsCode(code=row["hs_code"], description=row.get("description", ""), verified=False)
                    db.add(hs)
                    db.flush()
                db.add(models.CustomsRate(
                    hs_code_id=hs.id, duty_pct=float(row.get("duty_pct") or 0),
                    vat_pct=float(row.get("vat_pct") or 0), excise_pct=float(row.get("excise_pct") or 0),
                    effective_date=row["effective_date"], source_name=source_name,
                    source_url=row.get("source_url"),
                    verified=str(row.get("verified", "")).lower() in ("true", "1", "yes"),
                    notes=row.get("notes", "")))
                result["created"] += 1
            elif import_type == "shipping":
                db.add(models.ShippingRate(
                    mode=row["mode"], route=row.get("route") or "CN->NP",
                    rate_per_kg=float(row["rate_per_kg"]), currency=row.get("currency") or "USD",
                    min_charge=float(row["min_charge"]) if row.get("min_charge") else None,
                    chargeable_basis=row.get("chargeable_basis") or "actual_weight",
                    effective_date=row["effective_date"], source_name=source_name,
                    source_url=row.get("source_url"),
                    verified=str(row.get("verified", "")).lower() in ("true", "1", "yes")))
                result["created"] += 1
            result["imported"] += 1
        except (KeyError, ValueError, TypeError) as e:
            result["errors"].append(f"row {i + 1}: {e}")
    if import_type == "trends":
        n = import_trends_csv(db, rows, keyword_hint=None, region=region, source_name=source_name, is_demo=is_demo)
        result["imported"] = n
        result["created"] = n
    db.commit()
    db.add(models.AuditLog(user_id=user_id, action=f"import.csv.{import_type}",
                           detail={"rows": len(rows), "imported": result["imported"], "is_demo": is_demo, "source_name": source_name}))
    db.commit()
    return result
