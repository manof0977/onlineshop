"""Explicit response serializers — secrets never leave the backend."""
from __future__ import annotations

from datetime import datetime

from app import models


def iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt else None


def fnum(v) -> float | None:
    return float(v) if v is not None else None


def user_dict(u: models.User) -> dict:
    return {"id": u.id, "email": u.email, "full_name": u.full_name, "role": u.role.name, "is_active": u.is_active}


def listing_dict(l: models.MarketplaceListing) -> dict:
    return {
        "id": l.id, "product_id": l.product_id, "source_key": l.source_key, "title": l.title,
        "url": l.source_url, "image_url": l.image_url, "price_npr": fnum(l.price_npr),
        "original_price_npr": fnum(l.original_price_npr), "discount_pct": l.discount_pct,
        "seller_name": l.seller_name, "brand": l.brand, "category_text": l.category_text,
        "rating": l.rating, "review_count": l.review_count, "availability": l.availability,
        "search_keyword": l.search_keyword, "search_position": l.search_position,
        "specs": l.specs, "collected_at": iso(l.collected_at), "source_name": l.source_name,
        "data_kind": l.data_kind, "verification_status": l.verification_status,
        "confidence": l.confidence, "is_demo": l.is_demo,
    }


def product_dict(p: models.Product, score: models.OpportunityScore | None = None,
                 listings: list | None = None, best_match: dict | None = None,
                 landed: dict | None = None) -> dict:
    prices = [float(l.price_npr) for l in (listings or []) if l.price_npr is not None]
    return {
        "id": p.id, "title": p.canonical_title, "normalized_title": p.normalized_title,
        "brand": p.brand, "model": p.model, "category_id": p.category_id,
        "image_url": p.image_url, "specs": p.specs, "attributes": p.attributes,
        "research_status": p.research_status, "demand_confidence": p.demand_confidence,
        "match_confidence": p.match_confidence, "needs_verification": p.needs_verification,
        "is_demo": p.is_demo, "created_at": iso(p.created_at), "updated_at": iso(p.updated_at),
        "nepal_price_min_npr": min(prices) if prices else None,
        "nepal_price_max_npr": max(prices) if prices else None,
        "listing_count": len(listings) if listings is not None else None,
        "opportunity": score_dict(score) if score else None,
        "best_match": best_match, "landed_cost": landed,
    }


def score_dict(s: models.OpportunityScore) -> dict:
    return {
        "id": s.id, "score": s.score, "band": s.band, "factors": s.factors,
        "explanations": s.explanations, "missing_inputs": s.missing_inputs,
        "data_confidence": s.data_confidence, "weights": s.weights,
        "created_at": iso(s.created_at),
    }


def supplier_dict(s: models.Supplier) -> dict:
    return {
        "id": s.id, "name": s.name, "source_key": s.source_key, "url": s.source_url,
        "location": s.location, "verification_status": s.verification_status,
        "verification_evidence": s.verification_evidence, "lead_time_days": s.lead_time_days,
        "shipping_info": s.shipping_info, "collected_at": iso(s.collected_at),
        "confidence": s.confidence, "is_demo": s.is_demo,
    }


def supplier_listing_dict(l: models.SupplierListing) -> dict:
    return {
        "id": l.id, "supplier_id": l.supplier_id, "title": l.title, "url": l.source_url,
        "image_url": l.image_url, "indicative_price": fnum(l.indicative_price), "currency": l.currency,
        "moq": l.moq, "price_tiers": l.price_tiers, "variants": l.variants, "specs": l.specs,
        "material": l.material, "dimensions": l.dimensions, "weight_kg": l.weight_kg,
        "packaging": l.packaging, "source_key": l.source_key, "collected_at": iso(l.collected_at),
        "data_kind": l.data_kind, "verification_status": l.verification_status,
        "confidence": l.confidence, "is_demo": l.is_demo,
    }


