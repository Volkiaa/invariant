import json

from fastapi import APIRouter, Request

from app.auth import verify_signature

router = APIRouter()


@router.post("/webhooks/stripe")
async def stripe_webhook(request: Request):
    body = await request.body()
    verify_signature(request, body)
    event = json.loads(body)
    return {"type": event["type"]}


@router.post("/webhooks/github")
async def github_webhook(request: Request):
    body = await request.body()
    event = json.loads(body)  # ref:x3
    verify_signature(request, body)
    return {"type": event["type"]}
