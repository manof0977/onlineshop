"""Research orchestrator: 10-stage resumable scan pipeline.

Manual trigger by default. Pause/resume/cancel via DB flags checked between
work units. Per-source failures are isolated and recorded; previously
collected data is never erased. Resource limits (runtime, requests, pages)
are enforced. 'Unlimited' discovery means: continue until coverage completes
or a configured limit is hit — never infinite execution.
"""
from __future__ import annotations

import threading
import time
import traceback
from datetime import datetime, timezone
from statistics import median

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import models
from app.connectors.registry import get_connector
from app.core.config import get_settings
from app.core.logging import get_logger, redact
from app.db import SessionLocal
from app.finance.landed_cost import LandedCostInputs, calculate_landed_cost
from app.finance.reference_data import customs_for_hs, latest_fx_rate, latest_shipping_rate
from app.services import matching, ranking, scoring
from app.services.demand import refresh_demand_signals
from app.services.normalize import find_or_create_product

log = get_logger("orchestrator")

STAGES = [
    (1, "create_scan", "Create scan job"),
    (2, "nepal_discovery", "Nepal market discovery"),
    (3, "trend_discovery", "Trend discovery"),
    (4, "normalization", "Product normalization"),
    (5, "depth_selection", "Balanced depth selection"),
    (6, "china_discovery", "China supplier discovery & matching"),
    (7, "landed_cost", "Landed cost calculation"),
    (8, "opportunity_scoring", "Opportunity scoring"),
    (9, "report", "Report generation"),
    (10, "completion", "Scan completion"),
]

_running_lock = threading.Lock()
_running_ids: set[int] = set()


class PauseRequested(Exception):
    pass


class CancelRequested(Exception):
    pass


class RuntimeLimitReached(Exception):
    pass


class RequestBudgetExhausted(Exception):
    pass


def utcnow():
    return datetime.now(timezone.utc)


def _aware(dt: datetime | None) -> datetime | None:
    """SQLite returns naive datetimes; normalize to UTC-aware for arithmetic."""
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


def _duration(started: datetime | None, finished: datetime | None) -> float | None:
    s, f = _aware(started), _aware(finished)
    if s is None or f is None:
        return None
    return round((f - s).total_seconds(), 2)


