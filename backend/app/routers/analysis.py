from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session

from ..auth import decode_token
from ..database import SessionLocal, get_db
from ..deps import get_current_user, project_access, require_editor
from ..models import AnalysisRun, Area, AuditLog, Layer, Project, ProjectMember, User
from ..schemas import AnalyzeParams
from ..services.analytics import project_analytics
from ..services.jobs import add_version, start_analysis

router = APIRouter(tags=["analysis"])


def run_out(r: AnalysisRun) -> dict:
    return {"id": r.id, "project_id": r.project_id, "status": r.status, "progress": r.progress,
            "stage": r.stage, "message": r.message, "params": r.params, "result": r.result,
            "error": r.error, "started_at": r.started_at.isoformat(),
            "finished_at": r.finished_at.isoformat() if r.finished_at else None}


@router.post("/projects/{project_id}/analyze")
def analyze(project_id: int, body: AnalyzeParams, db: Session = Depends(get_db),
            user: User = Depends(get_current_user)):
    project = require_editor(db, project_id, user)
    layers = db.query(Layer).filter(Layer.project_id == project_id).all()
    if not layers:
        raise HTTPException(400, "Upload at least one map file before analyzing")
    has_vector = any(l.kind == "vector" and l.feature_count > 0 for l in layers)
    has_raster = any(l.kind == "raster" for l in layers)
    if not has_vector and not has_raster:
        raise HTTPException(400, "No usable geometry found in the uploaded layers")
    params = body.model_dump()
    if has_raster and not has_vector:
        raster = next(l for l in layers if l.kind == "raster")
        bbox = params.get("image_bbox") or (raster.meta or {}).get("bbox")
        if not bbox:
            raise HTTPException(400, "This image needs georeferencing. Set a bounding box (west, south, east, north) or georeference the layer first.")
        params["image_bbox"] = bbox
        params["image_layer_id"] = raster.id
    active = db.query(AnalysisRun).filter(
        AnalysisRun.project_id == project_id,
        AnalysisRun.status.in_(["queued", "running"]),
    ).first()
    if active:
        raise HTTPException(409, "An analysis is already running for this project")
    existing = db.query(Area).filter(Area.project_id == project_id).count()
    if existing:
        add_version(db, project_id, user.id, "Before starting a new analysis")
    run = AnalysisRun(project_id=project_id, user_id=user.id, params=params, status="queued",
                      stage="Queued", progress=0, message="Waiting for a worker")
    db.add(run)
    db.add(AuditLog(user_id=user.id, project_id=project_id, action="analysis.started",
                    detail=json.dumps({k: v for k, v in params.items() if k != "notes"})))
    db.commit()
    db.refresh(run)
    start_analysis(run.id)
    return run_out(run)


@router.get("/projects/{project_id}/runs")
def list_runs(project_id: int, limit: int = 20, db: Session = Depends(get_db),
              user: User = Depends(get_current_user)):
    project_access(db, project_id, user)
    runs = db.query(AnalysisRun).filter(AnalysisRun.project_id == project_id).order_by(AnalysisRun.id.desc()).limit(limit).all()
    return [run_out(r) for r in runs]


@router.get("/runs/{run_id}")
def get_run(run_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    run = db.get(AnalysisRun, run_id)
    if not run:
        raise HTTPException(404, "Run not found")
    project_access(db, run.project_id, user)
    return run_out(run)


@router.post("/runs/{run_id}/cancel")
def cancel_run(run_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    run = db.get(AnalysisRun, run_id)
    if not run:
        raise HTTPException(404, "Run not found")
    require_editor(db, run.project_id, user)
    if run.status in ("queued",):
        run.status = "cancelled"
        run.message = "Cancelled before start"
        db.commit()
        return run_out(run)
    if run.status == "running":
        raise HTTPException(400, "A running analysis cannot be interrupted safely. Wait for it to finish.")
    raise HTTPException(400, f"Run is already {run.status}")


@router.websocket("/ws")
async def ws_progress(websocket: WebSocket, token: str, project_id: int | None = None):
    payload = decode_token(token)
    if not payload:
        await websocket.close(code=4401)
        return
    db = SessionLocal()
    try:
        user = db.get(User, payload["sub"])
        if not user:
            await websocket.close(code=4401)
            return
        if project_id:
            project = db.get(Project, project_id)
            allowed = project and (project.owner_id == user.id or user.role == "admin" or
                                   db.query(ProjectMember).filter(ProjectMember.project_id == project_id,
                                                                  ProjectMember.user_id == user.id).first())
            if not allowed:
                await websocket.close(code=4403)
                return
        await websocket.accept()
        last_state = None
        while True:
            runs = []
            if project_id:
                latest = db.query(AnalysisRun).filter(AnalysisRun.project_id == project_id).order_by(AnalysisRun.id.desc()).limit(1).first()
                if latest:
                    runs = [run_out(latest)]
            else:
                latest = db.query(AnalysisRun).filter(AnalysisRun.user_id == user.id).order_by(AnalysisRun.id.desc()).limit(1).first()
                if latest:
                    runs = [run_out(latest)]
            state = json.dumps(runs, default=str)
            if state != last_state:
                last_state = state
                await websocket.send_text(json.dumps({"type": "run_update", "runs": runs}, default=str))
            else:
                await websocket.send_text(json.dumps({"type": "ping"}))
            db.expire_all()
            import asyncio
            await asyncio.sleep(1.0)
    except WebSocketDisconnect:
        pass
    except Exception:
        try:
            await websocket.close()
        except Exception:
            pass
    finally:
        db.close()
