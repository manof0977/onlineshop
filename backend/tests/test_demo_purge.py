"""Demo-data purge removes only synthetic records (runs last alphabetically-ish;
uses its own data so ordering does not matter)."""
from __future__ import annotations

import io


def test_purge_demo_keeps_real_data(client, auth, uniq):
    demo_csv = (
        "title,url,price_npr,seller_name,search_keyword\n"
        f"DEMO Purge Kettle {uniq},https://demo.invalid/purge/{uniq},2000,Demo Shop,purge kettle\n"
    ).encode()
    real_csv = (
        "title,url,price_npr,seller_name,search_keyword\n"
        f"REAL Purge Kettle {uniq},https://real.example.com/purge/{uniq},2100,Real Shop,purge kettle\n"
    ).encode()
    r1 = client.post("/api/import/csv", headers=auth,
                     files={"file": ("d.csv", io.BytesIO(demo_csv), "text/csv")},
                     data={"import_type": "marketplace", "commit": "true", "is_demo": "true"})
    assert r1.status_code == 200
    r2 = client.post("/api/import/csv", headers=auth,
                     files={"file": ("r.csv", io.BytesIO(real_csv), "text/csv")},
                     data={"import_type": "marketplace", "commit": "true", "is_demo": "false",
                           "source_name": "authorized_manual_research"})
    assert r2.status_code == 200

    res = client.post("/api/admin/purge-demo", headers=auth)
    assert res.status_code == 200
    assert res.json()["purged"].get("products", 0) >= 1

    remaining = client.get("/api/products", headers=auth, params={"q": f"Purge Kettle {uniq}"}).json()["items"]
    assert len(remaining) == 1
    assert remaining[0]["is_demo"] is False
    assert remaining[0]["title"].startswith("REAL")
