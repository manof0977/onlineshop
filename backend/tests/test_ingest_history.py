"""Idempotent ingestion + history preservation (criteria 7, 8)."""
from __future__ import annotations

from sqlalchemy import select

from app import models
from app.services.ingest import ingest_marketplace_listing


def test_duplicate_listing_upsert_and_price_history(db, uniq):
    url = f"https://example.com/product/{uniq}"
    l1, created1 = ingest_marketplace_listing(db, source_key="csv_import", title=f"Kettle {uniq}",
                                              url=url, price_npr=2000, seller_name="Shop",
                                              source_name="synthetic_fixture", is_demo=True)
    db.commit()
    assert created1
    l2, created2 = ingest_marketplace_listing(db, source_key="csv_import", title=f"Kettle {uniq}",
                                              url=url + "?utm_source=x", price_npr=1800, seller_name="Shop",
                                              source_name="synthetic_fixture", is_demo=True)
    db.commit()
    assert not created2 and l1.id == l2.id
    assert float(l2.price_npr) == 1800
    history = db.execute(select(models.ListingPriceHistory).where(models.ListingPriceHistory.listing_id == l1.id)
                         .order_by(models.ListingPriceHistory.id)).scalars().all()
    assert len(history) == 2
    assert float(history[0].price_npr) == 2000  # old price preserved
    assert float(history[1].price_npr) == 1800


def test_review_history_appended(db, uniq):
    url = f"https://example.com/r/{uniq}"
    l, _ = ingest_marketplace_listing(db, source_key="csv_import", title=f"Fan {uniq}", url=url,
                                      price_npr=1500, rating=4.2, review_count=10,
                                      source_name="synthetic_fixture", is_demo=True)
    db.commit()
    ingest_marketplace_listing(db, source_key="csv_import", title=f"Fan {uniq}", url=url,
                               price_npr=1500, rating=4.3, review_count=25,
                               source_name="synthetic_fixture", is_demo=True)
    db.commit()
    reviews = db.execute(select(models.ListingReviewHistory).where(models.ListingReviewHistory.listing_id == l.id)).scalars().all()
    assert len(reviews) == 2
    assert {r.review_count for r in reviews} == {10, 25}


def test_discount_derived(db, uniq):
    l, _ = ingest_marketplace_listing(db, source_key="csv_import", title=f"Lamp {uniq}",
                                      url=f"https://example.com/l/{uniq}", price_npr=800, original_price_npr=1000,
                                      source_name="synthetic_fixture", is_demo=True)
    db.commit()
    assert l.discount_pct == 20.0
