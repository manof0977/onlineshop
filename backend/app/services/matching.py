"""Nepal -> China product matching engine.

Deterministic multi-dimensional comparison; optional AI-assisted structured
comparison layered on top when configured. Image similarity uses perceptual
hashes when image bytes are actually available — URL-only images are reported
as unavailable, never guessed.
"""
from __future__ import annotations

import io
import re
from difflib import SequenceMatcher

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models
from app.services.normalize import normalize_title

_STOP = {"for", "the", "and", "with", "a", "an", "of", "new", "hot", "high", "quality"}


def _tokens(text: str) -> set[str]:
    # Split word/number boundaries so "1.8L" == "1.8 L" for comparison purposes.
    raw = re.findall(r"[a-z\u4e00-\u9fff]+|\d+(?:\.\d+)?", normalize_title(text))
    return {t for t in raw if t not in _STOP and (len(t) > 1 or t.isdigit())}


def text_similarity(a: str, b: str) -> float:
    ta, tb = _tokens(a), _tokens(b)
    if not ta or not tb:
        return 0.0
    jaccard = len(ta & tb) / len(ta | tb)
    seq = SequenceMatcher(None, normalize_title(a), normalize_title(b)).ratio()
    return round(0.6 * jaccard + 0.4 * seq, 4)


_NUM_UNIT = re.compile(r"([\d\.]+)\s*(ml|l|litre|liter|kg|g|gm|cm|mm|m|inch|in|w|watt|mah|pcs|piece|pack)?", re.I)
_UNIT_FACTORS = {"l": 1000, "litre": 1000, "liter": 1000, "ml": 1, "kg": 1000, "g": 1, "gm": 1,
                 "m": 100, "cm": 1, "mm": 0.1, "inch": 2.54, "in": 2.54}


def _quantities(text: str) -> dict[str, float]:
    out: dict[str, float] = {}
    for num, unit in _NUM_UNIT.findall(text or ""):
        try:
            v = float(num)
        except ValueError:
            continue
        u = (unit or "").lower()
        if u in ("ml", "l", "litre", "liter"):
            out["capacity_ml"] = v * _UNIT_FACTORS[u]
        elif u in ("kg", "g", "gm"):
            out["weight_g"] = v * _UNIT_FACTORS[u]
        elif u in ("mah",):
            out["battery_mah"] = v
        elif u in ("w", "watt"):
            out["power_w"] = v
    return out


def spec_comparison(np_specs: dict, np_title: str, cn: models.SupplierListing) -> tuple[float | None, list, list]:
    """Returns (spec_score 0..1 or None, differences, missing_specs)."""
    differences: list[str] = []
    missing: list[str] = []
    checks = 0
    hits = 0.0

    cn_specs = cn.specs or {}
    cn_text = f"{cn.title} {cn.material or ''} {cn.dimensions or ''}"
    np_text = f"{np_title} {' '.join(str(v) for v in (np_specs or {}).values())}"
    np_q = _quantities(np_text)
    cn_q = _quantities(cn_text + " " + " ".join(str(v) for v in cn_specs.values()))

    for dim, label in (("capacity_ml", "capacity"), ("weight_g", "weight"), ("battery_mah", "battery"), ("power_w", "power")):
        if dim in np_q and dim in cn_q:
            checks += 1
            a, b = np_q[dim], cn_q[dim]
            rel = abs(a - b) / max(a, b)
            if rel <= 0.05:
                hits += 1
            elif rel <= 0.2:
                hits += 0.5
                differences.append(f"{label} differs: Nepal ~{a:g} vs China ~{b:g}")
            else:
                differences.append(f"{label} mismatch: Nepal ~{a:g} vs China ~{b:g}")
        elif dim in np_q:
            missing.append(f"China {label} unavailable")

    np_material = (np_specs or {}).get("material")
    if np_material:
        checks += 1
        if cn.material and str(np_material).lower() in cn.material.lower():
            hits += 1
        elif cn.material:
            differences.append(f"material: Nepal '{np_material}' vs China '{cn.material}'")
        else:
            missing.append("China material unavailable")

    if not checks:
        return None, differences, missing
    return round(hits / checks, 4), differences, missing


def variant_comparison(np_variants: list[str], cn_variants: list) -> float | None:
    if not np_variants or not cn_variants:
        return None
    a = {str(v).lower().strip() for v in np_variants}
    b = {str(v.get("name", v) if isinstance(v, dict) else v).lower().strip() for v in cn_variants}
    if not a or not b:
        return None
    return round(len(a & b) / len(a | b), 4)


