from __future__ import annotations

import io
import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user, project_access, require_editor
from ..models import Area, AuditLog, Layer, User, Version
from ..schemas import CompareIn, ExportBody, VersionRestore
from ..services import exporters
from ..services.analytics import compare_projects, project_analytics, recommend
from ..services.jobs import add_version

router = APIRouter(tags=["reports"])


def _areas(db: Session, project_id: int, ids: list[int] | None) -> list[Area]:
    q = db.query(Area).filter(Area.project_id == project_id)
    if ids:
        q = q.filter(Area.id.in_(ids))
    return q.order_by(Area.id).all()


@router.post("/projects/{project_id}/export")
def export(project_id: int, body: ExportBody, db: Session = Depends(get_db),
           user: User = Depends(get_current_user)):
    project, _ = project_access(db, project_id, user)
    areas = _areas(db, project_id, body.area_ids)
    layer_query = db.query(Layer).filter(Layer.project_id == project_id)
    if body.layer_ids:
        layer_query = layer_query.filter(Layer.id.in_(body.layer_ids))
    layers = layer_query.all() if body.include_layers else []
    if not areas and not layers:
        raise HTTPException(400, "Nothing to export. Run an analysis or select layers first.")
    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M")
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in project.name)[:40]
    filename = f"{safe}_{ts}"
    fmt = body.format
    if fmt == "geojson":
        fc = exporters.areas_to_geojson(areas)
        if layers:
            fc["layers"] = [{"name": l.name, "geom_type": l.geom_type, "data": l.data} for l in layers]
        content = json.dumps(fc, indent=1).encode()
        return Response(content, media_type="application/geo+json",
                        headers={"Content-Disposition": f'attachment; filename="{filename}.geojson"'})
    if fmt == "kml":
        content = exporters.areas_to_kml(areas, body.title)
        return Response(content, media_type="application/vnd.google-earth.kml+xml",
                        headers={"Content-Disposition": f'attachment; filename="{filename}.kml"'})
    if fmt == "csv":
        content = exporters.areas_to_csv(areas)
        return Response(content, media_type="text/csv",
                        headers={"Content-Disposition": f'attachment; filename="{filename}.csv"'})
    if fmt == "xlsx":
        last = (project.settings or {}).get("last_analysis") or {}
        content = exporters.areas_to_xlsx(areas, last)
        return Response(content, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": f'attachment; filename="{filename}.xlsx"'})
    if fmt == "shp":
        content = exporters.areas_to_shapefile_zip(areas)
        return Response(content, media_type="application/zip",
                        headers={"Content-Disposition": f'attachment; filename="{filename}_shapefile.zip"'})
    if fmt == "gpkg":
        content = exporters.areas_to_gpkg(areas, project.name)
        return Response(content, media_type="application/geopackage+sqlite3",
                        headers={"Content-Disposition": f'attachment; filename="{filename}.gpkg.zip"'})
    if fmt == "pdf":
        last = (project.settings or {}).get("last_analysis") or {}
        analytics = project_analytics(areas, last.get("road_stats") or {})
        notes = (last.get("data_quality") or {}).get("notes", []) + [recommend(areas, last.get("road_stats") or {}, analytics)["disclaimer"]]
        content = exporters.areas_to_pdf(project.name, areas, last, analytics, notes, body.title)
        db.add(AuditLog(user_id=user.id, project_id=project_id, action="export.pdf", detail=f"{len(areas)} areas"))
        db.commit()
        return Response(content, media_type="application/pdf",
                        headers={"Content-Disposition": f'attachment; filename="{filename}.pdf"'})
    raise HTTPException(400, "Unsupported format")


@router.get("/projects/{project_id}/versions")
def list_versions(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project_access(db, project_id, user)
    versions = db.query(Version).filter(Version.project_id == project_id).order_by(Version.id.desc()).limit(100).all()
    return [{"id": v.id, "label": v.label, "created_at": v.created_at.isoformat(),
             "area_count": len((v.snapshot or {}).get("areas", []))} for v in versions]


@router.post("/projects/{project_id}/versions")
def create_version(project_id: int, body: dict, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    require_editor(db, project_id, user)
    v = add_version(db, project_id, user.id, body.get("label") or "Manual checkpoint")
    return {"id": v.id, "label": v.label, "created_at": v.created_at.isoformat()}


@router.post("/projects/{project_id}/versions/restore")
def restore_version(project_id: int, body: VersionRestore, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)):
    require_editor(db, project_id, user)
    v = db.query(Version).filter(Version.id == body.version_id, Version.project_id == project_id).first()
    if not v:
        raise HTTPException(404, "Version not found")
    add_version(db, project_id, user.id, f"Before restoring version #{v.id}")
    db.query(Area).filter(Area.project_id == project_id).delete()
    for a in (v.snapshot or {}).get("areas", []):
        db.add(Area(project_id=project_id, area_code=a.get("area_code"), name=a.get("name", ""),
                    category=a.get("category", "unclassified"), geometry=a.get("geometry"),
                    area_sqm=a.get("area_sqm", 0), centroid_lat=a.get("centroid_lat"),
                    centroid_lon=a.get("centroid_lon"), stats=a.get("stats") or {},
                    confidence=a.get("confidence", 0), source=a.get("source", "auto"),
                    method=a.get("method", ""), notes=a.get("notes", "")))
    db.add(AuditLog(user_id=user.id, project_id=project_id, action="version.restored", detail=f"#{v.id} {v.label}"))
    db.commit()
    return {"detail": f"Restored version {v.id}", "restored_areas": len((v.snapshot or {}).get("areas", []))}


@router.get("/projects/{project_id}/versions/{version_id}/compare")
def compare_version(project_id: int, version_id: int, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)):
    project_access(db, project_id, user)
    v = db.query(Version).filter(Version.id == version_id, Version.project_id == project_id).first()
    if not v:
        raise HTTPException(404, "Version not found")
    current = db.query(Area).filter(Area.project_id == project_id).all()
    old_areas = (v.snapshot or {}).get("areas", [])
    old_codes = {a.get("area_code") for a in old_areas}
    new_codes = {a.area_code for a in current}
    old_total = sum(a.get("area_sqm", 0) for a in old_areas)
    new_total = sum(a.area_sqm or 0 for a in current)
    return {"version": {"id": v.id, "label": v.label, "created_at": v.created_at.isoformat()},
            "old_sections": len(old_areas), "new_sections": len(current),
            "added": sorted(new_codes - old_codes), "removed": sorted(old_codes - new_codes),
            "old_total_sqm": round(old_total, 1), "new_total_sqm": round(new_total, 1),
            "delta_sqm": round(new_total - old_total, 1)}


@router.post("/compare")
def compare(body: CompareIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    datasets = []
    for pid in body.project_ids:
        project, _ = project_access(db, pid, user)
        areas = db.query(Area).filter(Area.project_id == pid).all()
        road_stats = ((project.settings or {}).get("last_analysis") or {}).get("road_stats") or {}
        datasets.append({"project_id": pid, "name": project.name,
                         "analytics": project_analytics(areas, road_stats)})
    return compare_projects(datasets)


@router.get("/projects/{project_id}/audit")
def project_audit(project_id: int, limit: int = 100, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    project_access(db, project_id, user)
    logs = db.query(AuditLog).filter(AuditLog.project_id == project_id).order_by(AuditLog.id.desc()).limit(min(500, limit)).all()
    return [{"id": l.id, "action": l.action, "detail": l.detail, "user_id": l.user_id,
             "created_at": l.created_at.isoformat()} for l in logs]
