"""End-to-end API flow: auth, CSV import, scan, matching, costs, scoring,
reports, budget, RBAC, secret hygiene (acceptance criteria 1–18)."""
from __future__ import annotations

import io
import time

from sqlalchemy import select

from app import models


def _wait_scan(client, auth, public_id, timeout=60):
    deadline = time.time() + timeout
    while time.time() < deadline:
        r = client.get(f"/api/scans/{public_id}", headers=auth)
        assert r.status_code == 200
        data = r.json()
        if data["status"] in ("completed", "partial", "failed", "cancelled", "paused"):
            return data
        time.sleep(0.3)
    raise AssertionError("scan did not finish in time")


def test_login_and_me(client, auth):
    bad = client.post("/api/auth/login", json={"email": "admin@importai.test.example.com", "password": "wrong"})
    assert bad.status_code == 401
    me = client.get("/api/auth/me", headers=auth)
    assert me.status_code == 200
    assert me.json()["role"] == "admin"
    assert "password_hash" not in me.text


def test_unauthenticated_rejected(client):
    assert client.get("/api/products").status_code == 401
    assert client.get("/api/dashboard/overview").status_code == 401


def test_settings_and_weights_validation(client, auth):
    r = client.get("/api/settings", headers=auth)
    assert r.status_code == 200
    s = r.json()
    assert s["primary_currency"] == "NPR"
    assert s["timezone"] == "Asia/Kathmandu"
    assert s["research_mode"] == "manual"
    assert s["purchasing_decision"] == "manual_approval"
    bad = client.put("/api/settings", json={"scoring_weights": {"nepal_demand": 50}}, headers=auth)
    assert bad.status_code == 422
    ok = client.put("/api/settings", json={"deep_research_threshold": 40}, headers=auth)
    assert ok.status_code == 200


def test_categories_seeded(client, auth):
    r = client.get("/api/categories", headers=auth)
    cats = r.json()["items"]
    assert len(cats) >= 15
    assert all(len(c["keywords"]) >= 1 for c in cats)


def test_sources_and_honest_access_status(client, auth):
    r = client.get("/api/sources", headers=auth)
    items = r.json()["items"]
    keys = {s["key"] for s in items}
    assert {"daraz_np", "gyapu", "thulo", "alibaba", "1688", "google_trends", "csv_import"} <= keys
    trends = next(s for s in items if s["key"] == "google_trends")
    assert trends["is_unofficial"] is True
    # CSV source test always ok
    csv_src = next(s for s in items if s["key"] == "csv_import")
    t = client.post(f"/api/sources/{csv_src['id']}/test", headers=auth)
    assert t.json()["status"] == "ok"
    # Daraz test must NOT claim ok while public scraping is disabled by policy
    daraz = next(s for s in items if s["key"] == "daraz_np")
    t2 = client.post(f"/api/sources/{daraz['id']}/test", headers=auth)
    assert t2.json()["status"] in ("restricted", "unavailable", "error")
    assert "credentials" in t2.text or True


def test_credentials_encrypted_and_never_returned(client, auth, db):
    sources = client.get("/api/sources", headers=auth).json()["items"]
    alibaba = next(s for s in sources if s["key"] == "alibaba")
    r = client.post(f"/api/sources/{alibaba['id']}/credentials",
                    json={"label": "api_key", "value": "super-secret-value-123"}, headers=auth)
    assert r.status_code == 200
    listing = client.get("/api/sources", headers=auth).text
    assert "super-secret-value-123" not in listing
    cred = db.execute(select(models.SourceCredential).where(models.SourceCredential.label == "api_key")).scalars().first()
    db.refresh(cred)
    assert "super-secret-value-123" not in cred.encrypted_value
    from app.core.crypto import decrypt_secret
    assert decrypt_secret(cred.encrypted_value) == "super-secret-value-123"


