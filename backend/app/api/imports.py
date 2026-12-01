from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.api.schemas import BasketCreate, BasketItemCreate
from app.api.serializers import iso
from app.core.security import get_current_user, require_role
from app.db import get_db
from app.services.audit import audit
from app.services.budget import evaluate_basket
from app.services.csv_import import IMPORT_TYPES, commit_import, parse_csv, preview_import
from app import models
from sqlalchemy import select

router = APIRouter(prefix="/api", tags=["import & budget"])

MAX_UPLOAD_BYTES = 5 * 1024 * 1024


@router.post("/import/csv")
async def import_csv(
    file: UploadFile = File(...),
    import_type: str = Form(...),
    commit: bool = Form(False),
    is_demo: bool = Form(False),
    source_name: str = Form("csv_upload"),
    region: str = Form("NP"),
    user=Depends(require_role("admin", "analyst")),
    db: Session = Depends(get_db),
):
    content = await file.read()
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "CSV exceeds 5 MB limit")
    rows = parse_csv(content)
    if not rows:
        raise HTTPException(422, "CSV is empty or has no data rows")
    try:
        preview = preview_import(rows, import_type)
    except ValueError as e:
        raise HTTPException(422, str(e))
    if not commit:
        return {"mode": "preview", **preview}
    if not preview["valid"]:
        raise HTTPException(422, {"message": "CSV has validation errors", "errors": preview["errors"]})
    result = commit_import(db, rows, import_type, source_name=source_name or file.filename or "csv_upload",
                           is_demo=is_demo, user_id=user.id, region=region)
    return {"mode": "commit", **result}


@router.get("/import/templates/{import_type}")
def import_template(import_type: str, user=Depends(get_current_user)):
    templates = {
        "marketplace": "title,url,price_npr,original_price_npr,seller_name,brand,category,rating,review_count,availability,search_keyword,search_position,spec_material,spec_capacity\n",
        "suppliers": "supplier_name,title,url,indicative_price,currency,moq,material,dimensions,weight_kg,packaging,location,lead_time_days,shipping_info,spec_color\n",
        "trends": "Week,air fryer\n2025-01-05,45\n2025-01-12,52\n",
        "fx": "base,quote,rate,rate_date,source_url,verified\nCNY,NPR,18.65,2026-11-28,https://www.nrb.org.np,false\n",
        "customs": "hs_code,description,duty_pct,vat_pct,excise_pct,effective_date,source_url,verified,notes\n",
        "shipping": "mode,route,rate_per_kg,currency,min_charge,chargeable_basis,effective_date,source_url,verified\nair,CN->NP,6.5,USD,50,actual_weight,2026-11-01,,false\n",
    }
    if import_type not in templates:
        raise HTTPException(404, f"Unknown type. Valid: {', '.join(IMPORT_TYPES)}")
    from fastapi.responses import PlainTextResponse
    return PlainTextResponse(templates[import_type], media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="{import_type}-template.csv"'})


# ---- Budget baskets ----
@router.get("/baskets")
def list_baskets(user=Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(select(models.InventoryBasket).order_by(models.InventoryBasket.id.desc())).scalars().all()
    return {"items": [{"id": b.id, "name": b.name, "budget_npr": float(b.budget_npr),
                       "notes": b.notes, "created_at": iso(b.created_at)} for b in rows]}


@router.post("/baskets")
def create_basket(body: BasketCreate, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    b = models.InventoryBasket(name=body.name, budget_npr=body.budget_npr, notes=body.notes, created_by=user.id)
    db.add(b)
    db.commit()
    return {"id": b.id}


@router.get("/baskets/{basket_id}")
def get_basket(basket_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    b = db.get(models.InventoryBasket, basket_id)
    if b is None:
        raise HTTPException(404, "Basket not found")
    return evaluate_basket(db, b)


@router.post("/baskets/{basket_id}/items")
def add_basket_item(basket_id: int, body: BasketItemCreate, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    if db.get(models.InventoryBasket, basket_id) is None:
        raise HTTPException(404, "Basket not found")
    if db.get(models.Product, body.product_id) is None:
        raise HTTPException(404, "Product not found")
    item = models.InventoryBasketItem(basket_id=basket_id, **body.model_dump())
    db.add(item)
    db.commit()
    return {"id": item.id}


@router.delete("/baskets/{basket_id}/items/{item_id}")
def remove_basket_item(basket_id: int, item_id: int, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    item = db.get(models.InventoryBasketItem, item_id)
    if item is None or item.basket_id != basket_id:
        raise HTTPException(404, "Item not found")
    db.delete(item)
    db.commit()
    return {"ok": True}


@router.delete("/baskets/{basket_id}")
def delete_basket(basket_id: int, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    b = db.get(models.InventoryBasket, basket_id)
    if b is None:
        raise HTTPException(404, "Basket not found")
    for item in db.execute(select(models.InventoryBasketItem).where(models.InventoryBasketItem.basket_id == basket_id)).scalars().all():
        db.delete(item)
    db.delete(b)
    db.commit()
    return {"ok": True}
