"""Opportunity scoring: missing data handling, bands, explainability (criterion 12)."""
from __future__ import annotations

from app import models
from app.services.scoring import band_for, compute_opportunity


def _product(db, uniq, **kw):
    p = models.Product(canonical_title=f"Test Product {uniq}", normalized_title=f"test product {uniq}", **kw)
    db.add(p)
    db.commit()
    return p


def test_missing_data_never_positive(db, uniq):
    p = _product(db, uniq)
    s = compute_opportunity(db, p)
    assert s.score == 0.0
    assert s.data_confidence == 0.0
    assert set(s.missing_inputs) >= {"nepal_demand", "trends_growth", "competition", "net_margin"}
    assert s.band == "avoid"
    data_explanations = {k: v for k, v in s.explanations.items() if k != "confidence"}
    assert all("unavailable" in e.lower() or "no " in e.lower() for e in data_explanations.values())


def test_demand_signal_scoring(db, uniq):
    p = _product(db, uniq)
    db.add(models.MarketplaceListing(
        product_id=p.id, source_key="csv_import", listing_key=f"test:{uniq}:1",
        title=f"Test Product {uniq}", price_npr=1000, seller_name="Seller A",
        review_count=500, rating=4.5, source_name="synthetic_fixture", is_demo=True,
    ))
    db.commit()
    s = compute_opportunity(db, p)
    demand = s.factors["nepal_demand"]
    assert demand["available"] and demand["score"] > 50
    assert "not verified sales" in s.explanations["nepal_demand"].lower() or "not units sold" in s.explanations["nepal_demand"].lower() or "popularity" in s.explanations["nepal_demand"].lower()
    comp = s.factors["competition"]
    assert comp["available"] and comp["score"] == 90  # single seller
    assert s.data_confidence > 0
    assert s.score > 0


def test_competition_penalizes_many_sellers(db, uniq):
    p = _product(db, uniq)
    for i in range(15):
        db.add(models.MarketplaceListing(
            product_id=p.id, source_key="csv_import", listing_key=f"test:{uniq}:{i}",
            title=f"Test Product {uniq}", price_npr=1000 + i, seller_name=f"Seller {i}",
            review_count=10, source_name="synthetic_fixture", is_demo=True,
        ))
    db.commit()
    s = compute_opportunity(db, p)
    assert s.factors["competition"]["score"] == 15


def test_bands():
    assert band_for(85) == "high"
    assert band_for(80) == "high"
    assert band_for(70) == "worth_testing"
    assert band_for(65) == "worth_testing"
    assert band_for(55) == "watchlist"
    assert band_for(50) == "watchlist"
    assert band_for(49.9) == "avoid"


def test_weights_respected(db, uniq):
    p = _product(db, uniq)
    db.add(models.MarketplaceListing(
        product_id=p.id, source_key="csv_import", listing_key=f"test:{uniq}:w",
        title=f"Test Product {uniq}", price_npr=500, seller_name="Solo",
        review_count=1000, source_name="synthetic_fixture", is_demo=True,
    ))
    db.commit()
    weights = {"nepal_demand": 100, "trends_growth": 0, "competition": 0, "net_margin": 0,
               "price_advantage": 0, "size_weight": 0, "seasonality": 0, "confidence": 0}
    s = compute_opportunity(db, p, weights=weights)
    assert s.score == s.factors["nepal_demand"]["score"]
