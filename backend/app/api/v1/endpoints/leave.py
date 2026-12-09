import calendar
from datetime import date
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, and_, extract
from sqlalchemy.exc import IntegrityError
from pydantic import BaseModel
from dateutil.relativedelta import relativedelta

from app.core.database import get_db
from app.core.security import get_current_user, get_current_company_id, require_admin_hr, require_admin_hr_manager, managed_departments, require_module_access
from app.core.holidays import is_second_saturday_holiday
from app.models import User, LeaveRequest, LeaveBalance, LeaveCreditLog, Attendance, FestivalHoliday

router = APIRouter()

# July 2026 is the first month credits are applied (for completing June 2026).
# Employees with DOJ <= June 1 get their first CL/SL immediately on system start.
FIRST_CREDIT_MONTH = date(2026, 7, 1)


# ── Accrual engine ────────────────────────────────────────────────
#
# CONTRACT (see app/main.py): this function is called once per active
# Company at startup and again every 6 hours, always with a required
# `company_id` — every query inside is scoped to that one tenant, so
# accruing leave for one company can never touch another's balances.

async def run_leave_accrual(db: AsyncSession, company_id: int) -> dict:
    """
    Credits CL, SL, PL for all eligible active users of ONE company.
    Runs from FIRST_CREDIT_MONTH through the current calendar month.
    Idempotent — skips months already recorded in leave_credit_logs.
    PL carries forward to new year when a new LeaveBalance row is created.
    """
    today = date.today()
    current_credit = date(today.year, today.month, 1)

    if current_credit < FIRST_CREDIT_MONTH:
        return {"credited": 0, "message": "Accrual period not yet started"}

    # Load all active staff for this company only
    users_res = await db.execute(
        select(User).where(User.company_id == company_id, User.is_active == True, User.is_archived == False)
    )
    users = users_res.scalars().all()

    # Pre-load all existing credit log keys (this company only) to avoid per-row queries
    logs_res = await db.execute(select(LeaveCreditLog).where(LeaveCreditLog.company_id == company_id))
    existing = {
        (l.user_id, l.credit_year, l.credit_month, l.leave_type)
        for l in logs_res.scalars()
    }

    # Pre-load all leave balances (this company only)
    bal_res = await db.execute(select(LeaveBalance).where(LeaveBalance.company_id == company_id))
    balances: dict[tuple[int, int], LeaveBalance] = {
        (b.user_id, b.year): b for b in bal_res.scalars()
    }

    async def get_or_make_lb(uid: int, year: int) -> LeaveBalance:
        key = (uid, year)
        if key not in balances:
            # Carry forward unused PL from previous year
            pl_cf = 0.0
            prev = balances.get((uid, year - 1))
            if prev and year > 2026:
                pl_cf = max(0.0, float(prev.pl_entitled) - float(prev.pl_used))

            lb = LeaveBalance(company_id=company_id, user_id=uid, year=year, pl_entitled=pl_cf)
            try:
                async with db.begin_nested():
                    db.add(lb)
                    await db.flush()
            except IntegrityError:
                # Another concurrent run already created this row — fetch it.
                existing_lb = await db.execute(
                    select(LeaveBalance).where(
                        and_(LeaveBalance.company_id == company_id, LeaveBalance.user_id == uid, LeaveBalance.year == year)
                    )
                )
                lb = existing_lb.scalar_one()
            balances[key] = lb

            if pl_cf > 0:
                cf_key = (uid, year, 0, "PL_CF")
                if cf_key not in existing:
                    try:
                        async with db.begin_nested():
                            db.add(LeaveCreditLog(
                                company_id=company_id, user_id=uid, credit_year=year, credit_month=0,
                                leave_type="PL_CF", days=pl_cf,
                            ))
                            await db.flush()
                        existing.add(cf_key)
                    except IntegrityError:
                        existing.add(cf_key)
        return balances[key]

    async def apply_credit(uid: int, year: int, month: int, ltype: str, days: float) -> bool:
        key = (uid, year, month, ltype)
        if key in existing:
            return False
        # Insert the credit log entry first (inside a savepoint) — this is
        # the source of truth for "already applied". Only if it succeeds do
        # we increment the balance, so a concurrent duplicate run safely
        # no-ops here instead of crashing or double-crediting.
        try:
            async with db.begin_nested():
                db.add(LeaveCreditLog(
                    company_id=company_id, user_id=uid, credit_year=year, credit_month=month,
                    leave_type=ltype, days=days,
                ))
                await db.flush()
        except IntegrityError:
            existing.add(key)
            return False
        existing.add(key)

        lb = await get_or_make_lb(uid, year)
        field = {"CL": "cl_entitled", "SL": "sl_entitled", "PL": "pl_entitled"}.get(ltype)
        if field:
            setattr(lb, field, float(getattr(lb, field)) + days)
            db.add(lb)
        return True

    count = 0
    cm = FIRST_CREDIT_MONTH
    while cm <= current_credit:
        completed_start = cm - relativedelta(months=1)   # first day of the completed month
        completed_end = cm - relativedelta(days=1)        # last day of the completed month
        year = cm.year

        for user in users:
            if (user.category or "").strip().lower() == "contract":
                continue  # Contract staff are not eligible for CL/SL/PL accrual

            doj = user.doj
            if hasattr(doj, "date"):
                doj = doj.date()
            if not doj:
                continue

            # CL + SL: joined on or before the first day of the completed month
            if doj <= completed_start:
                if await apply_credit(user.id, year, cm.month, "CL", 0.5):
                    count += 1
                if await apply_credit(user.id, year, cm.month, "SL", 0.5):
                    count += 1

            # PL: completed 1 year of service by end of the completed month
            if doj + relativedelta(years=1) <= completed_end:
                if await apply_credit(user.id, year, cm.month, "PL", 1.0):
                    count += 1

        cm += relativedelta(months=1)

    return {"credited": count, "message": f"{count} credit(s) applied"}


