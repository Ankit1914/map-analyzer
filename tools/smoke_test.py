"""End-to-end API smoke test. Start the backend first, then run this script."""
import io
import json
import sys
import time
from pathlib import Path

import httpx

BASE = "http://127.0.0.1:8000/api"
root = Path(__file__).resolve().parent.parent
sample = root / "sample_data" / "sample_city.geojson"


def main() -> int:
    c = httpx.Client(base_url=BASE, timeout=180)
    health = c.get("/health").json()
    assert health["status"] == "ok", health
    email = f"smoke{int(time.time())}@example.com"
    r = c.post("/auth/register", json={"email": email, "name": "Smoke", "password": "smoketest123"})
    assert r.status_code == 200, r.text
    token = r.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    me = c.get("/auth/me", headers=headers).json()
    assert me["email"] == email

    p = c.post("/projects", headers=headers, json={"name": "Smoke project", "description": "auto test"}).json()
    pid = p["id"]
    with open(sample, "rb") as fh:
        r = c.post(f"/projects/{pid}/uploads", headers=headers,
                   files={"files": ("sample_city.geojson", fh, "application/geo+json")})
    assert r.status_code == 200, r.text
    up = r.json()["results"][0]
    assert up["layers"], up
    print("upload layers:", [(l["name"], l["feature_count"]) for l in up["layers"]])

    r = c.post(f"/projects/{pid}/analyze", headers=headers,
               json={"fetch_osm": False, "road_buffer_m": 10, "min_area_sqm": 300, "grid_size": 4})
    assert r.status_code == 200, r.text
    run_id = r.json()["id"]
    for _ in range(90):
        run = c.get(f"/runs/{run_id}", headers=headers).json()
        if run["status"] in ("done", "error"):
            break
        time.sleep(1)
    print("run:", run["status"], run["progress"], run["stage"])
    assert run["status"] == "done", run.get("error")

    areas = c.get(f"/projects/{pid}/areas", headers=headers).json()
    assert areas["total"] >= 4, areas["total"]
    print("areas:", areas["total"], "first:", areas["areas"][0]["area_code"], areas["areas"][0]["category"],
          round(areas["areas"][0]["area_sqm"]))
    first = areas["areas"][0]
    assert first["geometry"]["type"] in ("Polygon", "MultiPolygon")
    assert first["stats"]["area_hectares"] > 0

    analytics = c.get(f"/projects/{pid}/analytics", headers=headers).json()
    assert analytics["totals"]["sections"] == areas["total"]
    print("land use distribution:", [(d["label"], d["percentage"]) for d in analytics["distribution"]][:5])
    recs = c.get(f"/projects/{pid}/recommendations", headers=headers).json()
    assert "disclaimer" in recs and recs["suggestions"]

    # manual editing
    r = c.patch(f"/areas/{first['id']}", headers=headers, json={"name": "Renamed block", "category": "commercial"})
    assert r.status_code == 200 and r.json()["name"] == "Renamed block", r.text
    ids = [a["id"] for a in areas["areas"][:2]]
    r = c.post(f"/projects/{pid}/areas/merge", headers=headers, json={"area_ids": ids, "name": "Merged"})
    assert r.status_code == 200, r.text
    merged = r.json()
    assert merged["method"] == "merge"
    # split the merged area with a vertical cut line
    x = merged["centroid_lon"]
    cut = {"type": "LineString", "coordinates": [[x, merged["centroid_lat"] - 0.02], [x, merged["centroid_lat"] + 0.02]]}
    r = c.post(f"/areas/{merged['id']}/split", headers=headers, json={"geometry": cut})
    assert r.status_code == 200, r.text
    assert len(r.json()["areas"]) >= 2
    print("edit ops ok: merge ->", merged["area_code"], "split ->", len(r.json()["areas"]), "parts")

    # manual polygon
    poly = {"type": "Polygon", "coordinates": [[[77.58, 12.965], [77.581, 12.965], [77.581, 12.966], [77.58, 12.965]]]}
    r = c.post(f"/projects/{pid}/areas", headers=headers, json={"geometry": poly, "name": "Drawn", "category": "green"})
    assert r.status_code == 200, r.text

    # versions
    versions = c.get(f"/projects/{pid}/versions", headers=headers).json()
    assert versions, "versions should exist"
    restore = c.post(f"/projects/{pid}/versions/restore", headers=headers, json={"version_id": versions[0]["id"]})
    assert restore.status_code == 200, restore.text
    print("versions:", len(versions), "restored", restore.json()["restored_areas"])

    # search
    s = c.get(f"/projects/{pid}/search", headers=headers, params={"q": "A-"}).json()
    assert s["count"] >= 1

    # exports
    for fmt in ("geojson", "kml", "csv", "xlsx", "shp", "gpkg", "pdf"):
        r = c.post(f"/projects/{pid}/export", headers=headers, json={"format": fmt, "include_layers": True})
        assert r.status_code == 200 and len(r.content) > 500, (fmt, r.status_code, r.text[:300])
        print(f"export {fmt}: {len(r.content)} bytes")
    pdf = c.post(f"/projects/{pid}/export", headers=headers, json={"format": "pdf"})
    assert pdf.content[:4] == b"%PDF", "invalid pdf"

    # second project + compare
    p2 = c.post("/projects", headers=headers, json={"name": "Compare target"}).json()
    cmp = c.post("/compare", headers=headers, json={"project_ids": [pid, p2["id"]]}).json()
    assert cmp["labels"]
    print("compare ok:", cmp["labels"])

    # cleanup
    assert c.delete(f"/projects/{p2['id']}", headers=headers).status_code == 200
    print("SMOKE TEST PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
