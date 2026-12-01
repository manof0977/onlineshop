"""Application configuration via environment variables (pydantic-settings)."""
from __future__ import annotations

import functools
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(BACKEND_DIR / ".env"), ".env"), env_file_encoding="utf-8", extra="ignore"
    )

    app_env: str = "development"
    secret_key: str = "dev-insecure-secret-change-me"
    access_token_expire_minutes: int = 720
    cors_origins: str = "*"

    database_url: str = "sqlite:///./data/app.db"
    redis_url: str = "redis://127.0.0.1:6379/0"
    task_runner: str = "auto"  # auto | celery | thread

    admin_email: str = "admin@example.com"
    admin_password: str = "ChangeMe123!"

    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"
    openai_base_url: str = "https://api.openai.com/v1"
    ai_timeout_seconds: int = 45
    ai_max_retries: int = 2

    scan_max_runtime_seconds: int = 3600
    scan_max_requests: int = 500
    browser_worker_concurrency: int = 2
    per_domain_min_interval_seconds: float = 2.0
    http_timeout_seconds: int = 20
    respect_robots: bool = True
    allow_public_scraping: bool = False
    user_agent: str = "ImportIntelligenceBot/0.1 (+research)"

    playwright_headless: bool = True

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_tls: bool = True

    sentry_dsn: str = ""

    @property
    def ai_enabled(self) -> bool:
        return bool(self.openai_api_key)

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    def resolved_database_url(self) -> str:
        if self.is_sqlite:
            # Resolve relative sqlite paths against backend/ so cwd does not matter.
            prefix = "sqlite:///"
            raw = self.database_url[len(prefix):]
            p = Path(raw)
            if not p.is_absolute():
                p = BACKEND_DIR / raw
            p.parent.mkdir(parents=True, exist_ok=True)
            return prefix + str(p)
        return self.database_url


@functools.lru_cache
def get_settings() -> Settings:
    return Settings()
