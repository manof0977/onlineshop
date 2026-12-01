"""SQLAlchemy models — full schema for the import intelligence platform.

Compatible with PostgreSQL (production) and SQLite (documented dev fallback).
Every research record carries provenance: source, URL, collected_at,
verification_status, confidence. History tables are append-only.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    JSON, Boolean, DateTime, Float, ForeignKey, Index, Integer, Numeric, String, Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_uuid() -> str:
    return str(uuid.uuid4())


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class ProvenanceMixin:
    source_name: Mapped[str] = mapped_column(String(120), default="manual")
    source_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    collected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # observed | estimated | indicative | verified | unavailable
    data_kind: Mapped[str] = mapped_column(String(20), default="observed")
    # unverified | observed | indicative | verified | unavailable
    verification_status: Mapped[str] = mapped_column(String(20), default="unverified")
    confidence: Mapped[float] = mapped_column(Float, default=0.5)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False)  # synthetic fixture flag


# ---------------------------------------------------------------- Auth & config
class Role(Base):
    __tablename__ = "roles"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40), unique=True)
    description: Mapped[str] = mapped_column(Text, default="")


class User(TimestampMixin, Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    full_name: Mapped[str] = mapped_column(String(120), default="")
    role_id: Mapped[int] = mapped_column(ForeignKey("roles.id"))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    role: Mapped[Role] = relationship(lazy="joined")


class UserSettings(TimestampMixin, Base):
    __tablename__ = "user_settings"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True)
    timezone: Mapped[str] = mapped_column(String(60), default="Asia/Kathmandu")
    primary_currency: Mapped[str] = mapped_column(String(8), default="NPR")
    additional_currencies: Mapped[list] = mapped_column(JSON, default=lambda: ["CNY", "USD"])
    budget_min_npr: Mapped[float] = mapped_column(Numeric(14, 2), default=100000)
    budget_max_npr: Mapped[float] = mapped_column(Numeric(14, 2), default=200000)
    preferences: Mapped[dict] = mapped_column(JSON, default=dict)


class AppSettings(TimestampMixin, Base):
    __tablename__ = "app_settings"
    id: Mapped[int] = mapped_column(primary_key=True)
    research_mode: Mapped[str] = mapped_column(String(20), default="manual")
    research_scope: Mapped[str] = mapped_column(String(30), default="all_configured")
    research_depth: Mapped[str] = mapped_column(String(20), default="balanced")
    nepal_product_limit: Mapped[int | None] = mapped_column(Integer, nullable=True)  # None = unlimited within resource caps
    china_matching: Mapped[str] = mapped_column(String(20), default="automatic")
    supplier_ranking: Mapped[str] = mapped_column(String(20), default="automatic")
    purchasing_decision: Mapped[str] = mapped_column(String(30), default="manual_approval")
    primary_currency: Mapped[str] = mapped_column(String(8), default="NPR")
    additional_currencies: Mapped[list] = mapped_column(JSON, default=lambda: ["CNY", "USD"])
    timezone: Mapped[str] = mapped_column(String(60), default="Asia/Kathmandu")
    budget_min_npr: Mapped[float] = mapped_column(Numeric(14, 2), default=100000)
    budget_max_npr: Mapped[float] = mapped_column(Numeric(14, 2), default=200000)
    deep_research_threshold: Mapped[float] = mapped_column(Float, default=55.0)
    scoring_weights: Mapped[dict] = mapped_column(JSON, default=lambda: {
        "nepal_demand": 25, "trends_growth": 15, "competition": 15, "net_margin": 20,
        "price_advantage": 10, "size_weight": 5, "seasonality": 5, "confidence": 5,
    })
    resource_limits: Mapped[dict] = mapped_column(JSON, default=lambda: {
        "max_runtime_seconds": 3600, "max_requests": 500,
        "browser_concurrency": 2, "per_domain_min_interval_seconds": 2.0,
        "max_pages_per_keyword": 5,
    })
    allow_duplicate_scans: Mapped[bool] = mapped_column(Boolean, default=False)


class Category(TimestampMixin, Base):
    __tablename__ = "categories"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    slug: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    description: Mapped[str] = mapped_column(Text, default="")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class Keyword(TimestampMixin, Base):
    __tablename__ = "keywords"
    __table_args__ = (UniqueConstraint("category_id", "text", "language", name="uq_keyword"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    category_id: Mapped[int] = mapped_column(ForeignKey("categories.id"), index=True)
    text: Mapped[str] = mapped_column(String(160))
    language: Mapped[str] = mapped_column(String(8), default="en")  # en | zh | ne
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


# ---------------------------------------------------------------- Sources
class ResearchSource(TimestampMixin, Base):
    __tablename__ = "research_sources"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(60), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(30))  # nepal_market | china_supplier | trends | reference | import
    base_url: Mapped[str] = mapped_column(Text, default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    access_mode: Mapped[str] = mapped_column(String(30), default="public_browser")  # api | public_browser | manual | csv
    access_status: Mapped[str] = mapped_column(String(30), default="unknown")  # unknown|ok|restricted|unavailable|error
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_failure_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    rate_limit_state: Mapped[dict] = mapped_column(JSON, default=dict)
    notes: Mapped[str] = mapped_column(Text, default="")
    is_unofficial: Mapped[bool] = mapped_column(Boolean, default=False)


class SourceConfiguration(TimestampMixin, Base):
    __tablename__ = "source_configurations"
    id: Mapped[int] = mapped_column(primary_key=True)
    source_id: Mapped[int] = mapped_column(ForeignKey("research_sources.id"), unique=True)
    config: Mapped[dict] = mapped_column(JSON, default=dict)


class SourceCredential(TimestampMixin, Base):
    __tablename__ = "source_credentials"
    id: Mapped[int] = mapped_column(primary_key=True)
    source_id: Mapped[int] = mapped_column(ForeignKey("research_sources.id"), index=True)
    label: Mapped[str] = mapped_column(String(120))
    encrypted_value: Mapped[str] = mapped_column(Text)  # Fernet ciphertext; never returned by API


# ---------------------------------------------------------------- Scan jobs
class ScanJob(TimestampMixin, Base):
    __tablename__ = "scan_jobs"
    id: Mapped[int] = mapped_column(primary_key=True)
    public_id: Mapped[str] = mapped_column(String(36), unique=True, default=new_uuid, index=True)
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    # pending | running | paused | completed | partial | failed | cancelled
    trigger: Mapped[str] = mapped_column(String(20), default="manual")
    runner_mode: Mapped[str] = mapped_column(String(20), default="thread")
    config: Mapped[dict] = mapped_column(JSON, default=dict)
    requested_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    progress: Mapped[dict] = mapped_column(JSON, default=dict)
    summary: Mapped[dict] = mapped_column(JSON, default=dict)
    pause_requested: Mapped[bool] = mapped_column(Boolean, default=False)
    cancel_requested: Mapped[bool] = mapped_column(Boolean, default=False)
    requests_used: Mapped[int] = mapped_column(Integer, default=0)


class ScanJobStage(TimestampMixin, Base):
    __tablename__ = "scan_job_stages"
    __table_args__ = (UniqueConstraint("scan_id", "stage_no", name="uq_scan_stage"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    scan_id: Mapped[int] = mapped_column(ForeignKey("scan_jobs.id"), index=True)
    stage_no: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(20), default="pending")
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    items_total: Mapped[int] = mapped_column(Integer, default=0)
    items_done: Mapped[int] = mapped_column(Integer, default=0)
    detail: Mapped[dict] = mapped_column(JSON, default=dict)


class ScanJobError(Base):
    __tablename__ = "scan_job_errors"
    id: Mapped[int] = mapped_column(primary_key=True)
    scan_id: Mapped[int] = mapped_column(ForeignKey("scan_jobs.id"), index=True)
    source_key: Mapped[str | None] = mapped_column(String(60), nullable=True)
    stage: Mapped[str | None] = mapped_column(String(80), nullable=True)
    message: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ScanTask(TimestampMixin, Base):
    """Resumable unit of work: (scan, source, category, keyword, stage)."""
    __tablename__ = "scan_tasks"
    __table_args__ = (
        UniqueConstraint("scan_id", "source_key", "category_id", "keyword", "stage", name="uq_scan_task"),
        Index("ix_scan_tasks_status", "scan_id", "status"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    scan_id: Mapped[int] = mapped_column(ForeignKey("scan_jobs.id"), index=True)
    source_key: Mapped[str] = mapped_column(String(60))
    category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), nullable=True)
    keyword: Mapped[str] = mapped_column(String(160), default="")
    stage: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(20), default="pending")
    # pending | running | done | failed | skipped | restricted
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    cursor: Mapped[dict] = mapped_column(JSON, default=dict)  # {"page": n, "offset": n}
    items_collected: Mapped[int] = mapped_column(Integer, default=0)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


# ---------------------------------------------------------------- Products & listings
class Product(TimestampMixin, Base):
    __tablename__ = "products"
    __table_args__ = (Index("ix_products_norm", "normalized_title", "brand", "model"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    canonical_title: Mapped[str] = mapped_column(Text)
    normalized_title: Mapped[str] = mapped_column(Text, index=True)
    brand: Mapped[str | None] = mapped_column(String(120), nullable=True)
    model: Mapped[str | None] = mapped_column(String(120), nullable=True)
    category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), nullable=True, index=True)
    attributes: Mapped[dict] = mapped_column(JSON, default=dict)
    specs: Mapped[dict] = mapped_column(JSON, default=dict)
    image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    description: Mapped[str] = mapped_column(Text, default="")
    research_status: Mapped[str] = mapped_column(String(30), default="discovered")
    # discovered | preliminary | deep_research | verified | rejected
    demand_confidence: Mapped[float] = mapped_column(Float, default=0.0)
    match_confidence: Mapped[float] = mapped_column(Float, default=0.0)
    needs_verification: Mapped[bool] = mapped_column(Boolean, default=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False)


class ProductVariant(TimestampMixin, Base):
    __tablename__ = "product_variants"
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    attributes: Mapped[dict] = mapped_column(JSON, default=dict)
    sku_ref: Mapped[str | None] = mapped_column(String(120), nullable=True)


class MarketplaceListing(ProvenanceMixin, TimestampMixin, Base):
    __tablename__ = "marketplace_listings"
    __table_args__ = (
        UniqueConstraint("source_key", "listing_key", name="uq_listing_identity"),
        Index("ix_listings_product", "product_id"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int | None] = mapped_column(ForeignKey("products.id"), nullable=True)
    source_key: Mapped[str] = mapped_column(String(60), index=True)
    listing_key: Mapped[str] = mapped_column(String(500))  # canonical URL or title+seller fingerprint
    title: Mapped[str] = mapped_column(Text)
    image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    price_npr: Mapped[float | None] = mapped_column(Numeric(14, 2), nullable=True)
    original_price_npr: Mapped[float | None] = mapped_column(Numeric(14, 2), nullable=True)
    discount_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    seller_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    brand: Mapped[str | None] = mapped_column(String(120), nullable=True)
    category_text: Mapped[str | None] = mapped_column(String(200), nullable=True)
    rating: Mapped[float | None] = mapped_column(Float, nullable=True)
    review_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    availability: Mapped[str | None] = mapped_column(String(60), nullable=True)
    search_keyword: Mapped[str | None] = mapped_column(String(160), nullable=True)
    search_position: Mapped[int | None] = mapped_column(Integer, nullable=True)
    specs: Mapped[dict] = mapped_column(JSON, default=dict)
    raw: Mapped[dict] = mapped_column(JSON, default=dict)


class ListingPriceHistory(Base):
    __tablename__ = "listing_price_history"
    id: Mapped[int] = mapped_column(primary_key=True)
    listing_id: Mapped[int] = mapped_column(ForeignKey("marketplace_listings.id"), index=True)
    price_npr: Mapped[float | None] = mapped_column(Numeric(14, 2), nullable=True)
    original_price_npr: Mapped[float | None] = mapped_column(Numeric(14, 2), nullable=True)
    availability: Mapped[str | None] = mapped_column(String(60), nullable=True)
    search_position: Mapped[int | None] = mapped_column(Integer, nullable=True)
    seller_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    scan_id: Mapped[int | None] = mapped_column(ForeignKey("scan_jobs.id"), nullable=True)
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class ListingReviewHistory(Base):
    __tablename__ = "listing_review_history"
    id: Mapped[int] = mapped_column(primary_key=True)
    listing_id: Mapped[int] = mapped_column(ForeignKey("marketplace_listings.id"), index=True)
    rating: Mapped[float | None] = mapped_column(Float, nullable=True)
    review_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class DemandSignal(ProvenanceMixin, TimestampMixin, Base):
    __tablename__ = "demand_signals"
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), index=True)
    # observed_popularity | estimated_demand | verified_sales | unavailable
    kind: Mapped[str] = mapped_column(String(30))
    value: Mapped[float | None] = mapped_column(Float, nullable=True)
    basis: Mapped[dict] = mapped_column(JSON, default=dict)


class SearchTrendHistory(ProvenanceMixin, Base):
    __tablename__ = "search_trend_history"
    id: Mapped[int] = mapped_column(primary_key=True)
    keyword_text: Mapped[str] = mapped_column(String(160), index=True)
    category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), nullable=True)
    region: Mapped[str] = mapped_column(String(20), default="NP")
    timeframe: Mapped[str] = mapped_column(String(40), default="today 12-m")
    interest: Mapped[float | None] = mapped_column(Float, nullable=True)  # relative index 0-100, NOT volume
    direction: Mapped[str | None] = mapped_column(String(20), nullable=True)  # rising|stable|declining|unknown
    is_seasonal: Mapped[bool] = mapped_column(Boolean, default=False)
    related_queries: Mapped[dict] = mapped_column(JSON, default=dict)
    is_unofficial: Mapped[bool] = mapped_column(Boolean, default=True)
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


# ---------------------------------------------------------------- Suppliers
class Supplier(ProvenanceMixin, TimestampMixin, Base):
    __tablename__ = "suppliers"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(250))
    source_key: Mapped[str] = mapped_column(String(60), default="manual", index=True)
    location: Mapped[str | None] = mapped_column(String(200), nullable=True)
    verification_evidence: Mapped[dict] = mapped_column(JSON, default=dict)
    lead_time_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    shipping_info: Mapped[str | None] = mapped_column(Text, nullable=True)


class SupplierListing(ProvenanceMixin, TimestampMixin, Base):
    __tablename__ = "supplier_listings"
    __table_args__ = (
        UniqueConstraint("source_key", "listing_key", name="uq_supplier_listing"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    supplier_id: Mapped[int] = mapped_column(ForeignKey("suppliers.id"), index=True)
    source_key: Mapped[str] = mapped_column(String(60), default="manual")
    listing_key: Mapped[str] = mapped_column(String(500))
    title: Mapped[str] = mapped_column(Text)
    image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    indicative_price: Mapped[float | None] = mapped_column(Numeric(14, 4), nullable=True)
    currency: Mapped[str] = mapped_column(String(8), default="CNY")
    moq: Mapped[int | None] = mapped_column(Integer, nullable=True)
    price_tiers: Mapped[list] = mapped_column(JSON, default=list)
    variants: Mapped[list] = mapped_column(JSON, default=list)
    specs: Mapped[dict] = mapped_column(JSON, default=dict)
    material: Mapped[str | None] = mapped_column(String(200), nullable=True)
    dimensions: Mapped[str | None] = mapped_column(String(120), nullable=True)
    weight_kg: Mapped[float | None] = mapped_column(Float, nullable=True)
    packaging: Mapped[str | None] = mapped_column(String(200), nullable=True)
    raw: Mapped[dict] = mapped_column(JSON, default=dict)


class SupplierQuote(TimestampMixin, Base):
    __tablename__ = "supplier_quotes"
    id: Mapped[int] = mapped_column(primary_key=True)
    supplier_id: Mapped[int] = mapped_column(ForeignKey("suppliers.id"), index=True)
    supplier_listing_id: Mapped[int | None] = mapped_column(ForeignKey("supplier_listings.id"), nullable=True)
    product_id: Mapped[int | None] = mapped_column(ForeignKey("products.id"), nullable=True, index=True)
    unit_price: Mapped[float] = mapped_column(Numeric(14, 4))
    currency: Mapped[str] = mapped_column(String(8), default="CNY")
    quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    moq: Mapped[int | None] = mapped_column(Integer, nullable=True)
    lead_time_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    shipping_terms: Mapped[str | None] = mapped_column(String(200), nullable=True)
    quote_reference: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # verified | negotiated | unverified
    verification_status: Mapped[str] = mapped_column(String(20), default="unverified")
    quoted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)


class ProductMatch(TimestampMixin, Base):
    __tablename__ = "product_matches"
    __table_args__ = (
        UniqueConstraint("product_id", "supplier_listing_id", name="uq_product_match"),
        Index("ix_matches_product", "product_id"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"))
    supplier_listing_id: Mapped[int] = mapped_column(ForeignKey("supplier_listings.id"))
    similarity_score: Mapped[float] = mapped_column(Float, default=0.0)
    spec_match_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    image_match_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    variant_match_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    overall_confidence: Mapped[float] = mapped_column(Float, default=0.0)
    classification: Mapped[str] = mapped_column(String(20), default="weak")
    # strong | possible | weak | not_match
    differences: Mapped[list] = mapped_column(JSON, default=list)
    missing_specs: Mapped[list] = mapped_column(JSON, default=list)
    method: Mapped[str] = mapped_column(String(30), default="deterministic")
    explanation: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(20), default="auto")  # auto|manual_confirmed|manual_rejected
    supplier_rank: Mapped[int | None] = mapped_column(Integer, nullable=True)
    rank_explanation: Mapped[dict] = mapped_column(JSON, default=dict)


# ---------------------------------------------------------------- Finance reference data
class CurrencyRate(Base):
    __tablename__ = "currency_rates"
    __table_args__ = (UniqueConstraint("base", "quote", "rate_date", "source_name", name="uq_fx_rate"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    base: Mapped[str] = mapped_column(String(8))
    quote: Mapped[str] = mapped_column(String(8))
    rate: Mapped[float] = mapped_column(Numeric(18, 6))
    rate_date: Mapped[str] = mapped_column(String(10), index=True)  # YYYY-MM-DD
    source_name: Mapped[str] = mapped_column(String(120), default="manual")
    source_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    verified: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class HsCode(TimestampMixin, Base):
    __tablename__ = "hs_codes"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(20), unique=True)
    description: Mapped[str] = mapped_column(Text, default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    verified: Mapped[bool] = mapped_column(Boolean, default=False)
    ai_suggested: Mapped[bool] = mapped_column(Boolean, default=False)


class CustomsRate(TimestampMixin, Base):
    __tablename__ = "customs_rates"
    id: Mapped[int] = mapped_column(primary_key=True)
    hs_code_id: Mapped[int] = mapped_column(ForeignKey("hs_codes.id"), index=True)
    duty_pct: Mapped[float] = mapped_column(Numeric(6, 2), default=0)
    vat_pct: Mapped[float] = mapped_column(Numeric(6, 2), default=0)
    excise_pct: Mapped[float] = mapped_column(Numeric(6, 2), default=0)
    other_levies: Mapped[dict] = mapped_column(JSON, default=dict)  # {"name": pct_or_flat}
    effective_date: Mapped[str] = mapped_column(String(10))
    source_name: Mapped[str] = mapped_column(String(120), default="manual")
    source_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    verified: Mapped[bool] = mapped_column(Boolean, default=False)
    notes: Mapped[str] = mapped_column(Text, default="")


class ShippingRate(TimestampMixin, Base):
    __tablename__ = "shipping_rates"
    id: Mapped[int] = mapped_column(primary_key=True)
    mode: Mapped[str] = mapped_column(String(20))  # air | sea | land | courier
    route: Mapped[str] = mapped_column(String(120), default="CN->NP")
    rate_per_kg: Mapped[float] = mapped_column(Numeric(14, 4))
    currency: Mapped[str] = mapped_column(String(8), default="USD")
    min_charge: Mapped[float | None] = mapped_column(Numeric(14, 2), nullable=True)
    chargeable_basis: Mapped[str] = mapped_column(String(30), default="actual_weight")
    effective_date: Mapped[str] = mapped_column(String(10))
    source_name: Mapped[str] = mapped_column(String(120), default="manual")
    source_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    verified: Mapped[bool] = mapped_column(Boolean, default=False)


class LandedCostCalculation(Base):
    __tablename__ = "landed_cost_calculations"
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int | None] = mapped_column(ForeignKey("products.id"), nullable=True, index=True)
    supplier_listing_id: Mapped[int | None] = mapped_column(ForeignKey("supplier_listings.id"), nullable=True)
    quote_id: Mapped[int | None] = mapped_column(ForeignKey("supplier_quotes.id"), nullable=True)
    label: Mapped[str] = mapped_column(String(200), default="")
    inputs: Mapped[dict] = mapped_column(JSON, default=dict)
    outputs: Mapped[dict] = mapped_column(JSON, default=dict)
    scenarios: Mapped[dict] = mapped_column(JSON, default=dict)
    version: Mapped[str] = mapped_column(String(20), default="1.0.0")
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class OpportunityScore(Base):
    __tablename__ = "opportunity_scores"
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), index=True)
    score: Mapped[float] = mapped_column(Float, default=0.0)
    band: Mapped[str] = mapped_column(String(20), default="avoid")
    factors: Mapped[dict] = mapped_column(JSON, default=dict)
    explanations: Mapped[dict] = mapped_column(JSON, default=dict)
    missing_inputs: Mapped[list] = mapped_column(JSON, default=list)
    data_confidence: Mapped[float] = mapped_column(Float, default=0.0)
    weights: Mapped[dict] = mapped_column(JSON, default=dict)
    calc_version: Mapped[str] = mapped_column(String(20), default="1.0.0")
    scan_id: Mapped[int | None] = mapped_column(ForeignKey("scan_jobs.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


# ---------------------------------------------------------------- Budget & reporting
class InventoryBasket(TimestampMixin, Base):
    __tablename__ = "inventory_baskets"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    budget_npr: Mapped[float] = mapped_column(Numeric(14, 2), default=150000)
    notes: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)


class InventoryBasketItem(TimestampMixin, Base):
    __tablename__ = "inventory_basket_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    basket_id: Mapped[int] = mapped_column(ForeignKey("inventory_baskets.id"), index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"))
    supplier_listing_id: Mapped[int | None] = mapped_column(ForeignKey("supplier_listings.id"), nullable=True)
    test_quantity: Mapped[int] = mapped_column(Integer, default=0)
    unit_landed_npr: Mapped[float | None] = mapped_column(Numeric(14, 2), nullable=True)
    assumptions: Mapped[dict] = mapped_column(JSON, default=dict)


class Report(Base):
    __tablename__ = "reports"
    id: Mapped[int] = mapped_column(primary_key=True)
    scan_id: Mapped[int | None] = mapped_column(ForeignKey("scan_jobs.id"), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(250))
    kind: Mapped[str] = mapped_column(String(30), default="scan_summary")
    content: Mapped[dict] = mapped_column(JSON, default=dict)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class Notification(Base):
    __tablename__ = "notifications"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    kind: Mapped[str] = mapped_column(String(30), default="info")
    title: Mapped[str] = mapped_column(String(250))
    body: Mapped[str] = mapped_column(Text, default="")
    read: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    action: Mapped[str] = mapped_column(String(80), index=True)
    entity: Mapped[str] = mapped_column(String(60), default="")
    entity_id: Mapped[str] = mapped_column(String(60), default="")
    detail: Mapped[dict] = mapped_column(JSON, default=dict)
    ip: Mapped[str] = mapped_column(String(60), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
