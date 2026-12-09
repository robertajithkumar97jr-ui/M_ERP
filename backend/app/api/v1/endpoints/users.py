from typing import Optional
from datetime import date, datetime, timezone, timedelta
import os, uuid, shutil
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, or_, delete as sql_delete
from pydantic import BaseModel

from app.core.database import get_db
from app.core.security import (
    get_current_user, require_admin, require_admin_hr, hash_password,
    require_module_access, get_current_company_id,
)
from app.core.config import settings
from app.core.licensing import assert_can_add_user, recompute_licenses_used
from app.models import User, Shift, LeaveBalance
from app.services.skillmap_webhook import fire_staff

router = APIRouter()


class UserCreate(BaseModel):
    emp_id: str
    branch: str = "Guindy01|Chennai"
    username: str
    password: str
    full_name: str
    role: str
    department: str
    designation: Optional[str] = None
    category: Optional[str] = None
    doj: date
    dob: Optional[date] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    shift_id: Optional[int] = None
    sales_shift_no: Optional[int] = None
    reporting_manager_id: Optional[int] = None
    payroll_lop_exempt: bool = False


class UserUpdate(BaseModel):
    emp_id: Optional[str] = None
    branch: Optional[str] = None
    full_name: Optional[str] = None
    role: Optional[str] = None
    department: Optional[str] = None
    designation: Optional[str] = None
    category: Optional[str] = None
    dob: Optional[date] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    shift_id: Optional[int] = None
    sales_shift_no: Optional[int] = None
    reporting_manager_id: Optional[int] = None
    is_active: Optional[bool] = None
    last_working_day: Optional[date] = None
    password: Optional[str] = None
    payroll_lop_exempt: Optional[bool] = None


def _session_active(u: User) -> bool:
    if not u.active_session_started_at:
        return False
    age = datetime.now(timezone.utc) - u.active_session_started_at
    return age < timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)


def user_to_dict(u: User) -> dict:
    return {
        "id": u.id, "emp_id": u.emp_id, "branch": u.branch, "username": u.username,
        "full_name": u.full_name, "role": u.role, "department": u.department,
        "designation": u.designation, "category": u.category,
        "doj": str(u.doj) if u.doj else None,
        "last_working_day": str(u.last_working_day) if u.last_working_day else None,
        "dob": str(u.dob) if u.dob else None, "email": u.email,
        "phone": u.phone, "photo_url": u.photo_url, "is_active": u.is_active,
        "is_archived": u.is_archived,
        "payroll_lop_exempt": u.payroll_lop_exempt,
        "archived_at": u.archived_at.isoformat() if u.archived_at else None,
        "shift_id": u.shift_id, "sales_shift_no": u.sales_shift_no,
        "reporting_manager_id": u.reporting_manager_id,
        "created_at": u.created_at.isoformat() if u.created_at else None,
        "session_active": _session_active(u),
    }


@router.get("/")
async def list_users(
    active_only: bool = True,
    archived: bool = False,
    department: Optional[str] = None,
    role: Optional[str] = None,
    search: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("manage_staff", "read")),
):
    q = select(User).where(User.company_id == company_id)
    if archived:
        q = q.where(User.is_archived == True)
    else:
        q = q.where(User.is_archived == False)
        if active_only:
            q = q.where(User.is_active == True)
    if department:
        q = q.where(User.department == department)
    if role:
        q = q.where(User.role == role)
    if search:
        q = q.where(or_(
            User.full_name.ilike(f"%{search}%"),
            User.emp_id.ilike(f"%{search}%"),
            User.username.ilike(f"%{search}%"),
        ))
    q = q.order_by(User.full_name)
    result = await db.execute(q)
    return [user_to_dict(u) for u in result.scalars()]


