"""FastAPI application entrypoint."""
from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.core.logging import get_logger, setup_logging
from app.core.rate_limit import RateLimitMiddleware
from app.db import SessionLocal

setup_logging()
log = get_logger("app")


def run_migrations() -> None:
    """Apply Alembic migrations programmatically (works for SQLite dev + PostgreSQL prod)."""
    from alembic import command
    from alembic.config import Config
    from pathlib import Path

    backend_dir = Path(__file__).resolve().parents[1]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    command.upgrade(cfg, "head")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    run_migrations()
    from app.seed import seed_all
    db = SessionLocal()
    try:
        seed_all(db)
    finally:
        db.close()
    if settings.sentry_dsn:
        try:
            import sentry_sdk
            sentry_sdk.init(dsn=settings.sentry_dsn, traces_sample_rate=0.1)
            log.info("sentry enabled")
        except ImportError:
            log.warning("SENTRY_DSN set but sentry-sdk not installed; skipping (pip install sentry-sdk)")
    log.info("startup complete env=%s db=%s", settings.app_env,
             "sqlite-dev" if settings.is_sqlite else "postgresql")
    yield


app = FastAPI(
    title="Import Intelligence — China → Nepal Research Platform",
    description=(
        "AI-assisted product research, supplier matching, landed-cost and opportunity analysis. "
        "All financial math is deterministic; all research data carries provenance. "
        "Unavailable data is reported as unavailable — never fabricated."
    ),
    version="0.1.0",
    lifespan=lifespan,
)

settings = get_settings()
origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins if origins != ["*"] else ["*"],
    allow_credentials=False,  # Bearer-token auth; no cookies => CSRF not applicable
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(RateLimitMiddleware)


@app.exception_handler(ValueError)
async def value_error_handler(request: Request, exc: ValueError):
    return JSONResponse(status_code=400, content={"detail": str(exc)})


@app.get("/api/health")
def health():
    return {"status": "ok"}


from app.api import auth, calculations, dashboard, imports, misc, products, reports, scans, settings as settings_api, sources, suppliers  # noqa: E402

app.include_router(auth.router)
app.include_router(scans.router)
app.include_router(products.router)
app.include_router(products.manual_router)
app.include_router(suppliers.router)
app.include_router(calculations.router)
app.include_router(sources.router)
app.include_router(settings_api.router)
app.include_router(settings_api.cat_router)
app.include_router(settings_api.rates_router)
app.include_router(dashboard.router)
app.include_router(reports.router)
app.include_router(imports.router)
app.include_router(misc.router)
