"""Audit logging helper."""
from __future__ import annotations

from sqlalchemy.orm import Session

from app import models
from app.core.logging import redact


def audit(db: Session, user_id: int | None, action: str, entity: str = "", entity_id: str | int = "",
          detail: dict | None = None, ip: str = "") -> None:
    safe = {}
    for k, v in (detail or {}).items():
        safe[k] = redact(str(v))[:500] if isinstance(v, str) else v
    db.add(models.AuditLog(user_id=user_id, action=action, entity=entity, entity_id=str(entity_id), detail=safe, ip=ip))
    db.commit()
