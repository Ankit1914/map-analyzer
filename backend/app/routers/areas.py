from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user, project_access, require_editor
from ..models import Area, AuditLog, User
from ..schemas import AreaUpdate, ManualAreaIn, MergeIn, SplitIn
from ..services import geoutils
from ..services.analytics import CATS
from ..services.jobs import add_version

router = APIRouter(tags=["areas"])


def area_out(a: Area, geometry: bool = True) -> dict:
    out = {
        "id": a.id, "project_id": a.project_id, "area_code": a.area_code, "name": a.name,
        "category": a.category, "area_sqm": round(a.area_sqm or 0, 1),
        "area_hectares": round((a.area_sqm or 0) / 10000.0, 4),
        "area_acres": round((a.area_sqm or 0) / 4046.8564224, 4),
        "centroid_lat": a.centroid_lat, "centroid_lon": a.centroid_lon, "stats": a.stats or {},
        "confidence": a.confidence, "source": a.source, "method": a.method, "notes": a.notes,
        "updated_at": a.updated_at.isoformat() if a.updated_at else None,
    }
    if geometry:
        out["geometry"] = a.geometry
    return out


@router.get("/projects/{project_id}/areas")
def list_areas(project_id: int, category: str | None = None, q: str | None = None,
               limit: int = 1000, offset: int = 0, minimal: bool = False,
               db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project_access(db, project_id, user)
    query = db.query(Area).filter(Area.project_id == project_id)
    if category:
        query = query.filter(Area.category == category)
    if q:
        like = f"%{q}%"
        query = query.filter((Area.name.ilike(like)) | (Area.area_code.ilike(like)) | (Area.category.ilike(like)))
    total = query.count()
    areas = query.order_by(Area.id).offset(max(0, offset)).limit(min(5000, max(1, limit))).all()
    return {"total": total, "limit": limit, "offset": offset,
            "areas": [area_out(a, geometry=not minimal) for a in areas]}


@router.get("/areas/{area_id}")
def get_area(area_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    a = db.get(Area, area_id)
    if not a:
        raise HTTPException(404, "Area not found")
    project_access(db, a.project_id, user)
    return area_out(a)


def _recalc(area: Area) -> None:
    geom = geoutils.to_shape(area.geometry)
    if geom is None:
        raise HTTPException(400, "Invalid geometry")
    area.area_sqm = geoutils.area_sqm(geom)
    lat, lon = geoutils.centroid_lonlat(geom)
    area.centroid_lat, area.centroid_lon = lat, lon
    stats = dict(area.stats or {})
    stats["area_hectares"] = geoutils.ha(area.area_sqm)
    stats["area_acres"] = geoutils.acres(area.area_sqm)
    area.stats = stats


@router.patch("/areas/{area_id}")
def update_area(area_id: int, body: AreaUpdate, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    a = db.get(Area, area_id)
    if not a:
        raise HTTPException(404, "Area not found")
    require_editor(db, a.project_id, user)
    if body.name is not None:
        a.name = body.name[:200]
    if body.category is not None:
        if body.category not in CATS:
            raise HTTPException(400, f"Unknown category. Use one of: {', '.join(CATS)}")
        a.category = body.category
    if body.notes is not None:
        a.notes = body.notes[:4000]
    if body.confidence is not None:
        a.confidence = max(0.0, min(1.0, body.confidence))
    if body.geometry is not None:
        geom = geoutils.to_shape(body.geometry)
        if geom is None or geom.geom_type not in ("Polygon", "MultiPolygon"):
            raise HTTPException(400, "Area geometry must be a Polygon or MultiPolygon")
        a.geometry = geoutils.to_geojson(geom)
        a.source = "manual"
        _recalc(a)
    if body.stats is not None:
        stats = dict(a.stats or {})
        stats.update(body.stats)
        a.stats = stats
    db.add(AuditLog(user_id=user.id, project_id=a.project_id, action="area.updated", detail=a.area_code))
    db.commit()
    return area_out(a)


@router.delete("/areas/{area_id}")
def delete_area(area_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    a = db.get(Area, area_id)
    if not a:
        raise HTTPException(404, "Area not found")
    require_editor(db, a.project_id, user)
    db.delete(a)
    db.add(AuditLog(user_id=user.id, project_id=a.project_id, action="area.deleted", detail=a.area_code))
    db.commit()
    return {"detail": "Area deleted"}


@router.post("/projects/{project_id}/areas")
def create_area(project_id: int, body: ManualAreaIn, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    require_editor(db, project_id, user)
    geom = geoutils.to_shape(body.geometry)
    if geom is None or geom.geom_type not in ("Polygon", "MultiPolygon"):
        raise HTTPException(400, "Geometry must be a Polygon")
    if body.category not in CATS:
        raise HTTPException(400, "Unknown category")
    last = db.query(Area).filter(Area.project_id == project_id).order_by(Area.id.desc()).first()
    seq = 1
    if last and last.area_code.startswith("A-"):
        try:
            seq = int(last.area_code.split("-")[1]) + 1
        except ValueError:
            seq = (db.query(Area).filter(Area.project_id == project_id).count()) + 1
    a = Area(project_id=project_id, area_code=f"M-{seq:04d}", name=body.name or "Manual area",
             category=body.category, geometry=geoutils.to_geojson(geom), source="manual",
             method="manual", confidence=1.0, notes=body.notes, stats={})
    _recalc(a)
    db.add(a)
    db.commit()
    db.refresh(a)
    return area_out(a)


@router.post("/projects/{project_id}/areas/merge")
def merge_areas(project_id: int, body: MergeIn, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    require_editor(db, project_id, user)
    areas = db.query(Area).filter(Area.project_id == project_id, Area.id.in_(body.area_ids)).all()
    if len(areas) < 2:
        raise HTTPException(400, "Select at least two areas in this project")
    from shapely.ops import unary_union

    geoms = [geoutils.to_shape(a.geometry) for a in areas]
    geoms = [g for g in geoms if g is not None]
    merged = unary_union(geoms)
    if merged.geom_type not in ("Polygon", "MultiPolygon"):
        raise HTTPException(400, "Merge produced no polygonal area")
    add_version(db, project_id, user.id, "Before merging areas")
    total = sum(a.area_sqm for a in areas)
    weights = {a.area_sqm: a for a in areas}
    top = max(areas, key=lambda a: a.area_sqm)
    stats = {}
    keys = [f"{c}_pct" for c in CATS if c != "unclassified"]
    for k in keys:
        stats[k] = round(sum((a.stats or {}).get(k, 0) * a.area_sqm for a in areas) / total, 2) if total else 0
    stats["building_count"] = sum(int((a.stats or {}).get("building_count") or 0) for a in areas)
    new = Area(project_id=project_id, area_code=f"MG-{areas[0].id}", name=body.name or f"Merged {top.name}",
               category=body.category or top.category, geometry=geoutils.to_geojson(merged), source="manual",
               method="merge", confidence=min(a.confidence for a in areas), notes=f"Merged from {', '.join(a.area_code for a in areas)}",
               stats=stats)
    _recalc(new)
    db.add(new)
    for a in areas:
        db.delete(a)
    db.commit()
    db.refresh(new)
    return area_out(new)


@router.post("/areas/{area_id}/split")
def split_area(area_id: int, body: SplitIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    a = db.get(Area, area_id)
    if not a:
        raise HTTPException(404, "Area not found")
    require_editor(db, a.project_id, user)
    geom = geoutils.to_shape(a.geometry)
    cutter = geoutils.to_shape(body.geometry)
    if geom is None or cutter is None:
        raise HTTPException(400, "Invalid geometry")
    if cutter.geom_type == "LineString":
        from shapely.ops import split

        try:
            parts = list(split(geom, cutter).geoms)
        except Exception:
            parts = []
    else:
        cutter = geoutils.safe_polygon(cutter)
        if cutter is None:
            raise HTTPException(400, "Split geometry must be a line or polygon")
        try:
            parts = list(geom.difference(cutter).geoms) + list(geom.intersection(cutter).geoms)
        except Exception:
            parts = []
    parts = [p for p in parts if p.geom_type == "Polygon" and p.area > 0]
    if len(parts) < 2:
        raise HTTPException(400, "The cut line does not split this area into two parts")
    add_version(db, a.project_id, user.id, f"Before splitting {a.area_code}")
    created = []
    base_stats = dict(a.stats or {})
    for i, part in enumerate(parts, start=1):
        new = Area(project_id=a.project_id, area_code=f"{a.area_code}-{i}", name=f"{a.name} part {i}"[:200],
                   category=a.category, geometry=geoutils.to_geojson(part), source="manual", method="split",
                   confidence=a.confidence, notes=a.notes,
                   stats={k: v for k, v in base_stats.items() if not k.startswith("area_")})
        _recalc(new)
        db.add(new)
        created.append(new)
    db.delete(a)
    db.commit()
    for c in created:
        db.refresh(c)
    return {"areas": [area_out(c) for c in created]}


@router.delete("/projects/{project_id}/areas")
def clear_areas(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_editor(db, project_id, user)
    add_version(db, project_id, user.id, "Before clearing all sections")
    count = db.query(Area).filter(Area.project_id == project_id).delete()
    db.commit()
    return {"detail": f"Deleted {count} sections"}
