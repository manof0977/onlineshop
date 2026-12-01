"""Celery application. Beat is used ONLY for maintenance / optional schedules —
research scans are manual-trigger by default.
"""
from __future__ import annotations

from celery import Celery
from celery.schedules import crontab

from app.core.config import get_settings
from app.core.logging import setup_logging

setup_logging()
settings = get_settings()

celery_app = Celery("importai", broker=settings.redis_url, backend=settings.redis_url, include=["app.workers.tasks"])
celery_app.conf.update(
    task_serializer="json", accept_content=["json"], result_serializer="json",
    timezone="Asia/Kathmandu", enable_utc=True,
    task_acks_late=True, worker_prefetch_multiplier=1,
    task_time_limit=settings.scan_max_runtime_seconds + 300,
    task_soft_time_limit=settings.scan_max_runtime_seconds + 120,
    broker_connection_retry_on_startup=True,
)
celery_app.conf.beat_schedule = {
    "mark-stale-sources-hourly": {
        "task": "maintenance.mark_stale",
        "schedule": crontab(minute=0),
    },
    "cleanup-old-notifications-weekly": {
        "task": "maintenance.cleanup_notifications",
        "schedule": crontab(hour=3, minute=0, day_of_week=0),
    },
}
