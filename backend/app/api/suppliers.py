from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models
from app.api.schemas import QuoteCreate, SupplierListingCreate
from app.api.serializers import quote_dict, supplier_dict, supplier_listing_dict
from app.core.security import get_current_user, require_role
from app.core.ssrf import UnsafeUrlError, validate_public_url
from app.db import get_db
from app.services.audit import audit
from app.services.ingest import ingest_supplier_listing

router = APIRouter(prefix="/api/suppliers", tags=["suppliers"])


@router.get("")
def list_suppliers(page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200),
                   q: str | None = None, user=Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(models.Supplier).order_by(models.Supplier.id.desc())
    if q:
        stmt = stmt.where(models.Supplier.name.ilike(f"%{q}%"))
    rows = db.execute(stmt).scalars().all()
    total = len(rows)
    rows = rows[(page - 1) * page_size: page * page_size]
    items = []
    for s in rows:
        d = supplier_dict(s)
        d["listing_count"] = len(db.execute(select(models.SupplierListing.id).where(models.SupplierListing.supplier_id == s.id)).scalars().all())
        items.append(d)
    return {"total": total, "page": page, "page_size": page_size, "items": items}


@router.get("/listings")
def list_supplier_listings(page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200),
                           q: str | None = None, user=Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(models.SupplierListing).order_by(models.SupplierListing.id.desc())
    if q:
        stmt = stmt.where(models.SupplierListing.title.ilike(f"%{q}%"))
    rows = db.execute(stmt).scalars().all()
    total = len(rows)
    rows = rows[(page - 1) * page_size: page * page_size]
    items = []
    for l in rows:
        d = supplier_listing_dict(l)
        sup = db.get(models.Supplier, l.supplier_id)
        d["supplier"] = supplier_dict(sup) if sup else None
        items.append(d)
    return {"total": total, "page": page, "page_size": page_size, "items": items}


@router.post("/listings")
def create_supplier_listing(body: SupplierListingCreate, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    for url in (body.url, body.supplier_source_url):
        if url:
            try:
                validate_public_url(url, resolve=False)
            except UnsafeUrlError as e:
                raise HTTPException(400, f"URL rejected: {e}")
    listing, created = ingest_supplier_listing(
        db, supplier_name=body.supplier_name, title=body.title, source_key="manual",
        url=body.url, image_url=body.image_url, indicative_price=body.indicative_price,
        currency=body.currency, moq=body.moq, price_tiers=body.price_tiers, variants=body.variants,
        specs=body.specs, material=body.material, dimensions=body.dimensions, weight_kg=body.weight_kg,
        packaging=body.packaging, location=body.location, supplier_source_url=body.supplier_source_url,
        lead_time_days=body.lead_time_days, shipping_info=body.shipping_info,
        source_name="manual_entry", confidence=0.7, is_demo=body.is_demo,
    )
    db.commit()
    audit(db, user.id, "supplier_listing.created", entity="supplier_listing", entity_id=listing.id)
    return {"created": created, "listing": supplier_listing_dict(listing)}


@router.get("/quotes")
def list_quotes(product_id: int | None = None, user=Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(models.SupplierQuote).order_by(models.SupplierQuote.id.desc())
    if product_id:
        stmt = stmt.where(models.SupplierQuote.product_id == product_id)
    rows = db.execute(stmt.limit(200)).scalars().all()
    return {"items": [quote_dict(q) for q in rows]}


@router.post("/quotes")
def create_quote(body: QuoteCreate, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    supplier = db.get(models.Supplier, body.supplier_id)
    if supplier is None:
        raise HTTPException(404, "Supplier not found")
    if body.supplier_listing_id and db.get(models.SupplierListing, body.supplier_listing_id) is None:
        raise HTTPException(404, "Supplier listing not found")
    if body.product_id and db.get(models.Product, body.product_id) is None:
        raise HTTPException(404, "Product not found")

    def parse_dt(v):
        if not v:
            return None
        try:
            return datetime.fromisoformat(v)
        except ValueError:
            raise HTTPException(400, f"Invalid datetime: {v}")

    quote = models.SupplierQuote(
        supplier_id=body.supplier_id, supplier_listing_id=body.supplier_listing_id,
        product_id=body.product_id, unit_price=body.unit_price, currency=body.currency,
        quantity=body.quantity, moq=body.moq, lead_time_days=body.lead_time_days,
        shipping_terms=body.shipping_terms, quote_reference=body.quote_reference,
        verification_status=body.verification_status, quoted_at=parse_dt(body.quoted_at),
        expires_at=parse_dt(body.expires_at), notes=body.notes, created_by=user.id,
    )
    db.add(quote)
    db.commit()
    audit(db, user.id, "quote.created", entity="quote", entity_id=quote.id,
          detail={"verification": body.verification_status})
    return quote_dict(quote)


@router.get("/{supplier_id}")
def get_supplier(supplier_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    s = db.get(models.Supplier, supplier_id)
    if s is None:
        raise HTTPException(404, "Supplier not found")
    listings = db.execute(select(models.SupplierListing).where(models.SupplierListing.supplier_id == s.id)).scalars().all()
    quotes = db.execute(select(models.SupplierQuote).where(models.SupplierQuote.supplier_id == s.id)
                        .order_by(models.SupplierQuote.id.desc())).scalars().all()
    return {**supplier_dict(s), "listings": [supplier_listing_dict(l) for l in listings],
            "quotes": [quote_dict(q) for q in quotes]}
