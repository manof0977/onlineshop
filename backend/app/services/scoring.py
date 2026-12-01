"""Opportunity scoring engine — deterministic, explainable, missing-data aware.

Missing inputs contribute ZERO (never positive) and reduce data confidence.
Score is not a profitability guarantee.
"""
from __future__ import annotations

import math
from statistics import median

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models

SCORING_VERSION = "1.0.0"
DEFAULT_WEIGHTS = {
    "nepal_demand": 25, "trends_growth": 15, "competition": 15, "net_margin": 20,
    "price_advantage": 10, "size_weight": 5, "seasonality": 5, "confidence": 5,
}
BANDS = [(80, "high"), (65, "worth_testing"), (50, "watchlist"), (0, "avoid")]


def band_for(score: float) -> str:
    for threshold, name in BANDS:
        if score >= threshold:
            return name
    return "avoid"


def _factor_demand(listings: list[models.MarketplaceListing]) -> tuple[float | None, str]:
    reviews = [l.review_count for l in listings if l.review_count is not None]
    ratings = [l.rating for l in listings if l.rating is not None]
    if not reviews and not ratings:
        return None, "No review/rating popularity signals observed. Reviews are NOT units sold."
    total = sum(reviews)
    score = min(100.0, 25.0 * math.log10(1 + total))
    note = f"Observed popularity: {total} total reviews across {len(listings)} listings (log-scaled)."
    if ratings and total >= 20:
        avg = sum(ratings) / len(ratings)
        if avg >= 4.3:
            score = min(100.0, score + 10)
            note += f" Avg rating {avg:.2f} adds a quality bonus."
        else:
            note += f" Avg rating {avg:.2f}."
    note += " This is a popularity signal, not verified sales."
    return round(score, 2), note


def _factor_trends(trend: models.SearchTrendHistory | None) -> tuple[float | None, str]:
    if trend is None or trend.interest is None:
        return None, "No Google Trends observation available for this product's keywords."
    interest = float(trend.interest)
    direction = trend.direction or "unknown"
    if direction == "rising":
        score = 70 + 0.3 * interest
        note = f"Rising search interest (relative index {interest:g}/100)."
    elif direction == "stable":
        score = 40 + 0.3 * interest
        note = f"Stable search interest (relative index {interest:g}/100)."
    elif direction == "declining":
        score = 15 + 0.2 * interest
        note = f"Declining search interest (relative index {interest:g}/100)."
    else:
        score = 30 + 0.2 * interest
        note = f"Search interest index {interest:g}/100; direction unknown."
    note += " Trends values are relative interest, not search volume or sales."
    return round(min(100.0, score), 2), note


def _factor_competition(listings: list[models.MarketplaceListing]) -> tuple[float | None, str]:
    if not listings:
        return None, "No competing listings observed."
    sellers = {l.seller_name.strip().lower() for l in listings if l.seller_name}
    n = len(sellers) if sellers else len(listings)
    if n <= 1:
        score, label = 90, "very low"
    elif n <= 3:
        score, label = 75, "low"
    elif n <= 6:
        score, label = 55, "moderate"
    elif n <= 12:
        score, label = 35, "high"
    else:
        score, label = 15, "very high"
    return float(score), f"{n} distinct competing sellers observed ({label} competition)."


def _factor_margin(calc: models.LandedCostCalculation | None) -> tuple[float | None, str]:
    if calc is None:
        return None, "No landed-cost calculation available (missing supplier price or reference rates)."
    normal = (calc.scenarios or {}).get("normal") or calc.outputs or {}
    margin = normal.get("net_profit_margin_pct")
    if margin is None:
        return None, "Landed cost exists but no selling price was set."
    score = max(0.0, min(100.0, float(margin) / 40.0 * 100.0))
    return round(score, 2), f"Estimated net margin {float(margin):.1f}% (normal scenario; 40%+ maps to full score). Estimate, not a guarantee."


def _factor_price_advantage(listings, calc) -> tuple[float | None, str]:
    prices = [float(l.price_npr) for l in listings if l.price_npr is not None]
    if not prices or calc is None:
        return None, "Unavailable — needs both Nepal observed prices and a landed-cost estimate."
    normal = (calc.scenarios or {}).get("normal") or {}
    landed = normal.get("per_unit_landed_cost_npr")
    if landed is None:
        return None, "Per-unit landed cost unavailable."
    med = median(prices)
    if med <= 0:
        return None, "Nepal median price invalid."
    ratio = (med - float(landed)) / med
    score = max(0.0, min(100.0, ratio / 0.6 * 100.0))
    return round(score, 2), f"Nepal median NPR {med:,.0f} vs landed NPR {float(landed):,.0f} → {ratio:.0%} gap (60%+ maps to full score)."