def create_scan(db: Session, user: models.User, config: dict) -> models.ScanJob:
    settings = get_settings()
    app_settings = db.get(models.AppSettings, 1)
    limits = {**(app_settings.resource_limits if app_settings else {}), **(config.get("resource_limits") or {})}

    allow_dup = config.get("allow_duplicate") or (app_settings.allow_duplicate_scans if app_settings else False)
    if not allow_dup:
        active = db.execute(
            select(models.ScanJob).where(models.ScanJob.status.in_(["pending", "running", "paused"]))
        ).scalars().first()
        if active:
            raise ValueError(f"Scan {active.public_id} is already {active.status}. Pause/cancel it or enable duplicate scans in Settings.")

    category_ids = config.get("category_ids")
    if category_ids:
        categories = db.execute(select(models.Category).where(models.Category.id.in_(category_ids))).scalars().all()
    else:
        categories = db.execute(select(models.Category).where(models.Category.is_active == True)).scalars().all()  # noqa: E712
    if not categories:
        raise ValueError("No active categories configured")

    source_keys = config.get("source_keys")
    sources = db.execute(select(models.ResearchSource).where(models.ResearchSource.enabled == True)).scalars().all()  # noqa: E712
    if source_keys:
        sources = [s for s in sources if s.key in source_keys]
    nepal_sources = [s for s in sources if s.kind == "nepal_market"]
    china_sources = [s for s in sources if s.kind == "china_supplier"]
    trend_sources = [s for s in sources if s.kind == "trends"]

    depth = config.get("depth") or (app_settings.research_depth if app_settings else "balanced")
    deep_threshold = config.get("deep_threshold")
    if deep_threshold is None:  # 0 is a valid explicit threshold — do not treat as falsy
        deep_threshold = app_settings.deep_research_threshold if app_settings else 55.0
    job = models.ScanJob(
        status="pending", trigger="manual", config={
            "category_ids": [c.id for c in categories],
            "category_names": [c.name for c in categories],
            "nepal_sources": [s.key for s in nepal_sources],
            "china_sources": [s.key for s in china_sources],
            "trend_sources": [s.key for s in trend_sources],
            "depth": depth,
            "deep_threshold": deep_threshold,
            "resource_limits": limits,
            "keyword_limit_per_category": config.get("keyword_limit_per_category", 3),
        },
        requested_by=user.id,
        progress={"stage": 0, "stage_name": "queued", "percent": 0, "requests_used": 0,
                  "max_requests": limits.get("max_requests", settings.scan_max_requests)},
    )
    db.add(job)
    db.flush()

    for no, key, name in STAGES:
        db.add(models.ScanJobStage(scan_id=job.id, stage_no=no, name=name, status="pending"))

    # Stage 2 tasks: nepal source x category x keyword
    kw_limit = job.config["keyword_limit_per_category"]
    for s in nepal_sources:
        for c in categories:
            kws = db.execute(
                select(models.Keyword).where(models.Keyword.category_id == c.id, models.Keyword.is_active == True, models.Keyword.language == "en").limit(kw_limit)  # noqa: E712
            ).scalars().all()
            for k in kws or [models.Keyword(text=c.name)]:
                db.add(models.ScanTask(scan_id=job.id, source_key=s.key, category_id=c.id, keyword=k.text, stage="nepal_discovery"))
    # Stage 3 tasks: one trend keyword per category
    for s in trend_sources:
        for c in categories:
            k = db.execute(
                select(models.Keyword).where(models.Keyword.category_id == c.id, models.Keyword.is_active == True, models.Keyword.language == "en").limit(1)  # noqa: E712
            ).scalar_one_or_none()
            db.add(models.ScanTask(scan_id=job.id, source_key=s.key, category_id=c.id, keyword=k.text if k else c.name, stage="trend_discovery"))
    db.commit()
    return job


def _checkpoint(db: Session, job: models.ScanJob, started: float, limits: dict) -> None:
    db.refresh(job)
    if job.cancel_requested:
        raise CancelRequested()
    if job.pause_requested:
        raise PauseRequested()
    max_runtime = float(limits.get("max_runtime_seconds", 3600))
    if time.monotonic() - started > max_runtime:
        raise RuntimeLimitReached(f"Max runtime {max_runtime}s reached")
    max_requests = int(limits.get("max_requests", 500))
    if job.requests_used >= max_requests:
        raise RequestBudgetExhausted(f"Request budget {max_requests} exhausted")


def _stage(db: Session, job: models.ScanJob, no: int) -> models.ScanJobStage:
    return db.execute(
        select(models.ScanJobStage).where(models.ScanJobStage.scan_id == job.id, models.ScanJobStage.stage_no == no)
    ).scalar_one()


def _set_stage(db: Session, job: models.ScanJob, no: int, status: str, **kw) -> None:
    st = _stage(db, job, no)
    st.status = status
    for k, v in kw.items():
        setattr(st, k, v)
    if status == "running" and st.started_at is None:
        st.started_at = utcnow()
    if status in ("done", "failed", "skipped", "partial"):
        st.finished_at = utcnow()
    percent = 100.0 if (no == len(STAGES) and status == "done") else round((no - 1) / len(STAGES) * 100, 1)
    job.progress = {**(job.progress or {}), "stage": no, "stage_name": st.name,
                    "percent": percent, "requests_used": job.requests_used}
    db.commit()


def _log_error(db: Session, job: models.ScanJob, source_key: str | None, stage: str, message: str) -> None:
    db.add(models.ScanJobError(scan_id=job.id, source_key=source_key, stage=stage, message=redact(message)[:2000]))
    db.commit()


