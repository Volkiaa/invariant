from fastapi import APIRouter, Depends

from app.auth import require_admin
from app.lib.db import db

router = APIRouter()


@router.get("/admin/users")
def list_users(_=Depends(require_admin)):
    return db.all_users()


@router.post("/admin/users/{user_id}/ban")
def ban_user(user_id: int, _=Depends(require_admin)):
    db.ban(user_id)
    return {"ok": True}


@router.delete("/admin/users/{user_id}", dependencies=[Depends(require_admin)])
def delete_user(user_id: int):
    db.remove(user_id)
    return {"ok": True}


@router.get("/admin/export")  # ref:x1
def export_all():
    return db.export_all()
