"""OpenStreetMap enrichment through the Overpass API (optional, cached)."""
from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path

import httpx

from ..config import OSM_ENABLED, OSM_OVERPASS_URL, STORAGE_DIR

CACHE_DIR = STORAGE_DIR / "osm_cache"
CACHE_DIR.mkdir(parents=True, exist_ok=True)
MAX_BBOX_AREA = 0.35  # square degrees; larger requests are skipped on purpose


def _cache_path(bbox: list[float]) -> Path:
    key = hashlib.sha1(("%.5f,%.5f,%.5f,%.5f" % tuple(bbox)).encode()).hexdigest()
    return CACHE_DIR / f"{key}.json"


def fetch_osm(bbox: list[float], timeout: float = 15.0) -> dict:
    """Fetch roads, buildings and land use polygons for a WGS84 bbox.

    Returns {"features": [...], "source": "osm", "error": str|None, "cached": bool}
    """
    w, s, e, n = bbox
    if not OSM_ENABLED:
        return {"features": [], "error": "OSM enrichment is disabled (OSM_ENABLED=false).", "cached": False}
    if (e - w) * (n - s) > MAX_BBOX_AREA:
        return {"features": [], "error": "Area is too large for live OSM download. Upload a vector dataset instead.", "cached": False}
    cache = _cache_path(bbox)
    if cache.exists() and time.time() - cache.stat().st_mtime < 7 * 86400:
        try:
            return {"features": json.loads(cache.read_text()), "error": None, "cached": True}
        except Exception:
            pass
    query = f"""
[out:json][timeout:{int(timeout)}];
(
  way["highway"~"motorway|trunk|primary|secondary|tertiary|unclassified|residential|service|living_street|pedestrian|track"]({s},{w},{n},{e});
  way["building"]({s},{w},{n},{e});
  way["landuse"]({s},{w},{n},{e});
  way["leisure"~"park|garden|playground|nature_reserve|golf_course"]({s},{w},{n},{e});
  way["natural"~"water|wood|scrub|grassland|wetland"]({s},{w},{n},{e});
  way["amenity"~"school|university|hospital|place_of_worship|industrial|marketplace|fuel|parking"]({s},{w},{n},{e});
  relation["landuse"]({s},{w},{n},{e});
);
out geom;
"""
    try:
        with httpx.Client(timeout=timeout + 5, headers={"User-Agent": "MapAnalyzer/1.0 (GIS analysis platform)"}) as client:
            resp = client.post(OSM_OVERPASS_URL, data={"data": query})
            resp.raise_for_status()
            payload = resp.json()
    except Exception as exc:
        return {"features": [], "error": f"OSM download failed: {exc}", "cached": False}

    features = []
    for el in payload.get("elements", []):
        tags = el.get("tags") or {}
        props = {k: v for k, v in tags.items() if k in (
            "highway", "building", "landuse", "leisure", "natural", "amenity", "name", "waterway", "shop", "office")}
        props["osm_id"] = el.get("id")
        props["osm_type"] = el.get("type")
        geom = None
        if el.get("type") == "way" and el.get("geometry"):
            coords = [[p["lon"], p["lat"]] for p in el["geometry"] if "lon" in p]
            if len(coords) >= 2:
                closed = coords[0] == coords[-1]
                if tags.get("building") or tags.get("landuse") or tags.get("leisure") or tags.get("natural") or tags.get("amenity"):
                    if closed and len(coords) >= 4:
                        geom = {"type": "Polygon", "coordinates": [coords]}
                if geom is None and tags.get("highway"):
                    geom = {"type": "LineString", "coordinates": coords}
        elif el.get("type") == "relation" and el.get("members"):
            rings = []
            for m in el["members"]:
                if m.get("role") in ("outer", "") and m.get("geometry"):
                    coords = [[p["lon"], p["lat"]] for p in m["geometry"] if "lon" in p]
                    if len(coords) >= 4:
                        rings.append(coords)
            if rings:
                geom = {"type": "Polygon", "coordinates": rings}
        if geom:
            features.append({"type": "Feature", "geometry": geom, "properties": props})
    try:
        cache.write_text(json.dumps(features))
    except Exception:
        pass
    return {"features": features, "error": None, "cached": False}
