"""Deterministic landed-cost & profit engine (Decimal math, versioned, auditable).

AI never computes these totals. All rates (FX, duty, VAT, freight) must be
supplied by the caller from stored, sourced reference data or user input —
nothing is hardcoded as a "universal" rate.

Formula (documented for auditability):
  purchase_total_npr = unit_price * quantity * fx_rate
  freight_total      = explicit total OR rate_per_kg * chargeable_weight_kg (min charge applied)
  insurance          = flat OR pct * (purchase_total + freight_total)
  CIF                = purchase_total + freight_total + insurance
  duty               = CIF * duty_pct
  excise             = (CIF + duty) * excise_pct
  ad_valorem_levies  = CIF * other_levies_pct
  vat                = (CIF + duty + excise + ad_valorem_levies) * vat_pct
  landed_total       = purchase + china_domestic + freight + insurance + duty + excise
                       + vat + levies + clearance + local_transport + packaging + other
  net_contribution   = selling*(1 - commission - payment - return_allowance)
                       - marketing - delivery - per_unit_landed
"""
from __future__ import annotations

import math
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from pydantic import BaseModel, Field, model_validator

CALC_VERSION = "1.0.0"
D = lambda x: Decimal(str(x))  # noqa: E731
CENT = Decimal("0.01")


def q2(x: Decimal) -> float:
    return float(x.quantize(CENT, rounding=ROUND_HALF_UP))


class ScenarioAdjustment(BaseModel):
    selling_multiplier: float = 1.0
    cost_multiplier: float = 1.0
    fx_multiplier: float = 1.0


class LandedCostInputs(BaseModel):
    # Purchase
    unit_price: float = Field(gt=0, description="Supplier unit price in `currency`")
    quantity: int = Field(ge=1)
    currency: str = Field(min_length=3, max_length=8, default="CNY")
    fx_rate_to_npr: float = Field(gt=0, description="1 unit of `currency` = fx_rate NPR (sourced, dated)")
    price_basis: str = Field(default="indicative", description="indicative | verified | negotiated")
    # Logistics (NPR)
    china_domestic_transport_npr: float = Field(default=0, ge=0)
    international_freight_npr: float | None = Field(default=None, ge=0)
    freight_rate_per_kg_npr: float | None = Field(default=None, ge=0)
    chargeable_weight_kg: float | None = Field(default=None, ge=0)
    freight_min_charge_npr: float = Field(default=0, ge=0)
    insurance_pct: float = Field(default=0, ge=0, le=100)
    insurance_flat_npr: float = Field(default=0, ge=0)
    # Customs (percentages from verified HS classification)
    hs_code: str | None = None
    duty_pct: float = Field(default=0, ge=0, le=200)
    vat_pct: float = Field(default=0, ge=0, le=100)
    excise_pct: float = Field(default=0, ge=0, le=200)
    other_levies_pct: float = Field(default=0, ge=0, le=100)
    other_levies_flat_npr: float = Field(default=0, ge=0)
    customs_verified: bool = Field(default=False)
    # Handling (NPR)
    clearance_fee_npr: float = Field(default=0, ge=0)
    nepal_local_transport_npr: float = Field(default=0, ge=0)
    packaging_per_unit_npr: float = Field(default=0, ge=0)
    other_costs_npr: float = Field(default=0, ge=0)
    # Selling side (NPR, per unit unless pct)
    selling_price_npr: float = Field(default=0, ge=0)
    marketplace_commission_pct: float = Field(default=0, ge=0, le=100)
    payment_fee_pct: float = Field(default=0, ge=0, le=100)
    marketing_cost_per_unit_npr: float = Field(default=0, ge=0)
    delivery_cost_per_unit_npr: float = Field(default=0, ge=0)
    return_allowance_pct: float = Field(default=0, ge=0, le=100)
    fixed_overhead_npr: float = Field(default=0, ge=0, description="For break-even quantity")
    scenario_adjustments: dict[str, ScenarioAdjustment] = Field(default_factory=lambda: {
        "conservative": ScenarioAdjustment(selling_multiplier=0.90, cost_multiplier=1.10, fx_multiplier=1.03),
        "normal": ScenarioAdjustment(),
        "optimistic": ScenarioAdjustment(selling_multiplier=1.05, cost_multiplier=0.97, fx_multiplier=1.00),
    })

    @model_validator(mode="after")
    def _validate(self):
        if self.marketplace_commission_pct + self.payment_fee_pct + self.return_allowance_pct >= 100:
            raise ValueError("commission + payment fee + return allowance must be < 100%")
        if self.international_freight_npr is None and self.freight_rate_per_kg_npr is None:
            # Freight unknown is allowed but flagged; never silently assumed free.
            pass
        if self.freight_rate_per_kg_npr is not None and not self.chargeable_weight_kg:
            raise ValueError("chargeable_weight_kg required when freight_rate_per_kg_npr is set")
        return self


