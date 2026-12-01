"""Idempotent bootstrap: roles, admin user, settings, categories, keywords, sources.

Seeds CONFIGURATION only — never any research data. All product/supplier data
must come from real collection, CSV import, or manual entry.
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models
from app.connectors.registry import seed_sources
from app.core.config import get_settings
from app.core.logging import get_logger
from app.core.security import hash_password

log = get_logger("seed")

CATEGORIES = [
    ("Kitchen & Home Appliances", "kitchen-appliances", ["air fryer", "electric kettle", "blender"]),
    ("Home Organization & Storage", "home-storage", ["storage organizer", "shoe rack", "vacuum storage bag"]),
    ("Electronics & Mobile Accessories", "electronics-accessories", ["wireless earbuds", "power bank", "phone case"]),
    ("Beauty & Personal Care", "beauty-personal-care", ["facial serum", "hair dryer", "makeup brush set"]),
    ("Fashion & Accessories", "fashion-accessories", ["crossbody bag", "sunglasses", "wallet"]),
    ("Baby & Kids Products", "baby-kids", ["baby feeding set", "kids water bottle", "baby carrier"]),
    ("Fitness & Sports", "fitness-sports", ["yoga mat", "resistance bands", "skipping rope"]),
    ("Automobile & Motorcycle Accessories", "auto-moto-accessories", ["motorcycle helmet", "car phone holder", "dash cam"]),
    ("Pet Products", "pet-products", ["dog leash", "cat litter box", "pet grooming brush"]),
    ("Office & Stationery", "office-stationery", ["gel pen set", "desk organizer", "notebook"]),
    ("Outdoor & Travel", "outdoor-travel", ["travel backpack", "camping light", "trekking pole"]),
    ("Lighting & Home Improvement", "lighting-home-improvement", ["led strip light", "solar lamp", "wall lamp"]),
    ("Toys & Games", "toys-games", ["building blocks", "rc car", "puzzle"]),
    ("Seasonal & Trending", "seasonal-trending", ["dashain decoration", "winter heater", "festival lights"]),
    ("Emerging Consumer Products", "emerging-consumer", ["smart gadget", "viral product", "new arrival gadget"]),
]

ROLES = [("admin", "Full access"), ("analyst", "Research & data entry"), ("viewer", "Read-only")]


def seed_all(db: Session) -> None:
    s = get_settings()
    for name, desc in ROLES:
        if db.execute(select(models.Role).where(models.Role.name == name)).scalar_one_or_none() is None:
            db.add(models.Role(name=name, description=desc))
    db.flush()

    admin_role = db.execute(select(models.Role).where(models.Role.name == "admin")).scalar_one()
    admin = db.execute(select(models.User).where(models.User.email == s.admin_email)).scalar_one_or_none()
    if admin is None:
        admin = models.User(email=s.admin_email, password_hash=hash_password(s.admin_password),
                            full_name="Administrator", role_id=admin_role.id)
        db.add(admin)
        db.flush()
        db.add(models.UserSettings(user_id=admin.id))
        log.info("bootstrap admin created: %s (change the password after first login)", s.admin_email)

    if db.get(models.AppSettings, 1) is None:
        db.add(models.AppSettings(id=1))

    for i, (name, slug, kws) in enumerate(CATEGORIES):
        cat = db.execute(select(models.Category).where(models.Category.slug == slug)).scalar_one_or_none()
        if cat is None:
            cat = models.Category(name=name, slug=slug, sort_order=i)
            db.add(cat)
            db.flush()
        for kw in kws:
            exists = db.execute(select(models.Keyword).where(
                models.Keyword.category_id == cat.id, models.Keyword.text == kw, models.Keyword.language == "en"
            )).scalar_one_or_none()
            if exists is None:
                db.add(models.Keyword(category_id=cat.id, text=kw, language="en"))
    db.commit()
    seed_sources(db)
    log.info("configuration seed complete (no research data seeded)")
