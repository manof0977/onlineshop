"""Matching confidence + conservative dedup (criteria 7, 9)."""
from __future__ import annotations

from app import models
from app.services.matching import (classify, compute_phash, image_similarity, match_product_to_listing,
                                   spec_comparison, text_similarity)
from app.services.normalize import canonical_listing_key, find_or_create_product, normalize_title


def test_text_similarity_identical_vs_unrelated():
    assert text_similarity("Stainless Steel Electric Kettle 1.8L", "Electric Kettle Stainless Steel 1.8 L") > 0.7
    assert text_similarity("Electric Kettle 1.8L", "Baby Stroller Foldable") < 0.3


def test_spec_capacity_match_and_mismatch():
    cn = models.SupplierListing(title="Electric Kettle 1800ml", supplier_id=1, listing_key="x", material="stainless steel")
    score, diffs, missing = spec_comparison({"material": "stainless steel"}, "Electric Kettle 1.8L", cn)
    assert score is not None and score >= 0.9
    cn2 = models.SupplierListing(title="Electric Kettle 500ml", supplier_id=1, listing_key="y")
    score2, diffs2, _ = spec_comparison({}, "Electric Kettle 1.8L", cn2)
    assert score2 is not None and score2 < 0.5
    assert any("capacity" in d for d in diffs2)


def test_classification_thresholds():
    assert classify(0.85) == "strong"
    assert classify(0.65) == "possible"
    assert classify(0.45) == "weak"
    assert classify(0.2) == "not_match"


def test_image_similarity_requires_actual_hashes():
    assert image_similarity(None, "abc") is None
    assert image_similarity("0000000000000000", "0000000000000000") == 1.0
    assert image_similarity("0000000000000000", "ffffffffffffffff") == 0.0


def test_phash_deterministic():
    # 1x1 white pixel PNG (synthetic)
    import base64
    png = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )
    h = compute_phash(png)
    assert h is not None and len(h) == 16


def test_listing_key_strips_tracking_params():
    a = canonical_listing_key("https://shop.np/p/123?utm_source=fb&spm=xyz", "T", "S")
    b = canonical_listing_key("https://shop.np/p/123?utm_campaign=abc", "T", "S")
    assert a == b


def test_no_merge_on_similar_names_only(db, uniq):
    l1 = models.MarketplaceListing(source_key="csv_import", listing_key=f"m:{uniq}:1",
                                   title=f"Yoga Mat {uniq} 6mm TPE", source_name="synthetic_fixture", is_demo=True)
    l2 = models.MarketplaceListing(source_key="csv_import", listing_key=f"m:{uniq}:2",
                                   title=f"Yoga Mat {uniq} 8mm TPE", source_name="synthetic_fixture", is_demo=True)
    db.add_all([l1, l2])
    db.flush()
    p1 = find_or_create_product(db, l1)
    p2 = find_or_create_product(db, l2)
    assert p1.id != p2.id  # 6mm vs 8mm must NOT auto-merge


def test_merge_on_identical_identity(db, uniq):
    l1 = models.MarketplaceListing(source_key="csv_import", listing_key=f"i:{uniq}:1",
                                   title=f"[Hot Sale] Blender {uniq} 1.5L", brand="Acme",
                                   source_name="synthetic_fixture", is_demo=True)
    l2 = models.MarketplaceListing(source_key="gyapu", listing_key=f"i:{uniq}:2",
                                   title=f"Blender {uniq} 1.5L (New Arrival)", brand="acme",
                                   source_name="synthetic_fixture", is_demo=True)
    db.add_all([l1, l2])
    db.flush()
    p1 = find_or_create_product(db, l1)
    p2 = find_or_create_product(db, l2)
    assert p1.id == p2.id
    assert p1.attributes["merge_confidence"] == 1.0


def test_match_produces_confidence_and_missing_evidence(db, uniq):
    p = models.Product(canonical_title=f"Wireless Earbuds {uniq} TWS", normalized_title=f"wireless earbuds {uniq} tws")
    db.add(p)
    sup = models.Supplier(name=f"Synthetic Supplier {uniq}", source_key="csv_import", is_demo=True)
    db.add(sup)
    db.flush()
    cn = models.SupplierListing(supplier_id=sup.id, source_key="csv_import", listing_key=f"s:{uniq}",
                                title=f"TWS Wireless Earbuds {uniq}", is_demo=True,
                                source_name="synthetic_fixture")
    db.add(cn)
    db.flush()
    m = match_product_to_listing(db, p, cn)
    assert 0 < m.overall_confidence <= 1
    assert m.classification in ("strong", "possible", "weak")
    assert m.image_match_score is None  # no images collected -> unavailable, not guessed
    assert any("image" in s.lower() for s in m.missing_specs)
