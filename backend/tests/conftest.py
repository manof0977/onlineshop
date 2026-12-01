"""Test configuration: isolated SQLite DB, thread runner, no public scraping.

All fixture data in tests is SYNTHETIC and clearly labelled — never presented
as real market research.
"""
from __future__ import annotations

import os
import tempfile
import uuid

# Environment must be set BEFORE any app import (settings are cached).
_TMPDIR = tempfile.mkdtemp(prefix="importai-test-")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMPDIR}/test.db"
os.environ["TASK_RUNNER"] = "thread"
os.environ["ALLOW_PUBLIC_SCRAPING"] = "false"
os.environ["SECRET_KEY"] = "test-secret-key-not-for-production"
os.environ["ADMIN_EMAIL"] = "admin@importai.test.example.com"
os.environ["ADMIN_PASSWORD"] = "TestAdmin123!"
os.environ["OPENAI_API_KEY"] = ""
os.environ["PER_DOMAIN_MIN_INTERVAL_SECONDS"] = "0"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="session")
def admin_token(client):
    resp = client.post("/api/auth/login", json={"email": "admin@importai.test.example.com", "password": "TestAdmin123!"})
    assert resp.status_code == 200, resp.text
    return resp.json()["access_token"]


@pytest.fixture(scope="session")
def auth(admin_token):
    return {"Authorization": f"Bearer {admin_token}"}


@pytest.fixture()
def db(client):  # client ensures migrations + seed have run
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def uniq():
    return uuid.uuid4().hex[:8]