def _compute_once(inp: LandedCostInputs, adj: ScenarioAdjustment) -> dict[str, Any]:
    warnings: list[str] = []
    fx = D(inp.fx_rate_to_npr) * D(adj.fx_multiplier)
    cost_m = D(adj.cost_multiplier)
    qty = D(inp.quantity)

    purchase = D(inp.unit_price) * qty * fx
    domestic = D(inp.china_domestic_transport_npr) * cost_m

    if inp.international_freight_npr is not None:
        freight = D(inp.international_freight_npr) * cost_m
    elif inp.freight_rate_per_kg_npr is not None:
        freight = D(inp.freight_rate_per_kg_npr) * D(inp.chargeable_weight_kg) * cost_m
        if freight < D(inp.freight_min_charge_npr):
            freight = D(inp.freight_min_charge_npr)
    else:
        freight = D(0)
        warnings.append("International freight unavailable — treated as 0 in this estimate; update before deciding.")

    insurance = D(inp.insurance_flat_npr) * cost_m
    if inp.insurance_pct > 0:
        insurance += (purchase + freight) * D(inp.insurance_pct) / D(100)

    cif = purchase + freight + insurance
    duty = cif * D(inp.duty_pct) / D(100)
    excise = (cif + duty) * D(inp.excise_pct) / D(100)
    levies_pct_amt = cif * D(inp.other_levies_pct) / D(100)
    vat = (cif + duty + excise + levies_pct_amt) * D(inp.vat_pct) / D(100)
    levies_flat = D(inp.other_levies_flat_npr) * cost_m

    clearance = D(inp.clearance_fee_npr) * cost_m
    local = D(inp.nepal_local_transport_npr) * cost_m
    packaging = D(inp.packaging_per_unit_npr) * qty * cost_m
    other = D(inp.other_costs_npr) * cost_m

    import_total = domestic + freight + insurance + duty + excise + vat + levies_pct_amt + levies_flat + clearance + local
    landed_total = purchase + import_total + packaging + other
    per_unit = landed_total / qty

    selling = D(inp.selling_price_npr) * D(adj.selling_multiplier)
    fee_pct = (D(inp.marketplace_commission_pct) + D(inp.payment_fee_pct) + D(inp.return_allowance_pct)) / D(100)
    commission = selling * D(inp.marketplace_commission_pct) / D(100)
    payment = selling * D(inp.payment_fee_pct) / D(100)
    returns = selling * D(inp.return_allowance_pct) / D(100)
    marketing = D(inp.marketing_cost_per_unit_npr)
    delivery = D(inp.delivery_cost_per_unit_npr)

    contribution = selling * (D(1) - fee_pct) - marketing - delivery - per_unit
    margin = (contribution / selling * D(100)) if selling > 0 else None
    total_profit = contribution * qty
    denom = D(1) - fee_pct
    break_even_price = (per_unit + marketing + delivery) / denom if denom > 0 else None
    if inp.fixed_overhead_npr > 0 and contribution > 0:
        break_even_qty: int | None = math.ceil(float(D(inp.fixed_overhead_npr) / contribution))
    else:
        break_even_qty = None

    if not inp.customs_verified and (inp.duty_pct or inp.vat_pct or inp.excise_pct):
        warnings.append("Customs rates are not marked verified — confirm HS classification with Nepal Customs.")
    if inp.hs_code is None and (inp.duty_pct or inp.vat_pct):
        warnings.append("No HS code recorded for this calculation.")
    if inp.price_basis != "verified":
        warnings.append(f"Purchase price basis is '{inp.price_basis}', not a verified supplier quotation.")
    if selling <= 0:
        warnings.append("No selling price set — profit outputs are cost-side only.")

    return {
        "purchase_total_npr": q2(purchase),
        "china_domestic_transport_npr": q2(domestic),
        "international_freight_npr": q2(freight),
        "insurance_npr": q2(insurance),
        "cif_value_npr": q2(cif),
        "customs_duty_npr": q2(duty),
        "excise_npr": q2(excise),
        "vat_npr": q2(vat),
        "other_levies_npr": q2(levies_pct_amt + levies_flat),
        "clearance_fee_npr": q2(clearance),
        "nepal_local_transport_npr": q2(local),
        "packaging_npr": q2(packaging),
        "other_costs_npr": q2(other),
        "total_import_cost_npr": q2(import_total),
        "total_landed_cost_npr": q2(landed_total),
        "per_unit_landed_cost_npr": q2(per_unit),
        "selling_price_npr": q2(selling),
        "marketplace_commission_npr": q2(commission),
        "payment_fees_npr": q2(payment),
        "return_allowance_npr": q2(returns),
        "marketing_cost_npr": q2(marketing),
        "delivery_cost_npr": q2(delivery),
        "net_contribution_per_unit_npr": q2(contribution),
        "total_expected_net_profit_npr": q2(total_profit),
        "net_profit_margin_pct": q2(margin) if margin is not None else None,
        "break_even_selling_price_npr": q2(break_even_price) if break_even_price is not None else None,
        "break_even_quantity": break_even_qty,
        "warnings": warnings,
    }


def calculate_landed_cost(inputs: LandedCostInputs | dict) -> dict[str, Any]:
    inp = inputs if isinstance(inputs, LandedCostInputs) else LandedCostInputs(**inputs)
    scenarios = {
        name: _compute_once(inp, adj) for name, adj in inp.scenario_adjustments.items()
    }
    return {
        "version": CALC_VERSION,
        "inputs": inp.model_dump(mode="json"),
        "normal": scenarios.get("normal", next(iter(scenarios.values()))),
        "scenarios": scenarios,
    }