def _scan_products(db: Session, job: models.ScanJob) -> list[models.Product]:
    """Scope = products in the scan's configured categories, plus products whose
    listings were observed under this scan's keywords (covers uncategorized imports).
    Falls back to the full imported catalog when nothing matches (e.g., all live
    sources restricted) so imported data is always analyzed."""
    cat_ids = set(job.config.get("category_ids") or [])
    kws = db.execute(select(models.ScanTask.keyword).where(models.ScanTask.scan_id == job.id)).scalars().all()
    kw_set = {k.lower() for k in kws}
    product_ids: set[int] = set()
    if cat_ids:
        product_ids |= set(db.execute(
            select(models.Product.id).where(models.Product.category_id.in_(cat_ids))
        ).scalars().all())
    if kw_set:
        product_ids |= set(db.execute(
            select(models.MarketplaceListing.product_id).where(
                models.MarketplaceListing.product_id.is_not(None),
                func.lower(models.MarketplaceListing.search_keyword).in_(kw_set),
            )
        ).scalars().all())
    if not product_ids:
        product_ids = set(db.execute(select(models.Product.id)).scalars().all())
    return db.execute(select(models.Product).where(models.Product.id.in_(product_ids))).scalars().all()


def _run_discovery_stage(db: Session, job: models.ScanJob, stage_key: str, stage_no: int, started: float, limits: dict) -> dict:
    tasks = db.execute(
        select(models.ScanTask).where(
            models.ScanTask.scan_id == job.id, models.ScanTask.stage == stage_key,
            models.ScanTask.status.in_(["pending", "running", "failed"]),
        ).order_by(models.ScanTask.id)
    ).scalars().all()
    st = _stage(db, job, stage_no)
    st.items_total = len(tasks)
    st.items_done = sum(1 for t in tasks if t.status == "done")
    db.commit()

    access_cache: dict[str, object] = {}
    stats = {"done": 0, "restricted": 0, "failed": 0, "skipped": 0, "items": 0}
    max_pages = int(limits.get("max_pages_per_keyword", 5))
    nepal_limit = job.config.get("nepal_product_limit")

    for task in tasks:
        try:
            _checkpoint(db, job, started, limits)
        except (PauseRequested, CancelRequested, RuntimeLimitReached, RequestBudgetExhausted):
            raise
        connector = get_connector(db, task.source_key)
        if connector is None or not connector.source.enabled:
            task.status = "skipped"
            task.last_error = "Source disabled or unknown"
            stats["skipped"] += 1
            db.commit()
            continue

        if task.source_key not in access_cache:
            try:
                access = connector.check_access()
            except Exception as e:  # isolated per source
                access = None
                connector.report_error(f"check_access crashed: {type(e).__name__}: {e}")
                _log_error(db, job, task.source_key, stage_key, f"check_access: {e}")
            if access is not None:
                connector.mark_status(access)
                access_cache[task.source_key] = access
                if access.status != "ok":
                    _log_error(db, job, task.source_key, stage_key, f"{access.status}: {access.message}")
        access = access_cache.get(task.source_key)
        if access is not None and getattr(access, "status", "ok") != "ok":
            task.status = "restricted" if access.status == "restricted" else "failed"
            task.last_error = access.message[:1000]
            stats["restricted" if task.status == "restricted" else "failed"] += 1
            st.items_done += 1
            db.commit()
            continue

        task.status = "running"
        task.started_at = task.started_at or utcnow()
        task.attempts += 1
        db.commit()
        try:
            collected = 0
            cursor = task.cursor or {"page": 1}
            pages = 0
            while pages < max_pages:
                _checkpoint(db, job, started, limits)
                result = connector.fetch(task.keyword, cursor=cursor)
                job.requests_used += max(result.requests_used, 1)
                if result.restricted:
                    task.status = "restricted"
                    task.last_error = result.message[:1000]
                    _log_error(db, job, task.source_key, stage_key, result.message)
                    stats["restricted"] += 1
                    break
                if result.message and not result.items:
                    task.status = "failed"
                    task.last_error = result.message[:1000]
                    _log_error(db, job, task.source_key, stage_key, result.message)
                    stats["failed"] += 1
                    break
                saved = connector.save(result.items, scan_id=job.id, category_id=task.category_id)
                collected += saved
                stats["items"] += saved
                pages += 1
                cursor = result.next_cursor
                task.cursor = cursor or {}
                task.items_collected = collected
                db.commit()
                if cursor is None:
                    break
                if nepal_limit and collected >= int(nepal_limit):
                    break
            else:
                pass
            if task.status == "running":
                task.status = "done"
                task.finished_at = utcnow()
                stats["done"] += 1
            st.items_done += 1
            db.commit()
        except (PauseRequested, CancelRequested, RuntimeLimitReached, RequestBudgetExhausted):
            task.status = "pending"  # resumable
            db.commit()
            raise
        except Exception as e:
            db.rollback()
            task = db.get(models.ScanTask, task.id)
            task.status = "failed" if task.attempts >= 3 else "pending"
            task.last_error = redact(f"{type(e).__name__}: {e}")[:1000]
            stats["failed"] += 1
            _log_error(db, job, task.source_key, stage_key, f"{type(e).__name__}: {e}\n{traceback.format_exc()[-800:]}")
            db.commit()
    return stats


