"""Turn uploaded map files into normalized GeoJSON layers (EPSG:4326)."""
from __future__ import annotations

import csv
import io
import json
import re
import sqlite3
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

import shapefile  # pyshp
from pyproj import CRS
from shapely import wkb
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, mapping, shape
from shapely.ops import unary_union

from . import geoutils
from .raster_meta import raster_meta

SUPPORTED = {
    "shp": "Shapefile", "zip": "Shapefile / zipped GIS bundle", "geojson": "GeoJSON", "json": "GeoJSON",
    "kml": "KML", "kmz": "KMZ", "gpx": "GPX", "csv": "CSV (lat/lon)", "gpkg": "GeoPackage",
    "dxf": "DXF", "geotiff": "GeoTIFF", "tif": "GeoTIFF", "tiff": "GeoTIFF",
    "png": "PNG image", "jpg": "JPEG image", "jpeg": "JPEG image", "pdf": "PDF map",
}

RASTER_EXT = {"tif", "tiff", "geotiff", "png", "jpg", "jpeg", "pdf"}


class ParseError(Exception):
    pass


@dataclass
class ParsedLayer:
    name: str
    kind: str
    geom_type: str
    features: list[dict] = field(default_factory=list)
    crs: str = "EPSG:4326"
    meta: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict:
        return {
            "name": self.name, "kind": self.kind, "geom_type": self.geom_type,
            "crs": self.crs, "meta": self.meta,
            "data": {"type": "FeatureCollection", "features": self.features},
        }


def detect_format(filename: str, content: bytes) -> str:
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext in SUPPORTED:
        return ext
    head = content[:200].lstrip()
    if head.startswith(b"{") or head.startswith(b"["):
        return "geojson"
    if head.startswith(b"<?xml") or head.startswith(b"<"):
        s = head.decode("utf-8", "ignore")
        if "kml" in s.lower():
            return "kml"
        if "gpx" in s.lower():
            return "gpx"
    if b"SQLite format 3" in content[:20]:
        return "gpkg"
    return ext or "unknown"


def guess_epsg_from_text(text: str) -> str | None:
    if not text:
        return None
    m = re.search(r"EPSG[:\"',\s]+(\d{4,6})", text, re.I)
    if m:
        return f"EPSG:{m.group(1)}"
    try:
        crs = CRS.from_wkt(text)
        epsg = crs.to_epsg()
        if epsg:
            return f"EPSG:{epsg}"
    except Exception:
        pass
    if text.strip().upper().startswith(("GEOGCS", "PROJCS")):
        return "EPSG:4326" if "WGS" in text.upper() and "PROJCS" not in text.upper().split("\n")[0] else None
    return None


def _wgs_features(features: list[dict], crs: str | None, layer_meta: dict | None = None) -> list[dict]:
    out = []
    for f in features:
        geom = f.get("geometry")
        if not geom:
            continue
        if crs and crs.upper() not in ("EPSG:4326", "CRS84", "OGC:CRS84"):
            geom = geoutils.transform_geojson(geom, crs)
        props = f.get("properties") or {}
        out.append({"type": "Feature", "geometry": geom, "properties": props})
    return out


def parse_file(path: Path, original_name: str) -> tuple[list[ParsedLayer], dict]:
    fmt = detect_format(original_name, path.read_bytes()[:2048])
    meta: dict[str, Any] = {"format": fmt, "format_label": SUPPORTED.get(fmt, fmt), "warnings": []}
    if fmt in RASTER_EXT:
        layer = parse_raster(path, original_name, meta)
        return [layer], meta
    if fmt in ("geojson", "json"):
        layers = parse_geojson(path, meta)
    elif fmt in ("kml", "kmz"):
        layers = parse_kml(path, fmt, meta)
    elif fmt == "gpx":
        layers = parse_gpx(path, meta)
    elif fmt == "csv":
        layers = parse_csv(path, meta)
    elif fmt == "gpkg":
        layers = parse_gpkg(path, meta)
    elif fmt == "dxf":
        layers = parse_dxf(path, meta)
    elif fmt == "shp":
        layers = parse_shapefile(path, meta)
    elif fmt == "zip":
        layers = parse_zip(path, meta)
    elif fmt == "geotiff":
        layers = parse_raster(path, original_name, meta)
        meta["format"] = "tif"
    else:
        raise ParseError(f"Unsupported file type: {fmt}")
    layers = [l for l in layers if l.features or l.kind == "raster"]
    if not layers:
        raise ParseError("No usable geometry found in this file")
    return layers, meta


