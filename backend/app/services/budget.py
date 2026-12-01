"""Inventory budget planner for NPR 100k–200k test baskets."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models


def evaluate_basket(db: Session, basket: models.InventoryBasket) -> dict:
    items = db.execute(select(models.InventoryBasketItem).where(models.InventoryBasketItem.basket_id == basket.id)).scalars().all()
    rows = []
    total_normal = 0.0
    total_conservative = 0.0
    total_revenue = 0.0
    total_contribution = 0.0
    warnings: list[str] = []

    for item in items:
        p = db.get(models.Product, item.product_id)
        calc = None
        if item.unit_landed_npr is not None:
            unit_normal = float(item.unit_landed_npr)
            unit_cons = unit_normal * 1.10
        else:
            calc = db.execute(
                select(models.LandedCostCalculation).where(models.LandedCostCalculation.product_id == item.product_id)
                .order_by(models.LandedCostCalculation.id.desc()).limit(1)
            ).scalar_one_or_none()
            if calc is None:
                rows.append({"item_id": item.id, "product_id": item.product_id,
                             "product": p.canonical_title if p else "?", "status": "unavailable",
                             "reason": "No landed cost estimate — run research or use the calculator first."})
                warnings.append(f"{p.canonical_title if p else item.product_id}: landed cost unavailable")
                continue
            normal = (calc.scenarios or {}).get("normal", {})
            cons = (calc.scenarios or {}).get("conservative", {})
            unit_normal = normal.get("per_unit_landed_cost_npr") or 0
            unit_cons = cons.get("per_unit_landed_cost_npr") or unit_normal * 1.1

        qty = item.test_quantity
        cn = db.get(models.SupplierListing, item.supplier_listing_id) if item.supplier_listing_id else None
        if cn is None and calc and calc.supplier_listing_id:
            cn = db.get(models.SupplierListing, calc.supplier_listing_id)
        moq = cn.moq if cn else None
        if moq and qty < moq:
            warnings.append(f"{p.canonical_title if p else item.product_id}: test quantity {qty} below MOQ {moq} — raised to MOQ")
            qty = moq

        capital_normal = unit_normal * qty
        capital_cons = unit_cons * qty
        selling = None
        contribution = None
        if calc:
            normal = (calc.scenarios or {}).get("normal", {})
            selling = normal.get("selling_price_npr")
            contribution = normal.get("net_contribution_per_unit_npr")
        revenue = selling * qty if selling else None
        net = contribution * qty if contribution is not None else None

        total_normal += capital_normal
        total_conservative += capital_cons
        if revenue:
            total_revenue += revenue
        if net is not None:
            total_contribution += net

        risk = "low"
        if moq and moq >= 500:
            risk = "high"
        elif capital_normal > float(basket.budget_npr) * 0.5:
            risk = "high"
        elif capital_normal > float(basket.budget_npr) * 0.3:
            risk = "medium"

        rows.append({
            "item_id": item.id, "product_id": item.product_id,
            "product": p.canonical_title if p else "?", "status": "ok",
            "test_quantity": qty, "moq": moq,
            "unit_landed_normal_npr": round(unit_normal, 2),
            "unit_landed_conservative_npr": round(unit_cons, 2),
            "capital_normal_npr": round(capital_normal, 2),
            "capital_conservative_npr": round(capital_cons, 2),
            "potential_revenue_npr": round(revenue, 2) if revenue else None,
            "potential_net_contribution_npr": round(net, 2) if net is not None else None,
            "inventory_risk": risk,
        })

    budget = float(basket.budget_npr)
    ok_rows = [r for r in rows if r["status"] == "ok"]
    if ok_rows:
        biggest = max(r["capital_normal_npr"] for r in ok_rows)
        if budget > 0 and biggest / budget > 0.6:
            warnings.append("Concentration risk: one product uses >60% of the budget. Diversify the test basket.")
    if len(ok_rows) == 1:
        warnings.append("Single-product basket: consider testing 2–4 products to spread risk.")

    return {
        "basket_id": basket.id, "name": basket.name, "budget_npr": budget,
        "items": rows,
        "totals": {
            "required_capital_normal_npr": round(total_normal, 2),
            "required_capital_conservative_npr": round(total_conservative, 2),
            "potential_revenue_npr": round(total_revenue, 2) if total_revenue else None,
            "potential_net_contribution_npr": round(total_contribution, 2) if total_contribution else None,
            "remaining_budget_normal_npr": round(budget - total_normal, 2),
            "remaining_budget_conservative_npr": round(budget - total_conservative, 2),
        },
        "exceeds_budget_normal": total_normal > budget,
        "exceeds_budget_conservative": total_conservative > budget,
        "warnings": warnings,
    }
