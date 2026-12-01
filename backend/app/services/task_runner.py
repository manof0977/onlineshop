"""Task dispatch: Celery+Redis in production, in-process thread runner in dev.

TASK_RUNNER=auto uses Celery when the Redis broker is reachable, otherwise a
daemon thread (documented sandbox/dev fallback — single-process only).
"""
from __future__ import annotations

import threading

from app.core.config import get_settings
from app.core.logging import get_logger

log = get_logger("task_runner")


def _redis_reachable(url: str) -> bool:
    try:
        import redis
        client = redis.Redis.from_url(url, socket_connect_timeout=1.5, socket_timeout=1.5)
        client.ping()
        client.close()
        return True
    except Exception:
        return False


def resolve_runner_mode() -> str:
    s = get_settings()
    if s.task_runner == "celery":
        return "celery"
    if s.task_runner == "thread":
        return "thread"
    return "celery" if _redis_reachable(s.redis_url) else "thread"


def enqueue_scan(scan_id: int) -> str:
    mode = resolve_runner_mode()
    if mode == "celery":
        from app.workers.celery_app import celery_app
        celery_app.send_task("scans.run", args=[scan_id])
        log.info("scan %s dispatched to celery", scan_id)
        return "celery"
    from app.services.orchestrator import run_scan

    def _safe_run():
        try:
            run_scan(scan_id)
        except Exception:
            log.exception("thread runner scan %s crashed", scan_id)

    t = threading.Thread(target=_safe_run, name=f"scan-{scan_id}", daemon=True)
    t.start()
    log.info("scan %s dispatched to dev thread runner", scan_id)
    return "thread"
