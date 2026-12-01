"""Product normalization & conservative deduplication.

Never merges products solely on similar names: automatic merge requires an
identical normalized title AND compatible brand/model. Near-duplicates are
recorded as manual-review candidates instead.
"""
from __future__ import annotations

import hashlib
import re
from difflib import SequenceMatcher
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models

_MARKETING_NOISE = {
    "hot", "sale", "new", "arrival", "arrivals", "high", "quality", "premium",
    "best", "seller", "selling", "free", "shipping", "offer", "discount",
    "original", "genuine", "authentic", "latest", "2024", "2025", "2026",
    "for", "the", "and", "with", "a", "an", "of",
}
_TRACKING_PARAMS = {"utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "spm", "scm", "clickTrackInfo", "abtest", "gclid", "fbclid"}


def normalize_title(title: str) -> str:
    t = title.lower()
    t = re.sub(r"[\[\(【].*?[\]\)】]", " ", t)  # bracketed promo text
    t = re.sub(r"[^a-z0-9\u4e00-\u9fff\s\.\-/]", " ", t)
    tokens = [tok for tok in re.split(r"\s+", t) if tok and tok not in _MARKETING_NOISE]
    return " ".join(tokens).strip()


def canonical_listing_key(url: str | None, title: str, seller: str | None) -> str:
    if url:
        parts = urlsplit(url.strip())
        query = [(k, v) for k, v in parse_qsl(parts.query) if k not in _TRACKING_PARAMS]
        clean = urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path.rstrip("/"), urlencode(query), ""))
        if clean:
            return clean[:500]
    fingerprint = hashlib.sha1(f"{normalize_title(title)}|{(seller or '').lower()}".encode()).hexdigest()
    return f"fp:{fingerprint}"


def _compat(a: str | None, b: str | None) -> bool:
    """Compatible when equal (case-insensitive) or either unknown."""
    if not a or not b:
        return True
    return a.strip().lower() == b.strip().lower()


def find_or_create_product(db: Session, listing: models.MarketplaceListing, category_id: int | None = None) -> models.Product:
    norm = normalize_title(listing.title)
    brand = (listing.brand or "").strip() or None
    model = (listing.specs or {}).get("model") or None

    candidates = db.execute(
        select(models.Product).where(models.Product.normalized_title == norm)
    ).scalars().all()
    for p in candidates:
        if _compat(p.brand, brand) and _compat(p.model, model):
            # Exact normalized identity + compatible brand/model: safe merge.
            if not p.image_url and listing.image_url:
                p.image_url = listing.image_url
            if p.category_id is None and category_id:
                p.category_id = category_id
            merged = dict(p.attributes or {})
            merged["merge_confidence"] = 1.0
            merged.setdefault("merged_listing_ids", [])
            if listing.id not in merged["merged_listing_ids"]:
                merged["merged_listing_ids"].append(listing.id)
            p.attributes = merged
            return p

    # Near-duplicate detection -> flag for manual review, do NOT auto-merge.
    merge_candidates = []
    for p in db.execute(select(models.Product).where(models.Product.category_id == category_id)).scalars().all() if category_id else []:
        ratio = SequenceMatcher(None, norm, p.normalized_title).ratio()
        if 0.90 <= ratio < 1.0 and _compat(p.brand, brand):
            merge_candidates.append({"product_id": p.id, "title_similarity": round(ratio, 3)})

    product = models.Product(
        canonical_title=listing.title.strip(),
        normalized_title=norm,
        brand=brand,
        model=model,
        category_id=category_id,
        image_url=listing.image_url,
        specs=dict(listing.specs or {}),
        attributes={"merge_confidence": 1.0, "merge_candidates": merge_candidates, "merged_listing_ids": [listing.id] if listing.id else []},
        is_demo=listing.is_demo,
    )
    db.add(product)
    db.flush()
    return product


def infer_category_id(db: Session, text: str | None, fallback: int | None = None) -> int | None:
    """Keyword-based category inference (deterministic; AI assist optional elsewhere)."""
    if not text:
        return fallback
    t = text.lower()
    rows = db.execute(select(models.Category).where(models.Category.is_active == True)).scalars().all()  # noqa: E712
    best, best_hits = fallback, 0
    hints = {
        "kitchen": ["kitchen", "blender", "mixer", "cooker", "kettle", "air fryer", "juicer", "grinder", "chopper"],
        "storage": ["storage", "organizer", "organiser", "rack", "shelf", "box", "container", "hanger"],
        "electronics": ["phone", "charger", "cable", "earbuds", "earphone", "headphone", "power bank", "usb", "speaker", "smartwatch", "mobile"],
        "beauty": ["beauty", "makeup", "skincare", "serum", "cream", "lipstick", "facial", "hair dryer", "trimmer", "shaver"],
        "fashion": ["bag", "wallet", "belt", "sunglasses", "watch", "jewelry", "jewellery", "scarf", "cap", "shoes", "sneaker"],
        "baby": ["baby", "kids", "child", "infant", "diaper", "stroller", "feeding", "pacifier"],
        "fitness": ["fitness", "yoga", "dumbbell", "gym", "resistance", "skipping", "exercise", "sport"],
        "auto": ["car", "motorcycle", "bike", "vehicle", "helmet", "dash cam", "tire", "tyre"],
        "pet": ["pet", "dog", "cat", "puppy", "kitten", "leash", "litter"],
        "office": ["pen", "notebook", "stationery", "desk", "office", "stapler", "marker", "calculator"],
        "outdoor": ["camping", "tent", "hiking", "travel", "backpack", "trekking", "outdoor"],
        "lighting": ["light", "lamp", "led", "bulb", "torch", "flashlight", "strip"],
        "toys": ["toy", "puzzle", "lego", "blocks", "rc car", "doll", "game"],
        "seasonal": ["dashain", "tihar", "festival", "christmas", "new year", "winter", "summer", "monsoon"],
    }
    for cat in rows:
        for slug_part, words in hints.items():
            if slug_part in cat.slug and any(w in t for w in words):
                hits = sum(1 for w in words if w in t)
                if hits > best_hits:
                    best, best_hits = cat.id, hits
    return best
