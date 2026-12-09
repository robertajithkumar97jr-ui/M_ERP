from datetime import date, time
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, and_, extract, func
from pydantic import BaseModel

from app.core.database import get_db
from app.core.security import get_current_user, get_current_company_id, require_admin_hr_manager, managed_departments, require_module_access
from app.models import User, PermissionRequest, LeaveBalance, Attendance

router = APIRouter()

MONTHLY_LIMIT_MINS = 120      # 2 hours per month
MONTHLY_LIMIT_INSTANCES = 3   # max 3 instances per month (personal/medical only)


class PermissionApply(BaseModel):
    date: date
    start_time: time
    end_time: time
    reason: Optional[str] = None
    perm_type: str = "personal"         # personal | medical | official
    od_type: Optional[str] = None       # od | deployment (only for official)
    official_details: Optional[str] = None


class PermissionAction(BaseModel):
    action: str                    # approve | reject
    remark: Optional[str] = None


def perm_to_dict(p: PermissionRequest) -> dict:
    return {
        "id": p.id, "user_id": p.user_id,
        "date": str(p.date),
        "start_time": str(p.start_time), "end_time": str(p.end_time),
        "duration_mins": p.duration_mins, "reason": p.reason,
        "perm_type": p.perm_type,
        "od_type": p.od_type,
        "official_details": p.official_details,
        "status": p.status,
        "approved_by": p.approved_by, "remark": p.remark,
        "created_at": p.created_at.isoformat() if p.created_at else None,
    }


async def _used_mins_this_month(company_id: int, user_id: int, year: int, month: int, db: AsyncSession) -> int:
    """Only personal/medical permissions count toward the 2-hour monthly limit."""
    result = await db.execute(
        select(func.sum(PermissionRequest.duration_mins))
        .where(
            and_(
                PermissionRequest.company_id == company_id,
                PermissionRequest.user_id == user_id,
                PermissionRequest.status == "approved",
                PermissionRequest.perm_type != "official",
                extract("year", PermissionRequest.date) == year,
                extract("month", PermissionRequest.date) == month,
            )
        )
    )
    return int(result.scalar() or 0)


async def _used_instances_this_month(company_id: int, user_id: int, year: int, month: int, db: AsyncSession) -> int:
    """Count approved personal/medical instances this month."""
    result = await db.execute(
        select(func.count(PermissionRequest.id))
        .where(
            and_(
                PermissionRequest.company_id == company_id,
                PermissionRequest.user_id == user_id,
                PermissionRequest.status == "approved",
                PermissionRequest.perm_type != "official",
                extract("year", PermissionRequest.date) == year,
                extract("month", PermissionRequest.date) == month,
            )
        )
    )
    return int(result.scalar() or 0)


@router.get("/balance")
async def my_balance(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("permission", "read")),
):
    today = date.today()
    used, instances = await _used_mins_this_month(company_id, current_user.id, today.year, today.month, db), \
                      await _used_instances_this_month(company_id, current_user.id, today.year, today.month, db)
    remaining = max(0, MONTHLY_LIMIT_MINS - used)
    remaining_instances = max(0, MONTHLY_LIMIT_INSTANCES - instances)
    return {
        "month": today.month, "year": today.year,
        "limit_mins": MONTHLY_LIMIT_MINS,
        "limit_hours": round(MONTHLY_LIMIT_MINS / 60, 1),
        "used_mins": used,
        "used_hours": round(used / 60, 1),
        "remaining_mins": remaining,
        "remaining_hours": round(remaining / 60, 1),
        "limit_instances": MONTHLY_LIMIT_INSTANCES,
        "used_instances": instances,
        "remaining_instances": remaining_instances,
    }