@router.get("/staff-list")
async def staff_list(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
):
    """Lightweight list for dropdowns and org chart."""
    result = await db.execute(
        select(User.id, User.emp_id, User.full_name, User.department,
               User.designation, User.photo_url, User.role)
        .where(User.company_id == company_id, User.is_active == True)
        .order_by(User.full_name)
    )
    return [
        {"id": r.id, "emp_id": r.emp_id, "full_name": r.full_name,
         "department": r.department, "designation": r.designation,
         "photo_url": r.photo_url, "role": r.role}
        for r in result
    ]


@router.get("/birthdays/today")
async def birthdays_today(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(get_current_user),
):
    from sqlalchemy import extract, and_
    from datetime import date as dt
    today = dt.today()
    result = await db.execute(
        select(User).where(
            and_(
                User.company_id == company_id,
                User.is_active == True,
                extract("month", User.dob) == today.month,
                extract("day", User.dob) == today.day,
            )
        )
    )
    return [
        {"id": u.id, "emp_id": u.emp_id, "full_name": u.full_name,
         "department": u.department, "photo_url": u.photo_url}
        for u in result.scalars()
    ]


@router.get("/{user_id}")
async def get_user(
    user_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("manage_staff", "read")),
):
    if current_user.id != user_id and current_user.role not in ("admin", "hr"):
        raise HTTPException(status_code=403, detail="Access denied")
    result = await db.execute(
        select(User).where(User.id == user_id, User.company_id == company_id)
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user_to_dict(user)


@router.post("/")
async def create_user(
    data: UserCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("manage_staff", "write")),
):
    existing = await db.execute(
        select(User).where(
            User.company_id == company_id,
            or_(User.username == data.username, User.emp_id == data.emp_id),
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="EMP ID or username already exists")

    # License gate: a company's purchased plan bounds active headcount —
    # is_internal tenants (IAT) bypass this entirely. Checked before the row
    # is created so a rejected signup never partially commits.
    await assert_can_add_user(db, company_id)

    user = User(
        company_id=company_id,
        emp_id=data.emp_id,
        branch=data.branch,
        username=data.username,
        password_hash=hash_password(data.password),
        full_name=data.full_name,
        role=data.role,
        department=data.department,
        designation=data.designation,
        category=data.category,
        doj=data.doj,
        dob=data.dob,
        email=data.email,
        phone=data.phone,
        shift_id=data.shift_id,
        sales_shift_no=data.sales_shift_no,
        reporting_manager_id=data.reporting_manager_id,
        payroll_lop_exempt=data.payroll_lop_exempt,
    )
    db.add(user)
    await db.flush()

    from datetime import date as dt
    lb = LeaveBalance(company_id=company_id, user_id=user.id, year=dt.today().year)
    db.add(lb)

    await recompute_licenses_used(db, company_id)

    fire_staff(company_id, {
        "id": user.id,
        "name": user.full_name,
        "email": user.email,
        "phone": user.phone,
        "designation": user.designation,
        "department": user.department,
    })

    return user_to_dict(user)


@router.put("/{user_id}")
async def update_user(
    user_id: int,
    data: UserUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("manage_staff", "write")),
):
    result = await db.execute(
        select(User).where(User.id == user_id, User.company_id == company_id)
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if data.emp_id and data.emp_id != user.emp_id:
        conflict = await db.execute(
            select(User).where(User.company_id == company_id, User.emp_id == data.emp_id)
        )
        if conflict.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="EMP ID already in use")

    for field, value in data.model_dump(exclude_none=True, exclude={"password"}).items():
        setattr(user, field, value)
    if data.password:
        user.password_hash = hash_password(data.password)

    db.add(user)
    return user_to_dict(user)