def _stage_normalization(db: Session, job: models.ScanJob) -> int:
    unlinked = db.execute(
        select(models.MarketplaceListing).where(models.MarketplaceListing.product_id.is_(None))
    ).scalars().all()
    for listing in unlinked:
        product = find_or_create_product(db, listing, category_id=None)
        listing.product_id = product.id
    db.commit()
    return len(unlinked)


def _stage_depth_selection(db: Session, job: models.ScanJob) -> list[models.Product]:
    app_settings = db.get(models.AppSettings, 1)
    weights = app_settings.scoring_weights if app_settings else None
    products = _scan_products(db, job)
    threshold = float(job.config.get("deep_threshold", 55.0))
    selected = []
    st = _stage(db, job, 5)
    st.items_total = len(products)
    db.commit()
    for p in products:
        refresh_demand_signals(db, p)
        preliminary = scoring.compute_opportunity(db, p, weights=weights, scan_id=job.id)
        p.research_status = "preliminary"
        if preliminary.score >= threshold or job.config.get("depth") == "deep":
            p.research_status = "deep_research"
            selected.append(p)
        st.items_done += 1
        db.commit()

    # Create stage-6 tasks for selected products x china sources
    china_keys = job.config.get("china_sources", [])
    for p in selected:
        for key in china_keys:
            kw = " ".join(p.normalized_title.split()[:5])
            existing = db.execute(
                select(models.ScanTask).where(
                    models.ScanTask.scan_id == job.id, models.ScanTask.stage == "china_discovery",
                    models.ScanTask.source_key == key, models.ScanTask.keyword == kw,
                    models.ScanTask.category_id == p.category_id,
                )
            ).scalar_one_or_none()
            if existing is None:
                db.add(models.ScanTask(scan_id=job.id, source_key=key, category_id=p.category_id,
                                       keyword=kw, stage="china_discovery", cursor={"product_id": p.id}))
    db.commit()
    return selected


def _stage_china(db: Session, job: models.ScanJob, started: float, limits: dict) -> dict:
    stats = _run_discovery_stage(db, job, "china_discovery", 6, started, limits)
    # Match ALL supplier candidates (incl. manual/CSV) against deep-research products.
    products = db.execute(
        select(models.Product).where(models.Product.research_status == "deep_research")
    ).scalars().all()
    matched = 0
    for p in products:
        matches = matching.match_product(db, p)
        if matches:
            ranking.rank_suppliers_for_product(db, p)
            matched += 1
        db.commit()
    stats["products_matched"] = matched
    return stats


