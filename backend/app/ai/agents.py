"""Logical AI agents — structured, validated outputs with deterministic fallbacks.

A. Orchestrator: services/orchestrator.py (no AI needed)
B. Nepal market agent: classify_listing
C. Trend agent: interpret_trends (facts only)
D. Matching agent: assist_match
E. Supplier ranking: services/ranking.py (deterministic)
F. Opportunity analyst: explain_opportunity
G. Report agent: services/reports.py (deterministic assembly + optional narrative)
"""
from __future__ import annotations

from pydantic import BaseModel, Field, ValidationError
from sqlalchemy.orm import Session

from app.ai.client import AIUnavailableError, structured_completion
from app.core.logging import get_logger

log = get_logger("ai.agents")


class KeywordSet(BaseModel):
    english: list[str] = Field(default_factory=list, max_length=8)
    chinese: list[str] = Field(default_factory=list, max_length=8)


def generate_keywords(db: Session, category_name: str, product_title: str | None = None) -> tuple[KeywordSet, str]:
    schema = {
        "type": "object", "additionalProperties": False,
        "properties": {
            "english": {"type": "array", "items": {"type": "string"}},
            "chinese": {"type": "array", "items": {"type": "string"}},
        },
        "required": ["english", "chinese"],
    }
    try:
        data = structured_completion("sourcing_keywords", schema,
                                     {"category": category_name, "product_title": product_title}, db=db)
        return KeywordSet(**data), "ai"
    except (AIUnavailableError, ValidationError) as e:
        log.info("keyword generation fallback: %s", e)
        base = product_title or category_name
        words = [w for w in base.lower().split() if len(w) > 2][:4]
        return KeywordSet(english=[" ".join(words)] if words else [category_name], chinese=[]), "deterministic_fallback"


class MatchAssist(BaseModel):
    assessment: str  # strong | possible | weak | not_match
    differences: list[str] = Field(default_factory=list)
    missing_specs: list[str] = Field(default_factory=list)
    reasoning: str = ""


def assist_match(db: Session, nepal_product: dict, china_listing: dict) -> tuple[MatchAssist | None, str]:
    schema = {
        "type": "object", "additionalProperties": False,
        "properties": {
            "assessment": {"type": "string", "enum": ["strong", "possible", "weak", "not_match"]},
            "differences": {"type": "array", "items": {"type": "string"}},
            "missing_specs": {"type": "array", "items": {"type": "string"}},
            "reasoning": {"type": "string"},
        },
        "required": ["assessment", "differences", "missing_specs", "reasoning"],
    }
    try:
        data = structured_completion("product_match_assist", schema,
                                     {"nepal_product": nepal_product, "china_listing": china_listing}, db=db)
        return MatchAssist(**data), "ai"
    except (AIUnavailableError, ValidationError) as e:
        log.info("match assist unavailable: %s", e)
        return None, "deterministic_only"


class OpportunityNarrative(BaseModel):
    summary: str
    risks: list[str] = Field(default_factory=list)
    next_steps: list[str] = Field(default_factory=list)


def explain_opportunity(db: Session, facts: dict) -> tuple[OpportunityNarrative | None, str]:
    """Narrative strictly from provided DB facts — AI never adds numbers."""
    schema = {
        "type": "object", "additionalProperties": False,
        "properties": {
            "summary": {"type": "string"},
            "risks": {"type": "array", "items": {"type": "string"}},
            "next_steps": {"type": "array", "items": {"type": "string"}},
        },
        "required": ["summary", "risks", "next_steps"],
    }
    try:
        data = structured_completion("opportunity_explanation", schema, facts, db=db)
        return OpportunityNarrative(**data), "ai"
    except (AIUnavailableError, ValidationError):
        return None, "deterministic_only"


class HsSuggestion(BaseModel):
    suggested_code: str
    description: str
    confidence: str  # low | medium | high
    must_verify: bool = True


def suggest_hs_code(db: Session, product_title: str, specs: dict) -> tuple[HsSuggestion | None, str]:
    schema = {
        "type": "object", "additionalProperties": False,
        "properties": {
            "suggested_code": {"type": "string"},
            "description": {"type": "string"},
            "confidence": {"type": "string", "enum": ["low", "medium", "high"]},
            "must_verify": {"type": "boolean"},
        },
        "required": ["suggested_code", "description", "confidence", "must_verify"],
    }
    try:
        data = structured_completion("hs_code_suggestion", schema,
                                     {"product_title": product_title, "specs": specs}, db=db)
        s = HsSuggestion(**data)
        s.must_verify = True  # ALWAYS flagged for manual verification
        return s, "ai"
    except (AIUnavailableError, ValidationError):
        return None, "unavailable"
