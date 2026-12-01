"""Security primitives: hashing, JWT, SSRF, redaction, encryption."""
from __future__ import annotations

import pytest

from app.core.crypto import decrypt_secret, encrypt_secret, mask_secret
from app.core.logging import redact
from app.core.security import create_access_token, decode_token, hash_password, verify_password
from app.core.ssrf import UnsafeUrlError, validate_public_url


def test_password_hash_roundtrip():
    h = hash_password("S3cret!pass")
    assert h.startswith("pbkdf2_sha256$")
    assert verify_password("S3cret!pass", h)
    assert not verify_password("wrong", h)
    assert hash_password("S3cret!pass") != h  # random salt


def test_jwt_roundtrip_and_tamper():
    token = create_access_token(1, "admin")
    payload = decode_token(token)
    assert payload["sub"] == "1" and payload["role"] == "admin"
    with pytest.raises(Exception):
        decode_token(token + "x")


def test_ssrf_blocks_internal_targets():
    for url in (
        "http://localhost/x", "http://127.0.0.1:8000/api", "http://169.254.169.254/meta",
        "http://10.0.0.5/", "http://192.168.1.1/", "file:///etc/passwd",
        "gopher://x/", "http://user:pass@example.com/", "http://metadata.google.internal/",
    ):
        with pytest.raises(UnsafeUrlError):
            validate_public_url(url, resolve=False)
    assert validate_public_url("https://www.daraz.com.np/catalog/?q=kettle", resolve=False)


def test_redaction():
    s = 'password="hunter2" api_key: sk-abc123 Bearer eyJhbGciOi.eyJzdWIi.sig postgresql://user:secretpw@db:5432/x'
    out = redact(s)
    assert "hunter2" not in out
    assert "sk-abc123" not in out
    assert "secretpw" not in out
    assert "eyJhbGciOi" not in out
    assert "[REDACTED]" in out


def test_credential_encryption():
    ct = encrypt_secret("api-secret-42")
    assert "api-secret-42" not in ct
    assert decrypt_secret(ct) == "api-secret-42"
    assert mask_secret("api-secret-42").endswith("t-42")
    assert "*" in mask_secret("api-secret-42")
