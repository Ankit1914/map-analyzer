from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..auth import create_token, hash_password, verify_password
from ..config import DEV_RETURN_RESET_TOKEN
from ..database import get_db
from ..deps import get_current_user
from ..models import AuditLog, Project, ProjectMember, User
from ..schemas import (LoginIn, PasswordChange, PasswordResetConfirm, PasswordResetRequest,
                       ProfileIn, RegisterIn)

router = APIRouter(prefix="/auth", tags=["auth"])


def user_out(u: User) -> dict:
    return {"id": u.id, "email": u.email, "name": u.name, "role": u.role, "theme": u.theme,
            "created_at": u.created_at.isoformat()}


@router.post("/register")
def register(body: RegisterIn, db: Session = Depends(get_db)):
    email = body.email.lower().strip()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(409, "An account with this email already exists")
    role = "admin" if db.query(User).count() == 0 else "analyst"
    user = User(email=email, name=body.name.strip() or email.split("@")[0], password_hash=hash_password(body.password), role=role)
    db.add(user)
    db.commit()
    db.refresh(user)
    db.add(AuditLog(user_id=user.id, action="auth.register", detail=email))
    db.commit()
    return {"token": create_token(user.id, user.role), "user": user_out(user)}


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == body.email.lower().strip()).first()
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(401, "Wrong email or password")
    db.add(AuditLog(user_id=user.id, action="auth.login", detail=user.email))
    db.commit()
    return {"token": create_token(user.id, user.role), "user": user_out(user)}


@router.get("/me")
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    owned = db.query(Project).filter(Project.owner_id == user.id).count()
    shared = db.query(ProjectMember).filter(ProjectMember.user_id == user.id).count()
    return {**user_out(user), "projects_owned": owned, "projects_shared": shared}


@router.patch("/me")
def update_me(body: ProfileIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if body.name is not None:
        user.name = body.name.strip()[:120]
    if body.theme is not None:
        user.theme = body.theme
    db.commit()
    return user_out(user)


@router.post("/change-password")
def change_password(body: PasswordChange, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(400, "Current password is wrong")
    user.password_hash = hash_password(body.new_password)
    db.add(AuditLog(user_id=user.id, action="auth.password_changed", detail=user.email))
    db.commit()
    return {"detail": "Password updated"}


@router.post("/forgot-password")
def forgot_password(body: PasswordResetRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == body.email.lower().strip()).first()
    generic = {"detail": "If the account exists, a reset token was created. An email service is not configured; an administrator can read the token from the audit log."}
    if not user:
        return generic
    token = secrets.token_urlsafe(32)
    user.reset_token = token
    user.reset_expires = datetime.now(timezone.utc) + timedelta(hours=1)
    db.add(AuditLog(user_id=user.id, action="auth.password_reset_requested", detail=token[:8] + "..."))
    db.commit()
    # In production, send this token by email (SMTP). The token is returned only in dev mode.
    print(f"[password-reset] {user.email}: {token}")
    if DEV_RETURN_RESET_TOKEN:
        return {**generic, "dev_token": token}
    return generic


@router.post("/reset-password")
def reset_password(body: PasswordResetConfirm, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.reset_token == body.token).first()
    if not user or not user.reset_expires or user.reset_expires.replace(tzinfo=timezone.utc) < datetime.now(timezone.utc):
        raise HTTPException(400, "Reset token is invalid or expired")
    user.password_hash = hash_password(body.password)
    user.reset_token = None
    user.reset_expires = None
    db.add(AuditLog(user_id=user.id, action="auth.password_reset", detail=user.email))
    db.commit()
    return {"detail": "Password has been reset. You can log in now."}


@router.get("/audit")
def my_audit(limit: int = 100, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    logs = db.query(AuditLog).filter(AuditLog.user_id == user.id).order_by(AuditLog.id.desc()).limit(min(500, limit)).all()
    return [{"id": l.id, "action": l.action, "detail": l.detail, "project_id": l.project_id,
             "created_at": l.created_at.isoformat()} for l in logs]
