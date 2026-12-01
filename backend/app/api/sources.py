from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models
from app.api.schemas import CredentialCreate, SourceConfigUpdate
from app.api.serializers import source_dict
from app.connectors.registry import get_connector
from app.core.crypto import encrypt_secret
from app.core.security import get_current_user, require_role
from app.db import get_db
from app.services.audit import audit

router = APIRouter(prefix="/api/sources", tags=["sources"])


@router.get("")
def list_sources(user=Depends(get_current_user), db: Session = Depends(get_db)):
    sources = db.execute(select(models.ResearchSource).order_by(models.ResearchSource.id)).scalars().all()
    items = []
    for s in sources:
        conf = db.execute(select(models.SourceConfiguration).where(models.SourceConfiguration.source_id == s.id)).scalar_one_or_none()
        creds = db.execute(select(models.SourceCredential.label).where(models.SourceCredential.source_id == s.id)).scalars().all()
        items.append(source_dict(s, config=conf.config if conf else {}, credential_labels=list(creds)))
    return {"items": items}


@router.post("/{source_id}/test")
def test_source(source_id: int, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    s = db.get(models.ResearchSource, source_id)
    if s is None:
        raise HTTPException(404, "Source not found")
    if s.access_mode in ("csv", "manual"):
        s.access_status = "ok"
        db.commit()
        return {"key": s.key, "status": "ok", "message": "Local import channel — always available"}
    connector = get_connector(db, s.key)
    if connector is None:
        raise HTTPException(400, f"No connector implementation registered for '{s.key}'")
    problems = connector.validate_configuration()
    if problems:
        return {"key": s.key, "status": "error", "message": "; ".join(problems)}
    try:
        result = connector.check_access()
    except Exception as e:
        connector.report_error(f"check_access crashed: {type(e).__name__}: {e}")
        db.commit()
        return {"key": s.key, "status": "error", "message": f"{type(e).__name__}: {e}"}
    connector.mark_status(result)
    db.commit()
    audit(db, user.id, "source.tested", entity="source", entity_id=s.key, detail={"status": result.status})
    return {"key": s.key, "status": result.status, "message": result.message,
            "last_success_at": s.last_success_at.isoformat() if s.last_success_at else None}


@router.put("/{source_id}")
def update_source(source_id: int, body: SourceConfigUpdate, user=Depends(require_role("admin")), db: Session = Depends(get_db)):
    s = db.get(models.ResearchSource, source_id)
    if s is None:
        raise HTTPException(404, "Source not found")
    if body.enabled is not None:
        s.enabled = body.enabled
    if body.access_mode is not None:
        s.access_mode = body.access_mode
    if body.notes is not None:
        s.notes = body.notes
    if body.config is not None:
        conf = db.execute(select(models.SourceConfiguration).where(models.SourceConfiguration.source_id == s.id)).scalar_one_or_none()
        if conf is None:
            conf = models.SourceConfiguration(source_id=s.id, config=body.config)
            db.add(conf)
        else:
            conf.config = body.config
    db.commit()
    audit(db, user.id, "source.updated", entity="source", entity_id=s.key)
    return source_dict(s, config=body.config)


@router.post("/{source_id}/credentials")
def add_credential(source_id: int, body: CredentialCreate, user=Depends(require_role("admin")), db: Session = Depends(get_db)):
    s = db.get(models.ResearchSource, source_id)
    if s is None:
        raise HTTPException(404, "Source not found")
    cred = models.SourceCredential(source_id=s.id, label=body.label, encrypted_value=encrypt_secret(body.value))
    db.add(cred)
    db.commit()
    audit(db, user.id, "source.credential_added", entity="source", entity_id=s.key, detail={"label": body.label})
    return {"ok": True, "label": body.label, "note": "Stored encrypted; value is never returned by the API."}


@router.delete("/{source_id}/credentials/{credential_id}")
def delete_credential(source_id: int, credential_id: int, user=Depends(require_role("admin")), db: Session = Depends(get_db)):
    cred = db.get(models.SourceCredential, credential_id)
    if cred is None or cred.source_id != source_id:
        raise HTTPException(404, "Credential not found")
    db.delete(cred)
    db.commit()
    audit(db, user.id, "source.credential_deleted", entity="source_credential", entity_id=credential_id)
    return {"ok": True}