# ── Helpers ───────────────────────────────────────────────────────

class LeaveApplyRequest(BaseModel):
    leave_type: str
    leave_session: str = "full"
    from_date: date
    to_date: date
    reason: Optional[str] = None


class LeaveActionRequest(BaseModel):
    action: str
    remark: Optional[str] = None


class FestivalHolidayCreate(BaseModel):
    name: str
    holiday_date: date


class FestivalHolidayUpdate(BaseModel):
    name: Optional[str] = None
    holiday_date: Optional[date] = None
    is_active: Optional[bool] = None


def leave_to_dict(lr: LeaveRequest) -> dict:
    return {
        "id": lr.id, "user_id": lr.user_id, "leave_type": lr.leave_type,
        "leave_session": lr.leave_session or "full",
        "from_date": str(lr.from_date), "to_date": str(lr.to_date),
        "days": float(lr.days), "reason": lr.reason, "status": lr.status,
        "approved_by": lr.approved_by, "remark": lr.remark,
        "created_at": lr.created_at.isoformat() if lr.created_at else None,
    }


def _has_second_saturday(from_date: date, to_date: date) -> bool:
    from datetime import timedelta
    d = from_date
    while d <= to_date:
        if is_second_saturday_holiday(d):
            return True
        d += timedelta(days=1)
    return False


def _calculate_days(from_date: date, to_date: date, leave_session: str = "full") -> float:
    if leave_session in ("first_half", "second_half") and from_date == to_date:
        return 0.5
    return float(max((to_date - from_date).days + 1, 0))


def _balance_fields(leave_type: str) -> tuple[str, str]:
    m = {"CL": ("cl_entitled", "cl_used"), "SL": ("sl_entitled", "sl_used"), "PL": ("pl_entitled", "pl_used")}
    return m.get(leave_type, ("", ""))


# ── Endpoints ─────────────────────────────────────────────────────

@router.post("/run-accrual")
async def trigger_accrual(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("leave", "write")),
):
    return await run_leave_accrual(db, company_id)


