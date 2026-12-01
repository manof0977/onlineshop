"""Listing ingestion: idempotent upsert + append-only history preservation."""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models
from app.services.normalize import canonical_listing_key, infer_category_id


def _num(v):
    if v is None or v == "":
        return None
    try:
        return float(str(v).replace(",", "").replace("Rs.", "").replace("Rs", "").replace("NPR", "").strip())
    except ValueError:
        return None


def _int(v):
    n = _num(v)
    return int(n) if n is not None else None


def ingest_marketplace_listing(
    db: Session,
    *,
    source_key: str,
    title: str,
    url: str | None = None,
    image_url: str | None = None,
    price_npr=None,
    original_price_npr=None,
    discount_pct=None,
    seller_name: str | None = None,
    brand: str | None = None,
    category_text: str | None = None,
    rating=None,
    review_count=None,
    availability: str | None = None,
    search_keyword: str | None = None,
    search_position=None,
    specs: dict | None = None,
    raw: dict | None = None,
    collected_at: datetime | None = None,
    confidence: float = 0.6,
    verification_status: str = "observed",
    data_kind: str = "observed",
    source_name: str | None = None,
    is_demo: bool = False,
    scan_id: int | None = None,
    category_id: int | None = None,
) -> tuple[models.MarketplaceListing, bool]:
    """Upsert a listing. Returns (listing, created). History is appended on change."""
    title = (title or "").strip()
    if not title:
        raise ValueError("Listing title is required")
    key = canonical_listing_key(url, title, seller_name)
    price = _num(price_npr)
    orig = _num(original_price_npr)
    rat = _num(rating)
    rev = _int(review_count)
    pos = _int(search_position)
    disc = _num(discount_pct)
    if disc is None and price is not None and orig is not None and orig > 0:
        disc = round((orig - price) / orig * 100, 2)
    now = collected_at or datetime.now(timezone.utc)

    listing = db.execute(
        select(models.MarketplaceListing).where(
            models.MarketplaceListing.source_key == source_key,
            models.MarketplaceListing.listing_key == key,
        )
    ).scalar_one_or_none()

    created = listing is None
    if created:
        listing = models.MarketplaceListing(
            source_key=source_key, listing_key=key, title=title,
            source_name=source_name or source_key, source_url=url, collected_at=now,
            confidence=confidence, verification_status=verification_status,
            data_kind=data_kind, is_demo=is_demo,
        )
        db.add(listing)
        db.flush()
    else:
        # Detect changes BEFORE updating current state.
        if (listing.price_npr is None and price is not None) or (
            price is not None and listing.price_npr is not None and float(listing.price_npr) != price
        ) or listing.availability != (availability or listing.availability) or (
            pos is not None and listing.search_position != pos
        ) or (seller_name and listing.seller_name != seller_name):
            db.add(models.ListingPriceHistory(
                listing_id=listing.id, price_npr=price if price is not None else listing.price_npr,
                original_price_npr=orig if orig is not None else listing.original_price_npr,
                availability=availability or listing.availability,
                search_position=pos if pos is not None else listing.search_position,
                seller_name=seller_name or listing.seller_name,
                scan_id=scan_id, observed_at=now,
            ))
        if (rat is not None and listing.rating != rat) or (rev is not None and listing.review_count != rev):
            db.add(models.ListingReviewHistory(
                listing_id=listing.id,
                rating=rat if rat is not None else listing.rating,
                review_count=rev if rev is not None else listing.review_count,
                observed_at=now,
            ))
        listing.collected_at = now
        listing.confidence = max(listing.confidence, confidence)
        listing.verification_status = verification_status
        listing.data_kind = data_kind

    listing.title = title
    listing.source_url = url or listing.source_url
    listing.image_url = image_url or listing.image_url
    if price is not None:
        listing.price_npr = price
    if orig is not None:
        listing.original_price_npr = orig
    if disc is not None:
        listing.discount_pct = disc
    listing.seller_name = seller_name or listing.seller_name
    listing.brand = brand or listing.brand
    listing.category_text = category_text or listing.category_text
    if rat is not None:
        listing.rating = rat
    if rev is not None:
        listing.review_count = rev
    listing.availability = availability or listing.availability
    listing.search_keyword = search_keyword or listing.search_keyword
    if pos is not None:
        listing.search_position = pos
    if specs:
        merged = dict(listing.specs or {})
        merged.update(specs)
        listing.specs = merged
    if raw:
        listing.raw = raw

    if created:
        db.add(models.ListingPriceHistory(
            listing_id=listing.id, price_npr=price, original_price_npr=orig,
            availability=availability, search_position=pos, seller_name=seller_name,
            scan_id=scan_id, observed_at=now,
        ))
        if rat is not None or rev is not None:
            db.add(models.ListingReviewHistory(listing_id=listing.id, rating=rat, review_count=rev, observed_at=now))

    if listing.product_id is None:
        from app.services.normalize import find_or_create_product
        cat_id = category_id or infer_category_id(db, f"{title} {category_text or ''}")
        product = find_or_create_product(db, listing, category_id=cat_id)
        listing.product_id = product.id
    db.flush()
    return listing, created


