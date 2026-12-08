from django.http import JsonResponse

from shop.auth import require_admin
from shop.lib.db import db


@require_admin
def list_users(request):
    return JsonResponse({"users": db.all_users()})


@require_admin
def ban_user(request, user_id):
    db.ban(user_id)
    return JsonResponse({"ok": True})


def export_all(request):  # ref:x1
    return JsonResponse({"rows": db.export_all()})
