from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user, project_access, require_editor, require_owner
from ..models import Area, AuditLog, Layer, Project, ProjectMember, User
from ..schemas import MemberIn, ProjectIn, ProjectUpdate
from ..services import geoutils
from ..services.analytics import project_analytics, recommend, search_areas
from ..services.jobs import add_version

router = APIRouter(tags=["projects"])


def project_out(p: Project, db: Session, include_counts: bool = True) -> dict:
    out = {"id": p.id, "name": p.name, "description": p.description, "archived": p.archived,
           "is_private": p.is_private, "bbox": p.bbox, "center": p.center, "settings": p.settings or {},
           "owner_id": p.owner_id, "created_at": p.created_at.isoformat(), "updated_at": p.updated_at.isoformat()}
    if include_counts:
        out["area_count"] = db.query(Area).filter(Area.project_id == p.id).count()
        out["layer_count"] = db.query(Layer).filter(Layer.project_id == p.id).count()
        out["total_area_sqm"] = round(sum(a.area_sqm or 0 for a in db.query(Area).filter(Area.project_id == p.id).all()), 1)
        last = (p.settings or {}).get("last_analysis") or {}
        out["last_analysis_at"] = last.get("run_id")
        out["classification_confidence"] = (last.get("data_quality") or {}).get("overall_confidence")
    return out


