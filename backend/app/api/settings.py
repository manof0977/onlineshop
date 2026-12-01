from __future__ import annotations

import re

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models
from app.api.schemas import (CategoryCreate, CustomsRateCreate, FxRateCreate, HsCodeCreate,
                             KeywordCreate, SettingsUpdate, ShippingRateCreate)
from app.api.serializers import iso
from app.core.security import get_current_user, require_role
from app.db import get_db
from app.services.audit import audit

router = APIRouter(prefix="/api/settings", tags=["settings"])


def _settings_dict(s: models.AppSettings) -> dict:
    return {
        "research_mode": s.research_mode, "research_scope": s.research_scope,
        "research_depth": s.research_depth, "nepal_product_limit": s.nepal_product_limit,
        "china_matching": s.china_matching, "supplier_ranking": s.supplier_ranking,
        "purchasing_decision": s.purchasing_decision, "primary_currency": s.primary_currency,
        "additional_currencies": s.additional_currencies, "timezone": s.timezone,
        "budget_min_npr": float(s.budget_min_npr), "budget_max_npr": float(s.budget_max_npr),
        "deep_research_threshold": s.deep_research_threshold, "scoring_weights": s.scoring_weights,
        "resource_limits": s.resource_limits, "allow_duplicate_scans": s.allow_duplicate_scans,
        "updated_at": iso(s.updated_at),
    }


@router.get("")
def get_settings_row(user=Depends(get_current_user), db: Session = Depends(get_db)):
    s = db.get(models.AppSettings, 1)
    return _settings_dict(s)


@router.put("")
def update_settings(body: SettingsUpdate, user=Depends(require_role("admin")), db: Session = Depends(get_db)):
    s = db.get(models.AppSettings, 1)
    data = body.model_dump(exclude_none=True)
    if data.pop("clear_nepal_limit", False):
        s.nepal_product_limit = None
    if "scoring_weights" in data:
        weights = data["scoring_weights"]
        if any(not isinstance(v, (int, float)) or v < 0 for v in weights.values()):
            raise HTTPException(422, "Weights must be non-negative numbers")
        if abs(sum(weights.values()) - 100) > 0.01:
            raise HTTPException(422, f"Scoring weights must sum to 100 (got {sum(weights.values())})")
    for k, v in data.items():
        setattr(s, k, v)
    db.commit()
    audit(db, user.id, "settings.updated", detail=data)
    return _settings_dict(s)


# ---- Categories & keywords ----
cat_router = APIRouter(prefix="/api/categories", tags=["categories"])


@cat_router.get("")
def list_categories(user=Depends(get_current_user), db: Session = Depends(get_db)):
    cats = db.execute(select(models.Category).order_by(models.Category.sort_order, models.Category.id)).scalars().all()
    items = []
    for c in cats:
        kws = db.execute(select(models.Keyword).where(models.Keyword.category_id == c.id)).scalars().all()
        items.append({"id": c.id, "name": c.name, "slug": c.slug, "description": c.description,
                      "is_active": c.is_active, "sort_order": c.sort_order,
                      "keywords": [{"id": k.id, "text": k.text, "language": k.language, "is_active": k.is_active} for k in kws]})
    return {"items": items}


@cat_router.post("")
def create_category(body: CategoryCreate, user=Depends(require_role("admin")), db: Session = Depends(get_db)):
    slug = re.sub(r"[^a-z0-9]+", "-", body.name.lower()).strip("-")
    if db.execute(select(models.Category).where(models.Category.slug == slug)).scalar_one_or_none():
        raise HTTPException(409, "Category already exists")
    c = models.Category(name=body.name, slug=slug, description=body.description, is_active=body.is_active)
    db.add(c)
    db.commit()
    audit(db, user.id, "category.created", entity="category", entity_id=c.id)
    return {"id": c.id, "name": c.name, "slug": c.slug}


@cat_router.put("/{category_id}")
def update_category(category_id: int, body: CategoryCreate, user=Depends(require_role("admin")), db: Session = Depends(get_db)):
    c = db.get(models.Category, category_id)
    if c is None:
        raise HTTPException(404, "Category not found")
    c.name = body.name
    c.description = body.description
    c.is_active = body.is_active
    db.commit()
    return {"ok": True}


@cat_router.delete("/{category_id}")
def delete_category(category_id: int, user=Depends(require_role("admin")), db: Session = Depends(get_db)):
    c = db.get(models.Category, category_id)
    if c is None:
        raise HTTPException(404, "Category not found")
    in_use = db.execute(select(models.Product.id).where(models.Product.category_id == category_id).limit(1)).scalar_one_or_none()
    if in_use:
        c.is_active = False
        db.commit()
        return {"ok": True, "deactivated": True, "note": "Category has products; deactivated instead of deleted."}
    for k in db.execute(select(models.Keyword).where(models.Keyword.category_id == category_id)).scalars().all():
        db.delete(k)
    db.delete(c)
    db.commit()
    return {"ok": True, "deleted": True}