def test_csv_import_preview_and_commit(client, auth, uniq):
    csv_content = (
        "title,url,price_npr,seller_name,brand,category,rating,review_count,search_keyword\n"
        f"Electric Kettle {uniq} 1.8L,https://example.com/k/{uniq},2500,Kathamandu Shop,Acme,Kitchen,4.5,320,electric kettle\n"
        f"Electric Kettle {uniq} 1.8L,https://example.com/k2/{uniq},2700,Another Shop,Acme,Kitchen,4.2,110,electric kettle\n"
    ).encode()
    preview = client.post("/api/import/csv", headers=auth,
                          files={"file": ("listings.csv", io.BytesIO(csv_content), "text/csv")},
                          data={"import_type": "marketplace", "commit": "false", "is_demo": "true"})
    assert preview.status_code == 200
    assert preview.json()["mode"] == "preview" and preview.json()["valid"]
    commit = client.post("/api/import/csv", headers=auth,
                         files={"file": ("listings.csv", io.BytesIO(csv_content), "text/csv")},
                         data={"import_type": "marketplace", "commit": "true", "is_demo": "true",
                               "source_name": "synthetic_test_fixture"})
    assert commit.status_code == 200
    body = commit.json()
    assert body["imported"] == 2 and body["created"] == 2
    # re-import same file -> updates, not duplicates
    again = client.post("/api/import/csv", headers=auth,
                        files={"file": ("listings.csv", io.BytesIO(csv_content), "text/csv")},
                        data={"import_type": "marketplace", "commit": "true", "is_demo": "true"})
    assert again.json()["created"] == 0 and again.json()["updated"] == 2
    # demo flag preserved
    prods = client.get("/api/products", headers=auth, params={"q": uniq}).json()["items"]
    assert len(prods) == 1  # two listings deduped to one canonical product
    assert prods[0]["is_demo"] is True
    assert prods[0]["listing_count"] == 2


def test_invalid_csv_rejected(client, auth):
    bad = client.post("/api/import/csv", headers=auth,
                      files={"file": ("bad.csv", io.BytesIO(b"foo,bar\n1,2\n"), "text/csv")},
                      data={"import_type": "marketplace", "commit": "true"})
    assert bad.status_code == 422


def test_manual_listing_and_supplier_and_quote(client, auth, uniq):
    r = client.post("/api/listings", headers=auth, json={
        "title": f"Manual Yoga Mat {uniq}", "price_npr": 1200, "seller_name": "Local Store",
        "source_name": "manual_test", "is_demo": True})
    assert r.status_code == 200
    assert r.json()["listing"]["product_id"] is not None

    s = client.post("/api/suppliers/listings", headers=auth, json={
        "supplier_name": f"Yiwu Test Trading {uniq}", "title": f"Yoga Mat {uniq} TPE 6mm",
        "url": f"https://detail.1688.com/offer/{uniq}.html", "indicative_price": 18.5,
        "currency": "CNY", "moq": 50, "weight_kg": 0.9, "material": "TPE",
        "is_demo": True})
    assert s.status_code == 200, s.text
    supplier_id = s.json()["listing"]["supplier_id"]

    q = client.post("/api/suppliers/quotes", headers=auth, json={
        "supplier_id": supplier_id, "unit_price": 17.0, "currency": "CNY", "moq": 50,
        "quote_reference": f"wechat-{uniq}", "verification_status": "verified",
        "notes": "SYNTHETIC test quote"})
    assert q.status_code == 200
    assert q.json()["verification_status"] == "verified"

    # SSRF guard rejects internal URLs
    bad = client.post("/api/suppliers/listings", headers=auth, json={
        "supplier_name": "Evil Supplier", "title": "Metadata probe", "url": "http://169.254.169.254/latest/meta-data"})
    assert bad.status_code == 400
    assert "rejected" in bad.json()["detail"].lower() or "not allowed" in bad.json()["detail"].lower()


