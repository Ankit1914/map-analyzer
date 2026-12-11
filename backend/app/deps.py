from fastapi import Depends, Header, HTTPException
from sqlalchemy.orm import Session

from .auth import decode_token
from .database import get_db
from .models import Project, ProjectMember, User


def get_current_user(authorization: str | None = Header(default=None), db: Session = Depends(get_db)) -> User:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Missing bearer token")
    payload = decode_token(authorization.split(" ", 1)[1].strip())
    if not payload:
        raise HTTPException(401, "Invalid or expired token")
    user = db.get(User, payload["sub"])
    if not user:
        raise HTTPException(401, "User no longer exists")
    return user


def get_optional_user(authorization: str | None = Header(default=None), db: Session = Depends(get_db)) -> User | None:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    payload = decode_token(authorization.split(" ", 1)[1].strip())
    return db.get(User, payload["sub"]) if payload else None


def project_access(db: Session, project_id: int, user: User) -> tuple[Project, str]:
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(404, "Project not found")
    if project.owner_id == user.id:
        return project, "owner"
    membership = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == user.id)
        .first()
    )
    if membership:
        return project, membership.role
    raise HTTPException(403, "You do not have access to this project")


def require_editor(db: Session, project_id: int, user: User) -> Project:
    project, role = project_access(db, project_id, user)
    if role == "viewer" and user.role != "admin":
        raise HTTPException(403, "Viewer role cannot modify this project")
    return project


def require_owner(project: Project, user: User) -> None:
    if project.owner_id != user.id and user.role != "admin":
        raise HTTPException(403, "Only the project owner can do this")