@router.get("/projects")
def list_projects(archived: bool = False, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    owned = db.query(Project).filter(Project.owner_id == user.id, Project.archived == archived).all()
    shared_ids = [m.project_id for m in db.query(ProjectMember).filter(ProjectMember.user_id == user.id).all()]
    shared = db.query(Project).filter(Project.id.in_(shared_ids), Project.archived == archived).all() if shared_ids else []
    seen = set()
    out = []
    for p in owned + shared:
        if p.id in seen:
            continue
        seen.add(p.id)
        item = project_out(p, db)
        item["role"] = "owner" if p.owner_id == user.id else next(
            (m.role for m in db.query(ProjectMember).filter(ProjectMember.project_id == p.id, ProjectMember.user_id == user.id).all()), "viewer")
        out.append(item)
    return sorted(out, key=lambda x: x["updated_at"], reverse=True)


@router.post("/projects")
def create_project(body: ProjectIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = Project(owner_id=user.id, name=body.name.strip()[:200], description=body.description[:2000],
                settings={"classification_colors": True})
    db.add(p)
    db.commit()
    db.refresh(p)
    db.add(AuditLog(user_id=user.id, project_id=p.id, action="project.created", detail=p.name))
    db.commit()
    return project_out(p, db)


@router.get("/projects/{project_id}")
def get_project(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project, role = project_access(db, project_id, user)
    out = project_out(project, db)
    out["role"] = role
    out["members"] = [
        {"user_id": m.user_id, "role": m.role,
         "email": (db.get(User, m.user_id).email if db.get(User, m.user_id) else None)}
        for m in db.query(ProjectMember).filter(ProjectMember.project_id == project_id).all()
    ]
    return out


@router.patch("/projects/{project_id}")
def update_project(project_id: int, body: ProjectUpdate, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    project = require_editor(db, project_id, user)
    if body.name is not None:
        project.name = body.name.strip()[:200]
    if body.description is not None:
        project.description = body.description[:4000]
    if body.archived is not None:
        require_owner(project, user)
        project.archived = body.archived
    if body.is_private is not None:
        require_owner(project, user)
        project.is_private = body.is_private
    if body.bbox is not None:
        project.bbox = body.bbox
    if body.center is not None:
        project.center = body.center
    if body.settings is not None:
        project.settings = {**(project.settings or {}), **body.settings}
    db.add(AuditLog(user_id=user.id, project_id=project.id, action="project.updated", detail=project.name))
    db.commit()
    return project_out(project, db)


@router.delete("/projects/{project_id}")
def delete_project(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project, role = project_access(db, project_id, user)
    require_owner(project, user)
    db.delete(project)
    db.add(AuditLog(user_id=user.id, action="project.deleted", detail=project.name))
    db.commit()
    return {"detail": "Project deleted"}


@router.post("/projects/{project_id}/duplicate")
def duplicate_project(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project, _ = project_access(db, project_id, user)
    clone = Project(owner_id=user.id, name=f"{project.name} (copy)"[:200], description=project.description,
                    bbox=project.bbox, center=project.center, settings=dict(project.settings or {}))
    db.add(clone)
    db.flush()
    for l in db.query(Layer).filter(Layer.project_id == project_id).all():
        db.add(Layer(project_id=clone.id, name=l.name, kind=l.kind, geom_type=l.geom_type,
                     feature_count=l.feature_count, crs=l.crs, source=l.source, visible=l.visible,
                     color=l.color, data=l.data, meta=l.meta))
    for a in db.query(Area).filter(Area.project_id == project_id).all():
        db.add(Area(project_id=clone.id, area_code=a.area_code, name=a.name, category=a.category,
                    geometry=a.geometry, area_sqm=a.area_sqm, centroid_lat=a.centroid_lat,
                    centroid_lon=a.centroid_lon, stats=a.stats, confidence=a.confidence, source=a.source,
                    method=a.method, notes=a.notes))
    db.add(AuditLog(user_id=user.id, project_id=clone.id, action="project.duplicated", detail=project.name))
    db.commit()
    db.refresh(clone)
    return project_out(clone, db)


@router.get("/projects/{project_id}/members")
def list_members(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project, _ = project_access(db, project_id, user)
    owner = db.get(User, project.owner_id)
    members = db.query(ProjectMember).filter(ProjectMember.project_id == project_id).all()
    return {"owner": {"email": owner.email if owner else None, "id": project.owner_id},
            "members": [{"id": m.id, "user_id": m.user_id, "role": m.role,
                         "email": db.get(User, m.user_id).email if db.get(User, m.user_id) else None}
                        for m in members]}


@router.post("/projects/{project_id}/members")
def add_member(project_id: int, body: MemberIn, db: Session = Depends(get_db),
               user: User = Depends(get_current_user)):
    project, _ = project_access(db, project_id, user)
    require_owner(project, user)
    target = db.query(User).filter(User.email == body.email.lower().strip()).first()
    if not target:
        raise HTTPException(404, "No user with that email. Ask them to register first.")
    if target.id == project.owner_id:
        raise HTTPException(400, "That user owns this project")
    existing = db.query(ProjectMember).filter(ProjectMember.project_id == project_id,
                                              ProjectMember.user_id == target.id).first()
    if existing:
        existing.role = body.role
    else:
        db.add(ProjectMember(project_id=project_id, user_id=target.id, role=body.role))
    db.commit()
    return {"detail": "Member saved"}


@router.delete("/projects/{project_id}/members/{member_user_id}")
def remove_member(project_id: int, member_user_id: int, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    project, _ = project_access(db, project_id, user)
    require_owner(project, user)
    db.query(ProjectMember).filter(ProjectMember.project_id == project_id,
                                   ProjectMember.user_id == member_user_id).delete()
    db.commit()
    return {"detail": "Member removed"}


@router.get("/projects/{project_id}/analytics")
def get_analytics(project_id: int, category: str | None = None, area_ids: str | None = None,
                  min_area_sqm: float | None = None, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    project, _ = project_access(db, project_id, user)
    areas = db.query(Area).filter(Area.project_id == project_id).all()
    ids = [int(x) for x in area_ids.split(",") if x.strip().isdigit()] if area_ids else None
    road_stats = ((project.settings or {}).get("last_analysis") or {}).get("road_stats") or {}
    analytics = project_analytics(areas, road_stats, category, ids, min_area_sqm)
    analytics["recommendations"] = recommend(areas, road_stats, analytics)
    analytics["project"] = {"id": project.id, "name": project.name,
                            "bbox": project.bbox, "center": project.center}
    return analytics


@router.get("/projects/{project_id}/search")
def search(project_id: int, q: str = "", category: str | None = None, lat: float | None = None,
           lon: float | None = None, radius_km: float = 5.0, db: Session = Depends(get_db),
           user: User = Depends(get_current_user)):
    project_access(db, project_id, user)
    areas = db.query(Area).filter(Area.project_id == project_id).all()
    results = search_areas(areas, q, category, lat, lon, radius_km)
    return {"count": len(results), "results": results[:200]}


@router.get("/projects/{project_id}/recommendations")
def recommendations(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project, _ = project_access(db, project_id, user)
    areas = db.query(Area).filter(Area.project_id == project_id).all()
    road_stats = ((project.settings or {}).get("last_analysis") or {}).get("road_stats") or {}
    analytics = project_analytics(areas, road_stats)
    return recommend(areas, road_stats, analytics)


@router.get("/projects/{project_id}/report")
def report(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project, _ = project_access(db, project_id, user)
    areas = db.query(Area).filter(Area.project_id == project_id).order_by(Area.id).all()
    last = (project.settings or {}).get("last_analysis") or {}
    analytics = project_analytics(areas, last.get("road_stats") or {})
    return {
        "project": {"id": project.id, "name": project.name, "description": project.description,
                    "bbox": project.bbox, "created_at": project.created_at.isoformat()},
        "generated_at": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat(),
        "summary": analytics["totals"],
        "distribution": analytics["distribution"],
        "road_stats": last.get("road_stats") or {},
        "data_quality": last.get("data_quality") or {},
        "recommendations": recommend(areas, last.get("road_stats") or {}, analytics),
        "sections": analytics["sections"],
        "methodology": [
            "Vector attributes (landuse, building, highway, natural, leisure, amenity) are classified with rule sets.",
            "OpenStreetMap contributes roads, buildings and land use where it is available and requested.",
            "Road networks are buffered and subtracted from the extent to form blocks; intersections split lines.",
            "A grid fallback is used and labelled when no road network is present.",
            "Image analysis produces candidates only, with confidence at or below 0.5.",
        ],
    }