@router.post("/apply")
async def apply_permission(
    req: PermissionApply,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("permission", "write")),
):
    # Calculate duration
    from datetime import datetime, timedelta
    start_dt = datetime.combine(date.today(), req.start_time)
    end_dt   = datetime.combine(date.today(), req.end_time)
    if end_dt <= start_dt:
        raise HTTPException(status_code=400, detail="End time must be after start time")

    duration_mins = int((end_dt - start_dt).total_seconds() / 60)
    if duration_mins < 30:
        raise HTTPException(status_code=400, detail="Minimum permission duration is 30 minutes")

    # Official permissions are exempt from the 2-hour / 3-instance monthly limits
    if req.perm_type != "official":
        used, instances = await _used_mins_this_month(
            company_id, current_user.id, req.date.year, req.date.month, db
        ), await _used_instances_this_month(
            company_id, current_user.id, req.date.year, req.date.month, db
        )
        if instances >= MONTHLY_LIMIT_INSTANCES:
            raise HTTPException(
                status_code=400,
                detail=f"Monthly instance limit reached ({MONTHLY_LIMIT_INSTANCES} instances per month)"
            )
        if used + duration_mins > MONTHLY_LIMIT_MINS:
            remaining = max(0, MONTHLY_LIMIT_MINS - used)
            raise HTTPException(
                status_code=400,
                detail=f"Exceeds monthly limit. Remaining: {remaining} minutes ({round(remaining/60,1)}h)"
            )

    pr = PermissionRequest(
        company_id=company_id,
        user_id=current_user.id,
        date=req.date,
        start_time=req.start_time,
        end_time=req.end_time,
        duration_mins=duration_mins,
        reason=req.reason,
        perm_type=req.perm_type,
        od_type=req.od_type if req.perm_type == "official" else None,
        official_details=req.official_details if req.perm_type == "official" else None,
        status="pending",
    )
    db.add(pr)
    return perm_to_dict(pr)


@router.get("/my-requests")
async def my_requests(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("permission", "read")),
):
    result = await db.execute(
        select(PermissionRequest)
        .where(PermissionRequest.company_id == company_id, PermissionRequest.user_id == current_user.id)
        .order_by(PermissionRequest.created_at.desc())
    )
    return [perm_to_dict(p) for p in result.scalars()]


@router.get("/pending")
async def pending_approvals(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("permission", "read")),
):
    q = (
        select(PermissionRequest, User.full_name, User.emp_id, User.department)
        .join(User, and_(User.id == PermissionRequest.user_id, User.company_id == company_id))
        .where(PermissionRequest.company_id == company_id, PermissionRequest.status == "pending")
        .order_by(PermissionRequest.date.asc())
    )
    if current_user.role == "manager":
        q = q.where(User.department.in_(managed_departments(current_user.department)))

    result = await db.execute(q)
    out = []
    for pr, full_name, emp_id, dept in result:
        d = perm_to_dict(pr)
        d.update({"full_name": full_name, "emp_id": emp_id, "department": dept})
        out.append(d)
    return out


@router.get("/team")
async def team_requests(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("permission", "read")),
):
    """All permission requests for manager's department (all statuses)."""
    q = (
        select(PermissionRequest, User.full_name, User.emp_id, User.department)
        .join(User, and_(User.id == PermissionRequest.user_id, User.company_id == company_id))
        .where(PermissionRequest.company_id == company_id)
        .order_by(PermissionRequest.date.desc())
    )
    if current_user.role == "manager":
        q = q.where(User.department.in_(managed_departments(current_user.department)))
    result = await db.execute(q)
    out = []
    for pr, full_name, emp_id, dept in result:
        d = perm_to_dict(pr)
        d.update({"full_name": full_name, "emp_id": emp_id, "department": dept})
        out.append(d)
    return out


@router.get("/official-summary")
async def official_summary(
    user_id: int,
    month: int,
    year: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("permission", "read")),
):
    """Approved official permissions (OD + Deployment) for a user/month — salary-exempt."""
    result = await db.execute(
        select(PermissionRequest)
        .where(
            and_(
                PermissionRequest.company_id == company_id,
                PermissionRequest.user_id == user_id,
                PermissionRequest.perm_type == "official",
                PermissionRequest.status == "approved",
                extract("year", PermissionRequest.date) == year,
                extract("month", PermissionRequest.date) == month,
            )
        )
        .order_by(PermissionRequest.date)
    )
    perms = result.scalars().all()
    total_mins = sum(p.duration_mins for p in perms)
    return {
        "user_id": user_id,
        "month": month,
        "year": year,
        "count": len(perms),
        "total_minutes": total_mins,
        "total_hours": round(total_mins / 60, 1),
        "records": [
            {
                "date": str(p.date),
                "od_type": p.od_type,
                "duration_mins": p.duration_mins,
                "start_time": str(p.start_time),
                "end_time": str(p.end_time),
                "official_details": p.official_details,
            }
            for p in perms
        ],
    }


