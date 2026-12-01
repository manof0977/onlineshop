from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app import models
from app.api.serializers import iso
from app.core.security import get_current_user, require_role
from app.db import get_db
from app.finance.landed_cost import LandedCostInputs, calculate_landed_cost
from app.finance.reference_data import customs_for_hs, latest_fx_rate, latest_shipping_rate
from app.services.audit import audit

router = APIRouter(prefix="/api/calculations", tags=["calculations"])


@router.post("/landed-cost")
def create_calculation(payload: dict, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    """Deterministic landed-cost calculation. Optional product_id/supplier_listing_id
    persist the result; `defaults` endpoint helps prefill from stored reference data."""
    product_id = payload.pop("product_id", None)
    supplier_listing_id = payload.pop("supplier_listing_id", None)
    quote_id = payload.pop("quote_id", None)
    label = payload.pop("label", "Manual calculation")
    try:
        inputs = LandedCostInputs(**payload)
    except ValidationError as e:
        raise HTTPException(422, e.errors())
    result = calculate_landed_cost(inputs)
    calc = models.LandedCostCalculation(
        product_id=product_id, supplier_listing_id=supplier_listing_id, quote_id=quote_id,
        label=label, inputs=result["inputs"], outputs=result["normal"],
        scenarios=result["scenarios"], version=result["version"], created_by=user.id,
    )
    db.add(calc)
    db.commit()
    audit(db, user.id, "calculation.created", entity="calculation", entity_id=calc.id)
    return {"id": calc.id, **result}


@router.get("/defaults")
def calculation_defaults(currency: str = "CNY", hs_code: str | None = None,
                         user=Depends(get_current_user), db: Session = Depends(get_db)):
    return {
        "fx": latest_fx_rate(db, currency),
        "customs": customs_for_hs(db, hs_code),
        "shipping": latest_shipping_rate(db),
        "note": "Null fields mean the reference data is unavailable — add sourced rates in Settings. Nothing is auto-invented.",
    }


@router.get("/{calculation_id}")
def get_calculation(calculation_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    c = db.get(models.LandedCostCalculation, calculation_id)
    if c is None:
        raise HTTPException(404, "Calculation not found")
    return {"id": c.id, "product_id": c.product_id, "supplier_listing_id": c.supplier_listing_id,
            "quote_id": c.quote_id, "label": c.label, "inputs": c.inputs, "outputs": c.outputs,
            "scenarios": c.scenarios, "version": c.version, "created_at": iso(c.created_at)}