@cat_router.post("/keywords")
def create_keyword(body: KeywordCreate, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    if db.get(models.Category, body.category_id) is None:
        raise HTTPException(404, "Category not found")
    exists = db.execute(select(models.Keyword).where(models.Keyword.category_id == body.category_id,
                                                     models.Keyword.text == body.text,
                                                     models.Keyword.language == body.language)).scalar_one_or_none()
    if exists:
        raise HTTPException(409, "Keyword already exists for this category/language")
    k = models.Keyword(**body.model_dump())
    db.add(k)
    db.commit()
    return {"id": k.id}


@cat_router.delete("/keywords/{keyword_id}")
def delete_keyword(keyword_id: int, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    k = db.get(models.Keyword, keyword_id)
    if k is None:
        raise HTTPException(404, "Keyword not found")
    db.delete(k)
    db.commit()
    return {"ok": True}


# ---- Reference data: FX / HS / customs / shipping ----
rates_router = APIRouter(prefix="/api/rates", tags=["reference-data"])


@rates_router.get("")
def list_rates(user=Depends(get_current_user), db: Session = Depends(get_db)):
    fx = db.execute(select(models.CurrencyRate).order_by(models.CurrencyRate.rate_date.desc()).limit(100)).scalars().all()
    hs = db.execute(select(models.HsCode).order_by(models.HsCode.code)).scalars().all()
    customs = db.execute(select(models.CustomsRate).order_by(models.CustomsRate.effective_date.desc()).limit(200)).scalars().all()
    shipping = db.execute(select(models.ShippingRate).order_by(models.ShippingRate.effective_date.desc()).limit(100)).scalars().all()
    hs_map = {h.id: h for h in hs}
    return {
        "fx": [{"id": r.id, "base": r.base, "quote": r.quote, "rate": float(r.rate), "rate_date": r.rate_date,
                "source_name": r.source_name, "source_url": r.source_url, "verified": r.verified} for r in fx],
        "hs_codes": [{"id": h.id, "code": h.code, "description": h.description, "verified": h.verified,
                      "ai_suggested": h.ai_suggested, "notes": h.notes} for h in hs],
        "customs": [{"id": r.id, "hs_code": hs_map[r.hs_code_id].code if r.hs_code_id in hs_map else "?",
                     "duty_pct": float(r.duty_pct), "vat_pct": float(r.vat_pct), "excise_pct": float(r.excise_pct),
                     "other_levies": r.other_levies, "effective_date": r.effective_date,
                     "source_name": r.source_name, "source_url": r.source_url, "verified": r.verified,
                     "notes": r.notes} for r in customs],
        "shipping": [{"id": r.id, "mode": r.mode, "route": r.route, "rate_per_kg": float(r.rate_per_kg),
                      "currency": r.currency, "min_charge": float(r.min_charge) if r.min_charge is not None else None,
                      "chargeable_basis": r.chargeable_basis, "effective_date": r.effective_date,
                      "source_name": r.source_name, "verified": r.verified} for r in shipping],
    }


@rates_router.post("/fx")
def add_fx(body: FxRateCreate, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    r = models.CurrencyRate(base=body.base.upper(), quote=body.quote.upper(), rate=body.rate,
                            rate_date=body.rate_date, source_name=body.source_name,
                            source_url=body.source_url, verified=body.verified)
    db.add(r)
    db.commit()
    audit(db, user.id, "rates.fx_added", detail=body.model_dump())
    return {"id": r.id}


@rates_router.post("/hs")
def add_hs(body: HsCodeCreate, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    if db.execute(select(models.HsCode).where(models.HsCode.code == body.code)).scalar_one_or_none():
        raise HTTPException(409, "HS code already exists")
    h = models.HsCode(code=body.code, description=body.description, notes=body.notes, verified=body.verified)
    db.add(h)
    db.commit()
    return {"id": h.id}


@rates_router.put("/hs/{hs_id}")
def verify_hs(hs_id: int, payload: dict, user=Depends(require_role("admin")), db: Session = Depends(get_db)):
    h = db.get(models.HsCode, hs_id)
    if h is None:
        raise HTTPException(404, "HS code not found")
    if "verified" in payload:
        h.verified = bool(payload["verified"])
    if "description" in payload:
        h.description = payload["description"]
    db.commit()
    return {"ok": True}


@rates_router.post("/customs")
def add_customs(body: CustomsRateCreate, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    hs = db.execute(select(models.HsCode).where(models.HsCode.code == body.hs_code)).scalar_one_or_none()
    if hs is None:
        hs = models.HsCode(code=body.hs_code, description="", verified=False)
        db.add(hs)
        db.flush()
    r = models.CustomsRate(hs_code_id=hs.id, duty_pct=body.duty_pct, vat_pct=body.vat_pct,
                           excise_pct=body.excise_pct, other_levies=body.other_levies,
                           effective_date=body.effective_date, source_name=body.source_name,
                           source_url=body.source_url, verified=body.verified, notes=body.notes)
    db.add(r)
    db.commit()
    audit(db, user.id, "rates.customs_added", detail=body.model_dump())
    return {"id": r.id}


@rates_router.post("/shipping")
def add_shipping(body: ShippingRateCreate, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    r = models.ShippingRate(**body.model_dump())
    db.add(r)
    db.commit()
    audit(db, user.id, "rates.shipping_added", detail=body.model_dump())
    return {"id": r.id}
