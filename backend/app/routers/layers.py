from __future__ import annotations

import json
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from ..config import STORAGE_DIR
from ..database import get_db
from ..deps import get_current_user, project_access, require_editor
from ..models import Layer, User
from ..schemas import LayerUpdate
from ..services.jobs import add_version

router = APIRouter(tags=["layers"])


def layer_summary(l: Layer) -> dict:
    return {"id": l.id, "project_id": l.project_id, "name": l.name, "kind": l.kind, "geom_type": l.geom_type,
            "feature_count": l.feature_count, "crs": l.crs, "source": l.source, "visible": l.visible,
            "color": l.color, "meta": l.meta or {}, "created_at": l.created_at.isoformat()}


@router.get("/projects/{project_id}/layers")
def list_layers(project_id: int, with_data: bool = False, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    project_access(db, project_id, user)
    layers = db.query(Layer).filter(Layer.project_id == project_id).order_by(Layer.id).all()
    out = []
    for l in layers:
        item = layer_summary(l)
        if with_data:
            item["data"] = l.data or {"type": "FeatureCollection", "features": []}
        out.append(item)
    return out


@router.get("/layers/{layer_id}")
def get_layer(layer_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    layer = db.get(Layer, layer_id)
    if not layer:
        raise HTTPException(404, "Layer not found")
    project_access(db, layer.project_id, user)
    out = layer_summary(layer)
    out["data"] = layer.data or {"type": "FeatureCollection", "features": []}
    return out


@router.patch("/layers/{layer_id}")
def update_layer(layer_id: int, body: LayerUpdate, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)):
    layer = db.get(Layer, layer_id)
    if not layer:
        raise HTTPException(404, "Layer not found")
    require_editor(db, layer.project_id, user)
    if body.name is not None:
        layer.name = body.name[:200]
    if body.visible is not None:
        layer.visible = body.visible
    if body.color is not None:
        layer.color = body.color[:20]
    db.commit()
    return layer_summary(layer)


@router.delete("/layers/{layer_id}")
def delete_layer(layer_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    layer = db.get(Layer, layer_id)
    if not layer:
        raise HTTPException(404, "Layer not found")
    require_editor(db, layer.project_id, user)
    add_version(db, layer.project_id, user.id, f"Before deleting layer {layer.name}")
    db.delete(layer)
    db.commit()
    return {"detail": "Layer deleted"}


@router.post("/layers/{layer_id}/features")
def add_feature(layer_id: int, feature: dict, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    layer = db.get(Layer, layer_id)
    if not layer:
        raise HTTPException(404, "Layer not found")
    require_editor(db, layer.project_id, user)
    if not feature.get("geometry"):
        raise HTTPException(400, "Feature needs a geometry")
    data = dict(layer.data or {"type": "FeatureCollection", "features": []})
    feats = list(data.get("features", []))
    gtype = feature["geometry"].get("type", "")
    kind = "Polygon" if "Polygon" in gtype else "LineString" if "Line" in gtype else "Point"
    if layer.geom_type and layer.geom_type != kind:
        raise HTTPException(400, f"Layer accepts {layer.geom_type} geometry, got {gtype}")
    feats.append({"type": "Feature", "geometry": feature["geometry"], "properties": feature.get("properties") or {}})
    data["features"] = feats
    layer.data = data
    layer.feature_count = len(feats)
    db.commit()
    return {"detail": "Feature added", "feature_count": layer.feature_count, "index": len(feats) - 1}


@router.delete("/layers/{layer_id}/features/{index}")
def delete_feature(layer_id: int, index: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    layer = db.get(Layer, layer_id)
    if not layer:
        raise HTTPException(404, "Layer not found")
    require_editor(db, layer.project_id, user)
    data = dict(layer.data or {})
    feats = list(data.get("features", []))
    if index < 0 or index >= len(feats):
        raise HTTPException(404, "Feature index out of range")
    feats.pop(index)
    data["features"] = feats
    layer.data = data
    layer.feature_count = len(feats)
    db.commit()
    return {"detail": "Feature deleted", "feature_count": layer.feature_count}


@router.post("/projects/{project_id}/layers/annotation")
def create_annotation_layer(project_id: int, body: dict, db: Session = Depends(get_db),
                            user: User = Depends(get_current_user)):
    require_editor(db, project_id, user)
    name = (body.get("name") or "Annotations")[:200]
    layer = Layer(project_id=project_id, name=name, kind="vector", geom_type=body.get("geom_type", "Point"),
                  feature_count=0, crs="EPSG:4326", source="manual", color=body.get("color", "#f472b6"),
                  data={"type": "FeatureCollection", "features": []}, meta={})
    db.add(layer)
    db.commit()
    db.refresh(layer)
    return layer_summary(layer)


@router.get("/layers/{layer_id}/image")
def layer_image(layer_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    layer = db.get(Layer, layer_id)
    if not layer:
        raise HTTPException(404, "Layer not found")
    project_access(db, layer.project_id, user)
    meta = layer.meta or {}
    path = meta.get("raster_path") or meta.get("path")
    if not path:
        raise HTTPException(404, "Layer has no raster image")
    p = Path(path)
    if not p.exists():
        preview = Path(path).with_suffix(".preview.png")
        if preview.exists():
            p = preview
        else:
            # PDF previews are stored next to the source file
            candidate = next(Path(path).parent.glob(f"*{Path(path).stem}*.preview.png"), None)
            if not candidate:
                raise HTTPException(404, "Image file is missing")
            p = candidate
    if STORAGE_DIR not in p.parents and not str(p).startswith(str(STORAGE_DIR)):
        raise HTTPException(403, "Image is outside storage")
    return FileResponse(str(p))
