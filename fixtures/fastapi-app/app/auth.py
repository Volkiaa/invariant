from fastapi import HTTPException, Request


def require_admin(request: Request):
    if request.headers.get("x-role") != "admin":
        raise HTTPException(status_code=403)


def verify_signature(request: Request, body: bytes):
    if request.headers.get("x-signature") != str(len(body)):
        raise HTTPException(status_code=401)
