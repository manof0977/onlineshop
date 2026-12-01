from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import models
from app.api.schemas import ManualListingCreate, MatchReview, ProductUpdate
from app.api.serializers import (iso, listing_dict, match_dict, product_dict, score_dict, supplier_dict,
                                 supplier_listing_dict)
from app.core.security import get_current_user, require_role
from app.core.ssrf import UnsafeUrlError, validate_public_url
from app.db import get_db
from app.services import matching, ranking
from app.services.audit import audit
from app.services.ingest import ingest_marketplace_listing
from app.services.scoring import compute_opportunity

router = APIRouter(prefix="/api/products", tags=["products"])


def _latest_score(db: Session, product_id: int) -> models.OpportunityScore | None:
    return db.execute(select(models.OpportunityScore).where(models.OpportunityScore.product_id == product_id)
                      .order_by(models.OpportunityScore.created_at.desc()).limit(1)).scalar_one_or_none()


def _best_match(db: Session, product_id: int) -> dict | None:
    m = db.execute(select(models.ProductMatch).where(
        models.ProductMatch.product_id == product_id, models.ProductMatch.status != "manual_rejected")
        .order_by(models.ProductMatch.overall_confidence.desc()).limit(1)).scalar_one_or_none()
    if m is None:
        return None
    cn = db.get(models.SupplierListing, m.supplier_listing_id)
    sup = db.get(models.Supplier, cn.supplier_id) if cn else None
    return match_dict(m, cn, sup)


def _latest_calc(db: Session, product_id: int) -> dict | None:
    c = db.execute(select(models.LandedCostCalculation).where(models.LandedCostCalculation.product_id == product_id)
                   .order_by(models.LandedCostCalculation.id.desc()).limit(1)).scalar_one_or_none()
    if c is None:
        return None
    return {"id": c.id, "label": c.label, "outputs": c.outputs, "scenarios": c.scenarios,
            "inputs": c.inputs, "version": c.version, "created_at": iso(c.created_at)}


@router.get("")
def list_products(
    page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
    q: str | None = None, category_id: int | None = None, band: str | None = None,
    research_status: str | None = None, min_score: float | None = None,
    sort: str = Query("score", pattern="^(score|created|price|margin|title)$"),
    order: str = Query("desc", pattern="^(asc|desc)$"),
    include_demo: bool = True,
    user=Depends(get_current_user), db: Session = Depends(get_db),
):
    products = db.execute(select(models.Product)).scalars().all()
    rows = []
    for p in products:
        if not include_demo and p.is_demo:
            continue
        if q and q.lower() not in p.canonical_title.lower():
            continue
        if category_id and p.category_id != category_id:
            continue
        if research_status and p.research_status != research_status:
            continue
        score = _latest_score(db, p.id)
        if band and (score is None or score.band != band):
            continue
        if min_score is not None and (score is None or score.score < min_score):
            continue
        listings = db.execute(select(models.MarketplaceListing).where(models.MarketplaceListing.product_id == p.id)).scalars().all()
        rows.append(product_dict(p, score=score, listings=listings,
                                 best_match=_best_match(db, p.id), landed=_latest_calc(db, p.id)))

    def sort_key(r):
        if sort == "score":
            return (r["opportunity"] or {}).get("score") or 0
        if sort == "price":
            return r["nepal_price_min_npr"] or 0
        if sort == "margin":
            return ((r["landed_cost"] or {}).get("outputs") or {}).get("net_profit_margin_pct") or -999
        if sort == "title":
            return r["title"].lower()
        return r["created_at"] or ""

    rows.sort(key=sort_key, reverse=(order == "desc"))
    total = len(rows)
    start = (page - 1) * page_size
    return {"total": total, "page": page, "page_size": page_size, "items": rows[start:start + page_size]}


