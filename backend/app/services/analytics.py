"""Analytics, search, comparison and rule-based recommendations."""
from __future__ import annotations

import math
from collections import defaultdict

from . import classify, geoutils

CATS = ["residential", "industrial", "commercial", "agricultural", "green",
        "institutional", "water", "vacant", "mixed", "unclassified"]


def _area_dict(a) -> dict:
    return {
        "id": a.id, "area_code": a.area_code, "name": a.name, "category": a.category,
        "area_sqm": a.area_sqm, "centroid_lat": a.centroid_lat, "centroid_lon": a.centroid_lon,
        "stats": a.stats or {}, "confidence": a.confidence, "notes": a.notes,
    }


def project_analytics(areas: list, road_stats: dict | None = None, category_filter: str | None = None,
                      area_ids: list[int] | None = None, min_area_sqm: float | None = None) -> dict:
    selected = areas
    if area_ids:
        selected = [a for a in selected if a.id in area_ids]
    if category_filter:
        selected = [a for a in selected if a.category == category_filter]
    if min_area_sqm is not None:
        selected = [a for a in selected if a.area_sqm >= min_area_sqm]
    total = sum(a.area_sqm for a in selected) or 0.0
    by_category: dict[str, dict] = {c: {"area_sqm": 0.0, "count": 0} for c in CATS}
    for a in selected:
        stats = a.stats or {}
        for cat in CATS:
            cat_area = a.area_sqm * (float(stats.get(f"{cat}_pct") or 0) / 100.0)
            by_category[cat]["area_sqm"] += cat_area
        if a.category in by_category:
            by_category[a.category]["count"] += 1
    by_category = {
        k: {"area_sqm": round(v["area_sqm"], 1), "hectares": geoutils.ha(v["area_sqm"]),
            "percentage": round(100.0 * v["area_sqm"] / total, 2) if total else 0.0,
            "count": v["count"], "label": classify.CATEGORY_LABELS.get(k, k), "color": classify.category_color(k)}
        for k, v in by_category.items()
    }
    buildings = sum(int((a.stats or {}).get("building_count") or 0) for a in selected)
    population = sum(int((a.stats or {}).get("population") or 0) for a in selected)
    dens = [((a.stats or {}).get("building_density_per_ha") or 0) for a in selected]
    return {
        "totals": {
            "area_sqm": round(total, 1), "area_hectares": geoutils.ha(total), "area_acres": geoutils.acres(total),
            "area_km2": round(total / 1e6, 4), "sections": len(selected),
            "buildings": buildings, "population": population or None,
            "avg_building_density_per_ha": round(sum(dens) / len(dens), 2) if dens else 0,
            "road_length_m": (road_stats or {}).get("total_length_m", 0),
            "road_density_km_per_km2": (road_stats or {}).get("density_km_per_km2", 0),
            "intersections": (road_stats or {}).get("intersections", 0),
        },
        "by_category": by_category,
        "distribution": [{"label": v["label"], "value": v["area_sqm"], "percentage": v["percentage"], "color": v["color"], "category": k}
                         for k, v in by_category.items() if v["area_sqm"] > 0],
        "sections": [{
            "id": a.id, "area_code": a.area_code, "name": a.name, "category": a.category,
            "area_hectares": geoutils.ha(a.area_sqm), "area_sqm": a.area_sqm,
            "building_count": int((a.stats or {}).get("building_count") or 0),
            "building_density_per_ha": (a.stats or {}).get("building_density_per_ha", 0),
            "road_coverage_pct": (a.stats or {}).get("road_coverage_pct", 0),
            "confidence": a.confidence,
        } for a in selected],
        "road_stats": road_stats or {},
    }


def search_areas(areas: list, q: str = "", category: str | None = None, lat: float | None = None,
                 lon: float | None = None, radius_km: float = 5.0) -> list[dict]:
    ql = (q or "").strip().lower()
    results = []
    for a in areas:
        if category and a.category != category:
            continue
        score = 0.0
        if ql:
            if ql == (a.area_code or "").lower():
                score += 100
            elif ql in (a.area_code or "").lower():
                score += 40
            if ql in (a.name or "").lower():
                score += 50
            if ql in (a.category or "").lower():
                score += 20
            if any(ql in str(k).lower() for k in (a.stats or {})):
                score += 2
        if lat is not None and lon is not None and a.centroid_lat is not None:
            d = _haversine(lat, lon, a.centroid_lat, a.centroid_lon)
            if d <= radius_km:
                score += max(0, 60 - d * 10)
        if ql and score == 0:
            continue
        if not ql and lat is None and not category:
            continue
        results.append({**_area_dict(a), "score": round(score, 1)})
    return sorted(results, key=lambda r: -r["score"])


