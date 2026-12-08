import logging

from fastapi import APIRouter

from app.lib.db import db

router = APIRouter()
logger = logging.getLogger(__name__)


@router.post("/signup")
def signup(payload: dict):
    user = db.create_user(payload)
    logger.info("signup id=%s", user.id)
    logger.info("signup email=%s", user.email)  # ref:x2
    return {"id": user.id}
