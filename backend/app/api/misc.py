from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models
from app.ai.agents import generate_keywords, explain_opportunity, suggest_hs_code
from app.ai.client import ai_status
from app.api.serializers import iso
from app.core.security import get_current_user, require_role
from app.db import get_db
from app.services.task_runner import resolve_runner_mode

router = APIRouter(prefix="/api", tags=["trends, notifications, meta"])


@router.get("/trends")
def list_trends(keyword: str | None = None, page: int = Query(1, ge=1), page_size: int = Query(100, ge=1, le=500),
                user=Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(models.SearchTrendHistory).order_by(models.SearchTrendHistory.observed_at.desc())
    if keyword:
        stmt = stmt.where(models.SearchTrendHistory.keyword_text.ilike(f"%{keyword}%"))
    rows = db.execute(stmt).scalars().all()
    total = len(rows)
    rows = rows[(page - 1) * page_size: page * page_size]
    return {"total": total, "items": [{
        "id": t.id, "keyword_text": t.keyword_text, "region": t.region, "timeframe": t.timeframe,
        "interest": t.interest, "direction": t.direction, "is_seasonal": t.is_seasonal,
        "related_queries": t.related_queries, "source_name": t.source_name,
        "is_unofficial": t.is_unofficial, "data_kind": t.data_kind, "is_demo": t.is_demo,
        "observed_at": iso(t.observed_at), "collected_at": iso(t.collected_at),
    } for t in rows],
        "disclaimer": "Google Trends values are relative interest scores (0–100), not absolute search volumes or sales quantities."}


@router.get("/notifications")
def list_notifications(unread_only: bool = False, user=Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(models.Notification).where(
        (models.Notification.user_id == user.id) | (models.Notification.user_id.is_(None))
    ).order_by(models.Notification.id.desc()).limit(100)
    if unread_only:
        stmt = stmt.where(models.Notification.read == False)  # noqa: E712
    rows = db.execute(stmt).scalars().all()
    return {"items": [{"id": n.id, "kind": n.kind, "title": n.title, "body": n.body,
                       "read": n.read, "created_at": iso(n.created_at)} for n in rows]}


@router.post("/notifications/{notification_id}/read")
def mark_read(notification_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    n = db.get(models.Notification, notification_id)
    if n is None:
        raise HTTPException(404, "Notification not found")
    n.read = True
    db.commit()
    return {"ok": True}


@router.get("/audit")
def list_audit(page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200),
               user=Depends(require_role("admin")), db: Session = Depends(get_db)):
    rows = db.execute(select(models.AuditLog).order_by(models.AuditLog.id.desc())
                      .offset((page - 1) * page_size).limit(page_size)).scalars().all()
    return {"items": [{"id": a.id, "user_id": a.user_id, "action": a.action, "entity": a.entity,
                       "entity_id": a.entity_id, "detail": a.detail, "ip": a.ip,
                       "created_at": iso(a.created_at)} for a in rows]}


@router.get("/meta")
def meta(db: Session = Depends(get_db)):
    from app.core.config import get_settings
    s = get_settings()
    return {
        "app_name": "Import Intelligence — China → Nepal",
        "app_env": s.app_env, "ai": ai_status(), "task_runner": resolve_runner_mode(),
        "database": "postgresql" if not s.is_sqlite else "sqlite (dev fallback)",
        "public_scraping_enabled": s.allow_public_scraping,
        "respect_robots": s.respect_robots,
        "version": "0.1.0",
    }


@router.post("/admin/purge-demo")
def purge_demo_data(user=Depends(require_role("admin")), db: Session = Depends(get_db)):
    """Delete all records flagged is_demo (synthetic fixtures) and their dependents.

    Real (non-demo) records are never touched. Useful after exploring with samples.
    """
    from sqlalchemy import delete, select as sel
    demo_products = db.execute(sel(models.Product.id).where(models.Product.is_demo == True)).scalars().all()  # noqa: E712
    demo_listings = db.execute(sel(models.MarketplaceListing.id).where(models.MarketplaceListing.is_demo == True)).scalars().all()  # noqa: E712
    demo_suppliers = db.execute(sel(models.Supplier.id).where(models.Supplier.is_demo == True)).scalars().all()  # noqa: E712
    demo_sup_listings = db.execute(sel(models.SupplierListing.id).where(models.SupplierListing.is_demo == True)).scalars().all()  # noqa: E712
    # Also treat listings belonging to demo suppliers as demo.
    extra = db.execute(sel(models.SupplierListing.id).where(models.SupplierListing.supplier_id.in_(demo_suppliers))).scalars().all() if demo_suppliers else []
    demo_sup_listings = list(set(demo_sup_listings) | set(extra))

    counts = {}
    counts["trend_observations"] = db.execute(delete(models.SearchTrendHistory).where(models.SearchTrendHistory.is_demo == True)).rowcount  # noqa: E712
    if demo_listings:
        counts["price_history"] = db.execute(delete(models.ListingPriceHistory).where(models.ListingPriceHistory.listing_id.in_(demo_listings))).rowcount
        counts["review_history"] = db.execute(delete(models.ListingReviewHistory).where(models.ListingReviewHistory.listing_id.in_(demo_listings))).rowcount
    if demo_products:
        counts["demand_signals"] = db.execute(delete(models.DemandSignal).where(models.DemandSignal.product_id.in_(demo_products))).rowcount
        counts["scores"] = db.execute(delete(models.OpportunityScore).where(models.OpportunityScore.product_id.in_(demo_products))).rowcount
        counts["basket_items"] = db.execute(delete(models.InventoryBasketItem).where(models.InventoryBasketItem.product_id.in_(demo_products))).rowcount
    match_filter = []
    if demo_products:
        match_filter.append(models.ProductMatch.product_id.in_(demo_products))
    if demo_sup_listings:
        match_filter.append(models.ProductMatch.supplier_listing_id.in_(demo_sup_listings))
    if match_filter:
        from sqlalchemy import or_
        counts["matches"] = db.execute(delete(models.ProductMatch).where(or_(*match_filter))).rowcount
    calc_filter = []
    if demo_products:
        calc_filter.append(models.LandedCostCalculation.product_id.in_(demo_products))
    if demo_sup_listings:
        calc_filter.append(models.LandedCostCalculation.supplier_listing_id.in_(demo_sup_listings))
    if calc_filter:
        from sqlalchemy import or_
        counts["calculations"] = db.execute(delete(models.LandedCostCalculation).where(or_(*calc_filter))).rowcount
    quote_filter = []
    if demo_sup_listings:
        quote_filter.append(models.SupplierQuote.supplier_listing_id.in_(demo_sup_listings))
    if demo_suppliers:
        quote_filter.append(models.SupplierQuote.supplier_id.in_(demo_suppliers))
    if demo_products:
        quote_filter.append(models.SupplierQuote.product_id.in_(demo_products))
    if quote_filter:
        from sqlalchemy import or_
        counts["quotes"] = db.execute(delete(models.SupplierQuote).where(or_(*quote_filter))).rowcount
    if demo_sup_listings:
        counts["supplier_listings"] = db.execute(delete(models.SupplierListing).where(models.SupplierListing.id.in_(demo_sup_listings))).rowcount
    if demo_suppliers:
        counts["suppliers"] = db.execute(delete(models.Supplier).where(models.Supplier.id.in_(demo_suppliers))).rowcount
    if demo_listings:
        counts["listings"] = db.execute(delete(models.MarketplaceListing).where(models.MarketplaceListing.id.in_(demo_listings))).rowcount
    if demo_products:
        counts["products"] = db.execute(delete(models.Product).where(models.Product.id.in_(demo_products))).rowcount
    db.commit()
    from app.services.audit import audit
    audit(db, user.id, "admin.purge_demo", detail=counts)
    return {"purged": counts, "note": "Only is_demo records were removed. Real data untouched."}


@router.post("/ai/keywords")
def ai_keywords(payload: dict, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    category = payload.get("category") or ""
    if not category:
        raise HTTPException(422, "category is required")
    kw, method = generate_keywords(db, category, payload.get("product_title"))
    return {"keywords": kw.model_dump(), "method": method}


@router.post("/ai/hs-suggest")
def ai_hs(payload: dict, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    title = payload.get("title") or ""
    if not title:
        raise HTTPException(422, "title is required")
    suggestion, method = suggest_hs_code(db, title, payload.get("specs", {}))
    if suggestion is None:
        return {"available": False, "method": method,
                "note": "AI unavailable — classify manually using the Nepal Customs tariff schedule."}
    return {"available": True, "method": method, **suggestion.model_dump(),
            "warning": "AI suggestion only. Must be verified against the Nepal Customs tariff before use."}


@router.post("/ai/explain/{product_id}")
def ai_explain(product_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    p = db.get(models.Product, product_id)
    if p is None:
        raise HTTPException(404, "Product not found")
    score = db.execute(select(models.OpportunityScore).where(models.OpportunityScore.product_id == product_id)
                       .order_by(models.OpportunityScore.created_at.desc()).limit(1)).scalar_one_or_none()
    if score is None:
        raise HTTPException(409, "Product has not been scored yet")
    facts = {"product": p.canonical_title, "score": score.score, "band": score.band,
             "factors": score.factors, "explanations": score.explanations,
             "missing_inputs": score.missing_inputs, "data_confidence": score.data_confidence}
    narrative, method = explain_opportunity(db, facts)
    if narrative is None:
        return {"available": False, "method": method, "deterministic_explanations": score.explanations}
    return {"available": True, "method": method, **narrative.model_dump()}
