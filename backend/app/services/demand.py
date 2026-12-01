"""Demand & competition signals — strictly evidence-labelled.

Review counts are popularity signals, NOT units sold. Verified sales are only
recorded when an authorized source actually provides them (none currently do).
"""
from __future__ import annotations

import math

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models


def refresh_demand_signals(db: Session, product: models.Product) -> list[models.DemandSignal]:
    listings = db.execute(
        select(models.MarketplaceListing).where(models.MarketplaceListing.product_id == product.id)
    ).scalars().all()

    # Remove previous estimated signals for this product (keep verified ones).
    for old in db.execute(
        select(models.DemandSignal).where(
            models.DemandSignal.product_id == product.id,
            models.DemandSignal.kind.in_(["observed_popularity", "estimated_demand", "unavailable"]),
        )
    ).scalars().all():
        db.delete(old)

    out: list[models.DemandSignal] = []
    reviews = [l.review_count for l in listings if l.review_count is not None]
    ratings = [l.rating for l in listings if l.rating is not None]
    sellers = {l.seller_name.strip().lower() for l in listings if l.seller_name}

    if reviews or ratings:
        total_reviews = sum(reviews)
        pop_index = min(100.0, 25.0 * math.log10(1 + total_reviews))
        sig = models.DemandSignal(
            product_id=product.id, kind="observed_popularity", value=round(pop_index, 2),
            basis={
                "total_reviews": total_reviews,
                "avg_rating": round(sum(ratings) / len(ratings), 2) if ratings else None,
                "competing_listings": len(listings),
                "distinct_sellers": len(sellers) if sellers else None,
                "note": "Popularity index derived from observed reviews/ratings. Reviews ≠ units sold.",
            },
            source_name="aggregated_listings", data_kind="observed",
            verification_status="observed", confidence=0.6,
        )
        db.add(sig)
        out.append(sig)

        band = "low"
        if pop_index >= 60:
            band = "high"
        elif pop_index >= 35:
            band = "medium"
        est = models.DemandSignal(
            product_id=product.id, kind="estimated_demand", value=None,
            basis={"band": band, "method": "log-scaled review/rating heuristic",
                   "disclaimer": "Heuristic estimate only; no sales data available."},
            source_name="estimation_engine", data_kind="estimated",
            verification_status="unverified", confidence=0.4,
        )
        db.add(est)
        out.append(est)
    else:
        sig = models.DemandSignal(
            product_id=product.id, kind="unavailable", value=None,
            basis={"reason": "No review, rating, or sales observations available."},
            source_name="none", data_kind="unavailable", verification_status="unavailable", confidence=0.0,
        )
        db.add(sig)
        out.append(sig)

    db.flush()
    return out
