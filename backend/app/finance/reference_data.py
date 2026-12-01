"""Lookup helpers for sourced reference data (FX, customs, shipping).

Returns None when data is unavailable — callers must surface 'Unavailable',
never substitute invented rates.
"""
from __future__ import annotations

from datetime import date, datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models

STALE_FX_DAYS = 7


def latest_fx_rate(db: Session, base: str, quote: str = "NPR") -> dict | None:
    if base == quote:
        return {"rate": 1.0, "rate_date": date.today().isoformat(), "source_name": "identity", "verified": True, "stale": False}
    row = db.execute(
        select(models.CurrencyRate)
        .where(models.CurrencyRate.base == base.upper(), models.CurrencyRate.quote == quote.upper())
        .order_by(models.CurrencyRate.rate_date.desc(), models.CurrencyRate.id.desc())
        .limit(1)
    ).scalar_one_or_none()
    if row is None:
        return None
    try:
        age = (datetime.now(timezone.utc).date() - date.fromisoformat(row.rate_date)).days
    except ValueError:
        age = 999
    return {
        "rate": float(row.rate), "rate_date": row.rate_date, "source_name": row.source_name,
        "source_url": row.source_url, "verified": row.verified, "stale": age > STALE_FX_DAYS,
    }


def customs_for_hs(db: Session, hs_code: str | None) -> dict | None:
    if not hs_code:
        return None
    hs = db.execute(select(models.HsCode).where(models.HsCode.code == hs_code)).scalar_one_or_none()
    if hs is None:
        return None
    today = date.today().isoformat()
    rows = db.execute(
        select(models.CustomsRate)
        .where(models.CustomsRate.hs_code_id == hs.id, models.CustomsRate.effective_date <= today)
        .order_by(models.CustomsRate.effective_date.desc(), models.CustomsRate.id.desc())
    ).scalars().all()
    if not rows:
        return None
    r = rows[0]
    levies_pct = 0.0
    levies_flat = 0.0
    for v in (r.other_levies or {}).values():
        if isinstance(v, dict):
            levies_pct += float(v.get("pct", 0) or 0)
            levies_flat += float(v.get("flat_npr", 0) or 0)
        else:
            levies_pct += float(v or 0)
    return {
        "hs_code": hs.code, "hs_verified": hs.verified, "duty_pct": float(r.duty_pct),
        "vat_pct": float(r.vat_pct), "excise_pct": float(r.excise_pct),
        "other_levies_pct": levies_pct, "other_levies_flat_npr": levies_flat,
        "effective_date": r.effective_date, "source_name": r.source_name,
        "verified": r.verified and hs.verified,
    }


def latest_shipping_rate(db: Session, mode: str | None = None, route: str = "CN->NP") -> dict | None:
    stmt = select(models.ShippingRate).where(models.ShippingRate.route == route)
    if mode:
        stmt = stmt.where(models.ShippingRate.mode == mode)
    row = db.execute(stmt.order_by(models.ShippingRate.effective_date.desc(), models.ShippingRate.id.desc()).limit(1)).scalar_one_or_none()
    if row is None:
        return None
    return {
        "mode": row.mode, "route": row.route, "rate_per_kg": float(row.rate_per_kg),
        "currency": row.currency, "min_charge": float(row.min_charge) if row.min_charge is not None else None,
        "effective_date": row.effective_date, "source_name": row.source_name, "verified": row.verified,
    }
