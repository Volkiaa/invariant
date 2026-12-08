import json

from django.http import JsonResponse

from shop.auth import verify_signature


def stripe_webhook(request):
    verify_signature(request)
    event = json.loads(request.body)
    return JsonResponse({"type": event["type"]})


def github_webhook(request):
    event = json.loads(request.body)  # ref:x3
    verify_signature(request)
    return JsonResponse({"type": event["type"]})
