from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session
import io

from app import models
from app.api.serializers import iso
from app.core.security import get_current_user, require_role
from app.db import get_db
from app.services.reports import opportunities_csv, report_xlsx

router = APIRouter(prefix="/api/reports", tags=["reports"])


@router.get("")
def list_reports(user=Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(select(models.Report).order_by(models.Report.id.desc()).limit(100)).scalars().all()
    return {"items": [{"id": r.id, "scan_id": r.scan_id, "title": r.title, "kind": r.kind,
                       "created_at": iso(r.created_at),
                       "opportunity_count": len(r.content.get("opportunities", []))} for r in rows]}


@router.post("/generate")
def generate_report(user=Depends(require_role("admin", "analyst")), db: Session = Depends(get_db)):
    from app.services.reports import build_scan_report
    latest_scan = db.execute(select(models.ScanJob).order_by(models.ScanJob.id.desc()).limit(1)).scalar_one_or_none()
    if latest_scan is None:
        raise HTTPException(409, "No scan exists yet — run a scan first")
    report = build_scan_report(db, latest_scan)
    return {"id": report.id, "title": report.title}


@router.get("/{report_id}")
def get_report(report_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    r = db.get(models.Report, report_id)
    if r is None:
        raise HTTPException(404, "Report not found")
    return {"id": r.id, "scan_id": r.scan_id, "title": r.title, "kind": r.kind,
            "content": r.content, "created_at": iso(r.created_at)}


@router.get("/{report_id}/export.xlsx")
def export_report_xlsx(report_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    r = db.get(models.Report, report_id)
    if r is None:
        raise HTTPException(404, "Report not found")
    data = report_xlsx(db, r)
    return Response(content=data,
                    media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="report-{report_id}.xlsx"'})


@router.get("/export/opportunities.csv")
def export_opportunities_csv(user=Depends(get_current_user), db: Session = Depends(get_db)):
    csv_text = opportunities_csv(db)
    return StreamingResponse(io.StringIO(csv_text), media_type="text/csv",
                             headers={"Content-Disposition": 'attachment; filename="opportunities.csv"'})
