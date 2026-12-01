"""Hand-verified landed cost math (acceptance criterion 11)."""
from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.finance.landed_cost import LandedCostInputs, calculate_landed_cost


def base_inputs(**kw):
    data = dict(
        unit_price=10, quantity=100, currency="CNY", fx_rate_to_npr=18,
        china_domestic_transport_npr=500, international_freight_npr=3000,
        insurance_pct=1, duty_pct=10, excise_pct=5, vat_pct=13,
        clearance_fee_npr=1000, nepal_local_transport_npr=800,
        packaging_per_unit_npr=5, selling_price_npr=600,
        marketplace_commission_pct=10, payment_fee_pct=2, return_allowance_pct=3,
        marketing_cost_per_unit_npr=20, delivery_cost_per_unit_npr=50,
        fixed_overhead_npr=5000, hs_code="8516.60", customs_verified=True,
        price_basis="verified",
    )
    data.update(kw)
    return data


def test_exact_hand_computed_values():
    result = calculate_landed_cost(base_inputs())
    n = result["normal"]
    # purchase = 10*100*18 = 18000
    assert n["purchase_total_npr"] == 18000.00
    # insurance = 1% * (18000+3000) = 210 ; CIF = 21210
    assert n["insurance_npr"] == 210.00
    assert n["cif_value_npr"] == 21210.00
    # duty = 10% * 21210 = 2121
    assert n["customs_duty_npr"] == 2121.00
    # excise = 5% * (21210+2121) = 1166.55
    assert n["excise_npr"] == 1166.55
    # vat = 13% * (21210+2121+1166.55) = 3184.6815 -> 3184.68
    assert n["vat_npr"] == 3184.68
    # landed = 18000 + (500+3000+210+2121+1166.55+3184.6815+1000+800) + 500 = 30482.2315
    assert n["total_landed_cost_npr"] == 30482.23
    assert n["per_unit_landed_cost_npr"] == 304.82
    # contribution = 600*0.85 - 20 - 50 - 304.822315 = 135.177685
    assert n["net_contribution_per_unit_npr"] == 135.18
    assert n["total_expected_net_profit_npr"] == 13517.77
    assert n["net_profit_margin_pct"] == 22.53
    # break-even price = (304.822315+70)/0.85 = 440.9674...
    assert n["break_even_selling_price_npr"] == 440.97
    # break-even qty = ceil(5000/135.177685) = 37
    assert n["break_even_quantity"] == 37


def test_scenario_ordering():
    result = calculate_landed_cost(base_inputs())
    s = result["scenarios"]
    assert s["conservative"]["total_expected_net_profit_npr"] < s["normal"]["total_expected_net_profit_npr"]
    assert s["normal"]["total_expected_net_profit_npr"] < s["optimistic"]["total_expected_net_profit_npr"]
    assert s["conservative"]["per_unit_landed_cost_npr"] > s["normal"]["per_unit_landed_cost_npr"]


def test_freight_by_weight_with_min_charge():
    r = calculate_landed_cost(base_inputs(international_freight_npr=None,
                                          freight_rate_per_kg_npr=100, chargeable_weight_kg=20,
                                          freight_min_charge_npr=2500))
    assert r["normal"]["international_freight_npr"] == 2500.0  # 100*20=2000 < min 2500
    r2 = calculate_landed_cost(base_inputs(international_freight_npr=None,
                                           freight_rate_per_kg_npr=100, chargeable_weight_kg=40,
                                           freight_min_charge_npr=2500))
    assert r2["normal"]["international_freight_npr"] == 4000.0


def test_missing_freight_is_flagged_not_invented():
    r = calculate_landed_cost(base_inputs(international_freight_npr=None))
    assert r["normal"]["international_freight_npr"] == 0.0
    assert any("freight unavailable" in w.lower() for w in r["normal"]["warnings"])


def test_unverified_price_and_customs_warnings():
    r = calculate_landed_cost(base_inputs(price_basis="indicative", customs_verified=False))
    warnings = " ".join(r["normal"]["warnings"]).lower()
    assert "indicative" in warnings
    assert "not marked verified" in warnings


def test_validation_rejects_bad_inputs():
    with pytest.raises(ValidationError):
        calculate_landed_cost(base_inputs(quantity=0))
    with pytest.raises(ValidationError):
        calculate_landed_cost(base_inputs(fx_rate_to_npr=0))
    with pytest.raises(ValidationError):
        calculate_landed_cost(base_inputs(marketplace_commission_pct=99, payment_fee_pct=5))
    with pytest.raises(ValidationError):
        calculate_landed_cost(base_inputs(international_freight_npr=None, freight_rate_per_kg_npr=10))


def test_negative_margin_is_reported_not_hidden():
    r = calculate_landed_cost(base_inputs(selling_price_npr=250))
    assert r["normal"]["net_contribution_per_unit_npr"] < 0
    assert r["normal"]["net_profit_margin_pct"] < 0


def test_version_recorded():
    r = calculate_landed_cost(base_inputs())
    assert r["version"] == "1.0.0"
    assert r["inputs"]["unit_price"] == 10