# ---------------------------------------------------------------- vector parsers

def _split_by_geom_type(features: list[dict], name: str, crs: str, meta: dict) -> list[ParsedLayer]:
    groups: dict[str, list[dict]] = {}
    for f in features:
        g = (f.get("geometry") or {}).get("type", "")
        base = "Polygon" if g == "MultiPolygon" else "LineString" if g == "MultiLineString" else "Point" if g == "MultiPoint" else g
        if base not in ("Polygon", "LineString", "Point", "GeometryCollection"):
            meta["warnings"].append(f"Skipped unsupported geometry type {g}")
            continue
        groups.setdefault(base, []).append(f)
    layers = []
    for gtype, feats in groups.items():
        label = {"Polygon": "areas", "LineString": "lines", "Point": "points", "GeometryCollection": "mixed"}[gtype]
        layers.append(ParsedLayer(f"{name} – {label}", "vector", gtype, feats, crs))
    return layers


def parse_geojson(path: Path, meta: dict) -> list[ParsedLayer]:
    raw = json.loads(path.read_text(encoding="utf-8-sig", errors="replace"))
    crs = None
    if isinstance(raw, dict) and raw.get("crs"):
        c = raw["crs"]
        name = (c.get("properties") or {}).get("name") if isinstance(c, dict) else None
        if name:
            crs = "EPSG:4326" if name.split(":")[-1] in ("4326", "CRS84") else guess_epsg_from_text(name)
    if isinstance(raw, list):
        feats = [{"type": "Feature", "geometry": f, "properties": {}} if f.get("type") != "Feature" else f for f in raw]
    elif raw.get("type") == "FeatureCollection":
        feats = raw.get("features", [])
    elif raw.get("type") == "Feature":
        feats = [raw]
    else:
        feats = [{"type": "Feature", "geometry": raw, "properties": {}}]
    meta["crs"] = crs or "EPSG:4326"
    feats = _wgs_features(feats, crs)
    meta["feature_count"] = len(feats)
    return _split_by_geom_type(feats, path.stem.replace("_", " "), crs or "EPSG:4326", meta)


KML_NS = "{http://www.opengis.net/kml/2.2}"
GX_NS = "{http://www.google.com/kml/ext/2.2}"


def _kml_coords(text: str) -> list[tuple[float, float]]:
    pts = []
    for token in (text or "").split():
        parts = token.split(",")
        if len(parts) >= 2:
            try:
                pts.append((float(parts[0]), float(parts[1])))
            except ValueError:
                continue
    return pts