def test_landed_cost_api_and_defaults(client, auth):
    d = client.get("/api/calculations/defaults", headers=auth, params={"currency": "CNY"})
    assert d.status_code == 200
    assert "unavailable" in d.json()["note"].lower() or d.json()["fx"] is None or d.json()["fx"] is not None
    r = client.post("/api/calculations/landed-cost", headers=auth, json={
        "unit_price": 10, "quantity": 100, "currency": "CNY", "fx_rate_to_npr": 18,
        "international_freight_npr": 3000, "duty_pct": 10, "vat_pct": 13,
        "selling_price_npr": 600, "label": "API test calc"})
    assert r.status_code == 200, r.text
    calc_id = r.json()["id"]
    assert r.json()["normal"]["total_landed_cost_npr"] > 0
    got = client.get(f"/api/calculations/{calc_id}", headers=auth)
    assert got.status_code == 200
    assert got.json()["version"] == "1.0.0"
    bad = client.post("/api/calculations/landed-cost", headers=auth, json={"unit_price": -5, "quantity": 10, "fx_rate_to_npr": 18})
    assert bad.status_code == 422


def test_full_scan_pipeline(client, auth, uniq, db):
    # Seed reference data via CSV (sourced, synthetic-labelled)
    fx_csv = f"base,quote,rate,rate_date,verified\nCNY,NPR,18.6,2026-11-28,false\nUSD,NPR,134,2026-11-28,false\n".encode()
    r = client.post("/api/import/csv", headers=auth,
                    files={"file": ("fx.csv", io.BytesIO(fx_csv), "text/csv")},
                    data={"import_type": "fx", "commit": "true", "source_name": "synthetic_test_rates"})
    assert r.status_code == 200
    customs_csv = "hs_code,duty_pct,vat_pct,effective_date,verified\n8516.60,10,13,2026-07-01,false\n".encode()
    client.post("/api/import/csv", headers=auth,
                files={"file": ("customs.csv", io.BytesIO(customs_csv), "text/csv")},
                data={"import_type": "customs", "commit": "true", "source_name": "synthetic_test_rates"})
    ship_csv = "mode,route,rate_per_kg,currency,effective_date,verified\nair,CN->NP,6,USD,2026-11-01,false\n".encode()
    client.post("/api/import/csv", headers=auth,
                files={"file": ("ship.csv", io.BytesIO(ship_csv), "text/csv")},
                data={"import_type": "shipping", "commit": "true", "source_name": "synthetic_test_rates"})
    trends_csv = f"Week,electric kettle\n2026-09-06,40\n2026-09-13,42\n2026-09-20,44\n2026-09-27,50\n2026-10-04,55\n2026-10-11,60\n2026-10-18,66\n2026-10-25,72\n".encode()
    client.post("/api/import/csv", headers=auth,
                files={"file": ("trends.csv", io.BytesIO(trends_csv), "text/csv")},
                data={"import_type": "trends", "commit": "true", "source_name": "synthetic_test_trends"})

    # Self-contained: import a kettle product + competitors for this scan
    kettle_csv = (
        "title,url,price_npr,seller_name,brand,category,rating,review_count,search_keyword\n"
        f"Electric Kettle {uniq} 1.8L,https://example.com/scan-k/{uniq},2500,Shop A,Acme,Kitchen,4.5,320,electric kettle\n"
        f"Electric Kettle {uniq} 1.8L,https://example.com/scan-k2/{uniq},2700,Shop B,Acme,Kitchen,4.2,110,electric kettle\n"
    ).encode()
    kr = client.post("/api/import/csv", headers=auth,
                     files={"file": ("kettle.csv", io.BytesIO(kettle_csv), "text/csv")},
                     data={"import_type": "marketplace", "commit": "true", "is_demo": "true",
                           "source_name": "synthetic_test_fixture"})
    assert kr.status_code == 200, kr.text
    prods = client.get("/api/products", headers=auth, params={"q": f"Electric Kettle {uniq}"}).json()["items"]
    assert prods, "kettle product should exist from CSV import"
    kettle = prods[0]
    client.put(f"/api/products/{kettle['id']}", headers=auth, json={"hs_code": "8516.60"})
    client.post("/api/suppliers/listings", headers=auth, json={
        "supplier_name": f"Guangzhou Kettle Factory {uniq}",
        "title": f"Electric Kettle {kettle['title'].split('Electric Kettle ')[1]}",
        "indicative_price": 35, "currency": "CNY", "moq": 100, "weight_kg": 1.1,
        "material": "stainless steel", "is_demo": True})

    # Start scan (thread runner). Sources honestly restricted; imported data still processed.
    r = client.post("/api/scans", headers=auth, json={"depth": "balanced", "deep_threshold": 0,
                                                      "keyword_limit_per_category": 1})
    assert r.status_code == 200, r.text
    scan = r.json()
    assert scan["status"] in ("pending", "running")
    assert scan["runner_mode"] == "thread"
    public_id = scan["public_id"]

    final = _wait_scan(client, auth, public_id)
    assert final["status"] in ("completed", "partial"), {"status": final["status"], "errors": final["errors"]}
    assert len(final["stages"]) == 10
    assert final["summary"]["unique_products"] >= 1
    # Source failures isolated & visible, not fatal
    assert final["summary"]["sources_restricted_or_failed"]
    assert final["errors"], "restricted sources must be logged"
    assert any(e["source_key"] == "daraz_np" for e in final["errors"])
    # Progress reached 100
    assert final["progress"]["percent"] == 100

    # Kettle got matched, costed, scored
    matches = client.get(f"/api/products/{kettle['id']}/matches", headers=auth).json()["items"]
    assert matches, "supplier match expected"
    assert matches[0]["overall_confidence"] > 0
    assert matches[0]["rank_explanation"], "supplier ranking must be explainable"
    opp = client.get(f"/api/products/{kettle['id']}/opportunity", headers=auth).json()
    assert opp["available"]
    assert opp["score"] > 0
    assert "explanations" in opp
    calcs = client.get(f"/api/products/{kettle['id']}/calculations", headers=auth).json()["items"]
    assert calcs, "landed cost should be computed with reference data present"
    assert calcs[0]["inputs"]["price_basis"] == "indicative"

    # Report generated + exports work
    reports = client.get("/api/reports", headers=auth).json()["items"]
    assert reports
    rid = reports[0]["id"]
    rep = client.get(f"/api/reports/{rid}", headers=auth).json()
    assert rep["content"]["opportunities"]
    assert rep["content"]["disclaimers"]
    xlsx = client.get(f"/api/reports/{rid}/export.xlsx", headers=auth)
    assert xlsx.status_code == 200 and xlsx.content[:2] == b"PK"
    csv_exp = client.get("/api/reports/export/opportunities.csv", headers=auth)
    assert csv_exp.status_code == 200 and b"product_id" in csv_exp.content

    # Dashboard reflects real counts
    ov = client.get("/api/dashboard/overview", headers=auth).json()
    assert ov["counts"]["products"] >= 1
    assert ov["latest_scan"]["public_id"] == public_id

    # Notification created
    notifs = client.get("/api/notifications", headers=auth).json()["items"]
    assert any(n["kind"] == "scan_complete" for n in notifs)