@router.get("/deployment-days")
async def deployment_days(
    user_id: int,
    month: int,
    year: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("permission", "read")),
):
    result = await db.execute(
        select(func.count(PermissionRequest.id))
        .where(
            and_(
                PermissionRequest.company_id == company_id,
                PermissionRequest.user_id == user_id,
                PermissionRequest.perm_type == "official",
                PermissionRequest.od_type == "deployment",
                PermissionRequest.status == "approved",
                extract("year", PermissionRequest.date) == year,
                extract("month", PermissionRequest.date) == month,
            )
        )
    )
    return {"user_id": user_id, "month": month, "year": year, "deployment_days": int(result.scalar() or 0)}


@router.put("/{perm_id}/action")
async def action_permission(
    perm_id: int,
    req: PermissionAction,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("permission", "write")),
):
    if current_user.role not in ("admin", "hr", "manager"):
        raise HTTPException(status_code=403, detail="Access denied")

    result = await db.execute(
        select(PermissionRequest).where(PermissionRequest.id == perm_id, PermissionRequest.company_id == company_id)
    )
    pr = result.scalar_one_or_none()
    if not pr:
        raise HTTPException(status_code=404, detail="Permission request not found")
    if pr.status != "pending":
        raise HTTPException(status_code=400, detail="Already processed")

    pr.status = "approved" if req.action == "approve" else "rejected"
    pr.approved_by = current_user.id
    pr.remark = req.remark
    db.add(pr)

    if req.action == "approve":
        if pr.perm_type == "official":
            # Official (OD / Deployment): ensure attendance is present and
            # late_minutes are cleared when the OD covers the shift start, so
            # payroll never auto-applies a late-LOP for this day.
            att_res = await db.execute(
                select(Attendance).where(
                    and_(
                        Attendance.company_id == company_id,
                        Attendance.user_id == pr.user_id,
                        Attendance.date == pr.date,
                    )
                )
            )
            att = att_res.scalar_one_or_none()
            if att:
                if att.status in ("absent", "not_signed_in", None):
                    att.status = "present"
                # If OD starts at or before the employee's shift start, they were
                # officially on duty from that time — zero out late_minutes so
                # the monthly late-LOP calculation is not inflated by the OD.
                shift_str = att.custom_shift_start or "09:00"
                h, m = int(shift_str.split(":")[0]), int(shift_str.split(":")[1])
                shift_start = time(h, m)
                if pr.start_time <= shift_start:
                    att.late_minutes = 0
                db.add(att)
            else:
                # No attendance record at all — create one marked present
                new_att = Attendance(
                    company_id=company_id,
                    user_id=pr.user_id,
                    date=pr.date,
                    status="present",
                    work_mode="office",
                    late_minutes=0,
                )
                db.add(new_att)
        else:
            # Personal/medical: check CL deduction for over-limit usage
            used = await _used_mins_this_month(
                company_id, pr.user_id, pr.date.year, pr.date.month, db
            )
            if used > MONTHLY_LIMIT_MINS:
                excess_mins = used - MONTHLY_LIMIT_MINS
                excess_days = round(excess_mins / 60 / 9, 2)
                lb_result = await db.execute(
                    select(LeaveBalance).where(
                        and_(
                            LeaveBalance.company_id == company_id,
                            LeaveBalance.user_id == pr.user_id,
                            LeaveBalance.year == pr.date.year,
                        )
                    )
                )
                lb = lb_result.scalar_one_or_none()
                if lb:
                    lb.cl_used = float(lb.cl_used) + excess_days
                    db.add(lb)

    return perm_to_dict(pr)
