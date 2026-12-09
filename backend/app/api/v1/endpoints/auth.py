from datetime import timedelta, datetime, timezone
import uuid
from fastapi import APIRouter, Depends, HTTPException, status, Form
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, and_
from pydantic import BaseModel
from jose import jwt

from app.core.database import get_db
from app.core.security import (
    verify_password, create_access_token, hash_password,
    get_current_user, settings
)
from app.models import User, Attendance, Company

router = APIRouter()


class Token(BaseModel):
    access_token: str
    token_type: str
    user: dict


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


class LoginModeResponse(BaseModel):
    mode: str  # "sign_in" | "log_in"


async def _find_active_company(db: AsyncSession, company_slug: str) -> Company | None:
    result = await db.execute(select(Company).where(Company.slug == company_slug))
    return result.scalar_one_or_none()


@router.get("/login-mode", response_model=LoginModeResponse)
async def login_mode(
    company_slug: str,
    username: str,
    db: AsyncSession = Depends(get_db),
):
    """Tells the login page whether to label its button Sign In or Log In —
    no password required. "Log In" whenever this account has an open
    sign-in (today's, mid-break, or a forgotten previous day still awaiting
    Admin/HR to resolve); "Sign In" only for a genuinely fresh day. Returns
    the same result for an unknown company/username as for a known one with
    no open record, so this can't be used to test whether an account exists.

    NOTE: `company_slug` is required here (a deliberate deviation from the
    source app's global-username lookup) — `username` is now unique only
    per-company (see User's UniqueConstraint), so a bare username is
    ambiguous across tenants. See auth.py's /login for the same change.
    """
    company = await _find_active_company(db, company_slug)
    if not company:
        return {"mode": "sign_in"}

    result = await db.execute(
        select(User).where(
            User.company_id == company.id, User.username == username, User.is_active == True
        )
    )
    user = result.scalar_one_or_none()
    if not user:
        return {"mode": "sign_in"}

    open_result = await db.execute(
        select(Attendance.id).where(
            and_(
                Attendance.user_id == user.id,
                Attendance.sign_in.isnot(None),
                Attendance.sign_out.is_(None),
            )
        ).limit(1)
    )
    has_open = open_result.scalar_one_or_none() is not None
    return {"mode": "log_in" if has_open else "sign_in"}


@router.post("/login", response_model=Token)
async def login(
    form_data: OAuth2PasswordRequestForm = Depends(),
    company_slug: str = Form(...),
    force: bool = Form(False),
    db: AsyncSession = Depends(get_db),
):
    # `company_slug` is a required deviation from the source's global-username
    # login (see login_mode's docstring above) — without it, "nallathambi" at
    # IAT and "nallathambi" at some other tenant would be indistinguishable.
    company = await _find_active_company(db, company_slug)
    if not company or company.status != "active":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect company, username or password",
        )

    result = await db.execute(
        select(User).where(
            User.company_id == company.id,
            User.username == form_data.username,
            User.is_active == True,
        )
    )
    user = result.scalar_one_or_none()

    if not user or not verify_password(form_data.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect company, username or password",
        )

    now = datetime.now(timezone.utc)
    # Single-session enforcement — Admin is exempt (needs multi-device access
    # for testing/support). The other device is only considered "still
    # active" if it's made a request within SESSION_IDLE_TIMEOUT_MINUTES
    # (last_seen_at, updated on every authenticated request) — falls back to
    # active_session_started_at for a device that logged in but hasn't made
    # a second request yet. This is what lets a crashed app / dropped signal
    # (which never gets to call /logout) release the lock on its own instead
    # of blocking the account for the full token lifetime.
    #
    # When there IS a genuinely live other session and the caller hasn't
    # passed force=true, we don't log in — we hand back a 409 so the login
    # page can ask "you're logged in elsewhere, continue here?" and resubmit
    # with force=true on Yes. Forcing mints a new session_token, which
    # immediately invalidates the other device's token (see get_current_user)
    # the next time it makes a request — that's the actual "log out there".
    if user.role != "admin" and user.active_session_started_at:
        reference = user.last_seen_at or user.active_session_started_at
        idle_for = now - reference
        if idle_for < timedelta(minutes=settings.SESSION_IDLE_TIMEOUT_MINUTES) and not force:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "session_conflict",
                    "message": "You're already logged in on another device. Log out there and continue here?",
                },
            )

    session_id = None if user.role == "admin" else uuid.uuid4().hex
    user.session_token = session_id
    user.active_session_started_at = now
    user.last_seen_at = now
    db.add(user)

    token_data = {"sub": str(user.id), "cid": user.company_id}
    if session_id:
        token_data["sid"] = session_id
    token = create_access_token(
        data=token_data,
        expires_delta=timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES),
    )

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "emp_id": user.emp_id,
            "username": user.username,
            "full_name": user.full_name,
            "role": user.role,
            "department": user.department,
            "category": user.category,
            "photo_url": user.photo_url,
            "doj": str(user.doj) if user.doj else None,
            "sales_shift_no": user.sales_shift_no,
            "company_id": user.company_id,
            "company_slug": company.slug,
            "company_name": company.display_name,
        },
    }


@router.get("/me")
async def get_me(current_user: User = Depends(get_current_user)):
    return {
        "id": current_user.id,
        "emp_id": current_user.emp_id,
        "username": current_user.username,
        "full_name": current_user.full_name,
        "role": current_user.role,
        "department": current_user.department,
        "designation": current_user.designation,
        "category": current_user.category,
        "photo_url": current_user.photo_url,
        "doj": str(current_user.doj) if current_user.doj else None,
        "dob": str(current_user.dob) if current_user.dob else None,
        "shift_id": current_user.shift_id,
        "sales_shift_no": current_user.sales_shift_no,
        "reporting_manager_id": current_user.reporting_manager_id,
        "company_id": current_user.company_id,
        "company_slug": current_user.company.slug,
        "company_name": current_user.company.display_name,
    }


@router.get("/sso-token")
async def get_sso_token(current_user: User = Depends(get_current_user)):
    """Generate a 60-second SSO token for the current user to auto-login to SkillMap."""
    if not settings.SSO_SECRET:
        raise HTTPException(status_code=503, detail="SSO not configured")
    if not current_user.email:
        raise HTTPException(status_code=400, detail="Account has no email address — SSO unavailable")
    payload = {
        "sub": current_user.email,
        "name": current_user.full_name,
        "type": "sso",
        "exp": datetime.now(timezone.utc) + timedelta(seconds=60),
    }
    token = jwt.encode(payload, settings.SSO_SECRET, algorithm="HS256")
    return {"token": token}


@router.post("/logout")
async def logout(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    # Frees the single-session slot so this account can log in elsewhere.
    current_user.active_session_started_at = None
    current_user.session_token = None
    db.add(current_user)
    return {"message": "Logged out"}


@router.post("/change-password")
async def change_password(
    req: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not verify_password(req.current_password, current_user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    if len(req.new_password) < 6:
        raise HTTPException(status_code=400, detail="New password must be at least 6 characters")

    current_user.password_hash = hash_password(req.new_password)
    db.add(current_user)
    return {"message": "Password changed successfully"}