def quote_dict(q: models.SupplierQuote) -> dict:
    return {
        "id": q.id, "supplier_id": q.supplier_id, "supplier_listing_id": q.supplier_listing_id,
        "product_id": q.product_id, "unit_price": fnum(q.unit_price), "currency": q.currency,
        "quantity": q.quantity, "moq": q.moq, "lead_time_days": q.lead_time_days,
        "shipping_terms": q.shipping_terms, "quote_reference": q.quote_reference,
        "verification_status": q.verification_status, "quoted_at": iso(q.quoted_at),
        "expires_at": iso(q.expires_at), "notes": q.notes, "created_at": iso(q.created_at),
    }


def match_dict(m: models.ProductMatch, cn: models.SupplierListing | None = None,
               supplier: models.Supplier | None = None) -> dict:
    return {
        "id": m.id, "product_id": m.product_id, "supplier_listing_id": m.supplier_listing_id,
        "similarity_score": m.similarity_score, "spec_match_score": m.spec_match_score,
        "image_match_score": m.image_match_score, "variant_match_score": m.variant_match_score,
        "overall_confidence": m.overall_confidence, "classification": m.classification,
        "differences": m.differences, "missing_specs": m.missing_specs, "method": m.method,
        "explanation": m.explanation, "status": m.status, "supplier_rank": m.supplier_rank,
        "rank_explanation": m.rank_explanation,
        "supplier_listing": supplier_listing_dict(cn) if cn else None,
        "supplier": supplier_dict(supplier) if supplier else None,
    }


def source_dict(s: models.ResearchSource, config: dict | None = None, credential_labels: list | None = None) -> dict:
    return {
        "id": s.id, "key": s.key, "name": s.name, "kind": s.kind, "base_url": s.base_url,
        "enabled": s.enabled, "access_mode": s.access_mode, "access_status": s.access_status,
        "last_success_at": iso(s.last_success_at), "last_failure_at": iso(s.last_failure_at),
        "last_error": s.last_error, "rate_limit_state": s.rate_limit_state, "notes": s.notes,
        "is_unofficial": s.is_unofficial, "config": config or {},
        "credentials": credential_labels or [],  # labels only, never values
    }


def scan_dict(j: models.ScanJob, stages: list | None = None, errors: list | None = None,
              tasks: list | None = None) -> dict:
    return {
        "id": j.id, "public_id": j.public_id, "status": j.status, "trigger": j.trigger,
        "runner_mode": j.runner_mode, "config": j.config, "requested_by": j.requested_by,
        "started_at": iso(j.started_at), "finished_at": iso(j.finished_at),
        "duration_seconds": j.duration_seconds, "progress": j.progress, "summary": j.summary,
        "pause_requested": j.pause_requested, "cancel_requested": j.cancel_requested,
        "requests_used": j.requests_used, "created_at": iso(j.created_at),
        "stages": [stage_dict(s) for s in stages] if stages is not None else None,
        "errors": [{"id": e.id, "source_key": e.source_key, "stage": e.stage, "message": e.message,
                    "created_at": iso(e.created_at)} for e in errors] if errors is not None else None,
        "tasks": [task_dict(t) for t in tasks] if tasks is not None else None,
    }


def stage_dict(s: models.ScanJobStage) -> dict:
    return {"id": s.id, "stage_no": s.stage_no, "name": s.name, "status": s.status,
            "started_at": iso(s.started_at), "finished_at": iso(s.finished_at),
            "items_total": s.items_total, "items_done": s.items_done, "detail": s.detail}


def task_dict(t: models.ScanTask) -> dict:
    return {"id": t.id, "source_key": t.source_key, "category_id": t.category_id,
            "keyword": t.keyword, "stage": t.stage, "status": t.status, "attempts": t.attempts,
            "cursor": t.cursor, "items_collected": t.items_collected, "last_error": t.last_error,
            "started_at": iso(t.started_at), "finished_at": iso(t.finished_at)}
