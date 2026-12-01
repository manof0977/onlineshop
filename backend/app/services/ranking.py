"""Explainable supplier ranking. Never invents reliability or transaction data."""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models

WEIGHTS = {
    "match_confidence": 30, "price_competitiveness": 20, "moq_suitability": 15,
    "spec_completeness": 10, "verification_evidence": 10, "lead_time": 5,
    "shipping_info": 5, "data_freshness": 5,
}


def _freshness_score(collected_at: datetime | None) -> float | None:
    if collected_at is None:
        return None
    now = datetime.now(timezone.utc)
    if collected_at.tzinfo is None:
        collected_at = collected_at.replace(tzinfo=timezone.utc)
    days = (now - collected_at).days
    if days <= 7:
        return 1.0
    if days <= 30:
        return 0.8
    if days <= 90:
        return 0.5
    return 0.2


def rank_suppliers_for_product(db: Session, product: models.Product, budget_npr: float = 150000, fx_cny_npr: float | None = None) -> list[models.ProductMatch]:
    matches = db.execute(
        select(models.ProductMatch).where(
            models.ProductMatch.product_id == product.id,
            models.ProductMatch.status != "manual_rejected",
            models.ProductMatch.classification != "not_match",
        )
    ).scalars().all()
    if not matches:
        return []

    listings = {m.supplier_listing_id: db.get(models.SupplierListing, m.supplier_listing_id) for m in matches}
    prices = [float(l.indicative_price) for l in listings.values() if l is not None and l.indicative_price is not None]
    min_price = min(prices) if prices else None

    explanations = []
    for m in matches:
        cn = listings.get(m.supplier_listing_id)
        if cn is None:
            continue
        supplier = db.get(models.Supplier, cn.supplier_id)
        factors: dict[str, float | None] = {}
        notes: dict[str, str] = {}

        factors["match_confidence"] = m.overall_confidence
        notes["match_confidence"] = f"Product match {m.classification} ({m.overall_confidence:.2f})"

        if cn.indicative_price is not None and min_price:
            factors["price_competitiveness"] = round(min_price / float(cn.indicative_price), 4)
            notes["price_competitiveness"] = f"Indicative price {cn.currency} {float(cn.indicative_price):g} vs cheapest {min_price:g}"
        else:
            factors["price_competitiveness"] = None
            notes["price_competitiveness"] = "Price unavailable"

        if cn.moq:
            # Suitable when a test order fits comfortably in the budget.
            if fx_cny_npr and cn.indicative_price is not None:
                test_cost = cn.moq * float(cn.indicative_price) * fx_cny_npr
                ratio = test_cost / max(budget_npr, 1)
                factors["moq_suitability"] = 1.0 if ratio <= 0.25 else (0.6 if ratio <= 0.5 else (0.3 if ratio <= 1 else 0.05))
                notes["moq_suitability"] = f"MOQ {cn.moq} ≈ NPR {test_cost:,.0f} ({ratio:.0%} of budget)"
            else:
                factors["moq_suitability"] = 0.5 if cn.moq <= 100 else 0.25
                notes["moq_suitability"] = f"MOQ {cn.moq}; FX unavailable so budget fit not computed"
        else:
            factors["moq_suitability"] = None
            notes["moq_suitability"] = "MOQ unavailable"

        spec_fields = [cn.material, cn.dimensions, cn.weight_kg, cn.packaging, cn.specs]
        filled = sum(1 for f in spec_fields if f)
        factors["spec_completeness"] = round(filled / len(spec_fields), 4)
        notes["spec_completeness"] = f"{filled}/{len(spec_fields)} specification fields present"

        evidence = supplier.verification_evidence if supplier else {}
        if evidence:
            factors["verification_evidence"] = min(1.0, 0.4 + 0.2 * len(evidence))
            notes["verification_evidence"] = "Platform indicators: " + ", ".join(list(evidence)[:4])
        else:
            factors["verification_evidence"] = None
            notes["verification_evidence"] = "No verification evidence available — treat as unverified"

        if supplier and supplier.lead_time_days is not None:
            lt = supplier.lead_time_days
            factors["lead_time"] = 1.0 if lt <= 7 else (0.7 if lt <= 15 else (0.4 if lt <= 30 else 0.2))
            notes["lead_time"] = f"Lead time {lt} days"
        else:
            factors["lead_time"] = None
            notes["lead_time"] = "Lead time unavailable"

        if supplier and supplier.shipping_info:
            factors["shipping_info"] = 1.0
            notes["shipping_info"] = "Shipping information present"
        else:
            factors["shipping_info"] = None
            notes["shipping_info"] = "Shipping information unavailable"

        factors["data_freshness"] = _freshness_score(cn.collected_at)
        notes["data_freshness"] = "Collected " + (cn.collected_at.isoformat() if cn.collected_at else "unknown")

        score = sum(WEIGHTS[k] * (v if v is not None else 0.0) for k, v in factors.items())
        missing = [k for k, v in factors.items() if v is None]
        explanations.append((m, round(score, 2), {"factors": factors, "weights": WEIGHTS, "notes": notes,
                                                  "missing": missing, "score": round(score, 2),
                                                  "quote_status": "see supplier_quotes; listing price is indicative"}))

    explanations.sort(key=lambda t: t[1], reverse=True)
    for rank, (m, score, expl) in enumerate(explanations, start=1):
        m.supplier_rank = rank
        m.rank_explanation = expl
    db.flush()
    return [m for m, _, _ in explanations]
