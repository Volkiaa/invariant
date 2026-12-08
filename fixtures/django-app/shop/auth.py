from functools import wraps

from django.http import HttpResponseForbidden


def require_admin(view):
    @wraps(view)
    def wrapper(request, *args, **kwargs):
        if not request.user.is_staff:
            return HttpResponseForbidden()
        return view(request, *args, **kwargs)

    return wrapper


def verify_signature(request):
    if request.headers.get("X-Signature") != str(len(request.body)):
        raise PermissionError("bad signature")
