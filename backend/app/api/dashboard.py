from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import models
from app.api.serializers import iso, product_dict, scan_dict, source_dict
from app.core.security import get_current_user
from app.db import get_db

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("/overview")
def overview(user=Depends(get_current_user), db: Session = Depends(get_db)):
    latest_scan = db.execute(select(models.ScanJob).order_by(models.ScanJob.id.desc()).limit(1)).scalar_one_or_none()
    products_count = db.execute(select(func.count(models.Product.id))).scalar() or 0
    listings_count = db.execute(select(func.count(models.MarketplaceListing.id))).scalar() or 0
    deep = db.execute(select(func.count(models.Product.id)).where(models.Product.research_status == "deep_research")).scalar() or 0
    matches = db.execute(select(func.count(models.ProductMatch.id)).where(models.ProductMatch.classification.in_(["strong", "possible"]))).scalar() or 0
    verify = db.execute(select(func.count(models.Product.id)).where(models.Product.needs_verification == True)).scalar() or 0  # noqa: E712
    suppliers_count = db.execute(select(func.count(models.Supplier.id))).scalar() or 0

    # latest score per product
    scores = db.execute(select(models.OpportunityScore).order_by(models.OpportunityScore.created_at.desc())).scalars().all()
    seen, latest = set(), []
    for s in scores:
        if s.product_id not in seen:
            seen.add(s.product_id)
            latest.append(s)
    high = sum(1 for s in latest if s.band == "high")
    top = []
    for s in sorted(latest, key=lambda x: x.score, reverse=True)[:8]:
        p = db.get(models.Product, s.product_id)
        if p:
            listings = db.execute(select(models.MarketplaceListing).where(models.MarketplaceListing.product_id == p.id)).scalars().all()
            top.append(product_dict(p, score=s, listings=listings))

    sources = db.execute(select(models.ResearchSource).order_by(models.ResearchSource.id)).scalars().all()
    cutoff = datetime.now(timezone.utc) - timedelta(days=14)
    recent_prices = db.execute(
        select(models.ListingPriceHistory).where(models.ListingPriceHistory.observed_at >= cutoff)
        .order_by(models.ListingPriceHistory.observed_at.desc()).limit(12)
    ).scalars().all()
    price_changes = []
    for h in recent_prices:
        l = db.get(models.MarketplaceListing, h.listing_id)
        if l:
            price_changes.append({"listing_id": l.id, "product_id": l.product_id, "title": l.title,
                                  "price_npr": float(h.price_npr) if h.price_npr is not None else None,
                                  "observed_at": iso(h.observed_at), "source_key": l.source_key})

    return {
        "latest_scan": scan_dict(latest_scan) if latest_scan else None,
        "counts": {
            "products": products_count, "listings": listings_count, "deep_researched": deep,
            "supplier_matches": matches, "needs_verification": verify, "high_opportunity": high,
            "suppliers": suppliers_count,
        },
        "top_opportunities": top,
        "source_health": [source_dict(s) for s in sources],
        "recent_price_observations": price_changes,
    }