def _parse_kml_bytes(content: bytes, name: str, meta: dict) -> list[ParsedLayer]:
    try:
        root = ET.fromstring(content)
    except ET.ParseError as exc:
        raise ParseError(f"Invalid KML: {exc}")
    feats: list[dict] = []
    for pm in root.iter():
        if not pm.tag.endswith("Placemark"):
            continue
        props: dict[str, Any] = {}
        for child in pm:
            tag = child.tag.split("}")[-1]
            if tag == "name" and child.text:
                props["name"] = child.text.strip()
            elif tag == "description" and child.text:
                props["description"] = child.text.strip()[:500]
            elif tag == "ExtendedData":
                for data in child.iter():
                    if data.tag.endswith("Data"):
                        key = data.get("name") or "field"
                        val = None
                        for v in data:
                            if v.tag.endswith("value"):
                                val = v.text
                        if key and val is not None:
                            props[key] = val
                    elif data.tag.endswith("SimpleData"):
                        key = data.get("name")
                        if key:
                            props[key] = data.text
        for child in pm.iter():
            tag = child.tag.split("}")[-1]
            geom = None
            if tag == "Point":
                c = _kml_coords(child.findtext(f"{KML_NS}coordinates", "") or "")
                if c:
                    geom = {"type": "Point", "coordinates": list(c[0])}
            elif tag == "LineString":
                c = _kml_coords(child.findtext(f"{KML_NS}coordinates", "") or "")
                if len(c) >= 2:
                    geom = {"type": "LineString", "coordinates": [list(p) for p in c]}
            elif tag == "Polygon":
                rings = []
                for ring in child.iter():
                    if ring.tag.endswith("LinearRing"):
                        c = _kml_coords(ring.findtext(f"{KML_NS}coordinates", "") or "")
                        if len(c) >= 4:
                            rings.append([list(p) for p in c])
                if rings:
                    geom = {"type": "Polygon", "coordinates": rings}
            if geom:
                feats.append({"type": "Feature", "geometry": geom, "properties": dict(props)})
    meta["crs"] = "EPSG:4326"
    meta["feature_count"] = len(feats)
    return _split_by_geom_type(feats, name, "EPSG:4326", meta)


def parse_kml(path: Path, fmt: str, meta: dict) -> list[ParsedLayer]:
    if fmt == "kmz":
        with zipfile.ZipFile(path) as zf:
            kml_names = [n for n in zf.namelist() if n.lower().endswith(".kml")]
            if not kml_names:
                raise ParseError("KMZ archive has no KML document")
            content = zf.read(kml_names[0])
    else:
        content = path.read_bytes()
    return _parse_kml_bytes(content, path.stem.replace("_", " "), meta)


def parse_gpx(path: Path, meta: dict) -> list[ParsedLayer]:
    root = ET.fromstring(path.read_bytes())
    feats = []
    for el in root.iter():
        tag = el.tag.split("}")[-1]
        if tag in ("trkpt", "wpt", "rtept"):
            try:
                feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [float(el.get("lon")), float(el.get("lat"))]},
                              "properties": {"name": el.findtext("{*}name") or "", "kind": tag}})
            except (TypeError, ValueError):
                continue
    meta["crs"] = "EPSG:4326"
    meta["feature_count"] = len(feats)
    return _split_by_geom_type(feats, path.stem.replace("_", " "), "EPSG:4326", meta)


LON_KEYS = ["lon", "lng", "long", "longitude", "x", "easting", "经度"]
LAT_KEYS = ["lat", "latitude", "y", "northing", "纬度"]


def parse_csv(path: Path, meta: dict) -> list[ParsedLayer]:
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    sample = text[:4096]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    reader = csv.DictReader(io.StringIO(text), dialect=dialect)
    if not reader.fieldnames:
        raise ParseError("CSV has no header row")
    lower = {h.strip().lower(): h for h in reader.fieldnames}
    lon_key = next((lower[k] for k in LON_KEYS if k in lower), None)
    lat_key = next((lower[k] for k in LAT_KEYS if k in lower), None)
    if not lon_key or not lat_key:
        raise ParseError("CSV needs latitude and longitude columns")
    feats = []
    for row in reader:
        try:
            lon = float(str(row[lon_key]).replace(",", "."))
            lat = float(str(row[lat_key]).replace(",", "."))
        except (TypeError, ValueError):
            continue
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            continue
        props = {k: v for k, v in row.items() if k not in (lon_key, lat_key) and v not in (None, "")}
        feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]}, "properties": props})
    if not feats:
        raise ParseError("No valid coordinate rows in CSV")
    meta["crs"] = "EPSG:4326"
    meta["feature_count"] = len(feats)
    return _split_by_geom_type(feats, path.stem.replace("_", " "), "EPSG:4326", meta)