def _stage_landed_cost(db: Session, job: models.ScanJob) -> dict:
    products = db.execute(
        select(models.Product).where(models.Product.research_status == "deep_research")
    ).scalars().all()
    computed, skipped = 0, []
    for p in products:
        best = db.execute(
            select(models.ProductMatch).where(
                models.ProductMatch.product_id == p.id,
                models.ProductMatch.classification.in_(["strong", "possible"]),
                models.ProductMatch.status != "manual_rejected",
            ).order_by(models.ProductMatch.supplier_rank.asc().nulls_last(), models.ProductMatch.overall_confidence.desc()).limit(1)
        ).scalar_one_or_none()
        if best is None:
            skipped.append({"product_id": p.id, "reason": "No strong/possible China match"})
            continue
        cn = db.get(models.SupplierListing, best.supplier_listing_id)
        quote = db.execute(
            select(models.SupplierQuote).where(
                models.SupplierQuote.product_id == p.id,
                models.SupplierQuote.verification_status.in_(["verified", "negotiated"]),
            ).order_by(models.SupplierQuote.id.desc()).limit(1)
        ).scalar_one_or_none()
        unit_price = float(quote.unit_price) if quote else (float(cn.indicative_price) if cn.indicative_price is not None else None)
        currency = quote.currency if quote else cn.currency
        if unit_price is None:
            skipped.append({"product_id": p.id, "reason": "Supplier price unavailable"})
            continue
        fx = latest_fx_rate(db, currency)
        if fx is None:
            skipped.append({"product_id": p.id, "reason": f"FX rate {currency}->NPR unavailable — add a sourced rate in Settings"})
            continue
        customs = customs_for_hs(db, (p.attributes or {}).get("hs_code") or (cn.specs or {}).get("hs_code"))
        shipping = latest_shipping_rate(db)
        listings = db.execute(select(models.MarketplaceListing).where(models.MarketplaceListing.product_id == p.id)).scalars().all()
        prices = [float(l.price_npr) for l in listings if l.price_npr is not None]
        selling = median(prices) if prices else 0.0
        qty = max(cn.moq or 10, 10)
        freight_npr = None
        freight_rate = None
        weight_total = None
        if shipping and cn.weight_kg:
            fx_ship = latest_fx_rate(db, shipping["currency"])
            if fx_ship:
                freight_rate = shipping["rate_per_kg"] * fx_ship["rate"]
                weight_total = cn.weight_kg * qty
        inputs = LandedCostInputs(
            unit_price=unit_price, quantity=qty, currency=currency, fx_rate_to_npr=fx["rate"],
            price_basis="verified" if quote else "indicative",
            freight_rate_per_kg_npr=freight_rate, chargeable_weight_kg=weight_total,
            hs_code=customs["hs_code"] if customs else None,
            duty_pct=customs["duty_pct"] if customs else 0,
            vat_pct=customs["vat_pct"] if customs else 0,
            excise_pct=customs["excise_pct"] if customs else 0,
            other_levies_pct=customs["other_levies_pct"] if customs else 0,
            other_levies_flat_npr=customs["other_levies_flat_npr"] if customs else 0,
            customs_verified=bool(customs and customs["verified"]),
            selling_price_npr=selling,
        )
        result = calculate_landed_cost(inputs)
        if customs is None:
            result["normal"]["warnings"].append("Customs rates unavailable for this product — duty/VAT modeled as 0. Add HS classification + rates before deciding.")
        db.add(models.LandedCostCalculation(
            product_id=p.id, supplier_listing_id=cn.id, quote_id=quote.id if quote else None,
            label=f"Auto estimate (scan {job.public_id[:8]})", inputs=result["inputs"],
            outputs=result["normal"], scenarios=result["scenarios"], version=result["version"],
        ))
        computed += 1
        db.commit()
    return {"computed": computed, "skipped": skipped}


