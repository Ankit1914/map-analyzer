"""Export formats: GeoJSON, KML, CSV, XLSX, Shapefile (zip), GeoPackage, PDF report."""
from __future__ import annotations

import csv
import io
import json
import os
import sqlite3
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from xml.sax.saxutils import escape

import shapefile  # pyshp
from fpdf import FPDF
from shapely.geometry import shape

from . import classify, geoutils

STD_FIELDS = [
    ("area_code", 24), ("name", 80), ("category", 30), ("area_sqm", 18), ("area_hectares", 14),
    ("area_acres", 14), ("residential_pct", 16), ("industrial_pct", 16), ("commercial_pct", 16),
    ("agricultural_pct", 16), ("green_pct", 16), ("institutional_pct", 16), ("water_pct", 16),
    ("vacant_pct", 16), ("road_coverage_pct", 18), ("building_count", 14),
    ("building_density_per_ha", 22), ("population", 14), ("confidence", 12), ("notes", 120),
]


def area_rows(areas: list) -> list[dict]:
    rows = []
    for a in areas:
        stats = a.stats or {}
        row = {
            "area_code": a.area_code, "name": a.name, "category": a.category,
            "area_sqm": round(a.area_sqm, 1), "area_hectares": round(a.area_sqm / 10000.0, 4),
            "area_acres": round(a.area_sqm / 4046.8564224, 4),
            "confidence": a.confidence, "notes": a.notes,
            "centroid_lat": a.centroid_lat, "centroid_lon": a.centroid_lon,
            "method": a.method, "source": a.source,
        }
        for key in ("residential_pct", "industrial_pct", "commercial_pct", "agricultural_pct",
                    "green_pct", "institutional_pct", "water_pct", "vacant_pct", "road_coverage_pct",
                    "building_count", "building_density_per_ha", "population", "population_source",
                    "road_length_m", "building_footprint_sqm", "area_hectares", "area_acres"):
            if key in stats:
                row[key] = stats[key]
        rows.append(row)
    return rows


def areas_to_geojson(areas: list, layers: list | None = None) -> dict:
    features = [{
        "type": "Feature",
        "geometry": a.geometry,
        "properties": {"id": a.id, **row},
    } for a, row in zip(areas, area_rows(areas))]
    fc = {"type": "FeatureCollection", "name": "map_analyzer_areas", "features": features}
    if layers:
        fc["layers"] = [{"name": l.name, "type": l.geom_type, "feature_count": l.feature_count} for l in layers]
    return fc


def areas_to_kml(areas: list, title: str = "Map Analyzer") -> bytes:
    styles = {}
    for cat in classify.CATEGORY_COLORS:
        color = classify.CATEGORY_COLORS[cat].lstrip("#")
        kml_color = f"7f{color[4:6]}{color[2:4]}{color[0:2]}"
        styles[cat] = f'<Style id="s_{cat}"><LineStyle><color>ff{color[4:6]}{color[2:4]}{color[0:2]}</color><width>2</width></LineStyle><PolyStyle><color>{kml_color}</color></PolyStyle></Style>'
    parts = [f'<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>{escape(title)}</name>']
    parts += styles.values()
    for a, row in zip(areas, area_rows(areas)):
        geom = shape(a.geometry)
        polys = [geom] if geom.geom_type == "Polygon" else list(geom.geoms)
        coords = []
        for poly in polys:
            for ring in [poly.exterior, *poly.interiors]:
                coords.append("<outerBoundaryIs><LinearRing><coordinates>" +
                              " ".join(f"{x},{y},0" for x, y in ring.coords) + "</coordinates></LinearRing></outerBoundaryIs>")
        desc = escape(
            f"Category: {a.category} | Area: {row['area_sqm']} m2 | Buildings: {row.get('building_count', 0)} | "
            f"Confidence: {a.confidence} | Source: {a.source}")
        parts.append(
            f'<Placemark><name>{escape(a.name or a.area_code)}</name><description>{desc}</description>'
            f'<styleUrl>#s_{a.category}</styleUrl><Polygon><tessellate>1</tessellate>{"".join(coords)}</Polygon></Placemark>')
    parts.append("</Document></kml>")
    return "".join(parts).encode("utf-8")


def areas_to_csv(areas: list) -> bytes:
    rows = area_rows(areas)
    fields = list(rows[0].keys()) if rows else [f[0] for f in STD_FIELDS] + ["centroid_lat", "centroid_lon"]
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=fields)
    writer.writeheader()
    for r in rows:
        writer.writerow({k: r.get(k, "") for k in fields})
    return buf.getvalue().encode("utf-8-sig")


