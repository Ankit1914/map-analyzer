"""Geometry helpers. All persisted geometries are EPSG:4326 GeoJSON."""
from __future__ import annotations

import math
from typing import Any, Iterable

from pyproj import Transformer
from shapely.geometry import MultiPolygon, Polygon, box, mapping, shape
from shapely.geometry.base import BaseGeometry
from shapely.ops import transform as shapely_transform
from shapely.validation import make_valid

WORLD_BBOX = (-180.0, -90.0, 180.0, 90.0)


def to_shape(geom: dict | None) -> BaseGeometry | None:
    if not geom:
        return None
    try:
        g = shape(geom)
        if not g.is_valid:
            g = make_valid(g)
        return g
    except Exception:
        return None


def to_geojson(geom: BaseGeometry | None) -> dict | None:
    if geom is None or geom.is_empty:
        return None
    return mapping(geom)


def safe_polygon(geom: BaseGeometry | None) -> BaseGeometry | None:
    """Keep only polygonal parts of a geometry."""
    if geom is None:
        return None
    if geom.geom_type in ("Polygon", "MultiPolygon"):
        return geom
    polys = [g for g in getattr(geom, "geoms", []) if g.geom_type in ("Polygon", "MultiPolygon")]
    if not polys:
        return None
    from shapely.ops import unary_union

    return unary_union(polys)


def iter_coords(geom: dict | None) -> Iterable[tuple[float, float]]:
    if not geom:
        return
    gtype = geom.get("type")
    coords = geom.get("coordinates")
    if gtype == "GeometryCollection":
        for g in geom.get("geometries", []):
            yield from iter_coords(g)
        return
    if gtype == "Point":
        coords = [coords]
    elif gtype == "LineString":
        coords = [coords]

    def walk(c):
        if isinstance(c, (list, tuple)) and c and isinstance(c[0], (int, float)) and len(c) >= 2:
            yield float(c[0]), float(c[1])
        elif isinstance(c, (list, tuple)):
            for part in c:
                yield from walk(part)

    if coords is None:
        return
    yield from walk(coords)


def bbox_of_geojson(features: list[dict]) -> list[float] | None:
    xs: list[float] = []
    ys: list[float] = []
    for f in features:
        for x, y in iter_coords(f.get("geometry")):
            if -180 <= x <= 180 and -90 <= y <= 90:
                xs.append(x)
                ys.append(y)
    if not xs:
        return None
    return [min(xs), min(ys), max(xs), max(ys)]


def utm_epsg(lon: float, lat: float) -> int:
    zone = int(math.floor((lon + 180) / 6) % 60) + 1
    return (32600 if lat >= 0 else 32700) + zone


def local_transformer(lon: float, lat: float):
    epsg = utm_epsg(lon, lat)
    fwd = Transformer.from_crs("EPSG:4326", f"EPSG:{epsg}", always_xy=True)
    inv = Transformer.from_crs(f"EPSG:{epsg}", "EPSG:4326", always_xy=True)

    def to_local(geom: BaseGeometry) -> BaseGeometry:
        return shapely_transform(lambda x, y, z=None: fwd.transform(x, y), geom)

    def to_wgs(geom: BaseGeometry) -> BaseGeometry:
        return shapely_transform(lambda x, y, z=None: inv.transform(x, y), geom)

    return to_local, to_wgs, epsg


def transform_geojson(geom: dict, from_epsg: str | int | None) -> dict:
    """Reproject a GeoJSON geometry to EPSG:4326. Returns the same geometry if from_epsg is unknown/4326."""
    if not from_epsg:
        return geom
    code = str(from_epsg).upper().replace("EPSG:", "")
    if code in ("4326", "CRS84", "OGC:CRS84", ""):
        return geom
    try:
        transformer = Transformer.from_crs(f"EPSG:{code}", "EPSG:4326", always_xy=True)
    except Exception:
        return geom
    g = to_shape(geom)
    if g is None:
        return geom
    projected = shapely_transform(lambda x, y, z=None: transformer.transform(x, y), g)
    out = to_geojson(projected)
    return out or geom


def area_sqm(geom: BaseGeometry, lon: float | None = None, lat: float | None = None) -> float:
    if geom is None or geom.is_empty:
        return 0.0
    c = geom.representative_point()
    to_local, _, _ = local_transformer(lon if lon is not None else c.x, lat if lat is not None else c.y)
    try:
        return float(to_local(geom).area)
    except Exception:
        # rough degrees -> metres fallback
        return float(geom.area) * (111_320.0 ** 2) * max(0.01, math.cos(math.radians(c.y)))


def length_m(geom: BaseGeometry, lon: float | None = None, lat: float | None = None) -> float:
    if geom is None or geom.is_empty:
        return 0.0
    c = geom.representative_point()
    to_local, _, _ = local_transformer(lon if lon is not None else c.x, lat if lat is not None else c.y)
    try:
        return float(to_local(geom).length)
    except Exception:
        return float(geom.length) * 111_320.0


def ha(sqm: float) -> float:
    return round(sqm / 10_000.0, 4)


def acres(sqm: float) -> float:
    return round(sqm / 4046.8564224, 4)


def bbox_polygon(bbox: list[float]) -> Polygon:
    return box(bbox[0], bbox[1], bbox[2], bbox[3])


def round_stats(stats: dict) -> dict:
    out = {}
    for k, v in stats.items():
        out[k] = round(v, 3) if isinstance(v, float) else v
    return out


def empty_multipolygon() -> MultiPolygon:
    return MultiPolygon([])


def centroid_lonlat(geom: BaseGeometry) -> tuple[float | None, float | None]:
    if geom is None or geom.is_empty:
        return None, None
    c = geom.representative_point()
    return round(c.y, 6), round(c.x, 6)