def ingest_supplier_listing(
    db: Session,
    *,
    supplier_name: str,
    title: str,
    source_key: str = "manual",
    url: str | None = None,
    image_url: str | None = None,
    indicative_price=None,
    currency: str = "CNY",
    moq=None,
    price_tiers: list | None = None,
    variants: list | None = None,
    specs: dict | None = None,
    material: str | None = None,
    dimensions: str | None = None,
    weight_kg=None,
    packaging: str | None = None,
    location: str | None = None,
    supplier_source_url: str | None = None,
    verification_evidence: dict | None = None,
    lead_time_days=None,
    shipping_info: str | None = None,
    collected_at: datetime | None = None,
    confidence: float = 0.5,
    data_kind: str = "indicative",
    verification_status: str = "indicative",
    source_name: str | None = None,
    is_demo: bool = False,
    raw: dict | None = None,
) -> tuple[models.SupplierListing, bool]:
    title = (title or "").strip()
    supplier_name = (supplier_name or "").strip()
    if not title or not supplier_name:
        raise ValueError("Supplier name and product title are required")
    now = collected_at or datetime.now(timezone.utc)
    key = canonical_listing_key(url, title, supplier_name)

    supplier = db.execute(
        select(models.Supplier).where(models.Supplier.name == supplier_name, models.Supplier.source_key == source_key)
    ).scalar_one_or_none()
    if supplier is None:
        supplier = models.Supplier(
            name=supplier_name, source_key=source_key, source_url=supplier_source_url,
            source_name=source_name or source_key, location=location, collected_at=now,
            confidence=confidence, data_kind=data_kind, verification_status="unverified",
            verification_evidence=verification_evidence or {}, lead_time_days=_int(lead_time_days),
            shipping_info=shipping_info, is_demo=is_demo,
        )
        db.add(supplier)
        db.flush()
    else:
        supplier.location = location or supplier.location
        supplier.collected_at = now
        if verification_evidence:
            supplier.verification_evidence = verification_evidence
        supplier.lead_time_days = _int(lead_time_days) or supplier.lead_time_days
        supplier.shipping_info = shipping_info or supplier.shipping_info

    listing = db.execute(
        select(models.SupplierListing).where(
            models.SupplierListing.source_key == source_key, models.SupplierListing.listing_key == key
        )
    ).scalar_one_or_none()
    created = listing is None
    if created:
        listing = models.SupplierListing(
            supplier_id=supplier.id, source_key=source_key, listing_key=key, title=title,
            source_name=source_name or source_key, source_url=url, collected_at=now,
            confidence=confidence, data_kind=data_kind, verification_status=verification_status,
            is_demo=is_demo,
        )
        db.add(listing)
        db.flush()
    listing.title = title
    listing.source_url = url or listing.source_url
    listing.image_url = image_url or listing.image_url
    p = _num(indicative_price)
    if p is not None:
        listing.indicative_price = p
    listing.currency = currency or listing.currency
    m = _int(moq)
    if m is not None:
        listing.moq = m
    if price_tiers is not None:
        listing.price_tiers = price_tiers
    if variants is not None:
        listing.variants = variants
    if specs:
        merged = dict(listing.specs or {})
        merged.update(specs)
        listing.specs = merged
    listing.material = material or listing.material
    listing.dimensions = dimensions or listing.dimensions
    w = _num(weight_kg)
    if w is not None:
        listing.weight_kg = w
    listing.packaging = packaging or listing.packaging
    listing.collected_at = now
    if raw:
        listing.raw = raw
    db.flush()
    return listing, created
