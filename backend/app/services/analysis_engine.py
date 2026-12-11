"""GIS analysis engine: roads, blocks, land use, buildings, road network stats."""
from __future__ import annotations

import math
import uuid
from collections import Counter
from typing import Callable

from shapely.geometry import MultiPolygon, Polygon, box
from shapely.ops import unary_union
from shapely.strtree import STRtree

from . import classify, geoutils, osm, rastervision
from .raster_meta import raster_meta


class Progress:
    def __init__(self, cb: Callable[[int, str, str], None] | None = None):
        self.cb = cb or (lambda p, s, m: None)

    def __call__(self, pct: int, stage: str, msg: str = ""):
        self.cb(pct, stage, msg)


def _explode(geom) -> list[Polygon]:
    if geom is None or geom.is_empty:
        return []
    if geom.geom_type == "Polygon":
        return [geom]
    return [g for g in getattr(geom, "geoms", []) if g.geom_type == "Polygon" and not g.is_empty]


def _intersections(lines: list) -> int:
    """Count road nodes where three or more road segments meet (crossings included)."""
    if not lines:
        return 0
    counts: Counter = Counter()
    try:
        noded = unary_union(lines)
    except Exception:
        return 0
    parts = [noded] if noded.geom_type == "LineString" else list(getattr(noded, "geoms", []))
    for part in parts:
        if part.geom_type != "LineString":
            continue
        coords = list(part.coords)
        if len(coords) < 2:
            continue
        for p in (coords[0], coords[-1]):
            counts[(round(p[0], 6), round(p[1], 6))] += 1
    return sum(1 for v in counts.values() if v >= 3)


def _connectivity(lines: list) -> dict:
    if not lines:
        return {"components": 0, "largest_component_share": 0.0}
    merged = unary_union(lines)
    parts = [g for g in getattr(merged, "geoms", [merged]) if g.length > 0]
    lengths = sorted((g.length for g in parts), reverse=True)
    total = sum(lengths) or 1.0
    return {"components": len(lengths), "largest_component_share": round(lengths[0] / total, 3)}


def collect_features(layers: list[dict]) -> tuple[list, list, list, list[float] | None]:
    polygons, lines, points = [], [], []
    bbox_points: list[float] = []
    for layer in layers:
        if layer.get("kind") != "vector":
            continue
        data = layer.get("data") or {}
        for f in data.get("features", []):
            geom = geoutils.to_shape(f.get("geometry"))
            if geom is None or geom.is_empty:
                continue
            props = dict(f.get("properties") or {})
            category, conf, evidence = classify.classify_props(props)
            item = {"geom": geom, "props": props, "category": category, "confidence": conf, "evidence": evidence,
                    "layer": layer.get("name"), "layer_id": layer.get("id"), "source": layer.get("source", "upload")}
            if geom.geom_type in ("Polygon", "MultiPolygon"):
                polygons.append(item)
            elif geom.geom_type in ("LineString", "MultiLineString"):
                lines.append(item)
                c = geom.representative_point()
                bbox_points += [c.x, c.y]
            elif geom.geom_type in ("Point", "MultiPoint"):
                points.append(item)
                c = geom.representative_point()
                bbox_points += [c.x, c.y]
    return polygons, lines, points, bbox_points or None


