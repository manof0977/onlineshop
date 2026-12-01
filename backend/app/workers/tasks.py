"""Celery tasks: scan execution + maintenance."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select

from app import models
from app.core.logging import get_logger
from app.db import SessionLocal
from app.services.orchestrator import run_scan
from app.workers.celery_app import celery_app

log = get_logger("workers")


@celery_app.task(name="scans.run", bind=True, max_retries=0)
def run_scan_task(self, scan_id: int):
    run_scan(scan_id)
    return {"scan_id": scan_id, "status": "finished"}


@celery_app.task(name="maintenance.mark_stale")
def mark_stale_sources():
    db = SessionLocal()
    try:
        cutoff = datetime.now(timezone.utc) - timedelta(days=7)
        rows = db.execute(
            select(models.ResearchSource).where(
                models.ResearchSource.last_success_at.is_not(None),
                models.ResearchSource.last_success_at < cutoff,
            )
        ).scalars().all()
        for r in rows:
            state = dict(r.rate_limit_state or {})
            state["stale_data"] = True
            r.rate_limit_state = state
        db.commit()
        return {"marked_stale": len(rows)}
    finally:
        db.close()


@celery_app.task(name="maintenance.cleanup_notifications")
def cleanup_notifications():
    db = SessionLocal()
    try:
        cutoff = datetime.now(timezone.utc) - timedelta(days=90)
        result = db.execute(delete(models.Notification).where(models.Notification.created_at < cutoff, models.Notification.read == True))  # noqa: E712
        db.commit()
        return {"deleted": result.rowcount}
    finally:
        db.close()