@router.get("/balance")
async def get_balance(
    user_id: Optional[int] = Query(None),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("leave", "read")),
):
    target_id = current_user.id
    if user_id:
        if current_user.role not in ("admin", "hr") and user_id != current_user.id:
            raise HTTPException(status_code=403, detail="Access denied")
        target_id = user_id

    year = date.today().year
    result = await db.execute(
        select(LeaveBalance).where(
            and_(LeaveBalance.company_id == company_id, LeaveBalance.user_id == target_id, LeaveBalance.year == year)
        )
    )
    lb = result.scalar_one_or_none()
    empty = {"entitled": 0.0, "used": 0.0, "balance": 0.0}
    if not lb:
        return {"year": year, "cl": empty, "sl": empty, "pl": empty}

    return {
        "year": year,
        "cl": {"entitled": float(lb.cl_entitled), "used": float(lb.cl_used),
               "balance": float(lb.cl_entitled - lb.cl_used)},
        "sl": {"entitled": float(lb.sl_entitled), "used": float(lb.sl_used),
               "balance": float(lb.sl_entitled - lb.sl_used)},
        "pl": {"entitled": float(lb.pl_entitled), "used": float(lb.pl_used),
               "balance": float(lb.pl_entitled - lb.pl_used)},
    }


@router.get("/staff-balances")
async def staff_balances(
    year: Optional[int] = Query(None),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("leave", "read")),
):
    y = year or date.today().year
    result = await db.execute(
        select(User, LeaveBalance)
        .outerjoin(
            LeaveBalance,
            and_(LeaveBalance.user_id == User.id, LeaveBalance.year == y, LeaveBalance.company_id == company_id),
        )
        .where(User.company_id == company_id, User.is_active == True, User.is_archived == False)
        .order_by(User.full_name)
    )
    out = []
    for user, lb in result:
        def fmt(entitled, used):
            e = float(entitled) if entitled is not None else 0.0
            u = float(used) if used is not None else 0.0
            return {"entitled": e, "used": u, "balance": e - u}

        out.append({
            "user_id": user.id, "emp_id": user.emp_id,
            "full_name": user.full_name, "department": user.department,
            "year": y,
            "cl": fmt(lb.cl_entitled if lb else 0, lb.cl_used if lb else 0),
            "sl": fmt(lb.sl_entitled if lb else 0, lb.sl_used if lb else 0),
            "pl": fmt(lb.pl_entitled if lb else 0, lb.pl_used if lb else 0),
        })
    return out


@router.post("/apply")
async def apply_leave(
    req: LeaveApplyRequest,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("leave", "write")),
):
    if req.leave_type not in ("CL", "SL", "PL", "LOP"):
        raise HTTPException(status_code=400, detail="Invalid leave type. Use CL, SL, PL or LOP")
    if req.leave_type != "LOP" and (current_user.category or "").strip().lower() == "contract":
        raise HTTPException(
            status_code=400,
            detail="CL/SL/PL leave is not applicable for Contract staff. Only Loss of Pay (LOP) can be applied.",
        )
    if req.leave_session not in ("full", "first_half", "second_half"):
        raise HTTPException(status_code=400, detail="Invalid session. Use full, first_half or second_half")
    if req.to_date < req.from_date:
        raise HTTPException(status_code=400, detail="End date must be after start date")
    if req.leave_session in ("first_half", "second_half") and req.from_date != req.to_date:
        raise HTTPException(status_code=400, detail="Half-day leave must be a single date")

    if _has_second_saturday(req.from_date, req.to_date):
        raise HTTPException(
            status_code=400,
            detail="Second Saturday of the month is a declared holiday. You cannot apply leave on that date.",
        )

    days = _calculate_days(req.from_date, req.to_date, req.leave_session)
    year = req.from_date.year

    if req.leave_type != "LOP":
        bal_result = await db.execute(
            select(LeaveBalance).where(
                and_(LeaveBalance.company_id == company_id, LeaveBalance.user_id == current_user.id, LeaveBalance.year == year)
            )
        )
        lb = bal_result.scalar_one_or_none()
        entitled_field, used_field = _balance_fields(req.leave_type)
        available = float(getattr(lb, entitled_field, 0)) - float(getattr(lb, used_field, 0)) if lb else 0.0
        if days > available:
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient {req.leave_type} balance. Available: {available} day(s), requested: {days}. "
                       f"You can apply Loss of Pay (LOP) instead.",
            )

    lr = LeaveRequest(
        company_id=company_id,
        user_id=current_user.id,
        leave_type=req.leave_type,
        leave_session=req.leave_session,
        from_date=req.from_date,
        to_date=req.to_date,
        days=days,
        reason=req.reason,
        status="pending",
    )
    db.add(lr)
    return leave_to_dict(lr)


