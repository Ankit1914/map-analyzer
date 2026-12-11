from __future__ import annotations

import json
import threading
import traceback
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from ..database import SessionLocal
from ..models import AnalysisRun, Area, AuditLog, Layer, Project, Version
from . import geoutils
from .analysis_engine import run_analysis

executor = ThreadPoolExecutor(max_workers=2)


def layer_payload(layers: list[Layer]) -> list[dict]:
    return [{
        "id": l.id, "name": l.name, "kind": l.kind, "geom_type": l.geom_type,
        "feature_count": l.feature_count, "crs": l.crs, "source": l.source,
        "visible": l.visible, "color": l.color, "meta": l.meta or {},
        "data": l.data or {"type": "FeatureCollection", "features": []},
    } for l in layers]


def snapshot(project_id: int, db: Session) -> dict:
    areas = db.query(Area).filter(Area.project_id == project_id).all()
    return {"areas": [{
        "area_code": a.area_code, "name": a.name, "category": a.category, "geometry": a.geometry,
        "area_sqm": a.area_sqm, "centroid_lat": a.centroid_lat, "centroid_lon": a.centroid_lon,
        "stats": a.stats, "confidence": a.confidence, "source": a.source, "method": a.method, "notes": a.notes,
    } for a in areas]}


def add_version(db: Session, project_id: int, user_id: int, label: str) -> Version:
    snap = snapshot(project_id, db)
    v = Version(project_id=project_id, user_id=user_id, label=label, snapshot=snap)
    db.add(v)
    db.commit()
    db.refresh(v)
    return v


def set_run(db: Session, run: AnalysisRun, pct: int | None = None, stage: str | None = None,
            msg: str | None = None, status: str | None = None) -> None:
    if pct is not None:
        run.progress = max(0, min(100, pct))
    if stage is not None:
        run.stage = stage
    if msg is not None:
        run.message = msg
    if status is not None:
        run.status = status
    db.commit()


def run_analysis_job(run_id: int) -> None:
    db = SessionLocal()
    try:
        run = db.get(AnalysisRun, run_id)
        if not run:
            return
        project = db.get(Project, run.project_id)
        if not project:
            run.status = "error"
            run.error = "Project not found"
            db.commit()
            return
        run.status = "running"
        run.progress = 3
        db.commit()
        params = run.params or {}

        def progress(pct: int, stage: str, msg: str = ""):
            set_run(db, run, pct, stage, msg)

        progress(5, "Starting", "Preparing analysis")
        layers = db.query(Layer).filter(Layer.project_id == project.id).all()
        payload = layer_payload(layers)
        previous = add_version(db, project.id, run.user_id, f"Before analysis run #{run.id}")
        result = run_analysis(project, payload, params, progress)

        progress(97, "Saving sections", f"Writing {len(result['areas'])} sections")
        db.query(Area).filter(Area.project_id == project.id).delete()
        bbox = None
        for a in result["areas"]:
            geom = a["geometry"]
            if not geom:
                continue
            lonlat = list(geoutils.iter_coords(geom))
            if lonlat:
                xs = [c[0] for c in lonlat]
                ys = [c[1] for c in lonlat]
                if bbox is None:
                    bbox = [min(xs), min(ys), max(xs), max(ys)]
                else:
                    bbox = [min(bbox[0], min(xs)), min(bbox[1], min(ys)), max(bbox[2], max(xs)), max(bbox[3], max(ys))]
            db.add(Area(project_id=project.id, area_code=a["area_code"], name=a["name"], category=a["category"],
                        geometry=geom, area_sqm=a["area_sqm"], centroid_lat=a["centroid_lat"],
                        centroid_lon=a["centroid_lon"], stats=a["stats"], confidence=a["confidence"],
                        source="auto", method=a["method"], notes=""))
        db.commit()
        if bbox:
            project.bbox = bbox
            project.center = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2]
        settings = dict(project.settings or {})
        settings["last_analysis"] = {**result["summary"], "road_stats": result["road_stats"],
                                     "data_quality": result["data_quality"], "osm": result["osm"],
                                     "image_analysis": {k: v for k, v in result["image_analysis"].items() if k != "candidates"},
                                     "run_id": run.id, "areas_saved": len(result["areas"])}
        project.settings = settings
        run.result = settings["last_analysis"]
        run.status = "done"
        run.progress = 100
        run.stage = "Complete"
        run.message = f"{len(result['areas'])} sections analyzed"
        run.finished_at = datetime.now(timezone.utc)
        db.add(AuditLog(user_id=run.user_id, project_id=project.id, action="analysis.completed",
                        detail=f"Run #{run.id}: {len(result['areas'])} sections, method {result['data_quality']['method']}"))
        db.commit()
        add_version(db, project.id, run.user_id, f"Analysis run #{run.id}")
    except Exception as exc:
        traceback.print_exc()
        try:
            run = db.get(AnalysisRun, run_id)
            if run:
                run.status = "error"
                run.error = f"{exc}"
                run.message = "Analysis failed"
                run.finished_at = datetime.now(timezone.utc)
                db.commit()
        except Exception:
            db.rollback()
    finally:
        db.close()


def start_analysis(run_id: int) -> None:
    executor.submit(run_analysis_job, run_id)