def run_analysis(project, layers: list[dict], params: dict, progress: Callable[[int, str, str], None] | None = None) -> dict:
    p = Progress(progress)
    p(5, "Reading layers", "Loading uploaded data")
    polygons, lines, points, pts = collect_features(layers)
    notes: list[str] = []

    # ---------------------------------------------------------------- extent
    raster_layers = [l for l in layers if l.get("kind") == "raster"]
    image_bbox = params.get("image_bbox") or (raster_layers[0].get("meta", {}).get("bbox") if raster_layers else None)
    if params.get("image_layer_id"):
        for l in raster_layers:
            if l.get("id") == params["image_layer_id"] and l.get("meta", {}).get("bbox"):
                image_bbox = l["meta"]["bbox"]
    boundary_geom = None
    polygon_union = unary_union([f["geom"] for f in polygons]) if polygons else None
    if polygon_union is not None and not polygon_union.is_empty:
        boundary_geom = polygon_union
    else:
        all_geoms = [f["geom"] for f in polygons + lines + points]
        if all_geoms:
            boundary_geom = unary_union(all_geoms).convex_hull
        elif image_bbox:
            boundary_geom = geoutils.bbox_polygon(image_bbox)
    if boundary_geom is None or boundary_geom.is_empty:
        raise ValueError("No geographic extent found. Upload data with coordinates, or set a georeferencing bounding box for the image.")
    if boundary_geom.area * 1.0 > 500:
        notes.append("Very large extent. Segmentation may be slow; consider uploading a smaller region.")
    c = boundary_geom.representative_point()
    to_local, to_wgs, utm = geoutils.local_transformer(c.x, c.y)
    boundary = to_local(boundary_geom)

    # ---------------------------------------------------------------- OSM
    osm_info = {"requested": bool(params.get("fetch_osm")), "features": 0, "error": None, "cached": False}
    osm_features: list[dict] = []
    if params.get("fetch_osm"):
        p(12, "OpenStreetMap", "Downloading roads, buildings and land use")
        bbox = list(boundary_geom.bounds)
        res = osm.fetch_osm(bbox)
        osm_features = res["features"]
        osm_info.update({"features": len(osm_features), "error": res.get("error"), "cached": res.get("cached", False)})
        if res.get("error"):
            notes.append(f"OSM enrichment unavailable: {res['error']}")
        for f in osm_features:
            geom = geoutils.to_shape(f.get("geometry"))
            if geom is None:
                continue
            props = dict(f.get("properties") or {})
            category, conf, evidence = classify.classify_props(props)
            item = {"geom": geom, "props": props, "category": category, "confidence": conf,
                    "evidence": evidence, "layer": "OpenStreetMap", "layer_id": None, "source": "osm"}
            if geom.geom_type in ("Polygon", "MultiPolygon"):
                polygons.append(item)
            elif geom.geom_type in ("LineString", "MultiLineString"):
                lines.append(item)
    else:
        notes.append("OSM enrichment was turned off. Classification uses uploaded attributes only.")

    # ---------------------------------------------------------------- roads
    p(25, "Road network", "Detecting roads and intersections")
    road_lines = [f for f in lines if f["category"] == "road"]
    used_fallback_roads = False
    if not road_lines and lines:
        road_lines = lines
        used_fallback_roads = True
        notes.append("Road attributes were not found. All uploaded lines were used as block boundaries.")
    road_local = []
    for f in road_lines:
        try:
            g = to_local(f["geom"])
            if not g.is_empty:
                road_local.append(g)
        except Exception:
            continue
    road_union = unary_union(road_local) if road_local else None
    road_length_total = float(road_union.length) if road_union is not None else 0.0
    road_area = (boundary.area / 1_000_000.0) or 1.0
    road_stats = {
        "total_length_m": round(road_length_total, 1),
        "density_km_per_km2": round((road_length_total / 1000.0) / road_area, 3),
        "intersections": _intersections(road_local),
        "connectivity": _connectivity(road_local),
        "hierarchy": dict(Counter((f["props"].get("highway") or f["props"].get("road") or "unclassified")
                                 for f in road_lines).most_common(12)),
        "segments": len(road_lines),
        "method": "all lines as barriers" if used_fallback_roads else "classified roads",
    }
    p(35, "Area segmentation", "Splitting the region into blocks")
    buffer_m = float(params.get("road_buffer_m") or 12.0)
    min_area = float(params.get("min_area_sqm") or 400.0)
    blocks: list[Polygon] = []
    method = "roads"
    if road_local:
        try:
            barrier = unary_union(road_local).buffer(max(buffer_m / 2.0, 1.0))
            blocks = [b for b in _explode(boundary.difference(barrier)) if b.area >= min_area]
        except Exception as exc:
            notes.append(f"Road-based segmentation failed ({exc}); used grid fallback.")
            blocks = []
    if not blocks:
        method = "grid"
        grid = max(2, min(20, int(params.get("grid_size") or 4)))
        minx, miny, maxx, maxy = boundary.bounds
        dx, dy = (maxx - minx) / grid, (maxy - miny) / grid
        for gy in range(grid):
            for gx in range(grid):
                cell = box(minx + gx * dx, miny + gy * dy, minx + (gx + 1) * dx, miny + (gy + 1) * dy)
                clip = boundary.intersection(cell)
                blocks.extend([b for b in _explode(clip) if b.area >= max(min_area * 0.5, 1)])
        if not road_local:
            notes.append("No road network was available in the source data. Sections were created with a grid fallback; road-based block formation needs a road layer or OSM access.")
    if not blocks:
        raise ValueError("Segmentation produced no sections. Check the geometry and the minimum area setting.")
    # drop slivers that are much smaller than the median
    areas = sorted(b.area for b in blocks)
    median = areas[len(areas) // 2] if areas else 0
    blocks = [b for b in blocks if b.area >= max(min_area * 0.25, median * 0.02)]
    p(55, "Classifying sections", f"{len(blocks)} sections found")

    # ---------------------------------------------------------------- classification data
    landuse_items = [f for f in polygons if classify.is_landuse(f["category"])]
    landuse_by_cat: dict[str, list] = {}
    for f in landuse_items:
        try:
            g = to_local(f["geom"])
        except Exception:
            continue
        landuse_by_cat.setdefault(f["category"], []).append(g)
    landuse_union = {}
    for cat, geoms in landuse_by_cat.items():
        try:
            landuse_union[cat] = unary_union(geoms)
        except Exception:
            continue
    building_items = [f for f in polygons if f["category"] in ("residential", "industrial", "commercial", "institutional", "building")
                      or f["props"].get("building") not in (None, "no", "false", 0)]
    building_geoms = []
    for f in building_items:
        try:
            g = to_local(f["geom"])
            if not g.is_empty:
                building_geoms.append(g)
        except Exception:
            continue
    building_points = [to_local(f["geom"]) for f in points if f["props"].get("building") or f["props"].get("type") in ("building", "house")]
    building_tree = STRtree(building_geoms) if building_geoms else None
    population_points = []
    for f in points:
        for key in ("population", "pop", "pop_total"):
            if key in {str(k).lower() for k in f["props"]}:
                val = next(v for k, v in f["props"].items() if str(k).lower() == key)
                try:
                    population_points.append((f["geom"], float(val)))
                except (TypeError, ValueError):
                    pass
                break

    # ---------------------------------------------------------------- image analysis
    image_result = None
    image_candidates: list[dict] = []
    if params.get("include_image_analysis", True) and raster_layers:
        target = raster_layers[0]
        raster_path = target.get("meta", {}).get("raster_path") or target.get("meta", {}).get("path")
        bbox_for_image = image_bbox or target.get("meta", {}).get("bbox")
        if raster_path and bbox_for_image:
            p(60, "Image analysis", "Running computer-vision heuristics on the raster")
            try:
                from pathlib import Path as _P

                image_result = rastervision.analyze_image(_P(raster_path), bbox_for_image,
                                                          grid=max(4, min(16, int(params.get("grid_size") or 8))))
                image_candidates = image_result.get("candidates", [])
                if image_result.get("error"):
                    notes.append(image_result["error"])
                notes.append(image_result.get("confidence_note", ""))
            except Exception as exc:
                notes.append(f"Image analysis failed: {exc}")
        else:
            notes.append("Raster image needs a geographic bounding box before image analysis can run.")
    elif raster_layers and not params.get("include_image_analysis", True):
        notes.append("Image analysis was turned off by the user.")

    use_image_classes = bool(image_candidates) and not landuse_union
    image_tiles = []
    if use_image_classes:
        for f in image_candidates:
            g = geoutils.to_shape(f["geometry"])
            if g is not None:
                image_tiles.append((f["properties"].get("category"), to_local(g), float(f["properties"].get("confidence") or 0.3)))
        notes.append("Land use was estimated from image heuristics only. Treat these classes as candidates, not facts.")

    # ---------------------------------------------------------------- per block
    all_categories = ["residential", "industrial", "commercial", "agricultural", "green",
                      "institutional", "water", "vacant", "mixed"]
    areas_out = []
    for idx, block in enumerate(sorted(blocks, key=lambda b: (-b.centroid.y, b.centroid.x)), start=1):
        block_area = float(block.area)
        if block_area <= 0:
            continue
        overlaps: dict[str, float] = {}
        for cat, union_geom in landuse_union.items():
            try:
                inter = block.intersection(union_geom).area
            except Exception:
                inter = 0.0
            if inter > 0:
                overlaps[cat] = inter
        image_votes: dict[str, float] = {}
        if use_image_classes:
            for cat, tile, conf in image_tiles:
                try:
                    inter = block.intersection(tile).area
                except Exception:
                    continue
                if inter > block_area * 0.12:
                    image_votes[cat] = image_votes.get(cat, 0.0) + inter * conf
        pcts = {f"{cat}_pct": round(min(100.0, 100.0 * v / block_area), 2) for cat, v in overlaps.items()}
        for cat in all_categories:
            pcts.setdefault(f"{cat}_pct", 0.0)
        covering = sum(overlaps.values())
        if covering > 0:
            dominant = max(overlaps, key=overlaps.get)
            top_pct = 100.0 * overlaps[dominant] / block_area
            second_pct = sorted((100.0 * v / block_area for v in overlaps.values()), reverse=True)
            second = second_pct[1] if len(second_pct) > 1 else 0.0
            category = "mixed" if (top_pct < 55 and second >= 20) else dominant
            confidence = 0.85 if not any(f["source"] == "osm" for f in landuse_items) else 0.72
            method_used = "attribute-classification" if any(f["source"] == "upload" for f in landuse_items) else "osm-classification"
            if covering / block_area < 0.35:
                confidence *= 0.75
                notes.append("Some sections have partial land-use coverage; values are based on the classified part only.")
        elif image_votes:
            category = max(image_votes, key=image_votes.get)
            confidence = 0.32
            method_used = "image-heuristic"
        else:
            category = "unclassified"
            confidence = 0.15 if method_used_roads(road_local) else 0.1
            method_used = "geometry-only"
        # buildings
        b_count = 0
        b_area = 0.0
        if building_tree is not None:
            hits = building_tree.query(block, predicate="intersects")
            b_count = len(hits)
            for i in hits:
                b_area += float(building_geoms[int(i)].intersection(block).area)
        for pt in building_points:
            if block.contains(pt):
                b_count += 1
        pop = None
        for geom, val in population_points:
            if block.contains(geom):
                pop = (pop or 0) + val
        road_near = 0.0
        road_len_here = 0.0
        if road_union is not None:
            try:
                near = block.buffer(25)
                road_near = float(block.intersection(road_union.buffer(buffer_m / 2)).area + near.intersection(road_union.buffer(2)).area)
                road_len_here = float(road_union.intersection(block.buffer(10)).length)
            except Exception:
                pass
        road_cov = min(100.0, 100.0 * road_near / block_area) if block_area else 0.0
        centroid = block.centroid
        lon, lat = to_wgs(centroid).x, to_wgs(centroid).y
        name = f"Section {idx:03d}"
        for f in landuse_items:
            if f["category"] == category and f["props"].get("name"):
                try:
                    if to_local(f["geom"]).intersects(block):
                        name = str(f["props"]["name"])[:120]
                        break
                except Exception:
                    continue
        stats = {
            **pcts,
            "road_coverage_pct": round(road_cov, 2),
            "road_length_m": round(road_len_here, 1),
            "building_count": b_count,
            "building_footprint_sqm": round(b_area, 1),
            "building_density_per_ha": round(b_count / (block_area / 10000.0), 2) if block_area else 0,
            "population": pop,
            "population_source": "uploaded dataset" if pop is not None else None,
            "area_hectares": geoutils.ha(block_area),
            "area_acres": geoutils.acres(block_area),
            "utm_epsg": utm,
        }
        areas_out.append({
            "area_code": f"A-{idx:04d}",
            "name": name,
            "category": category,
            "geometry": geoutils.to_geojson(to_wgs(block)),
            "area_sqm": round(block_area, 1),
            "centroid_lat": round(lat, 6),
            "centroid_lon": round(lon, 6),
            "stats": geoutils.round_stats(stats),
            "confidence": round(confidence, 2),
            "method": method_used,
        })

    p(85, "Building statistics", "Aggregating results")
    area_total = sum(a["area_sqm"] for a in areas_out)
    cat_totals: dict[str, float] = {c: 0.0 for c in all_categories}
    for a in areas_out:
        for cat in all_categories:
            cat_totals[cat] += a["area_sqm"] * (a["stats"].get(f"{cat}_pct", 0) / 100.0)
    summary = {
        "total_area_sqm": round(area_total, 1),
        "total_area_hectares": geoutils.ha(area_total),
        "total_area_acres": geoutils.acres(area_total),
        "total_area_km2": round(area_total / 1_000_000.0, 4),
        "section_count": len(areas_out),
        "classification_totals_sqm": {k: round(v, 1) for k, v in cat_totals.items()},
        "classification_pct": {k: round(100.0 * v / area_total, 2) if area_total else 0.0 for k, v in cat_totals.items()},
        "buildings_detected": int(sum(a["stats"].get("building_count", 0) for a in areas_out)),
        "building_coverage_pct": round(100.0 * sum(a["stats"].get("building_footprint_sqm", 0) for a in areas_out) / area_total, 2) if area_total else 0.0,
        "road_length_m": road_stats["total_length_m"],
        "road_density_km_per_km2": road_stats["density_km_per_km2"],
        "intersections": road_stats["intersections"],
        "population_detected": int(self_pop) if (self_pop := sum(a["stats"]["population"] or 0 for a in areas_out)) else None,
    }
    confidence_overall = round(sum(a["confidence"] for a in areas_out) / len(areas_out), 2) if areas_out else 0
    p(95, "Finalizing", "Preparing analysis report")
    result = {
        "areas": areas_out,
        "summary": summary,
        "road_stats": road_stats,
        "data_quality": {
            "method": method,
            "used_fallback_roads": used_fallback_roads,
            "classification_sources": sorted({a["method"] for a in areas_out}),
            "overall_confidence": confidence_overall,
            "notes": list(dict.fromkeys([n for n in notes if n])),
            "vector_features": {"polygons": len(polygons), "lines": len(lines), "points": len(points)},
        },
        "osm": osm_info,
        "image_analysis": {
            "ran": bool(image_result),
            "method": image_result.get("method") if image_result else None,
            "confidence_note": image_result.get("confidence_note") if image_result else None,
            "candidates": image_candidates,
        } if image_result else {"ran": False, "candidates": []},
        "run_id": uuid.uuid4().hex,
    }
    return result


def method_used_roads(road_local) -> bool:
    return bool(road_local)