@router.get("/{product_id}")
def get_product(product_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    p = db.get(models.Product, product_id)
    if p is None:
        raise HTTPException(404, "Product not found")
    listings = db.execute(select(models.MarketplaceListing).where(models.MarketplaceListing.product_id == p.id)).scalars().all()
    return product_dict(p, score=_latest_score(db, p.id), listings=listings,
                        best_match=_best_match(db, p.id), landed=_latest_calc(db, p.id))


@router.put("/{product_id}")
def update_product(product_id: int, body: ProductUpdate, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    p = db.get(models.Product, product_id)
    if p is None:
        raise HTTPException(404, "Product not found")
    if body.merge_into_product_id:
        target = db.get(models.Product, body.merge_into_product_id)
        if target is None or target.id == p.id:
            raise HTTPException(400, "Invalid merge target")
        for l in db.execute(select(models.MarketplaceListing).where(models.MarketplaceListing.product_id == p.id)).scalars().all():
            l.product_id = target.id
        for m in db.execute(select(models.ProductMatch).where(models.ProductMatch.product_id == p.id)).scalars().all():
            existing = db.execute(select(models.ProductMatch).where(
                models.ProductMatch.product_id == target.id,
                models.ProductMatch.supplier_listing_id == m.supplier_listing_id)).scalar_one_or_none()
            if existing:
                db.delete(m)
            else:
                m.product_id = target.id
        attrs = dict(target.attributes or {})
        attrs.setdefault("manually_merged", []).append(p.id)
        target.attributes = attrs
        db.delete(p)
        db.commit()
        audit(db, user.id, "product.merged", entity="product", entity_id=f"{product_id}->{target.id}")
        return {"merged_into": target.id}
    if body.canonical_title:
        p.canonical_title = body.canonical_title
        from app.services.normalize import normalize_title
        p.normalized_title = normalize_title(body.canonical_title)
    if body.brand is not None:
        p.brand = body.brand or None
    if body.model is not None:
        p.model = body.model or None
    if body.category_id is not None:
        p.category_id = body.category_id
    if body.specs is not None:
        p.specs = body.specs
    if body.hs_code is not None:
        attrs = dict(p.attributes or {})
        attrs["hs_code"] = body.hs_code
        attrs["hs_code_verified"] = False
        p.attributes = attrs
    db.commit()
    audit(db, user.id, "product.updated", entity="product", entity_id=p.id)
    return product_dict(p)


@router.get("/{product_id}/listings")
def product_listings(product_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    listings = db.execute(select(models.MarketplaceListing).where(models.MarketplaceListing.product_id == product_id)
                          .order_by(models.MarketplaceListing.price_npr.asc().nulls_last())).scalars().all()
    return {"items": [listing_dict(l) for l in listings]}


@router.get("/{product_id}/history")
def product_history(product_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    listing_ids = db.execute(select(models.MarketplaceListing.id).where(models.MarketplaceListing.product_id == product_id)).scalars().all()
    prices = db.execute(select(models.ListingPriceHistory).where(models.ListingPriceHistory.listing_id.in_(listing_ids))
                        .order_by(models.ListingPriceHistory.observed_at.desc()).limit(500)).scalars().all() if listing_ids else []
    reviews = db.execute(select(models.ListingReviewHistory).where(models.ListingReviewHistory.listing_id.in_(listing_ids))
                         .order_by(models.ListingReviewHistory.observed_at.desc()).limit(500)).scalars().all() if listing_ids else []
    scores = db.execute(select(models.OpportunityScore).where(models.OpportunityScore.product_id == product_id)
                        .order_by(models.OpportunityScore.created_at.desc()).limit(50)).scalars().all()
    return {
        "price_history": [{"id": h.id, "listing_id": h.listing_id, "price_npr": float(h.price_npr) if h.price_npr is not None else None,
                           "original_price_npr": float(h.original_price_npr) if h.original_price_npr is not None else None,
                           "availability": h.availability, "search_position": h.search_position,
                           "seller_name": h.seller_name, "observed_at": iso(h.observed_at)} for h in prices],
        "review_history": [{"id": h.id, "listing_id": h.listing_id, "rating": h.rating,
                            "review_count": h.review_count, "observed_at": iso(h.observed_at)} for h in reviews],
        "score_history": [score_dict(s) for s in scores],
    }


@router.get("/{product_id}/matches")
def product_matches(product_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    matches = db.execute(select(models.ProductMatch).where(models.ProductMatch.product_id == product_id)
                         .order_by(models.ProductMatch.supplier_rank.asc().nulls_last(),
                                   models.ProductMatch.overall_confidence.desc())).scalars().all()
    out = []
    for m in matches:
        cn = db.get(models.SupplierListing, m.supplier_listing_id)
        sup = db.get(models.Supplier, cn.supplier_id) if cn else None
        out.append(match_dict(m, cn, sup))
    return {"items": out}


@router.post("/{product_id}/rematch")
def rematch(product_id: int, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    p = db.get(models.Product, product_id)
    if p is None:
        raise HTTPException(404, "Product not found")
    matches = matching.match_product(db, p)
    ranking.rank_suppliers_for_product(db, p)
    db.commit()
    audit(db, user.id, "product.rematched", entity="product", entity_id=p.id)
    return {"matches": len(matches)}


@router.put("/matches/{match_id}")
def review_match(match_id: int, body: MatchReview, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    m = db.get(models.ProductMatch, match_id)
    if m is None:
        raise HTTPException(404, "Match not found")
    m.status = body.status
    db.commit()
    audit(db, user.id, "match.reviewed", entity="match", entity_id=m.id, detail={"status": body.status})
    return {"ok": True}


@router.get("/{product_id}/opportunity")
def product_opportunity(product_id: int, recompute: bool = False, user=Depends(get_current_user), db: Session = Depends(get_db)):
    p = db.get(models.Product, product_id)
    if p is None:
        raise HTTPException(404, "Product not found")
    if recompute:
        s = compute_opportunity(db, p)
        db.commit()
    else:
        s = _latest_score(db, p.id)
    if s is None:
        return {"available": False, "reason": "Not yet scored — run a scan or recompute."}
    signals = db.execute(select(models.DemandSignal).where(models.DemandSignal.product_id == p.id)).scalars().all()
    return {"available": True, **score_dict(s), "demand_signals": [
        {"kind": d.kind, "value": d.value, "basis": d.basis, "data_kind": d.data_kind,
         "confidence": d.confidence, "collected_at": iso(d.collected_at)} for d in signals]}


@router.get("/{product_id}/calculations")
def product_calculations(product_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    calcs = db.execute(select(models.LandedCostCalculation).where(models.LandedCostCalculation.product_id == product_id)
                       .order_by(models.LandedCostCalculation.id.desc()).limit(20)).scalars().all()
    return {"items": [{"id": c.id, "label": c.label, "outputs": c.outputs, "scenarios": c.scenarios,
                       "inputs": c.inputs, "created_at": iso(c.created_at)} for c in calcs]}


# ---- Manual listing entry (fallback data path) ----
manual_router = APIRouter(prefix="/api/listings", tags=["listings"])


@manual_router.get("")
def all_listings(page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200),
                 source_key: str | None = None, q: str | None = None,
                 user=Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(models.MarketplaceListing).order_by(models.MarketplaceListing.collected_at.desc().nulls_last())
    if source_key:
        stmt = stmt.where(models.MarketplaceListing.source_key == source_key)
    if q:
        stmt = stmt.where(models.MarketplaceListing.title.ilike(f"%{q}%"))
    rows = db.execute(stmt).scalars().all()
    total = len(rows)
    rows = rows[(page - 1) * page_size: page * page_size]
    return {"total": total, "page": page, "page_size": page_size, "items": [listing_dict(l) for l in rows]}


@manual_router.post("")
def create_manual_listing(body: ManualListingCreate, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    if body.url:
        try:
            validate_public_url(body.url, resolve=False)
        except UnsafeUrlError as e:
            raise HTTPException(400, f"URL rejected: {e}")
    listing, created = ingest_marketplace_listing(
        db, source_key="manual", title=body.title, url=body.url, image_url=body.image_url,
        price_npr=body.price_npr, original_price_npr=body.original_price_npr,
        seller_name=body.seller_name, brand=body.brand, category_text=body.category,
        rating=body.rating, review_count=body.review_count, availability=body.availability,
        specs=body.specs, source_name=body.source_name, confidence=0.8,
        verification_status="observed", data_kind="observed", is_demo=body.is_demo,
        category_id=body.category_id,
    )
    db.commit()
    audit(db, user.id, "listing.manual_created", entity="listing", entity_id=listing.id)
    return {"created": created, "listing": listing_dict(listing)}
