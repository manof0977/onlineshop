from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models
from app.api.schemas import ScanCreate
from app.api.serializers import scan_dict
from app.core.security import get_current_user, require_role
from app.db import get_db
from app.services.audit import audit
from app.services.orchestrator import create_scan
from app.services.task_runner import enqueue_scan, resolve_runner_mode

router = APIRouter(prefix="/api/scans", tags=["scans"])


def _get_scan(db: Session, scan_id: str) -> models.ScanJob:
    job = db.execute(select(models.ScanJob).where(models.ScanJob.public_id == scan_id)).scalar_one_or_none()
    if job is None and scan_id.isdigit():
        job = db.get(models.ScanJob, int(scan_id))
    if job is None:
        raise HTTPException(404, "Scan not found")
    return job


@router.post("")
def start_scan(body: ScanCreate, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    try:
        job = create_scan(db, user, body.model_dump(exclude_none=True))
    except ValueError as e:
        raise HTTPException(409, str(e))
    mode = enqueue_scan(job.id)
    job.runner_mode = mode
    db.commit()
    audit(db, user.id, "scan.started", entity="scan", entity_id=job.public_id, detail={"config": job.config})
    return scan_dict(job)


@router.get("")
def list_scans(page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
               status: str | None = None, user=Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(models.ScanJob).order_by(models.ScanJob.id.desc())
    if status:
        stmt = stmt.where(models.ScanJob.status == status)
    total = len(db.execute(stmt).scalars().all())
    jobs = db.execute(stmt.offset((page - 1) * page_size).limit(page_size)).scalars().all()
    return {"total": total, "page": page, "page_size": page_size, "items": [scan_dict(j) for j in jobs]}


@router.get("/{scan_id}")
def get_scan(scan_id: str, user=Depends(get_current_user), db: Session = Depends(get_db)):
    job = _get_scan(db, scan_id)
    stages = db.execute(select(models.ScanJobStage).where(models.ScanJobStage.scan_id == job.id)
                        .order_by(models.ScanJobStage.stage_no)).scalars().all()
    errors = db.execute(select(models.ScanJobError).where(models.ScanJobError.scan_id == job.id)
                        .order_by(models.ScanJobError.id.desc()).limit(100)).scalars().all()
    tasks = db.execute(select(models.ScanTask).where(models.ScanTask.scan_id == job.id)
                       .order_by(models.ScanTask.id)).scalars().all()
    return scan_dict(job, stages=stages, errors=errors, tasks=tasks)


@router.post("/{scan_id}/pause")
def pause_scan(scan_id: str, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    job = _get_scan(db, scan_id)
    if job.status not in ("pending", "running"):
        raise HTTPException(409, f"Cannot pause a {job.status} scan")
    job.pause_requested = True
    db.commit()
    audit(db, user.id, "scan.pause_requested", entity="scan", entity_id=job.public_id)
    return {"ok": True, "status": job.status, "pause_requested": True}


@router.post("/{scan_id}/resume")
def resume_scan(scan_id: str, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    job = _get_scan(db, scan_id)
    if job.status != "paused":
        raise HTTPException(409, f"Only paused scans can be resumed (current: {job.status})")
    job.status = "pending"
    job.pause_requested = False
    db.commit()
    mode = enqueue_scan(job.id)
    job.runner_mode = mode
    db.commit()
    audit(db, user.id, "scan.resumed", entity="scan", entity_id=job.public_id)
    return scan_dict(job)


@router.post("/{scan_id}/cancel")
def cancel_scan(scan_id: str, user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    job = _get_scan(db, scan_id)
    if job.status in ("completed", "failed", "cancelled"):
        raise HTTPException(409, f"Scan already {job.status}")
    job.cancel_requested = True
    if job.status == "pending":
        job.status = "cancelled"
    db.commit()
    audit(db, user.id, "scan.cancel_requested", entity="scan", entity_id=job.public_id)
    return {"ok": True, "status": job.status, "cancel_requested": True}


@router.get("/meta/runner")
def runner_info(user=Depends(get_current_user)):
    return {"runner_mode": resolve_runner_mode()}
