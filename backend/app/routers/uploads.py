from __future__ import annotations

import os
import re
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from ..config import MAX_UPLOAD_MB, STORAGE_DIR
from ..database import get_db
from ..deps import get_current_user, project_access, require_editor
from ..models import AuditLog, Layer, Project, Upload, User
from ..schemas import GeorefIn
from ..services import geoutils, ingest
from ..services.analysis_engine import _explode
from ..services.jobs import add_version

router = APIRouter(tags=["uploads"])

SIDECARS = {".shp", ".dbf", ".shx", ".prj", ".cpg", ".sbn", ".sbx"}


def _group_files(files: list[UploadFile]) -> list[list[UploadFile]]:
    """Group a shapefile and its sidecars into one parse task."""
    groups: dict[str, list[UploadFile]] = {}
    for f in files:
        stem = Path(f.filename or "file").stem.lower()
        ext = Path(f.filename or "").suffix.lower()
        key = f"shp:{stem}" if ext in SIDECARS else f"single:{uuid.uuid4().hex}"
        groups.setdefault(key, []).append(f)
    return list(groups.values())


@router.post("/projects/{project_id}/uploads")
def upload_files(
    project_id: int,
    files: list[UploadFile] = File(...),
    georef_bbox: str | None = Form(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = require_editor(db, project_id, user)
    if not files:
        raise HTTPException(400, "No files uploaded")
    bbox = None
    if georef_bbox:
        try:
            bbox = [float(x) for x in georef_bbox.split(",")]
            assert len(bbox) == 4
        except Exception:
            raise HTTPException(400, "georef_bbox must be 'west,south,east,north'")
    target_dir = STORAGE_DIR / f"project_{project_id}"
    target_dir.mkdir(parents=True, exist_ok=True)
    results = []
    for group in _group_files(files):
        total_size = 0
        saved: list[Path] = []
        original = group[0].filename or "upload"
        for uf in group:
            name = Path(uf.filename or "file").name
            dest = target_dir / f"{uuid.uuid4().hex[:8]}_{name}"
            size = 0
            with open(dest, "wb") as out:
                while chunk := uf.file.read(1024 * 1024):
                    size += len(chunk)
                    if size > MAX_UPLOAD_MB * 1024 * 1024:
                        out.close()
                        os.remove(dest)
                        raise HTTPException(413, f"File exceeds {MAX_UPLOAD_MB} MB")
                    out.write(chunk)
            total_size += size
            saved.append(dest)
        upload = Upload(project_id=project_id, user_id=user.id, original_name=original,
                        stored_path=str(saved[0]), size=total_size,
                        format=Path(original).suffix.lower().lstrip("."), status="parsing")
        db.add(upload)
        db.commit()
        db.refresh(upload)
        try:
            main_file = next((p for p in saved if p.suffix.lower() == ".shp"), saved[0])
            layers, meta = ingest.parse_file(main_file, original)
            for pl in layers:
                pl.name = re.sub(r"^[0-9a-f]{8}\s+", "", pl.name)
            if bbox:
                for pl in layers:
                    if pl.kind == "raster":
                        pl.meta["bbox"] = bbox
                        pl.meta["needs_georef"] = False
                        pl.meta["geojson"] = {"type": "FeatureCollection", "features": [{
                            "type": "Feature",
                            "geometry": {"type": "Polygon", "coordinates": [[[bbox[0], bbox[1]], [bbox[2], bbox[1]],
                                                                             [bbox[2], bbox[3]], [bbox[0], bbox[3]], [bbox[0], bbox[1]]]]},
                            "properties": {"name": original}}]}
                        meta["crs"] = "EPSG:4326 (user georeference)"
            created = []
            all_coords = []
            for pl in layers:
                data = {"type": "FeatureCollection", "features": pl.features}
                for f in pl.features:
                    all_coords.extend(geoutils.iter_coords(f.get("geometry")))
                layer = Layer(project_id=project_id, upload_id=upload.id, name=pl.name, kind=pl.kind,
                              geom_type=pl.geom_type, feature_count=len(pl.features), crs=pl.crs,
                              source="image" if pl.kind == "raster" else "upload",
                              color="#38bdf8" if pl.kind == "raster" else "#94a3b8",
                              data=data, meta=pl.meta)
                db.add(layer)
                db.flush()
                created.append(layer)
            upload.layer_count = len(created)
            upload.crs = layers[0].crs if layers else ""
            upload.meta = meta
            upload.status = "needs_georef" if any(l.meta.get("needs_georef") for l in layers) else "parsed"
            project_bbox = project.bbox
            if all_coords:
                xs = [c[0] for c in all_coords]
                ys = [c[1] for c in all_coords]
                b = [min(xs), min(ys), max(xs), max(ys)]
                project_bbox = b if not project_bbox else [
                    min(project_bbox[0], b[0]), min(project_bbox[1], b[1]),
                    max(project_bbox[2], b[2]), max(project_bbox[3], b[3])]
                project.center = [(project_bbox[0] + project_bbox[2]) / 2, (project_bbox[1] + project_bbox[3]) / 2]
                project.bbox = project_bbox
            db.add(AuditLog(user_id=user.id, project_id=project_id, action="upload.parsed",
                            detail=f"{original} ({upload.format}) -> {len(created)} layers"))
            db.commit()
            results.append({
                "upload": {"id": upload.id, "original_name": upload.original_name, "size": upload.size,
                           "format": upload.format, "status": upload.status, "crs": upload.crs,
                           "layer_count": upload.layer_count, "warnings": meta.get("warnings", []),
                           "created_at": upload.created_at.isoformat()},
                "layers": [{"id": l.id, "name": l.name, "kind": l.kind, "geom_type": l.geom_type,
                            "feature_count": l.feature_count} for l in created],
            })
        except Exception as exc:
            db.rollback()
            upload = db.get(Upload, upload.id)
            upload.status = "error"
            upload.error = str(exc)
            db.commit()
            results.append({"upload": {"id": upload.id, "original_name": original, "status": "error",
                                       "error": str(exc), "size": total_size}, "layers": []})
    if not results:
        raise HTTPException(400, "Nothing was parsed")
    return {"results": results}


@router.get("/projects/{project_id}/uploads")
def list_uploads(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project_access(db, project_id, user)
    uploads = db.query(Upload).filter(Upload.project_id == project_id).order_by(Upload.created_at.desc()).all()
    return [{"id": u.id, "original_name": u.original_name, "size": u.size, "format": u.format,
             "status": u.status, "crs": u.crs, "layer_count": u.layer_count, "error": u.error,
             "meta": u.meta, "created_at": u.created_at.isoformat()} for u in uploads]


@router.delete("/projects/{project_id}/uploads/{upload_id}")
def delete_upload(project_id: int, upload_id: int, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    require_editor(db, project_id, user)
    upload = db.query(Upload).filter(Upload.id == upload_id, Upload.project_id == project_id).first()
    if not upload:
        raise HTTPException(404, "Upload not found")
    add_version(db, project_id, user.id, f"Before deleting upload {upload.original_name}")
    db.query(Layer).filter(Layer.upload_id == upload.id).delete()
    stored = Path(upload.stored_path)
    if stored.exists() and STORAGE_DIR in stored.parents:
        try:
            stored.unlink()
            for sib in stored.parent.glob(f"*_{stored.name.split('_', 1)[-1]}"):
                sib.unlink()
        except OSError:
            pass
    db.delete(upload)
    db.add(AuditLog(user_id=user.id, project_id=project_id, action="upload.deleted", detail=upload.original_name))
    db.commit()
    return {"detail": "Upload deleted"}


@router.post("/projects/{project_id}/georeference")
def georeference(project_id: int, body: GeorefIn, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)):
    require_editor(db, project_id, user)
    if len(body.bbox) != 4:
        raise HTTPException(400, "bbox must be [west, south, east, north]")
    layer = db.query(Layer).filter(Layer.id == body.layer_id, Layer.project_id == project_id).first()
    if not layer:
        raise HTTPException(404, "Layer not found")
    meta = dict(layer.meta or {})
    meta["bbox"] = body.bbox
    meta["needs_georef"] = False
    meta["georeferenced_at"] = True
    meta["geojson"] = {"type": "FeatureCollection", "features": [{
        "type": "Feature",
        "geometry": {"type": "Polygon", "coordinates": [[[body.bbox[0], body.bbox[1]], [body.bbox[2], body.bbox[1]],
                                                         [body.bbox[2], body.bbox[3]], [body.bbox[0], body.bbox[3]],
                                                         [body.bbox[0], body.bbox[1]]]]},
        "properties": {"name": layer.name}}]}
    layer.meta = meta
    if layer.upload_id:
        upload = db.get(Upload, layer.upload_id)
        if upload and upload.status == "needs_georef":
            upload.status = "parsed"
    project = db.get(Project, project_id)
    project.bbox = body.bbox
    project.center = [(body.bbox[0] + body.bbox[2]) / 2, (body.bbox[1] + body.bbox[3]) / 2]
    db.commit()
    return {"detail": "Layer georeferenced", "layer_id": layer.id, "bbox": body.bbox}
