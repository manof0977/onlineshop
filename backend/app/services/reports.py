"""Report generation + CSV/Excel export from verified database records only."""
from __future__ import annotations

import csv
import io
from datetime import datetime, timezone

from openpyxl import Workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models


def _latest_scores(db: Session) -> list[models.OpportunityScore]:
    rows = db.execute(select(models.OpportunityScore).order_by(models.OpportunityScore.created_at.desc())).scalars().all()
    seen: set[int] = set()
    out = []
    for r in rows:
        if r.product_id not in seen:
            seen.add(r.product_id)
            out.append(r)
    return out


def build_scan_report(db: Session, job: models.ScanJob) -> models.Report:
    scores = _latest_scores(db)
    opportunities = []
    for s in sorted(scores, key=lambda x: x.score, reverse=True)[:50]:
        p = db.get(models.Product, s.product_id)
        if p is None:
            continue
        best_match = db.execute(
            select(models.ProductMatch).where(models.ProductMatch.product_id == p.id)
            .order_by(models.ProductMatch.overall_confidence.desc()).limit(1)
        ).scalar_one_or_none()
        cn = db.get(models.SupplierListing, best_match.supplier_listing_id) if best_match else None
        supplier = db.get(models.Supplier, cn.supplier_id) if cn else None
        calc = db.execute(
            select(models.LandedCostCalculation).where(models.LandedCostCalculation.product_id == p.id)
            .order_by(models.LandedCostCalculation.id.desc()).limit(1)
        ).scalar_one_or_none()
        listings = db.execute(select(models.MarketplaceListing).where(models.MarketplaceListing.product_id == p.id)).scalars().all()
        prices = [float(l.price_npr) for l in listings if l.price_npr is not None]
        normal = (calc.scenarios or {}).get("normal", {}) if calc else {}
        opportunities.append({
            "product_id": p.id, "product": p.canonical_title, "score": s.score, "band": s.band,
            "data_confidence": s.data_confidence, "missing_inputs": s.missing_inputs,
            "nepal_price_range_npr": [min(prices), max(prices)] if prices else None,
            "competing_listings": len(listings),
            "china_match": {
                "classification": best_match.classification, "confidence": best_match.overall_confidence,
                "supplier": supplier.name if supplier else None,
                "supplier_verification": supplier.verification_status if supplier else "unavailable",
                "indicative_price": float(cn.indicative_price) if cn and cn.indicative_price is not None else None,
                "currency": cn.currency if cn else None, "moq": cn.moq if cn else None,
                "url": cn.source_url if cn else None,
            } if best_match else None,
            "landed_cost": {
                "per_unit_npr": normal.get("per_unit_landed_cost_npr"),
                "net_margin_pct": normal.get("net_profit_margin_pct"),
                "net_profit_total_npr": normal.get("total_expected_net_profit_npr"),
                "warnings": normal.get("warnings", []),
                "price_basis": (calc.inputs or {}).get("price_basis") if calc else None,
            } if calc else None,
            "is_demo": p.is_demo,
        })

    errors = db.execute(select(models.ScanJobError).where(models.ScanJobError.scan_id == job.id)).scalars().all()
    content = {
        "scan_public_id": job.public_id,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "summary": job.summary or {},
        "opportunities": opportunities,
        "source_failures": [{"source": e.source_key, "stage": e.stage, "message": e.message} for e in errors[:100]],
        "disclaimers": [
            "Opportunity scores are research prioritizations, not profitability guarantees.",
            "Supplier listing prices are indicative unless a verified quotation exists.",
            "Review counts are popularity signals, not units sold.",
            "Google Trends values are relative interest, not search volumes.",
            "Costs marked estimated require verification before purchasing decisions.",
        ],
    }
    report = models.Report(scan_id=job.id, title=f"Research report — scan {job.public_id[:8]}",
                           kind="scan_summary", content=content, created_by=job.requested_by)
    db.add(report)
    db.commit()
    return report