def _haversine(lat1, lon1, lat2, lon2) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def compare_projects(datasets: list[dict]) -> dict:
    """datasets: [{name, project_id, analytics}]"""
    cats = set()
    for d in datasets:
        cats.update(d["analytics"]["by_category"].keys())
    rows = []
    for cat in sorted(cats):
        row = {"category": cat, "label": classify.CATEGORY_LABELS.get(cat, cat),
               "color": classify.category_color(cat)}
        for i, d in enumerate(datasets):
            row[f"v{i}"] = d["analytics"]["by_category"].get(cat, {}).get("area_sqm", 0)
        rows.append(row)
    metrics = {}
    for key in ("area_hectares", "buildings", "road_length_m", "road_density_km_per_km2", "intersections", "sections"):
        vals = [d["analytics"]["totals"].get(key, 0) for d in datasets]
        metrics[key] = {"values": vals, "diff": (max(vals) - min(vals)) if vals else 0}
    return {
        "labels": [d["name"] for d in datasets],
        "project_ids": [d["project_id"] for d in datasets],
        "land_use": rows,
        "metrics": metrics,
    }


def recommend(areas: list, road_stats: dict, analytics: dict) -> dict:
    """Rule-based suggestions, clearly separated from measured facts."""
    suggestions = []
    by_cat = analytics["by_category"]
    total_area = analytics["totals"]["area_sqm"] or 1
    green_pct = by_cat.get("green", {}).get("percentage", 0)
    vacant_pct = by_cat.get("vacant", {}).get("percentage", 0)
    unclassified_pct = by_cat.get("unclassified", {}).get("percentage", 0)
    industrial_pct = by_cat.get("industrial", {}).get("percentage", 0)
    if vacant_pct > 8:
        suggestions.append({
            "type": "development", "severity": "info",
            "title": "Potential development zones",
            "detail": f"{vacant_pct:.1f}% of the analyzed area is vacant or undeveloped land. It may suit planned development, subject to zoning rules and field checks.",
        })
    if green_pct < 5:
        suggestions.append({
            "type": "green_space", "severity": "warning",
            "title": "Limited green space",
            "detail": f"Green space covers only {green_pct:.1f}% of the area. Consider parks or tree cover in dense sections.",
        })
    low_access = [a for a in areas if (a.stats or {}).get("road_coverage_pct", 0) < 3]
    if low_access:
        suggestions.append({
            "type": "connectivity", "severity": "warning",
            "title": "Road connectivity improvements",
            "detail": f"{len(low_access)} sections have road coverage below 3%. Check access roads and plot frontage.",
        })
    if industrial_pct > 30:
        suggestions.append({
            "type": "land_use", "severity": "info",
            "title": "Industrial share is high",
            "detail": f"Industrial land covers {industrial_pct:.1f}% of the area. Consider buffer zones next to residential areas.",
        })
    if road_stats.get("connectivity", {}).get("components", 0) > 5:
        suggestions.append({
            "type": "connectivity", "severity": "info",
            "title": "Fragmented road network",
            "detail": f"The road network has {road_stats['connectivity']['components']} disconnected parts. A link road may improve access.",
        })
    if unclassified_pct > 25:
        suggestions.append({
            "type": "data_quality", "severity": "warning",
            "title": "Add land-use attributes",
            "detail": f"{unclassified_pct:.1f}% of the area has no land-use evidence. Upload zoned data or enable OSM enrichment for better classification.",
        })
    dense = sorted(areas, key=lambda a: -((a.stats or {}).get("building_density_per_ha") or 0))[:3]
    if dense:
        suggestions.append({
            "type": "density", "severity": "info",
            "title": "Most dense sections",
            "detail": "Highest building density: " + ", ".join(
                f"{a.name} ({(a.stats or {}).get('building_density_per_ha', 0)}/ha)" for a in dense),
        })
    return {
        "suggestions": suggestions,
        "disclaimer": "These are rule-based AI-style suggestions, not verified geographic facts. Validate against zoning records and field surveys before decisions.",
        "generated_from": {"sections": len(areas), "green_pct": green_pct, "vacant_pct": vacant_pct},
    }