def areas_to_xlsx(areas: list, summary: dict | None = None) -> bytes:
    from openpyxl import Workbook

    wb = Workbook()
    ws = wb.active
    ws.title = "Areas"
    rows = area_rows(areas)
    fields = list(rows[0].keys()) if rows else ["area_code", "name", "category", "area_sqm"]
    ws.append(fields)
    for r in rows:
        ws.append([r.get(k, "") for k in fields])
    if summary:
        ws2 = wb.create_sheet("Summary")
        ws2.append(["Metric", "Value"])
        for k, v in summary.items():
            if isinstance(v, (str, int, float)):
                ws2.append([k, v])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def areas_to_shapefile_zip(areas: list) -> bytes:
    """Write a real ESRI Shapefile (WGS84) with a .prj sidecar into a zip."""
    tmpdir = Path(tempfile.mkdtemp(prefix="shp_"))
    base = tmpdir / "map_analyzer_areas"
    rows = area_rows(areas)
    with shapefile.Writer(str(base), shapeType=shapefile.POLYGON) as w:
        for field, size in STD_FIELDS:
            if field in ("area_sqm", "area_hectares", "area_acres", "residential_pct", "industrial_pct",
                         "commercial_pct", "agricultural_pct", "green_pct", "institutional_pct", "water_pct",
                         "vacant_pct", "road_coverage_pct", "building_density_per_ha", "confidence"):
                w.field(field[:10], "N", size=14, decimal=4)
            elif field in ("building_count", "population"):
                w.field(field[:10], "N", size=12, decimal=0)
            else:
                w.field(field[:10], "C", size=min(size, 120))
        for a, row in zip(areas, rows):
            geom = shape(a.geometry)
            polys = [geom] if geom.geom_type == "Polygon" else list(geom.geoms)
            parts = [list(r.coords) for p in polys for r in [p.exterior, *p.interiors]]
            w.poly(parts)
            w.record(*[_shp_value(row.get(field)) for field, _ in STD_FIELDS])
    (tmpdir / "map_analyzer_areas.prj").write_text(
        'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],'
        'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]')
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for f in tmpdir.iterdir():
            zf.write(f, arcname=f.name)
    for f in tmpdir.iterdir():
        f.unlink()
    tmpdir.rmdir()
    return buf.getvalue()


def _shp_value(v):
    if v is None or v == "":
        return None
    return v


def areas_to_gpkg(areas: list, project_name: str = "map_analyzer") -> bytes:
    tmp = Path(tempfile.mkdtemp(prefix="gpkg_"))
    db_path = tmp / "export.gpkg"
    con = sqlite3.connect(str(db_path))
    cur = con.cursor()
    cur.executescript("""
CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER NOT NULL PRIMARY KEY, organization TEXT NOT NULL,
 organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);
INSERT INTO gpkg_spatial_ref_sys VALUES ('WGS 84',4326,'EPSG',4326,
 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]','WGS84');
CREATE TABLE gpkg_contents (table_name TEXT PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE,
 description TEXT, last_change DATETIME, min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER);
CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL,
 srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL, PRIMARY KEY (table_name, column_name));
""")
    rows = area_rows(areas)
    cols = [("fid", "INTEGER PRIMARY KEY"), ("geom", "BLOB")]
    for name, _ in STD_FIELDS:
        dtype = "INTEGER" if name in ("building_count", "population") else "REAL" if name in (
            "area_sqm", "area_hectares", "area_acres", "confidence") else "TEXT"
        cols.append((name, dtype))
    cur.execute("CREATE TABLE areas (" + ", ".join(f'"{c}" {t}' for c, t in cols) + ")")
    from shapely import wkb as wkbmod

    all_bounds = [180, 90, -180, -90]
    for i, (a, row) in enumerate(zip(areas, rows), start=1):
        geom = shape(a.geometry)
        b = geom.bounds
        all_bounds = [min(all_bounds[0], b[0]), min(all_bounds[1], b[1]), max(all_bounds[2], b[2]), max(all_bounds[3], b[3])]
        values = [i, wkbmod.dumps(geom, hex=False, byte_order=1)] + [_shp_value(row.get(f, "")) for f, _ in STD_FIELDS]
        cur.execute(f"INSERT INTO areas VALUES ({','.join('?' * len(values))})", values)
    cur.execute("INSERT INTO gpkg_contents VALUES (?,?,?,?,?,?,?,?,?,?)",
                ("areas", "features", f"{project_name} areas", "Map Analyzer export",
                 datetime.now(timezone.utc).isoformat(), *[float(v) for v in all_bounds], 4326))
    cur.execute("INSERT INTO gpkg_geometry_columns VALUES (?,?,?,?,?,?)", ("areas", "geom", "MULTIPOLYGON", 4326, 0, 0))
    con.commit()
    con.close()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.write(db_path, arcname="map_analyzer_export.gpkg")
    os.remove(db_path)
    os.rmdir(tmp)
    return buf.getvalue()