def opportunities_csv(db: Session) -> str:
    scores = _latest_scores(db)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["product_id", "product", "score", "band", "data_confidence", "missing_inputs",
                     "nepal_min_npr", "nepal_max_npr", "competing_listings", "match_classification",
                     "match_confidence", "supplier", "indicative_price", "currency", "moq",
                     "landed_per_unit_npr", "net_margin_pct", "price_basis", "is_demo"])
    for s in sorted(scores, key=lambda x: x.score, reverse=True):
        p = db.get(models.Product, s.product_id)
        if p is None:
            continue
        listings = db.execute(select(models.MarketplaceListing).where(models.MarketplaceListing.product_id == p.id)).scalars().all()
        prices = [float(l.price_npr) for l in listings if l.price_npr is not None]
        m = db.execute(select(models.ProductMatch).where(models.ProductMatch.product_id == p.id)
                       .order_by(models.ProductMatch.overall_confidence.desc()).limit(1)).scalar_one_or_none()
        cn = db.get(models.SupplierListing, m.supplier_listing_id) if m else None
        sup = db.get(models.Supplier, cn.supplier_id) if cn else None
        calc = db.execute(select(models.LandedCostCalculation).where(models.LandedCostCalculation.product_id == p.id)
                          .order_by(models.LandedCostCalculation.id.desc()).limit(1)).scalar_one_or_none()
        normal = (calc.scenarios or {}).get("normal", {}) if calc else {}
        writer.writerow([
            p.id, p.canonical_title, s.score, s.band, s.data_confidence, ";".join(s.missing_inputs),
            min(prices) if prices else "", max(prices) if prices else "", len(listings),
            m.classification if m else "", m.overall_confidence if m else "",
            sup.name if sup else "", float(cn.indicative_price) if cn and cn.indicative_price is not None else "",
            cn.currency if cn else "", cn.moq if cn else "",
            normal.get("per_unit_landed_cost_npr", ""), normal.get("net_profit_margin_pct", ""),
            (calc.inputs or {}).get("price_basis", "") if calc else "", p.is_demo,
        ])
    return buf.getvalue()


def report_xlsx(db: Session, report: models.Report) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Opportunities"
    headers = ["Product", "Score", "Band", "Confidence", "Nepal price range (NPR)", "Competitors",
               "China match", "Supplier", "Indicative price", "MOQ", "Landed/unit (NPR)", "Net margin %", "Missing inputs", "Demo data?"]
    ws.append(headers)
    for opp in report.content.get("opportunities", []):
        cm = opp.get("china_match") or {}
        lc = opp.get("landed_cost") or {}
        pr = opp.get("nepal_price_range_npr")
        ws.append([
            opp["product"], opp["score"], opp["band"], opp["data_confidence"],
            f"{pr[0]:,.0f}–{pr[1]:,.0f}" if pr else "Unavailable",
            opp["competing_listings"], cm.get("classification", "Unavailable"),
            cm.get("supplier", "Unavailable"),
            f"{cm.get('indicative_price')} {cm.get('currency')}" if cm.get("indicative_price") is not None else "Unavailable",
            cm.get("moq") if cm.get("moq") is not None else "Unavailable",
            lc.get("per_unit_npr") if lc.get("per_unit_npr") is not None else "Unavailable",
            lc.get("net_margin_pct") if lc.get("net_margin_pct") is not None else "Unavailable",
            "; ".join(opp.get("missing_inputs", [])), "YES — synthetic" if opp.get("is_demo") else "no",
        ])
    ws2 = wb.create_sheet("Source failures")
    ws2.append(["Source", "Stage", "Message"])
    for f in report.content.get("source_failures", []):
        ws2.append([f.get("source"), f.get("stage"), f.get("message")])
    ws3 = wb.create_sheet("Summary & disclaimers")
    ws3.append(["Key", "Value"])
    for k, v in (report.content.get("summary") or {}).items():
        ws3.append([k, str(v)])
    ws3.append([])
    for d in report.content.get("disclaimers", []):
        ws3.append(["Disclaimer", d])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
