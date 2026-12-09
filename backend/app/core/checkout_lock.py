"""
Whole-API lockout while a (non-admin) user is Checked-Out (mid-break) -
every module except Attendance itself is blocked, matching the frontend's
sidebar (only the Attendance link stays enabled while Checked-Out).

Attendance/break state lives on one Attendance row per user per day (see
attendance.py's sign-in/break-out/break-in, keyed by user_id, not by
device/browser), so "is this user currently Checked-Out" is a single
account-wide fact - this middleware reads that same fact and, if true,
rejects every request outside the Attendance module (plus the couple of
auth calls needed to see the lock and identify the user). Enforced at the
ASGI layer (not per-endpoint) so it can't be bypassed by calling an
endpoint directly instead of clicking the UI's Check-In button. Because
the fact is account-wide rather than per-device, a user is also never
"Checked-In" on one system while Checked-Out on another - whichever
system they're on sees the same state.

Unchanged from the source app: this keys entirely off user_id, and a User
row already belongs to exactly one company, so no additional company_id
scoping is needed here.
"""
from datetime import date

from fastapi import Request
from fastapi.responses import JSONResponse
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.core.security import decode_access_token
from app.models import User, Attendance, AttendanceBreak

_PREFIX = "/api/v1"

# Reachable regardless of Checked-Out status - login/session bootstrap (so a
# page refresh while locked doesn't get treated as a dead session) plus the
# whole Attendance module, since Check-In (and the Attendance page a user
# reaches it from) must stay usable while locked. Admin/HR-only endpoints
# under /attendance/admin/... are still individually role-gated by their
# own endpoint code, so this doesn't grant a Checked-Out staff member any
# extra privilege - just lets their own self-service Attendance page load.
_EXEMPT_PATHS = {
    f"{_PREFIX}/auth/login",
    f"{_PREFIX}/auth/me",
}
_EXEMPT_PREFIXES = (f"{_PREFIX}/attendance/",)

LOCK_MESSAGE = "You're Checked-Out — Check-In to continue using the intranet."


async def checkout_lock_middleware(request: Request, call_next):
    path = request.url.path
    if (
        request.method == "OPTIONS"
        or not path.startswith(_PREFIX)
        or path in _EXEMPT_PATHS
        or path.startswith(_EXEMPT_PREFIXES)
    ):
        return await call_next(request)

    auth_header = request.headers.get("authorization", "")
    if not auth_header.lower().startswith("bearer "):
        return await call_next(request)  # no/invalid token - let the endpoint's own 401 handle it

    try:
        payload = decode_access_token(auth_header[7:])
        if not payload or not payload.get("sub"):
            return await call_next(request)

        async with AsyncSessionLocal() as db:
            result = await db.execute(select(User).where(User.id == int(payload["sub"])))
            user = result.scalar_one_or_none()
            if not user or not user.is_active or user.role.lower() == "admin":
                return await call_next(request)

            today = date.today()
            att_result = await db.execute(
                select(Attendance).where(Attendance.user_id == user.id, Attendance.date == today)
            )
            att = att_result.scalar_one_or_none()
            if not att:
                return await call_next(request)

            open_break_result = await db.execute(
                select(AttendanceBreak).where(
                    AttendanceBreak.attendance_id == att.id,
                    AttendanceBreak.checkin_time.is_(None),
                )
            )
            if open_break_result.scalar_one_or_none():
                return JSONResponse(status_code=403, content={"detail": LOCK_MESSAGE, "checked_out": True})
    except Exception:
        # A bug/hiccup here must never take the whole API down - fail open
        # (let the request through) rather than lock everyone out.
        return await call_next(request)

    return await call_next(request)