def parse_shapefile(path: Path, meta: dict, prj_text: str | None = None) -> list[ParsedLayer]:
    prj_path = path.with_suffix(".prj")
    if not prj_text and prj_path.exists():
        prj_text = prj_path.read_text(encoding="utf-8", errors="replace")
    crs = guess_epsg_from_text(prj_text or "") if prj_text else None
    reader = shapefile.Reader(str(path), encoding="utf-8", encodingErrors="replace")
    fields = [f[0] for f in reader.fields[1:]]
    feats = []
    for sr in reader.iterShapeRecords():
        geom = sr.shape.__geo_interface__
        if geom.get("type") in (None, "Null"):
            continue
        props = {k: (v if isinstance(v, (int, float, str, bool)) or v is None else str(v)) for k, v in zip(fields, sr.record)}
        feats.append({"type": "Feature", "geometry": geom, "properties": props})
    if crs is None and prj_text:
        meta["warnings"].append("Could not resolve the .prj CRS automatically. Coordinates are treated as WGS84 unless you configure the CRS.")
    meta["crs"] = crs or "unknown"
    meta["feature_count"] = len(feats)
    feats = _wgs_features(feats, crs)
    layers = _split_by_geom_type(feats, path.stem.replace("_", " "), crs or "unknown", meta)
    for l in layers:
        l.meta["fields"] = fields
    return layers


def parse_zip(path: Path, meta: dict) -> list[ParsedLayer]:
    with zipfile.ZipFile(path) as zf:
        names = [n for n in zf.namelist() if n.lower().endswith(".shp")]
        if not names:
            # look for a single GIS file inside
            inner = [n for n in zf.namelist() if n.lower().rsplit(".", 1)[-1] in ("geojson", "kml", "gpkg", "csv")]
            if not inner:
                raise ParseError("ZIP must contain a shapefile or a supported GIS file")
            base = path.parent / f"unzipped_{inner[0].replace('/', '_')}"
            base.write_bytes(zf.read(inner[0]))
            return parse_file(base, base.name)[0]
        tmpdir = path.parent / f"{path.stem}_shp"
        tmpdir.mkdir(exist_ok=True)
        for member in zf.namelist():
            if member.lower().rsplit(".", 1)[-1] in ("shp", "dbf", "shx", "prj", "cpg", "sbn", "sbx"):
                target = tmpdir / Path(member).name
                target.write_bytes(zf.read(member))
        shp = tmpdir / Path(names[0]).name
        prj = shp.with_suffix(".prj")
        return parse_shapefile(shp, meta, prj.read_text(encoding="utf-8", errors="replace") if prj.exists() else None)


def parse_gpkg(path: Path, meta: dict) -> list[ParsedLayer]:
    con = sqlite3.connect(str(path))
    try:
        cur = con.cursor()
        cur.execute("SELECT table_name, data_type FROM gpkg_contents")
        tables = cur.fetchall()
        layers: list[ParsedLayer] = []
        for table, dtype in tables:
            if dtype not in ("features", "attributes"):
                continue
            cur.execute("SELECT column_name, srs_id FROM gpkg_geometry_columns WHERE table_name=?", (table,))
            row = cur.fetchone()
            if not row:
                continue
            geom_col, srs_id = row
            epsg = f"EPSG:{srs_id}" if srs_id and srs_id > 0 else None
            cur.execute(f'PRAGMA table_info("{table}")')
            cols = [c[1] for c in cur.fetchall()]
            attr_cols = [c for c in cols if c != geom_col]
            try:
                cur.execute(f'SELECT * FROM "{table}"')
                rows = cur.fetchall()
            except sqlite3.Error as exc:
                meta["warnings"].append(f"Could not read {table}: {exc}")
                continue
            col_idx = {c: i for i, c in enumerate(cols)}
            feats = []
            for r in rows:
                blob = r[col_idx[geom_col]]
                if blob is None:
                    continue
                try:
                    g = wkb.loads(blob)
                except Exception:
                    continue
                props = {}
                for c in attr_cols:
                    v = r[col_idx[c]]
                    if isinstance(v, bytes):
                        continue
                    props[c] = v
                feats.append({"type": "Feature", "geometry": mapping(g), "properties": props})
            meta["crs"] = epsg or "unknown"
            layer = ParsedLayer(f"{table}", "vector", feats[0]["geometry"]["type"] if feats else "", _wgs_features(feats, epsg), epsg or "unknown")
            layer.features = _wgs_features(feats, epsg if epsg else "EPSG:4326")
            if layer.features:
                layers.append(layer)
        if not layers:
            raise ParseError("GeoPackage has no readable feature layers")
        meta["feature_count"] = sum(len(l.features) for l in layers)
        return layers
    finally:
        con.close()