def _pdf_clean(text: str) -> str:
    return (text or "").encode("latin-1", "replace").decode("latin-1")


class ReportPDF(FPDF):
    def header(self):
        self.set_fill_color(11, 20, 32)
        self.rect(0, 0, 210, 22, "F")
        self.set_text_color(56, 189, 248)
        self.set_font("Helvetica", "B", 15)
        self.set_xy(14, 6)
        self.cell(0, 8, "MAP ANALYZER")
        self.set_font("Helvetica", "", 9)
        self.set_text_color(203, 213, 225)
        self.set_xy(14, 14)
        self.cell(0, 6, "Geo-spatial analysis report")
        self.set_text_color(15, 23, 42)
        self.set_y(30)


def areas_to_pdf(project_name: str, areas: list, summary: dict, analytics: dict, notes: list[str] | None = None,
                 title: str = "Map Analyzer report") -> bytes:
    pdf = ReportPDF()
    pdf.set_margins(14, 14, 14)
    pdf.set_auto_page_break(True, margin=18)
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 18)
    pdf.cell(0, 10, _pdf_clean(title), new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 10)
    pdf.set_text_color(71, 85, 105)
    pdf.cell(0, 6, _pdf_clean(f"Project: {project_name}"), new_x="LMARGIN", new_y="NEXT")
    pdf.cell(0, 6, _pdf_clean(f"Generated: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)
    pdf.set_text_color(15, 23, 42)
    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "Summary", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 10)
    totals = analytics.get("totals", {})
    for label, value in [
        ("Sections", totals.get("sections")), ("Total area (ha)", totals.get("area_hectares")),
        ("Total area (acres)", totals.get("area_acres")), ("Buildings detected", totals.get("buildings")),
        ("Road length (m)", totals.get("road_length_m")), ("Road density (km/km2)", totals.get("road_density_km_per_km2")),
        ("Intersections", totals.get("intersections")),
    ]:
        pdf.cell(60, 6, _pdf_clean(str(label)))
        pdf.cell(0, 6, _pdf_clean(str(value)), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)
    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "Land use distribution", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 10)
    for item in analytics.get("distribution", []):
        pdf.cell(60, 6, _pdf_clean(item["label"]))
        pdf.cell(40, 6, _pdf_clean(f"{item['percentage']}%"))
        pdf.cell(0, 6, _pdf_clean(f"{item['value'] / 10000:.2f} ha"), new_x="LMARGIN", new_y="NEXT")
    if notes:
        pdf.ln(3)
        pdf.set_font("Helvetica", "B", 11)
        pdf.cell(0, 7, "Data quality notes", new_x="LMARGIN", new_y="NEXT")
        pdf.set_font("Helvetica", "", 9)
        for n in notes[:12]:
            pdf.set_x(pdf.l_margin)
            pdf.multi_cell(pdf.epw, 5, _pdf_clean("- " + n))
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 12)
    pdf.cell(0, 8, "Sections", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 8)
    widths = [20, 36, 24, 20, 16, 16, 18, 12]
    headers = ["Code", "Name", "Category", "Area m2", "Bldgs", "Conf", "Road %", "Pop"]
    pdf.set_fill_color(226, 232, 240)
    pdf.set_x(pdf.l_margin)
    for w, h in zip(widths, headers):
        pdf.cell(w, 7, h, border=1, fill=True)
    pdf.ln()
    for a in areas[:120]:
        stats = a.stats or {}
        vals = [a.area_code, (a.name or "")[:24], a.category, f"{a.area_sqm:.0f}",
                str(stats.get("building_count", 0)), f"{a.confidence}", str(stats.get("road_coverage_pct", 0)),
                str(stats.get("population", "-") or "-")]
        pdf.set_x(pdf.l_margin)
        for w, v in zip(widths, vals):
            pdf.cell(w, 6, _pdf_clean(str(v)), border=1)
        pdf.ln()
    pdf.ln(3)
    pdf.set_font("Helvetica", "I", 8)
    pdf.set_x(pdf.l_margin)
    pdf.multi_cell(pdf.epw, 4, _pdf_clean(
        "Classification confidence reflects source data quality. Image-derived or grid-derived classes are candidates, "
        "not verified land use. Boundaries must be checked before legal or planning use."))
    return bytes(pdf.output())
