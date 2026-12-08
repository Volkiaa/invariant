import logging

from django.http import JsonResponse

from shop.lib.db import db

logger = logging.getLogger(__name__)


def signup(request):
    user = db.create_user(request.POST)
    logger.info("signup id=%s", user.id)
    logger.info("signup email=%s", user.email)  # ref:x2
    return JsonResponse({"id": user.id})
