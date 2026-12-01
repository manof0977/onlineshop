"""Request schemas (Pydantic validation)."""
from __future__ import annotations

from pydantic import BaseModel, EmailStr, Field


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=200)


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=200)


class UserCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=200)
    full_name: str = ""
    role: str = Field(default="analyst", pattern="^(admin|analyst|viewer)$")


class ScanCreate(BaseModel):
    category_ids: list[int] | None = None
    source_keys: list[str] | None = None
    depth: str = Field(default="balanced", pattern="^(balanced|deep)$")
    deep_threshold: float | None = Field(default=None, ge=0, le=100)
    keyword_limit_per_category: int = Field(default=3, ge=1, le=20)
    resource_limits: dict | None = None
    allow_duplicate: bool = False


class ManualListingCreate(BaseModel):
    title: str = Field(min_length=2, max_length=500)
    url: str | None = None
    image_url: str | None = None
    price_npr: float | None = Field(default=None, gt=0)
    original_price_npr: float | None = Field(default=None, gt=0)
    seller_name: str | None = None
    brand: str | None = None
    category: str | None = None
    category_id: int | None = None
    rating: float | None = Field(default=None, ge=0, le=5)
    review_count: int | None = Field(default=None, ge=0)
    availability: str | None = None
    specs: dict = Field(default_factory=dict)
    source_name: str = "manual_entry"
    is_demo: bool = False


class SupplierListingCreate(BaseModel):
    supplier_name: str = Field(min_length=2, max_length=250)
    title: str = Field(min_length=2, max_length=500)
    url: str | None = None
    image_url: str | None = None
    indicative_price: float | None = Field(default=None, gt=0)
    currency: str = Field(default="CNY", max_length=8)
    moq: int | None = Field(default=None, ge=1)
    price_tiers: list = Field(default_factory=list)
    variants: list = Field(default_factory=list)
    specs: dict = Field(default_factory=dict)
    material: str | None = None
    dimensions: str | None = None
    weight_kg: float | None = Field(default=None, gt=0)
    packaging: str | None = None
    location: str | None = None
    supplier_source_url: str | None = None
    lead_time_days: int | None = Field(default=None, ge=0)
    shipping_info: str | None = None
    is_demo: bool = False


class QuoteCreate(BaseModel):
    supplier_id: int
    supplier_listing_id: int | None = None
    product_id: int | None = None
    unit_price: float = Field(gt=0)
    currency: str = Field(default="CNY", max_length=8)
    quantity: int | None = Field(default=None, ge=1)
    moq: int | None = Field(default=None, ge=1)
    lead_time_days: int | None = Field(default=None, ge=0)
    shipping_terms: str | None = None
    quote_reference: str | None = None
    verification_status: str = Field(default="verified", pattern="^(verified|negotiated|unverified)$")
    quoted_at: str | None = None
    expires_at: str | None = None
    notes: str = ""


class SettingsUpdate(BaseModel):
    research_mode: str | None = Field(default=None, pattern="^(manual|scheduled)$")
    research_scope: str | None = None
    research_depth: str | None = Field(default=None, pattern="^(balanced|deep)$")
    nepal_product_limit: int | None = Field(default=None, ge=1)
    clear_nepal_limit: bool = False
    china_matching: str | None = None
    supplier_ranking: str | None = None
    primary_currency: str | None = None
    additional_currencies: list[str] | None = None
    timezone: str | None = None
    budget_min_npr: float | None = Field(default=None, ge=0)
    budget_max_npr: float | None = Field(default=None, ge=0)
    deep_research_threshold: float | None = Field(default=None, ge=0, le=100)
    scoring_weights: dict | None = None
    resource_limits: dict | None = None
    allow_duplicate_scans: bool | None = None


class CategoryCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str = ""
    is_active: bool = True


class KeywordCreate(BaseModel):
    category_id: int
    text: str = Field(min_length=1, max_length=160)
    language: str = Field(default="en", pattern="^(en|zh|ne)$")
    is_active: bool = True


class SourceConfigUpdate(BaseModel):
    enabled: bool | None = None
    access_mode: str | None = Field(default=None, pattern="^(api|public_browser|manual|csv)$")
    config: dict | None = None
    notes: str | None = None


class CredentialCreate(BaseModel):
    label: str = Field(min_length=1, max_length=120)
    value: str = Field(min_length=1, max_length=2000)


class FxRateCreate(BaseModel):
    base: str = Field(min_length=3, max_length=8)
    quote: str = Field(min_length=3, max_length=8)
    rate: float = Field(gt=0)
    rate_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    source_name: str = Field(min_length=1, max_length=120)
    source_url: str | None = None
    verified: bool = False


class HsCodeCreate(BaseModel):
    code: str = Field(min_length=4, max_length=20)
    description: str = ""
    notes: str = ""
    verified: bool = False


class CustomsRateCreate(BaseModel):
    hs_code: str
    duty_pct: float = Field(ge=0, le=200)
    vat_pct: float = Field(ge=0, le=100)
    excise_pct: float = Field(default=0, ge=0, le=200)
    other_levies: dict = Field(default_factory=dict)
    effective_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    source_name: str = Field(min_length=1)
    source_url: str | None = None
    verified: bool = False
    notes: str = ""


class ShippingRateCreate(BaseModel):
    mode: str = Field(pattern="^(air|sea|land|courier)$")
    route: str = "CN->NP"
    rate_per_kg: float = Field(gt=0)
    currency: str = "USD"
    min_charge: float | None = Field(default=None, ge=0)
    chargeable_basis: str = "actual_weight"
    effective_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    source_name: str = Field(min_length=1)
    source_url: str | None = None
    verified: bool = False


class BasketCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    budget_npr: float = Field(default=150000, gt=0)
    notes: str = ""


class BasketItemCreate(BaseModel):
    product_id: int
    supplier_listing_id: int | None = None
    test_quantity: int = Field(ge=1)
    unit_landed_npr: float | None = Field(default=None, ge=0)


class MatchReview(BaseModel):
    status: str = Field(pattern="^(auto|manual_confirmed|manual_rejected)$")


class ProductUpdate(BaseModel):
    canonical_title: str | None = None
    brand: str | None = None
    model: str | None = None
    category_id: int | None = None
    specs: dict | None = None
    hs_code: str | None = None
    merge_into_product_id: int | None = None