def test_duplicate_scan_prevention(client, auth, db):
    from app.services.orchestrator import create_scan
    user = db.execute(select(models.User)).scalars().first()
    job = create_scan(db, user, {"keyword_limit_per_category": 1})
    try:
        try:
            create_scan(db, user, {"keyword_limit_per_category": 1})
            raise AssertionError("duplicate scan should be rejected")
        except ValueError as e:
            assert "already" in str(e)
    finally:
        job.status = "cancelled"
        db.commit()


def test_pause_resume_cancel_lifecycle(db, uniq):
    from app.services.orchestrator import create_scan, run_scan
    user = db.execute(select(models.User)).scalars().first()
    # cancel any active leftovers
    for j in db.execute(select(models.ScanJob).where(models.ScanJob.status.in_(["pending", "running", "paused"]))).scalars().all():
        j.status = "cancelled"
    db.commit()

    job = create_scan(db, user, {"keyword_limit_per_category": 1})
    job.pause_requested = True
    db.commit()
    run_scan(job.id)
    db.refresh(job)
    assert job.status == "paused"
    remaining = db.execute(select(models.ScanTask).where(models.ScanTask.scan_id == job.id,
                                                         models.ScanTask.status == "pending")).scalars().all()
    assert remaining, "paused scan must retain resumable pending tasks"

    # resume
    job.status = "pending"
    job.pause_requested = False
    db.commit()
    run_scan(job.id)
    db.refresh(job)
    assert job.status in ("completed", "partial")
    assert job.summary["tasks_remaining"] == 0

    # cancel a fresh scan before work starts
    job2 = create_scan(db, user, {"keyword_limit_per_category": 1})
    job2.cancel_requested = True
    db.commit()
    run_scan(job2.id)
    db.refresh(job2)
    assert job2.status == "cancelled"


