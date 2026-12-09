from datetime import datetime, timedelta, timezone
from typing import Optional
from jose import JWTError, jwt
from passlib.context import CryptContext
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.database import get_db
from app.core.tenancy import set_tenant_context
from app.core.rights import MODULE_KEYS, level_satisfies
from app.models import User, RightsMatrixEntry, SuperAdmin, CompanyModuleGrant

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login")
oauth2_scheme_superadmin = OAuth2PasswordBearer(tokenUrl="/api/superadmin/login")


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + (
        expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def decode_access_token(token: str) -> Optional[dict]:
    """Best-effort decode for use outside the request/Depends pipeline (e.g.
    raw ASGI middleware) — returns None instead of raising on any failure."""
    try:
        return jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    except JWTError:
        return None


async def get_current_user(
    token: str = Depends(oauth2_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        user_id: int = payload.get("sub")
        if user_id is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    # Eager-load `company` — require_module_access below reads
    # `current_user.company.is_internal`, and async SQLAlchemy has no
    # implicit lazy-load, so this must be fetched up front here rather than
    # accessed lazily later.
    result = await db.execute(
        select(User).where(User.id == int(user_id)).options(selectinload(User.company))
    )
    user = result.scalar_one_or_none()
    if user is None or not user.is_active:
        raise credentials_exception

    # A tenant-user token always carries "cid" (set at /login — see auth.py).
    # If it doesn't match this user's current company_id, treat it exactly
    # like any other invalid token rather than trusting the row lookup alone
    # — cheap defense against a stale/forged token outliving a data change
    # that isn't expected to happen in practice, but costs nothing to check.
    if payload.get("cid") != user.company_id:
        raise credentials_exception

    # Single-device kick-out: if a later login (this device or another)
    # minted a new session_token, this token's "sid" claim no longer
    # matches — reject it even though it hasn't expired yet. Admin is
    # exempt from the one-device rule (see /login), so never enforced here.
    if user.role != "admin" and user.session_token and payload.get("sid") != user.session_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": "session_superseded",
                "message": "You were logged out because your account signed in on another device.",
            },
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Heartbeat for the single-device lock (see /login) — lets a session
    # that's gone dark (crashed app, dropped signal, closed laptop) free
    # itself up quickly instead of blocking the account for the full token
    # lifetime.
    user.last_seen_at = datetime.now(timezone.utc)
    db.add(user)
    return user


def get_current_company_id(current_user: User = Depends(get_current_user)) -> int:
    return current_user.company_id


async def get_tenant_db(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AsyncSession:
    """Same session as `get_db`, but also sets the Postgres RLS session
    variable for this request's company — see app/core/tenancy.py. Available
    for endpoints that want the RLS backstop active now; application-layer
    `WHERE company_id=` filtering (added per-endpoint during the module port)
    remains the primary, always-on control regardless of whether a given
    route uses this or plain `get_db`."""
    await set_tenant_context(db, current_user.company_id)
    return db


async def get_current_super_admin(
    token: str = Depends(oauth2_scheme_superadmin),
    db: AsyncSession = Depends(get_db),
) -> SuperAdmin:
    """Fully separate identity from tenant Users — decodes a distinct token
    shape (requires `sa: true`) and loads from the `super_admins` table,
    which has no company_id column at all. A super-admin can therefore never
    appear in, or be confused with, any tenant's data."""
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate super admin credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        if payload.get("sa") is not True:
            raise credentials_exception
        admin_id = payload.get("sub")
        if admin_id is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    result = await db.execute(select(SuperAdmin).where(SuperAdmin.id == int(admin_id)))
    admin = result.scalar_one_or_none()
    if admin is None or not admin.is_active:
        raise credentials_exception
    return admin


def require_roles(*roles: str):
    """Dependency factory - restrict endpoint to specific roles (case-insensitive)."""
    async def check_role(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role.lower() not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied. Required roles: {list(roles)}"
            )
        return current_user
    return check_role


# Role shortcuts
require_admin = require_roles("admin")
require_admin_director = require_roles("admin", "director")
require_admin_hr = require_roles("admin", "hr")
require_admin_hr_dm = require_roles("admin", "hr", "dm")
require_admin_hr_manager = require_roles("admin", "hr", "manager", "dm")
require_admin_accounts = require_roles("admin", "accounts")
require_admin_hr_accounts_manager = require_roles("admin", "hr", "accounts", "manager", "dm", "director")


# ── Rights (module permission matrix) ───────────────────────────────
# Cache is nested by company_id first — each tenant has its own independent
# rights_matrix (see RightsMatrixEntry's (company_id, role, module_key)
# uniqueness), so a role/module lookup for one company must never be served
# from another company's cached entries.

_rights_cache: dict[int, dict[tuple[str, str], str]] = {}


async def get_rights_cache(db: AsyncSession, company_id: int) -> dict[tuple[str, str], str]:
    """Process-local cache of (role, module_key) -> level for one company,
    loaded once and invalidated explicitly whenever that company's matrix is
    saved (see rights.py endpoint)."""
    if company_id not in _rights_cache:
        result = await db.execute(
            select(RightsMatrixEntry).where(RightsMatrixEntry.company_id == company_id)
        )
        _rights_cache[company_id] = {(r.role, r.module_key): r.level for r in result.scalars().all()}
    return _rights_cache[company_id]


def invalidate_rights_cache(company_id: int) -> None:
    _rights_cache.pop(company_id, None)


async def _company_has_module(db: AsyncSession, company_id: int, module_key: str) -> bool:
    result = await db.execute(
        select(CompanyModuleGrant.id).where(
            CompanyModuleGrant.company_id == company_id,
            CompanyModuleGrant.module_key == module_key,
        ).limit(1)
    )
    return result.scalar_one_or_none() is not None


def require_module_access(module_key: str, level: str = "read"):
    """Dependency factory - 403s unless:
    1) the current user's company has actually been granted `module_key`
       (a company that never purchased e.g. SkillMaP can't use it no matter
       what its rights matrix says — the matrix only controls WHICH ROLES
       within an already-entitled company can reach it), and
    2) current_user's role has >= `level` access to `module_key` per that
       company's Rights matrix. `admin` always bypasses check #2.

    An `is_internal` company (IAT Technologies) is seeded with every module
    granted at tenant-creation time, so check #1 is skipped for it purely as
    a minor perf/simplicity shortcut — it isn't load-bearing for isolation,
    since it still gets every module granted for real, just without the
    extra query.
    """
    assert module_key in MODULE_KEYS, f"Unknown Rights module_key: {module_key}"

    async def check(
        current_user: User = Depends(get_current_user),
        db: AsyncSession = Depends(get_db),
    ) -> User:
        if not current_user.company.is_internal:
            granted = await _company_has_module(db, current_user.company_id, module_key)
            if not granted:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Module '{module_key}' is not available on your plan",
                )

        if current_user.role.lower() == "admin":
            return current_user
        cache = await get_rights_cache(db, current_user.company_id)
        stored = cache.get((current_user.role.lower(), module_key), "none")
        if not level_satisfies(stored, level):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"No {level} access to {module_key}",
            )
        return current_user

    return check


# Departments that have no dedicated manager are mapped to another department's manager.
# Key = department with no manager, Value = managing department.
DEPT_MANAGED_BY: dict[str, str] = {
    "Training": "Sales",
}


def managed_departments(manager_dept: str) -> list[str]:
    """Return all departments a manager of `manager_dept` is responsible for."""
    extra = [d for d, m in DEPT_MANAGED_BY.items() if m == manager_dept]
    return [manager_dept] + extra