def parse_dxf(path: Path, meta: dict) -> list[ParsedLayer]:
    text = path.read_text(encoding="utf-8", errors="replace")
    tokens = [t.strip() for t in text.splitlines()]
    pairs = [(tokens[i], tokens[i + 1]) for i in range(0, len(tokens) - 1, 2)]
    lines: list[list[tuple[float, float]]] = []
    points: list[tuple[float, float]] = []
    in_entities = False
    cur_pts: list[tuple[float, float]] = []
    last_x = last_y = None
    for code, value in pairs:
        if code == "0":
            if cur_pts and len(cur_pts) >= 2:
                lines.append(cur_pts)
            cur_pts = []
            in_entities = value == "SECTION"
            if value == "ENDSEC":
                in_entities = False
            if value in ("POINT",) and last_x is not None and last_y is not None:
                points.append((last_x, last_y))
            continue
        if not in_entities:
            continue
        try:
            num = float(value)
        except ValueError:
            continue
        if code == "10":
            last_x = num
        elif code == "20":
            last_y = num
            if last_x is not None:
                cur_pts.append((last_x, last_y))
    if cur_pts and len(cur_pts) >= 2:
        lines.append(cur_pts)
    if not lines and not points:
        raise ParseError("No LINE / LWPOLYLINE geometry found in DXF")
    all_x = [p[0] for line in lines for p in line] or [p[0] for p in points]
    all_y = [p[1] for line in lines for p in line] or [p[1] for p in points]
    plausible = all(-180 <= x <= 180 for x in all_x) and all(-90 <= y <= 90 for y in all_y)
    if not plausible:
        meta["warnings"].append(
            "DXF coordinates are not lon/lat. The layer was imported but cannot be placed on a geographic map "
            "until it is exported with a geographic CRS."
        )
        meta["needs_georef"] = True
    feats = []
    for line in lines:
        feats.append({"type": "Feature", "geometry": {"type": "LineString", "coordinates": [list(p) for p in line]}, "properties": {"source": "dxf"}})
    for p in points:
        feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": list(p)}, "properties": {"source": "dxf"}})
    meta.setdefault("crs", "EPSG:4326" if plausible else "local")
    return _split_by_geom_type(feats, path.stem.replace("_", " "), "EPSG:4326", meta)


def parse_raster(path: Path, original_name: str, meta: dict) -> ParsedLayer:
    info = raster_meta(path)
    meta.update(info.pop("meta", {}))
    bbox = info.get("bbox")
    layer = ParsedLayer(
        name=f"{Path(original_name).stem} – image",
        kind="raster",
        geom_type="Raster",
        features=[],
        crs=f"EPSG:{info['epsg']}" if info.get("epsg") else "unknown",
        meta={"path": str(path), "width": info.get("width"), "height": info.get("height"),
              "bbox": bbox, "needs_georef": bbox is None, "preview": info.get("preview")},
    )
    if bbox:
        layer.meta["geojson"] = {"type": "FeatureCollection", "features": [{
            "type": "Feature", "geometry": {"type": "Polygon", "coordinates": [[
                [bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[2], bbox[3]], [bbox[0], bbox[3]], [bbox[0], bbox[1]]]]},
            "properties": {"name": original_name}}]}
    return layer