@router.get("/my-requests")
async def my_requests(
    year: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("leave", "read")),
):
    q = select(LeaveRequest).where(LeaveRequest.company_id == company_id, LeaveRequest.user_id == current_user.id)
    if year:
        q = q.where(extract("year", LeaveRequest.from_date) == year)
    q = q.order_by(LeaveRequest.created_at.desc())
    result = await db.execute(q)
    return [leave_to_dict(lr) for lr in result.scalars()]


@router.get("/pending")
async def pending_approvals(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("leave", "read")),
):
    q = (
        select(LeaveRequest, User.full_name, User.emp_id, User.department)
        .join(User, and_(User.id == LeaveRequest.user_id, User.company_id == company_id))
        .where(LeaveRequest.company_id == company_id, LeaveRequest.status == "pending")
        .order_by(LeaveRequest.created_at.asc())
    )
    if current_user.role == "manager":
        q = q.where(User.department.in_(managed_departments(current_user.department)))
    result = await db.execute(q)
    out = []
    for lr, full_name, emp_id, dept in result:
        d = leave_to_dict(lr)
        d.update({"full_name": full_name, "emp_id": emp_id, "department": dept})
        out.append(d)
    return out


@router.get("/team")
async def team_requests(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("leave", "read")),
):
    q = (
        select(LeaveRequest, User.full_name, User.emp_id, User.department)
        .join(User, and_(User.id == LeaveRequest.user_id, User.company_id == company_id))
        .where(LeaveRequest.company_id == company_id)
        .order_by(LeaveRequest.created_at.desc())
    )
    if current_user.role == "manager":
        q = q.where(User.department.in_(managed_departments(current_user.department)))
    result = await db.execute(q)
    out = []
    for lr, full_name, emp_id, dept in result:
        d = leave_to_dict(lr)
        d.update({"full_name": full_name, "emp_id": emp_id, "department": dept})
        out.append(d)
    return out


@router.put("/{leave_id}/action")
async def action_leave(
    leave_id: int,
    req: LeaveActionRequest,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("leave", "write")),
):
    if current_user.role not in ("admin", "hr", "manager"):
        raise HTTPException(status_code=403, detail="Access denied")
    if req.action not in ("approve", "reject"):
        raise HTTPException(status_code=400, detail="Action must be 'approve' or 'reject'")

    result = await db.execute(select(LeaveRequest).where(LeaveRequest.id == leave_id, LeaveRequest.company_id == company_id))
    lr = result.scalar_one_or_none()
    if not lr:
        raise HTTPException(status_code=404, detail="Leave request not found")
    if lr.status != "pending":
        raise HTTPException(status_code=400, detail="Request already processed")

    lr.status = "approved" if req.action == "approve" else "rejected"
    lr.approved_by = current_user.id
    lr.remark = req.remark
    db.add(lr)

    if req.action == "approve":
        year = lr.from_date.year
        bal_result = await db.execute(
            select(LeaveBalance).where(
                and_(LeaveBalance.company_id == company_id, LeaveBalance.user_id == lr.user_id, LeaveBalance.year == year)
            )
        )
        lb = bal_result.scalar_one_or_none()
        _, used_field = _balance_fields(lr.leave_type)
        if lb and used_field:
            setattr(lb, used_field, float(getattr(lb, used_field, 0)) + float(lr.days))
            db.add(lb)

        from datetime import timedelta
        d = lr.from_date
        while d <= lr.to_date:
            att_result = await db.execute(
                select(Attendance).where(
                    and_(Attendance.company_id == company_id, Attendance.user_id == lr.user_id, Attendance.date == d)
                )
            )
            att = att_result.scalar_one_or_none()
            if not att:
                att = Attendance(company_id=company_id, user_id=lr.user_id, date=d)
            att.status = "leave"
            db.add(att)
            d += timedelta(days=1)

    return leave_to_dict(lr)