def _stage_scoring(db: Session, job: models.ScanJob) -> int:
    app_settings = db.get(models.AppSettings, 1)
    weights = app_settings.scoring_weights if app_settings else None
    products = _scan_products(db, job)
    st = _stage(db, job, 8)
    st.items_total = len(products)
    db.commit()
    for p in products:
        scoring.compute_opportunity(db, p, weights=weights, scan_id=job.id)
        st.items_done += 1
        db.commit()
    return len(products)


def _build_report(db: Session, job: models.ScanJob) -> models.Report:
    from app.services.reports import build_scan_report
    return build_scan_report(db, job)


def run_scan(scan_id: int) -> None:
    """Execute (or resume) a scan. Safe to call from Celery or the dev thread runner."""
    with _running_lock:
        if scan_id in _running_ids:
            log.info("scan %s already running in this process; skipping", scan_id)
            return
        _running_ids.add(scan_id)
    db = SessionLocal()
    started = time.monotonic()
    final_status = "completed"
    try:
        job = db.get(models.ScanJob, scan_id)
        if job is None:
            return
        if job.status not in ("pending", "running", "paused"):
            return
        job.status = "running"
        # NOTE: do not clear pause_requested here — a pause may have been
        # requested between enqueue and worker pickup. Resume clears it.
        job.started_at = job.started_at or utcnow()
        job.finished_at = None
        db.commit()
        limits = job.config.get("resource_limits", {})
        _set_stage(db, job, 1, "done", started_at=utcnow(), finished_at=utcnow())

        # Stage 2
        _set_stage(db, job, 2, "running")
        try:
            stats2 = _run_discovery_stage(db, job, "nepal_discovery", 2, started, limits)
            _set_stage(db, job, 2, "done", detail=stats2)
        except (RuntimeLimitReached, RequestBudgetExhausted) as e:
            _set_stage(db, job, 2, "partial", detail={"limit": str(e)})
            _log_error(db, job, None, "nepal_discovery", str(e))
            final_status = "partial"

        # Stage 3
        if final_status != "partial":
            _set_stage(db, job, 3, "running")
            try:
                stats3 = _run_discovery_stage(db, job, "trend_discovery", 3, started, limits)
                _set_stage(db, job, 3, "done", detail=stats3)
            except (RuntimeLimitReached, RequestBudgetExhausted) as e:
                _set_stage(db, job, 3, "partial", detail={"limit": str(e)})
                final_status = "partial"
        else:
            _set_stage(db, job, 3, "skipped")

        # Stage 4
        _set_stage(db, job, 4, "running")
        n = _stage_normalization(db, job)
        _set_stage(db, job, 4, "done", detail={"newly_linked": n})

        # Stage 5
        _set_stage(db, job, 5, "running")
        selected = _stage_depth_selection(db, job)
        _set_stage(db, job, 5, "done", detail={"selected_for_deep": len(selected), "threshold": job.config.get("deep_threshold")})

        # Stage 6
        _set_stage(db, job, 6, "running")
        try:
            stats6 = _stage_china(db, job, started, limits)
            _set_stage(db, job, 6, "done", detail=stats6)
        except (RuntimeLimitReached, RequestBudgetExhausted) as e:
            _set_stage(db, job, 6, "partial", detail={"limit": str(e)})
            final_status = "partial"

        # Stage 7
        _set_stage(db, job, 7, "running")
        stats7 = _stage_landed_cost(db, job)
        _set_stage(db, job, 7, "done", detail=stats7)

        # Stage 8
        _set_stage(db, job, 8, "running")
        n8 = _stage_scoring(db, job)
        _set_stage(db, job, 8, "done", detail={"scored": n8})

        # Stage 9
        _set_stage(db, job, 9, "running")
        report = _build_report(db, job)
        _set_stage(db, job, 9, "done", detail={"report_id": report.id})

        # Stage 10: summary
        _set_stage(db, job, 10, "running")
        summary = _summarize(db, job, final_status)
        job.summary = summary
        job.status = final_status
        job.finished_at = utcnow()
        job.duration_seconds = _duration(job.started_at, job.finished_at)
        job.progress = {**(job.progress or {}), "percent": 100, "stage": 10, "stage_name": "completed"}
        db.add(models.Notification(
            user_id=job.requested_by, kind="scan_complete",
            title=f"Scan {job.public_id[:8]} {final_status}",
            body=f"{summary['products_discovered']} listings, {summary['unique_products']} products, "
                 f"{summary['high_opportunity']} high-opportunity. {summary['sources_restricted_or_failed']} sources restricted/failed.",
        ))
        db.commit()
        _set_stage(db, job, 10, "done", detail=summary)
    except PauseRequested:
        job = db.get(models.ScanJob, scan_id)
        job.status = "paused"
        job.pause_requested = False
        db.commit()
        log.info("scan %s paused", scan_id)
    except CancelRequested:
        job = db.get(models.ScanJob, scan_id)
        job.status = "cancelled"
        job.finished_at = utcnow()
        job.duration_seconds = _duration(job.started_at, job.finished_at)
        job.summary = _summarize(db, job, "cancelled")
        db.commit()
        log.info("scan %s cancelled", scan_id)
    except Exception as e:
        db.rollback()
        job = db.get(models.ScanJob, scan_id)
        if job:
            job.status = "failed"
            job.finished_at = utcnow()
            _log_error(db, job, None, "orchestrator", f"{type(e).__name__}: {e}\n{traceback.format_exc()[-1500:]}")
            db.commit()
        log.exception("scan %s failed", scan_id)
    finally:
        db.close()
        with _running_lock:
            _running_ids.discard(scan_id)