@router.post("/{user_id}/toggle-status")
async def toggle_status(
    user_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("manage_staff", "write")),
):
    result = await db.execute(
        select(User).where(User.id == user_id, User.company_id == company_id)
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.is_archived:
        raise HTTPException(status_code=400, detail="Cannot change status of an archived user")
    user.is_active = not user.is_active
    db.add(user)
    await recompute_licenses_used(db, company_id)
    return user_to_dict(user)


@router.post("/{user_id}/force-logout")
async def force_logout(
    user_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("manage_staff", "write")),
):
    """Clears a stuck single-session lock — e.g. after a crashed browser/laptop
    that never hit Log Out — so the user can sign in elsewhere immediately
    instead of waiting out the token lifetime. Also clears session_token so
    the old device's still-unexpired JWT is rejected on its next request."""
    result = await db.execute(
        select(User).where(User.id == user_id, User.company_id == company_id)
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    user.active_session_started_at = None
    user.session_token = None
    db.add(user)
    return user_to_dict(user)


@router.post("/{user_id}/archive")
async def archive_user(
    user_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("manage_staff", "write")),
):
    if user_id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot archive your own account")
    result = await db.execute(
        select(User).where(User.id == user_id, User.company_id == company_id)
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.is_archived:
        raise HTTPException(status_code=400, detail="User is already archived")
    from datetime import datetime, timezone
    user.is_archived = True
    user.is_active = False
    user.archived_at = datetime.now(timezone.utc)
    db.add(user)
    await recompute_licenses_used(db, company_id)
    return user_to_dict(user)


@router.post("/{user_id}/restore")
async def restore_user(
    user_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
    _rights: User = Depends(require_module_access("manage_staff", "write")),
):
    result = await db.execute(
        select(User).where(User.id == user_id, User.company_id == company_id)
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if not user.is_archived:
        raise HTTPException(status_code=400, detail="User is not archived")
    user.is_archived = False
    user.archived_at = None
    db.add(user)
    await recompute_licenses_used(db, company_id)
    return user_to_dict(user)


@router.delete("/{user_id}")
async def delete_user(
    user_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin),
    _rights: User = Depends(require_module_access("manage_staff", "write")),
):
    if user_id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot delete your own account")
    result = await db.execute(
        select(User).where(User.id == user_id, User.company_id == company_id)
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if not user.is_archived:
        raise HTTPException(status_code=400, detail="Only archived users can be permanently deleted")

    from app.models import (
        Attendance, AttendanceBreak, LeaveRequest, PermissionRequest,
        LeaveBalance, PayrollRecord, Onboarding, SalaryMaster, AuditLog
    )
    # Delete attendance breaks first (FK → attendance)
    await db.execute(sql_delete(AttendanceBreak).where(AttendanceBreak.user_id == user_id))
    for model, col in [
        (Attendance, "user_id"), (LeaveRequest, "user_id"),
        (PermissionRequest, "user_id"), (LeaveBalance, "user_id"),
        (PayrollRecord, "user_id"), (Onboarding, "user_id"),
        (SalaryMaster, "user_id"),
    ]:
        await db.execute(sql_delete(model).where(getattr(model, col) == user_id))

    await db.execute(sql_delete(AuditLog).where(AuditLog.user_id == user_id))
    await db.delete(user)
    await recompute_licenses_used(db, company_id)
    return {"detail": "User permanently deleted"}


@router.post("/{user_id}/photo")
async def upload_photo(
    user_id: int,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("manage_staff", "write")),
):
    if current_user.id != user_id and current_user.role not in ("admin", "hr"):
        raise HTTPException(status_code=403, detail="Access denied")

    result = await db.execute(
        select(User).where(User.id == user_id, User.company_id == company_id)
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in (".jpg", ".jpeg", ".png", ".webp"):
        raise HTTPException(status_code=400, detail="Only JPG/PNG/WEBP allowed")

    fname = f"{user.emp_id}_{uuid.uuid4().hex[:8]}{ext}"
    path = os.path.join(settings.MEDIA_DIR, "photos", fname)
    os.makedirs(os.path.dirname(path), exist_ok=True)

    with open(path, "wb") as f:
        shutil.copyfileobj(file.file, f)

    user.photo_url = f"/media/photos/{fname}"
    db.add(user)
    return {"photo_url": user.photo_url}