# ── Festival Holidays ─────────────────────────────────────────────

def festival_holiday_to_dict(h: FestivalHoliday) -> dict:
    return {
        "id": h.id, "name": h.name, "holiday_date": str(h.holiday_date),
        "year": h.year, "is_active": h.is_active,
    }


@router.get("/festival-holidays")
async def list_festival_holidays(
    year: Optional[int] = Query(None),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _rights: User = Depends(require_module_access("leave", "read")),
):
    q = select(FestivalHoliday).where(FestivalHoliday.company_id == company_id, FestivalHoliday.is_active == True)
    q = q.where(FestivalHoliday.year == year) if year else q
    q = q.order_by(FestivalHoliday.holiday_date)
    result = await db.execute(q)
    return [festival_holiday_to_dict(h) for h in result.scalars()]


@router.get("/festival-holidays/upcoming")
async def upcoming_festival_holiday(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _rights: User = Depends(require_module_access("leave", "read")),
):
    today = date.today()
    month_end = date(today.year, today.month, calendar.monthrange(today.year, today.month)[1])
    result = await db.execute(
        select(FestivalHoliday)
        .where(
            and_(
                FestivalHoliday.company_id == company_id,
                FestivalHoliday.is_active == True,
                FestivalHoliday.holiday_date >= today,
                FestivalHoliday.holiday_date <= month_end,
            )
        )
        .order_by(FestivalHoliday.holiday_date)
        .limit(1)
    )
    h = result.scalar_one_or_none()
    return festival_holiday_to_dict(h) if h else None


@router.post("/festival-holidays")
async def create_festival_holiday(
    data: FestivalHolidayCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("leave", "write")),
):
    h = FestivalHoliday(
        company_id=company_id,
        name=data.name, holiday_date=data.holiday_date, year=data.holiday_date.year,
        created_by=current_user.id,
    )
    db.add(h)
    try:
        await db.flush()
    except IntegrityError:
        raise HTTPException(status_code=400, detail="A festival holiday is already declared for that date")
    return festival_holiday_to_dict(h)


@router.put("/festival-holidays/{holiday_id}")
async def update_festival_holiday(
    holiday_id: int,
    data: FestivalHolidayUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("leave", "write")),
):
    result = await db.execute(select(FestivalHoliday).where(FestivalHoliday.id == holiday_id, FestivalHoliday.company_id == company_id))
    h = result.scalar_one_or_none()
    if not h:
        raise HTTPException(status_code=404, detail="Festival holiday not found")
    if data.name is not None:
        h.name = data.name
    if data.holiday_date is not None:
        h.holiday_date = data.holiday_date
        h.year = data.holiday_date.year
    if data.is_active is not None:
        h.is_active = data.is_active
    db.add(h)
    try:
        await db.flush()
    except IntegrityError:
        raise HTTPException(status_code=400, detail="A festival holiday is already declared for that date")
    return festival_holiday_to_dict(h)


@router.delete("/festival-holidays/{holiday_id}")
async def delete_festival_holiday(
    holiday_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("leave", "write")),
):
    result = await db.execute(select(FestivalHoliday).where(FestivalHoliday.id == holiday_id, FestivalHoliday.company_id == company_id))
    h = result.scalar_one_or_none()
    if not h:
        raise HTTPException(status_code=404, detail="Not found")
    h.is_active = False
    db.add(h)
    return {"message": "Festival holiday removed"}