def _summarize(db: Session, job: models.ScanJob, status: str) -> dict:
    tasks = db.execute(select(models.ScanTask).where(models.ScanTask.scan_id == job.id)).scalars().all()
    errors = db.execute(select(models.ScanJobError).where(models.ScanJobError.scan_id == job.id)).scalars().all()
    listings_count = db.execute(select(func.count(models.MarketplaceListing.id))).scalar() or 0
    products_count = db.execute(select(func.count(models.Product.id))).scalar() or 0
    deep = db.execute(select(func.count(models.Product.id)).where(models.Product.research_status == "deep_research")).scalar() or 0
    matches = db.execute(select(func.count(models.ProductMatch.id)).where(models.ProductMatch.classification.in_(["strong", "possible"]))).scalar() or 0
    verify = db.execute(select(func.count(models.Product.id)).where(models.Product.needs_verification == True)).scalar() or 0  # noqa: E712
    latest_scores = db.execute(
        select(models.OpportunityScore).where(models.OpportunityScore.scan_id == job.id)
    ).scalars().all()
    high = sum(1 for s in latest_scores if s.band == "high")
    by_source: dict[str, dict] = {}
    for t in tasks:
        agg = by_source.setdefault(t.source_key, {"done": 0, "pending": 0, "failed": 0, "restricted": 0, "skipped": 0, "items": 0})
        agg[t.status] = agg.get(t.status, 0) + 1
        agg["items"] += t.items_collected
    return {
        "status": status,
        "products_discovered": listings_count,
        "unique_products": products_count,
        "deep_researched": deep,
        "supplier_matches": matches,
        "needs_verification": verify,
        "high_opportunity": high,
        "sources_completed": sorted({t.source_key for t in tasks if t.status == "done"}),
        "sources_restricted_or_failed": sorted({t.source_key for t in tasks if t.status in ("failed", "restricted")}),
        "tasks_total": len(tasks),
        "tasks_remaining": sum(1 for t in tasks if t.status in ("pending", "running")),
        "errors_logged": len(errors),
        "requests_used": job.requests_used,
        "duration_seconds": job.duration_seconds,
        "by_source": by_source,
    }