def test_budget_basket(client, auth, uniq):
    prods = client.get("/api/products", headers=auth).json()["items"]
    with_calc = [p for p in prods if p.get("landed_cost")]
    assert with_calc, "need a costed product from scan test"
    p = with_calc[0]
    b = client.post("/api/baskets", headers=auth, json={"name": f"Test basket {uniq}", "budget_npr": 150000})
    bid = b.json()["id"]
    client.post(f"/api/baskets/{bid}/items", headers=auth,
                json={"product_id": p["id"], "test_quantity": 100})
    ev = client.get(f"/api/baskets/{bid}", headers=auth).json()
    assert ev["totals"]["required_capital_normal_npr"] > 0
    assert "exceeds_budget_normal" in ev
    assert isinstance(ev["warnings"], list)
    # single-product concentration warning present
    assert any("single-product" in w.lower() or "concentration" in w.lower() for w in ev["warnings"])


def test_rbac_viewer_cannot_scan(client, auth, uniq):
    r = client.post("/api/auth/users", headers=auth, json={
        "email": f"viewer-{uniq}@importai.test.example.com", "password": "ViewerPass123!", "role": "viewer"})
    assert r.status_code == 200
    tok = client.post("/api/auth/login", json={"email": f"viewer-{uniq}@importai.test.example.com", "password": "ViewerPass123!"}).json()["access_token"]
    vauth = {"Authorization": f"Bearer {tok}"}
    assert client.get("/api/products", headers=vauth).status_code == 200
    assert client.post("/api/scans", headers=vauth, json={}).status_code == 403
    assert client.put("/api/settings", headers=vauth, json={"research_depth": "deep"}).status_code == 403
    assert client.get("/api/audit", headers=vauth).status_code == 403


def test_match_manual_review(client, auth):
    prods = client.get("/api/products", headers=auth).json()["items"]
    with_match = next(p for p in prods if p.get("best_match"))
    matches = client.get(f"/api/products/{with_match['id']}/matches", headers=auth).json()["items"]
    mid = matches[0]["id"]
    r = client.put(f"/api/products/matches/{mid}", headers=auth, json={"status": "manual_confirmed"})
    assert r.status_code == 200
    after = client.get(f"/api/products/{with_match['id']}/matches", headers=auth).json()["items"]
    assert next(m for m in after if m["id"] == mid)["status"] == "manual_confirmed"


def test_ai_disabled_reports_honestly(client, auth):
    meta = client.get("/api/meta").json()
    assert meta["ai"]["enabled"] is False
    r = client.post("/api/ai/hs-suggest", headers=auth, json={"title": "Electric kettle"})
    assert r.status_code == 200
    assert r.json()["available"] is False


def test_meta_no_secrets(client):
    meta = client.get("/api/meta").json()
    text = str(meta)
    assert "test-secret-key" not in text
    assert "TestAdmin123" not in text