def compute_phash(image_bytes: bytes) -> str | None:
    """Average-hash perceptual fingerprint (requires Pillow + actual image bytes)."""
    try:
        from PIL import Image
    except ImportError:
        return None
    try:
        img = Image.open(io.BytesIO(image_bytes)).convert("L").resize((8, 8))
    except Exception:
        return None
    pixels = list(img.getdata())
    avg = sum(pixels) / len(pixels)
    bits = "".join("1" if p >= avg else "0" for p in pixels)
    return f"{int(bits, 2):016x}"


def image_similarity(hash_a: str | None, hash_b: str | None) -> float | None:
    if not hash_a or not hash_b:
        return None
    try:
        dist = bin(int(hash_a, 16) ^ int(hash_b, 16)).count("1")
    except ValueError:
        return None
    return round(max(0.0, 1.0 - dist / 64.0), 4)


def classify(overall: float) -> str:
    if overall >= 0.80:
        return "strong"
    if overall >= 0.60:
        return "possible"
    if overall >= 0.40:
        return "weak"
    return "not_match"


def match_product_to_listing(
    db: Session, product: models.Product, cn: models.SupplierListing,
    image_hash_np: str | None = None, image_hash_cn: str | None = None,
) -> models.ProductMatch:
    sim = text_similarity(product.canonical_title, cn.title)

    # Brand/model evidence
    brand_bonus = 0.0
    cn_text = f"{cn.title} {' '.join(str(v) for v in (cn.specs or {}).values())}".lower()
    if product.brand and product.brand.lower() in cn_text:
        brand_bonus += 0.05
    if product.model and product.model.lower() in cn_text:
        brand_bonus += 0.10

    category_bonus = 0.0
    if product.category_id:
        cat = db.get(models.Category, product.category_id)
        if cat:
            cat_tokens = _tokens(cat.name)
            if cat_tokens & _tokens(cn.title):
                category_bonus = 0.05

    spec_score, differences, missing = spec_comparison(product.specs, product.canonical_title, cn)
    img_score = image_similarity(image_hash_np or (product.attributes or {}).get("image_phash"),
                                 image_hash_cn or (cn.raw or {}).get("image_phash"))
    var_score = variant_comparison((product.attributes or {}).get("variants", []), cn.variants)

    parts = [(sim + brand_bonus + category_bonus, 0.55)]
    if spec_score is not None:
        parts.append((spec_score, 0.25))
    else:
        missing.append("No comparable specifications available")
    if img_score is not None:
        parts.append((img_score, 0.10))
    else:
        missing.append("Image comparison unavailable (images not collected)")
    if var_score is not None:
        parts.append((var_score, 0.10))

    total_w = sum(w for _, w in parts)
    overall = round(min(1.0, sum(s * w for s, w in parts) / total_w), 4)
    # Missing evidence must not inflate confidence.
    evidence_penalty = 0.05 * (4 - len(parts))
    overall = round(max(0.0, overall - evidence_penalty), 4)

    existing = db.execute(
        select(models.ProductMatch).where(
            models.ProductMatch.product_id == product.id,
            models.ProductMatch.supplier_listing_id == cn.id,
        )
    ).scalar_one_or_none()
    match = existing or models.ProductMatch(product_id=product.id, supplier_listing_id=cn.id)
    match.similarity_score = sim
    match.spec_match_score = spec_score
    match.image_match_score = img_score
    match.variant_match_score = var_score
    match.overall_confidence = overall
    match.classification = classify(overall)
    match.differences = differences
    match.missing_specs = missing
    match.method = "deterministic"
    match.explanation = {
        "text_similarity": sim, "brand_model_bonus": brand_bonus, "category_bonus": category_bonus,
        "spec_score": spec_score, "image_score": img_score, "variant_score": var_score,
        "evidence_penalty": evidence_penalty,
        "note": "Scores are evidence-based estimates, not guarantees of equivalence.",
    }
    if existing is None:
        db.add(match)
    db.flush()
    return match


def match_product(db: Session, product: models.Product, limit: int = 25) -> list[models.ProductMatch]:
    listings = db.execute(select(models.SupplierListing).limit(500)).scalars().all()
    scored = []
    for cn in listings:
        m = match_product_to_listing(db, product, cn)
        if m.classification != "not_match":
            scored.append(m)
    scored.sort(key=lambda m: m.overall_confidence, reverse=True)
    for m in scored[limit:]:
        db.delete(m)
    db.flush()
    if scored:
        best = max(m.overall_confidence for m in scored[:limit])
        product.match_confidence = best
    return scored[:limit]