def _factor_size_weight(cn: models.SupplierListing | None) -> tuple[float | None, str]:
    if cn is None or cn.weight_kg is None:
        return None, "Supplier unit weight unavailable — freight risk unknown."
    w = float(cn.weight_kg)
    if w <= 0.5:
        score = 90
    elif w <= 1:
        score = 75
    elif w <= 2:
        score = 60
    elif w <= 5:
        score = 40
    else:
        score = 20
    return float(score), f"Unit weight {w:g} kg — {'light, freight-friendly' if w <= 1 else 'heavier, freight-sensitive'}."


def _factor_seasonality(trend) -> tuple[float | None, str]:
    if trend is None:
        return None, "No trend data to assess seasonality."
    if trend.is_seasonal:
        return 40.0, "Keyword shows seasonal interest — inventory timing risk."
    return 75.0, "No strong seasonality detected in available trend data."


def compute_opportunity(
    db: Session, product: models.Product, weights: dict | None = None,
    scan_id: int | None = None, persist: bool = True,
) -> models.OpportunityScore:
    w = {**DEFAULT_WEIGHTS, **(weights or {})}
    listings = db.execute(
        select(models.MarketplaceListing).where(models.MarketplaceListing.product_id == product.id)
    ).scalars().all()

    trend = None
    if product.category_id:
        kws = db.execute(
            select(models.Keyword).where(models.Keyword.category_id == product.category_id)
        ).scalars().all()
        texts = {k.text.lower() for k in kws}
        if texts:
            trend = db.execute(
                select(models.SearchTrendHistory)
                .where(models.SearchTrendHistory.keyword_text.in_(texts))
                .order_by(models.SearchTrendHistory.observed_at.desc()).limit(1)
            ).scalar_one_or_none()
    if trend is None:
        # try title-token match on trend keywords
        trends = db.execute(select(models.SearchTrendHistory).order_by(models.SearchTrendHistory.observed_at.desc()).limit(200)).scalars().all()
        title_tokens = set(product.normalized_title.split())
        for t in trends:
            if set(t.keyword_text.lower().split()) & title_tokens:
                trend = t
                break

    best_match = db.execute(
        select(models.ProductMatch).where(
            models.ProductMatch.product_id == product.id,
            models.ProductMatch.status != "manual_rejected",
        ).order_by(models.ProductMatch.overall_confidence.desc()).limit(1)
    ).scalar_one_or_none()
    cn = db.get(models.SupplierListing, best_match.supplier_listing_id) if best_match else None

    calc = db.execute(
        select(models.LandedCostCalculation)
        .where(models.LandedCostCalculation.product_id == product.id)
        .order_by(models.LandedCostCalculation.id.desc()).limit(1)
    ).scalar_one_or_none()

    results: dict[str, tuple[float | None, str]] = {
        "nepal_demand": _factor_demand(listings),
        "trends_growth": _factor_trends(trend),
        "competition": _factor_competition(listings),
        "net_margin": _factor_margin(calc),
        "price_advantage": _factor_price_advantage(listings, calc),
        "size_weight": _factor_size_weight(cn),
        "seasonality": _factor_seasonality(trend),
    }

    data_factor_weights = {k: v for k, v in w.items() if k != "confidence"}
    available_w = sum(data_factor_weights[k] for k, (s, _) in results.items() if s is not None)
    total_w = sum(data_factor_weights.values()) or 1
    data_confidence = available_w / total_w
    if best_match is not None:
        data_confidence *= (0.5 + 0.5 * best_match.overall_confidence)
    data_confidence = round(data_confidence, 4)
    results["confidence"] = (round(data_confidence * 100, 2), f"Data confidence {data_confidence:.0%} based on availability and match evidence.")

    score = sum(w.get(k, 0) * (s if s is not None else 0.0) for k, (s, _) in results.items()) / 100.0
    score = round(score, 2)
    missing = [k for k, (s, _) in results.items() if s is None]

    factors = {k: {"score": s, "weight": w.get(k, 0), "available": s is not None} for k, (s, _) in results.items()}
    explanations = {k: note for k, (_, note) in results.items()}

    row = models.OpportunityScore(
        product_id=product.id, score=score, band=band_for(score), factors=factors,
        explanations=explanations, missing_inputs=missing, data_confidence=data_confidence,
        weights=w, calc_version=SCORING_VERSION, scan_id=scan_id,
    )
    if persist:
        db.add(row)
        product.demand_confidence = data_confidence
        product.needs_verification = bool(missing) or data_confidence < 0.7
        db.flush()
    return row
