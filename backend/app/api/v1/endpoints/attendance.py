from datetime import date, datetime, timezone, timedelta, time as dt_time
from typing import Optional
from collections import defaultdict
import io
import openpyxl
import xlrd
from fastapi import APIRouter, Depends, HTTPException, File, UploadFile
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, and_, extract, func

IST = timezone(timedelta(hours=5, minutes=30))
GRACE_MINUTES = 10
LATE_ALLOWANCE_MINUTES = 60  # per month before LOP kicks in

from app.core.database import get_db
from app.core.security import get_current_user, get_current_company_id, require_admin_hr_manager, managed_departments, require_module_access
from app.core.shifts import SALES_SHIFTS, STANDARD_SHIFT_STARTS, standard_shift_end, is_sales_department
from app.core.holidays import is_second_saturday_holiday
from app.models import User, Attendance, AttendanceBreak, BioMetricImportBatch, BioMetricRecord, FestivalHoliday

router = APIRouter()


def att_to_dict(a: Attendance) -> dict:
    return {
        "id": a.id, "user_id": a.user_id, "date": str(a.date),
        "sign_in": a.sign_in.isoformat() if a.sign_in else None,
        "sign_out": a.sign_out.isoformat() if a.sign_out else None,
        "hours_worked": float(a.hours_worked) if a.hours_worked else None,
        "status": a.status,
        "custom_shift_start": a.custom_shift_start,
        "custom_shift_end": a.custom_shift_end,
        "late_minutes": a.late_minutes or 0,
        "work_mode": a.work_mode or 'office',
    }


def shift_policy_for(user: User) -> dict:
    """Describes today's shift rule for the top-bar sign-in widget:
    Sales staff have a fixed shift assigned by HR (Standard 1); everyone
    else picks one of the standard 9-hour shifts at sign-in (Standard 2)."""
    if is_sales_department(user.department):
        opt = SALES_SHIFTS.get(user.sales_shift_no) if user.sales_shift_no else None
        return {
            "type": "fixed",
            "assigned": opt is not None,
            "start": opt["start"] if opt else None,
            "end": opt["end"] if opt else None,
            "hours": opt["hours"] if opt else None,
        }
    return {
        "type": "choice",
        "options": [{"start": s, "end": standard_shift_end(s)} for s in STANDARD_SHIFT_STARTS],
    }


def bio_to_dict(r: BioMetricRecord) -> dict:
    return {
        "id": r.id,
        "emp_id_raw": r.emp_id_raw,
        "user_id": r.user_id,
        "date": str(r.date),
        "sign_in": r.sign_in.isoformat() if r.sign_in else None,
        "sign_out": r.sign_out.isoformat() if r.sign_out else None,
        "swipe_count": r.swipe_count,
    }


def break_to_dict(b: AttendanceBreak) -> dict:
    return {
        "id": b.id,
        "checkout_time": b.checkout_time.isoformat(),
        "checkin_time": b.checkin_time.isoformat() if b.checkin_time else None,
    }


async def _get_breaks(db: AsyncSession, attendance_id: int, company_id: int) -> list:
    result = await db.execute(
        select(AttendanceBreak)
        .where(AttendanceBreak.attendance_id == attendance_id, AttendanceBreak.company_id == company_id)
        .order_by(AttendanceBreak.checkout_time)
    )
    return [break_to_dict(b) for b in result.scalars()]


def _compute_net_hours(sign_in: datetime, sign_out: datetime, breaks: list) -> float:
    gross = (sign_out - sign_in).total_seconds()
    break_secs = 0
    for b in breaks:
        end = b.checkin_time if b.checkin_time else sign_out
        break_secs += (end - b.checkout_time).total_seconds()
    net = max(0, gross - break_secs) / 3600
    return round(net, 1)


class SignInBody(BaseModel):
    shift_start_time: Optional[str] = None  # "HH:MM"
    work_mode: str = 'office'              # office | wfh


@router.post("/sign-in")
async def sign_in(
    data: Optional[SignInBody] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("attendance", "write")),
):
    today = date.today()
    today_ist = datetime.now(IST).date()
    now = datetime.now(timezone.utc)

    # Lock check: any previous-day attendance with sign_in but no sign_out
    open_res = await db.execute(
        select(Attendance).where(
            Attendance.company_id == company_id,
            Attendance.user_id == current_user.id,
            Attendance.sign_in.is_not(None),
            Attendance.sign_out.is_(None),
            Attendance.date < today_ist,
        ).order_by(Attendance.date.desc()).limit(1)
    )
    open_rec = open_res.scalar_one_or_none()
    if open_rec:
        raise HTTPException(
            status_code=403,
            detail=f"Sign-in locked: unresolved attendance on {open_rec.date}. Please contact Admin to fix it."
        )

    result = await db.execute(
        select(Attendance).where(
            and_(Attendance.company_id == company_id, Attendance.user_id == current_user.id, Attendance.date == today)
        )
    )
    record = result.scalar_one_or_none()

    if record and record.sign_in:
        breaks = await _get_breaks(db, record.id, company_id)
        resp = att_to_dict(record)
        resp["breaks"] = breaks
        return {
            "message": f"Already signed in at {record.sign_in.strftime('%H:%M')}",
            "already_signed_in": True,
            "attendance": resp,
        }

    if not record:
        record = Attendance(
            company_id=company_id,
            user_id=current_user.id,
            date=today,
            shift_id=current_user.shift_id,
        )

    record.sign_in = now
    record.status = "present"
    record.work_mode = (data.work_mode if data and data.work_mode in ('office', 'wfh') else 'office')

    # Determine expected shift start/end.
    # Sales dept (Standard 1): fixed shift assigned by HR — the staff member
    # has no choice, whatever shift_start_time the client sent is ignored.
    # Everyone else (Standard 2): pick one of the standard 9-hour shifts.
    if is_sales_department(current_user.department):
        opt = SALES_SHIFTS.get(current_user.sales_shift_no) if current_user.sales_shift_no else None
        if not opt:
            raise HTTPException(
                status_code=400,
                detail="Your shift has not been set yet. Please contact HR to assign your shift timing."
            )
        record.custom_shift_start = opt["start"]
        record.custom_shift_end = opt["end"]
        sh, sm = map(int, opt["start"].split(':'))
        expected_start = dt_time(sh, sm)
    else:
        shift_start_str = data.shift_start_time if (data and data.shift_start_time) else None
        if shift_start_str not in STANDARD_SHIFT_STARTS:
            shift_start_str = STANDARD_SHIFT_STARTS[0]
        record.custom_shift_start = shift_start_str
        record.custom_shift_end = standard_shift_end(shift_start_str)
        sh, sm = map(int, shift_start_str.split(':'))
        expected_start = dt_time(sh, sm)

    # Calculate late minutes (IST)
    sign_in_ist = now.astimezone(IST)
    actual_mins = sign_in_ist.hour * 60 + sign_in_ist.minute
    expected_mins = expected_start.hour * 60 + expected_start.minute
    raw_late = max(0, actual_mins - expected_mins)
    record.late_minutes = 0 if raw_late <= GRACE_MINUTES else raw_late

    db.add(record)
    await db.flush()

    resp = att_to_dict(record)
    resp["breaks"] = []
    return {
        "message": f"Signed in at {now.strftime('%H:%M')}",
        "already_signed_in": False,
        "attendance": resp,
    }


@router.post("/sign-out")
async def sign_out(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("attendance", "write")),
):
    today = date.today()
    now = datetime.now(timezone.utc)

    result = await db.execute(
        select(Attendance).where(
            and_(Attendance.company_id == company_id, Attendance.user_id == current_user.id, Attendance.date == today)
        )
    )
    record = result.scalar_one_or_none()

    if not record or not record.sign_in:
        raise HTTPException(status_code=400, detail="Please sign in first before signing out")

    if record.sign_out:
        breaks = await _get_breaks(db, record.id, company_id)
        resp = att_to_dict(record)
        resp["breaks"] = breaks
        return {
            "message": f"Already signed out at {record.sign_out.strftime('%H:%M')}",
            "already_signed_out": True,
            "attendance": resp,
        }

    # Auto-close any open break on sign-out
    open_break_result = await db.execute(
        select(AttendanceBreak).where(
            and_(
                AttendanceBreak.company_id == company_id,
                AttendanceBreak.attendance_id == record.id,
                AttendanceBreak.checkin_time == None,
            )
        )
    )
    open_break = open_break_result.scalar_one_or_none()
    if open_break:
        open_break.checkin_time = now
        db.add(open_break)
        await db.flush()

    all_breaks_result = await db.execute(
        select(AttendanceBreak).where(AttendanceBreak.attendance_id == record.id, AttendanceBreak.company_id == company_id)
    )
    all_breaks = all_breaks_result.scalars().all()

    record.sign_out = now
    net_hours = _compute_net_hours(record.sign_in, now, all_breaks)
    record.hours_worked = net_hours

    if net_hours < 4.5:
        record.status = "half_day"
    else:
        record.status = "present"

    db.add(record)

    breaks = [break_to_dict(b) for b in all_breaks]
    resp = att_to_dict(record)
    resp["breaks"] = breaks
    return {
        "message": f"Signed out at {now.strftime('%H:%M')} — {net_hours}h worked",
        "already_signed_out": False,
        "attendance": resp,
    }


@router.post("/break-out")
async def break_out(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("attendance", "write")),
):
    today = date.today()
    now = datetime.now(timezone.utc)

    result = await db.execute(
        select(Attendance).where(
            and_(Attendance.company_id == company_id, Attendance.user_id == current_user.id, Attendance.date == today)
        )
    )
    record = result.scalar_one_or_none()

    if not record or not record.sign_in:
        raise HTTPException(status_code=400, detail="Please sign in first")
    if record.sign_out:
        raise HTTPException(status_code=400, detail="Already signed out for today")

    open_break_result = await db.execute(
        select(AttendanceBreak).where(
            and_(
                AttendanceBreak.company_id == company_id,
                AttendanceBreak.attendance_id == record.id,
                AttendanceBreak.checkin_time == None,
            )
        )
    )
    if open_break_result.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Already on break — check in first")

    brk = AttendanceBreak(
        company_id=company_id,
        attendance_id=record.id,
        user_id=current_user.id,
        date=today,
        checkout_time=now,
    )
    db.add(brk)
    await db.flush()

    breaks = await _get_breaks(db, record.id, company_id)
    return {"message": f"Break started at {now.strftime('%H:%M')}", "breaks": breaks}


@router.post("/break-in")
async def break_in(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("attendance", "write")),
):
    today = date.today()
    now = datetime.now(timezone.utc)

    result = await db.execute(
        select(Attendance).where(
            and_(Attendance.company_id == company_id, Attendance.user_id == current_user.id, Attendance.date == today)
        )
    )
    record = result.scalar_one_or_none()

    if not record or not record.sign_in:
        raise HTTPException(status_code=400, detail="Please sign in first")
    if record.sign_out:
        raise HTTPException(status_code=400, detail="Already signed out for today")

    open_break_result = await db.execute(
        select(AttendanceBreak).where(
            and_(
                AttendanceBreak.company_id == company_id,
                AttendanceBreak.attendance_id == record.id,
                AttendanceBreak.checkin_time == None,
            )
        )
    )
    open_break = open_break_result.scalar_one_or_none()
    if not open_break:
        raise HTTPException(status_code=400, detail="Not on break — check out first")

    open_break.checkin_time = now
    db.add(open_break)

    breaks = await _get_breaks(db, record.id, company_id)
    return {"message": f"Break ended at {now.strftime('%H:%M')}", "breaks": breaks}


@router.get("/today")
async def today_record(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("attendance", "read")),
):
    today = date.today()
    today_ist = datetime.now(IST).date()
    result = await db.execute(
        select(Attendance).where(
            and_(Attendance.company_id == company_id, Attendance.user_id == current_user.id, Attendance.date == today)
        )
    )
    record = result.scalar_one_or_none()

    # Check for open previous-day attendance (locked state)
    open_res = await db.execute(
        select(Attendance).where(
            Attendance.company_id == company_id,
            Attendance.user_id == current_user.id,
            Attendance.sign_in.is_not(None),
            Attendance.sign_out.is_(None),
            Attendance.date < today_ist,
        ).order_by(Attendance.date.desc()).limit(1)
    )
    open_rec = open_res.scalar_one_or_none()
    locked = open_rec is not None
    locked_date = str(open_rec.date) if open_rec else None

    if not record:
        return {
            "date": str(today), "status": "not_signed_in", "breaks": [],
            "locked": locked, "locked_date": locked_date,
            "shift_policy": shift_policy_for(current_user),
        }
    breaks = await _get_breaks(db, record.id, company_id)
    resp = att_to_dict(record)
    resp["breaks"] = breaks
    resp["locked"] = locked
    resp["locked_date"] = locked_date
    resp["shift_policy"] = shift_policy_for(current_user)
    return resp


@router.get("/calendar")
async def my_calendar(
    year: int,
    month: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("attendance", "read")),
):
    result = await db.execute(
        select(Attendance).where(
            and_(
                Attendance.company_id == company_id,
                Attendance.user_id == current_user.id,
                extract("year", Attendance.date) == year,
                extract("month", Attendance.date) == month,
            )
        ).order_by(Attendance.date)
    )
    return [att_to_dict(a) for a in result.scalars()]


@router.get("/staff-calendar")
async def staff_calendar(
    user_id: int,
    year: int,
    month: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "read")),
):
    if current_user.role not in ("admin", "hr", "manager", "director"):
        raise HTTPException(status_code=403, detail="Access denied")
    if current_user.role == "manager":
        t = await db.execute(select(User).where(User.company_id == company_id, User.id == user_id))
        target = t.scalar_one_or_none()
        if (
            not target
            or target.department not in managed_departments(current_user.department)
            or target.role in ("admin", "hr")
        ):
            raise HTTPException(status_code=403, detail="Access denied")
    result = await db.execute(
        select(Attendance).where(
            and_(
                Attendance.company_id == company_id,
                Attendance.user_id == user_id,
                extract("year", Attendance.date) == year,
                extract("month", Attendance.date) == month,
            )
        ).order_by(Attendance.date)
    )
    return [att_to_dict(a) for a in result.scalars()]


@router.get("/monthly-late")
async def monthly_late_summary(
    year: int,
    month: int,
    user_id: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "read")),
):
    if user_id and user_id != current_user.id:
        if current_user.role not in ("admin", "hr", "manager"):
            raise HTTPException(status_code=403, detail="Access denied")
        if current_user.role == "manager":
            t = await db.execute(select(User).where(User.company_id == company_id, User.id == user_id))
            target_user = t.scalar_one_or_none()
            if (
                not target_user
                or target_user.department not in managed_departments(current_user.department)
                or target_user.role in ("admin", "hr")
            ):
                raise HTTPException(status_code=403, detail="Access denied")
        target_id = user_id
    else:
        target_id = current_user.id
    result = await db.execute(
        select(func.coalesce(func.sum(Attendance.late_minutes), 0)).where(
            and_(
                Attendance.company_id == company_id,
                Attendance.user_id == target_id,
                extract("year", Attendance.date) == year,
                extract("month", Attendance.date) == month,
            )
        )
    )
    total = int(result.scalar() or 0)
    return {
        "user_id": target_id,
        "year": year,
        "month": month,
        "total_late_minutes": total,
        "lop_applicable": total > LATE_ALLOWANCE_MINUTES,
        "lop_days": 0.5 if total > LATE_ALLOWANCE_MINUTES else 0,
    }


@router.get("/team-summary")
async def team_summary(
    year: int,
    month: int,
    department: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("attendance", "read")),
):
    q = (
        select(
            User.id, User.emp_id, User.full_name, User.department,
            func.count(Attendance.id).label("total_days"),
            func.sum(
                func.cast(Attendance.status == "present", int)
            ).label("present_days"),
        )
        .join(Attendance, and_(Attendance.user_id == User.id, Attendance.company_id == company_id), isouter=True)
        .where(
            and_(
                User.company_id == company_id,
                User.is_active == True,
                extract("year", Attendance.date) == year,
                extract("month", Attendance.date) == month,
            )
        )
        .group_by(User.id, User.emp_id, User.full_name, User.department)
        .order_by(User.full_name)
    )
    if current_user.role in ("manager", "dm"):
        q = q.where(User.department.in_(managed_departments(current_user.department)))
        q = q.where(~User.role.in_(["admin", "hr"]))
    elif department:
        q = q.where(User.department == department)

    result = await db.execute(q)
    return [
        {
            "id": r.id, "emp_id": r.emp_id, "full_name": r.full_name,
            "department": r.department, "total_days": r.total_days or 0,
            "present_days": r.present_days or 0,
        }
        for r in result
    ]


@router.get("/admin/open-records")
async def admin_open_records(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "read")),
):
    role = current_user.role.lower()
    if role not in ("admin", "hr", "manager", "dm"):
        raise HTTPException(status_code=403, detail="Not authorized")
    today_ist = datetime.now(IST).date()
    q = (
        select(Attendance, User)
        .join(User, and_(Attendance.user_id == User.id, User.company_id == company_id))
        .where(
            Attendance.company_id == company_id,
            Attendance.sign_in.is_not(None),
            Attendance.sign_out.is_(None),
            Attendance.date < today_ist,
            User.is_active == True,
        )
        .order_by(Attendance.date.desc())
    )
    if role in ("manager", "dm"):
        depts = managed_departments(current_user.department)
        q = q.where(
            User.department.in_(depts),
            User.role.not_in(["admin", "hr", "manager", "dm", "director"]),
        )
    result = await db.execute(q)
    rows = []
    for att, user in result.all():
        rows.append({
            "attendance_id": att.id,
            "user_id": user.id,
            "emp_id": user.emp_id,
            "full_name": user.full_name,
            "department": user.department,
            "date": str(att.date),
            "sign_in": att.sign_in.isoformat() if att.sign_in else None,
            "status": att.status,
            "custom_shift_start": att.custom_shift_start,
        })
    return rows


@router.get("/date-list")
async def date_list(
    year: int,
    month: int,
    day: int,
    status: Optional[str] = "all",
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("attendance", "read")),
):
    target = date(year, month, day)

    users_q = select(User).where(User.company_id == company_id, User.is_active == True, User.is_archived == False)
    if current_user.role in ("manager", "dm"):
        users_q = users_q.where(User.department.in_(managed_departments(current_user.department)))
        users_q = users_q.where(~User.role.in_(["admin", "hr"]))
    users_result = await db.execute(users_q.order_by(User.full_name))
    all_users = users_result.scalars().all()

    att_result = await db.execute(
        select(Attendance).where(Attendance.company_id == company_id, Attendance.date == target)
    )
    att_map = {a.user_id: a for a in att_result.scalars()}

    summary: dict[str, int] = {}
    mode_summary = {"office": 0, "wfh": 0}
    rows = []
    for u in all_users:
        a = att_map.get(u.id)
        rec_status = a.status if a else "absent"
        summary[rec_status] = summary.get(rec_status, 0) + 1
        work_mode = a.work_mode if a else None
        if work_mode in mode_summary:
            mode_summary[work_mode] += 1
        if status != "all" and rec_status != status:
            continue
        rows.append({
            "attendance_id": a.id if a else None,
            "user_id": u.id,
            "emp_id": u.emp_id,
            "full_name": u.full_name,
            "department": u.department,
            "status": rec_status,
            "sign_in": a.sign_in.isoformat() if a and a.sign_in else None,
            "sign_out": a.sign_out.isoformat() if a and a.sign_out else None,
            "hours_worked": float(a.hours_worked) if a and a.hours_worked else None,
            "custom_shift_start": a.custom_shift_start if a else None,
            "work_mode": work_mode,
        })
    return {"summary": summary, "mode_summary": mode_summary, "total": len(all_users), "rows": rows}


def _is_holiday(d: date, festival_dates: Optional[set] = None) -> bool:
    if d.weekday() == 6:                        # Sunday
        return True
    if is_second_saturday_holiday(d):            # 2nd Saturday (unless declared a working day)
        return True
    if festival_dates and d in festival_dates:   # declared Festival Holiday
        return True
    return False


@router.get("/monthly-report")
async def monthly_report(
    year: int,
    month: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("attendance", "read")),
):
    """Full attendance grid — every active staff member x every day of the month."""
    users_q = select(User).where(User.company_id == company_id, User.is_active == True, User.is_archived == False)
    if current_user.role in ("manager", "dm"):
        users_q = users_q.where(User.department.in_(managed_departments(current_user.department)))
        users_q = users_q.where(~User.role.in_(["admin", "hr"]))
    users_result = await db.execute(users_q.order_by(User.full_name))
    all_users = users_result.scalars().all()

    days_in_month = (date(year + (1 if month == 12 else 0), 1 if month == 12 else month + 1, 1) - timedelta(days=1)).day
    month_start = date(year, month, 1)
    month_end = date(year, month, days_in_month)
    today = date.today()

    att_result = await db.execute(
        select(Attendance).where(
            and_(Attendance.company_id == company_id, Attendance.date >= month_start, Attendance.date <= month_end)
        )
    )
    att_map: dict[tuple[int, date], Attendance] = {(a.user_id, a.date): a for a in att_result.scalars()}

    fh_result = await db.execute(
        select(FestivalHoliday.holiday_date).where(
            and_(
                FestivalHoliday.company_id == company_id,
                FestivalHoliday.is_active == True,
                FestivalHoliday.holiday_date >= month_start,
                FestivalHoliday.holiday_date <= month_end,
            )
        )
    )
    festival_dates = {hd for (hd,) in fh_result}

    staff_rows = []
    for u in all_users:
        days = []
        summary = {"present": 0, "half_day": 0, "absent": 0, "leave": 0, "permission": 0, "holiday": 0}
        for day_num in range(1, days_in_month + 1):
            d = date(year, month, day_num)
            a = att_map.get((u.id, d))
            if a:
                status = a.status
            elif _is_holiday(d, festival_dates):
                status = "holiday"
            elif d <= today:
                status = "absent"
            else:
                status = None
            if status:
                summary[status] = summary.get(status, 0) + 1
            days.append({
                "date": str(d),
                "status": status,
                "sign_in": a.sign_in.isoformat() if a and a.sign_in else None,
                "sign_out": a.sign_out.isoformat() if a and a.sign_out else None,
                "hours_worked": float(a.hours_worked) if a and a.hours_worked else None,
            })
        staff_rows.append({
            "user_id": u.id, "emp_id": u.emp_id, "full_name": u.full_name, "department": u.department,
            "days": days, "summary": summary,
        })

    return {"year": year, "month": month, "days_in_month": days_in_month, "staff": staff_rows}


class AttendanceAdminCreate(BaseModel):
    user_id: int
    date: str                              # "YYYY-MM-DD"
    sign_in: Optional[str] = None         # "HH:MM" in IST
    sign_out: Optional[str] = None        # "HH:MM" in IST
    status: str = "present"
    shift_start_time: Optional[str] = None  # "HH:MM" in IST
    shift_end_time: Optional[str] = None    # "HH:MM" in IST — defaults to start+9h if omitted


@router.post("/admin/create")
async def admin_create_attendance(
    data: AttendanceAdminCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "write")),
):
    if current_user.role not in ("admin", "hr"):
        raise HTTPException(status_code=403, detail="Admin or HR only")

    target_res = await db.execute(select(User).where(User.company_id == company_id, User.id == data.user_id))
    if not target_res.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="User not found")

    rec_date = date.fromisoformat(data.date)

    existing = await db.execute(
        select(Attendance).where(
            Attendance.company_id == company_id,
            Attendance.user_id == data.user_id,
            Attendance.date == rec_date,
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Attendance record already exists for this date. Use edit instead.")

    def ist_to_utc(time_str: str) -> datetime:
        h, m = map(int, time_str.split(':'))
        return datetime(rec_date.year, rec_date.month, rec_date.day, h, m, tzinfo=IST).astimezone(timezone.utc)

    rec = Attendance(company_id=company_id, user_id=data.user_id, date=rec_date, status=data.status)

    if data.sign_in:
        rec.sign_in = ist_to_utc(data.sign_in)
        if data.shift_start_time:
            rec.custom_shift_start = data.shift_start_time
            rec.custom_shift_end = data.shift_end_time or standard_shift_end(data.shift_start_time)
            sh, sm = map(int, data.shift_start_time.split(':'))
            expected_start = dt_time(sh, sm)
        else:
            expected_start = dt_time(9, 0)
        sign_in_ist = rec.sign_in.astimezone(IST)
        actual_mins = sign_in_ist.hour * 60 + sign_in_ist.minute
        expected_mins = expected_start.hour * 60 + expected_start.minute
        raw_late = max(0, actual_mins - expected_mins)
        rec.late_minutes = 0 if raw_late <= GRACE_MINUTES else raw_late

    if data.sign_in and data.sign_out:
        rec.sign_out = ist_to_utc(data.sign_out)
        net = _compute_net_hours(rec.sign_in, rec.sign_out, [])
        rec.hours_worked = net
        rec.status = "half_day" if net < 4.5 else data.status

    db.add(rec)
    await db.flush()
    return att_to_dict(rec)


class AttendanceAdminEdit(BaseModel):
    sign_in: Optional[str] = None         # "HH:MM" in IST
    sign_out: Optional[str] = None        # "HH:MM" in IST
    clear_sign_out: bool = False
    status: Optional[str] = None
    shift_start_time: Optional[str] = None  # "HH:MM" in IST
    shift_end_time: Optional[str] = None    # "HH:MM" in IST — defaults to start+9h if omitted


@router.put("/admin/{att_id}")
async def admin_edit_attendance(
    att_id: int,
    data: AttendanceAdminEdit,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "write")),
):
    role = current_user.role.lower()
    if role not in ("admin", "hr", "manager", "dm"):
        raise HTTPException(status_code=403, detail="Not authorized")

    result = await db.execute(select(Attendance).where(Attendance.id == att_id, Attendance.company_id == company_id))
    rec = result.scalar_one_or_none()
    if not rec:
        raise HTTPException(status_code=404, detail="Attendance record not found")

    if role in ("manager", "dm"):
        target_result = await db.execute(select(User).where(User.company_id == company_id, User.id == rec.user_id))
        target_user = target_result.scalar_one_or_none()
        depts = managed_departments(current_user.department)
        if (
            not target_user
            or target_user.department not in depts
            or target_user.role.lower() in ("admin", "hr", "manager", "dm", "director")
        ):
            raise HTTPException(status_code=403, detail="You can only fix attendance for staff in your department")

    att_date = rec.date if isinstance(rec.date, date) else rec.date.date()

    def ist_to_utc(time_str: str) -> datetime:
        h, m = map(int, time_str.split(':'))
        return datetime(att_date.year, att_date.month, att_date.day, h, m, tzinfo=IST).astimezone(timezone.utc)

    if data.sign_in:
        rec.sign_in = ist_to_utc(data.sign_in)

    if data.clear_sign_out:
        rec.sign_out = None
        rec.hours_worked = None
        rec.status = data.status or "present"
    elif data.sign_out:
        rec.sign_out = ist_to_utc(data.sign_out)
        if rec.sign_in and rec.sign_out:
            brk_res = await db.execute(
                select(AttendanceBreak)
                .where(AttendanceBreak.attendance_id == rec.id, AttendanceBreak.company_id == company_id)
                .order_by(AttendanceBreak.checkout_time)
            )
            rec.hours_worked = _compute_net_hours(rec.sign_in, rec.sign_out, brk_res.scalars().all())
            rec.status = "half_day" if rec.hours_worked < 4.5 else "present"

    if data.status:
        rec.status = data.status

    if data.shift_start_time:
        rec.custom_shift_start = data.shift_start_time
        rec.custom_shift_end = data.shift_end_time or standard_shift_end(data.shift_start_time)
        if rec.sign_in:
            sign_in_ist = rec.sign_in.astimezone(IST)
            actual_mins = sign_in_ist.hour * 60 + sign_in_ist.minute
            sh, sm = map(int, data.shift_start_time.split(':'))
            expected_mins = sh * 60 + sm
            raw_late = max(0, actual_mins - expected_mins)
            rec.late_minutes = 0 if raw_late <= GRACE_MINUTES else raw_late

    db.add(rec)
    await db.flush()
    await db.commit()
    return att_to_dict(rec)


class BreakEdit(BaseModel):
    checkout_time: Optional[str] = None   # "HH:MM" in IST
    checkin_time: Optional[str] = None    # "HH:MM" in IST
    clear_checkin: bool = False


@router.get("/admin/{att_id}/breaks")
async def admin_get_breaks(
    att_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "read")),
):
    if current_user.role not in ("admin", "hr"):
        raise HTTPException(status_code=403, detail="Admin or HR only")
    result = await db.execute(
        select(AttendanceBreak)
        .where(AttendanceBreak.attendance_id == att_id, AttendanceBreak.company_id == company_id)
        .order_by(AttendanceBreak.checkout_time)
    )
    return [break_to_dict(b) for b in result.scalars()]


@router.put("/admin/breaks/{break_id}")
async def admin_edit_break(
    break_id: int,
    data: BreakEdit,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "write")),
):
    if current_user.role not in ("admin", "hr"):
        raise HTTPException(status_code=403, detail="Admin or HR only")

    res = await db.execute(select(AttendanceBreak).where(AttendanceBreak.id == break_id, AttendanceBreak.company_id == company_id))
    brk = res.scalar_one_or_none()
    if not brk:
        raise HTTPException(status_code=404, detail="Break not found")

    att_res = await db.execute(select(Attendance).where(Attendance.id == brk.attendance_id, Attendance.company_id == company_id))
    att = att_res.scalar_one_or_none()
    if not att:
        raise HTTPException(status_code=404, detail="Attendance not found")

    att_date = att.date if isinstance(att.date, date) else att.date.date()

    def ist_to_utc(time_str: str) -> datetime:
        h, m = map(int, time_str.split(':'))
        return datetime(att_date.year, att_date.month, att_date.day, h, m, tzinfo=IST).astimezone(timezone.utc)

    if data.checkout_time:
        brk.checkout_time = ist_to_utc(data.checkout_time)
    if data.clear_checkin:
        brk.checkin_time = None
    elif data.checkin_time:
        brk.checkin_time = ist_to_utc(data.checkin_time)
    db.add(brk)
    await db.flush()

    if att.sign_in and att.sign_out:
        brk_res = await db.execute(
            select(AttendanceBreak)
            .where(AttendanceBreak.attendance_id == att.id, AttendanceBreak.company_id == company_id)
            .order_by(AttendanceBreak.checkout_time)
        )
        all_breaks = brk_res.scalars().all()
        att.hours_worked = _compute_net_hours(att.sign_in, att.sign_out, all_breaks)
        att.status = "half_day" if att.hours_worked < 4.5 else "present"
        db.add(att)

    return break_to_dict(brk)


@router.delete("/admin/breaks/{break_id}")
async def admin_delete_break(
    break_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "write")),
):
    if current_user.role not in ("admin", "hr"):
        raise HTTPException(status_code=403, detail="Admin or HR only")

    res = await db.execute(select(AttendanceBreak).where(AttendanceBreak.id == break_id, AttendanceBreak.company_id == company_id))
    brk = res.scalar_one_or_none()
    if not brk:
        raise HTTPException(status_code=404, detail="Break not found")

    att_id = brk.attendance_id
    await db.delete(brk)
    await db.flush()

    att_res = await db.execute(select(Attendance).where(Attendance.id == att_id, Attendance.company_id == company_id))
    att = att_res.scalar_one_or_none()
    if att and att.sign_in and att.sign_out:
        brk_res = await db.execute(
            select(AttendanceBreak)
            .where(AttendanceBreak.attendance_id == att_id, AttendanceBreak.company_id == company_id)
            .order_by(AttendanceBreak.checkout_time)
        )
        remaining = brk_res.scalars().all()
        att.hours_worked = _compute_net_hours(att.sign_in, att.sign_out, remaining)
        att.status = "half_day" if att.hours_worked < 4.5 else "present"
        db.add(att)

    return {"message": "Break deleted"}


@router.get("/user/{user_id}/calendar")
async def user_calendar(
    user_id: int,
    year: int,
    month: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "read")),
):
    if current_user.id != user_id:
        if current_user.role not in ("admin", "hr", "manager"):
            raise HTTPException(status_code=403, detail="Access denied")
        if current_user.role == "manager":
            t = await db.execute(select(User).where(User.company_id == company_id, User.id == user_id))
            target_user = t.scalar_one_or_none()
            if (
                not target_user
                or target_user.department not in managed_departments(current_user.department)
                or target_user.role in ("admin", "hr")
            ):
                raise HTTPException(status_code=403, detail="Access denied")

    result = await db.execute(
        select(Attendance).where(
            and_(
                Attendance.company_id == company_id,
                Attendance.user_id == user_id,
                extract("year", Attendance.date) == year,
                extract("month", Attendance.date) == month,
            )
        ).order_by(Attendance.date)
    )
    return [att_to_dict(a) for a in result.scalars()]


# ── Bio-Metric Attendance ─────────────────────────────────────────

def _parse_concat_hhmm(s: str) -> list[dt_time]:
    """Split '09:2619:32' → [time(9,26), time(19,32)]; handles 1..N concatenated HH:MM."""
    times = []
    for i in range(0, len(s) - 4, 5):
        chunk = s[i:i + 5]
        if chunk[2] == ':':
            try:
                h, m = int(chunk[:2]), int(chunk[3:5])
                if 0 <= h <= 23 and 0 <= m <= 59:
                    times.append(dt_time(h, m))
            except ValueError:
                pass
    return times


def _parse_biometric_att_log(rows: list[tuple]) -> list[tuple[str, date, datetime]]:
    """Parse the bio-metric device cross-tabular 'Att.log report' sheet format.

    Layout:
      Row with "YYYY-MM-DD ~ YYYY-MM-DD"   → report date range
      Row with 1, 2, 3, ..., N             → day-number header (col index → day of month)
      Then repeating per employee:
        ID row:         col0="ID:", col2=emp_id, col8="Name:", col10=name
        Attendance row: each date-col = concatenated HH:MM swipe strings
        (employees with zero swipes have no attendance row — next row is another ID row)
    """
    # Pass 1: find start date from "YYYY-MM-DD ~ YYYY-MM-DD" cell
    start_date: Optional[date] = None
    for row in rows[:10]:
        for v in row:
            if v is None:
                continue
            s = str(v).strip()
            if '~' in s:
                parts = s.split('~')
                if len(parts) == 2:
                    try:
                        start_date = datetime.strptime(parts[0].strip(), '%Y-%m-%d').date()
                        break
                    except ValueError:
                        pass
        if start_date:
            break

    if start_date is None:
        return []

    # Pass 2: find day-number header row (1, 2, 3, ...) and build col-index → date map
    day_col_map: dict[int, date] = {}
    header_row_idx = -1

    for ri, row in enumerate(rows):
        day_nums: list[tuple[int, int]] = []
        for ci, v in enumerate(row):
            if v is None:
                continue
            try:
                n = int(float(str(v).strip()))
                if 1 <= n <= 31:
                    day_nums.append((ci, n))
            except (ValueError, TypeError):
                pass
        if len(day_nums) >= 5 and day_nums[0][1] == 1:
            if [n for _, n in day_nums] == list(range(1, len(day_nums) + 1)):
                header_row_idx = ri
                for ci, day in day_nums:
                    try:
                        day_col_map[ci] = date(start_date.year, start_date.month, day)
                    except ValueError:
                        pass
                break

    if not day_col_map:
        return []

    # Pass 3: extract swipes from alternating ID/attendance rows
    results: list[tuple[str, date, datetime]] = []
    current_emp_id: Optional[str] = None

    for ri in range(header_row_idx + 1, len(rows)):
        row = rows[ri]
        if all(v is None for v in row):
            continue

        first = str(row[0]).strip() if row[0] is not None else ''
        if first.lower() == 'id:':
            emp_val = row[2] if len(row) > 2 else None
            if emp_val is not None:
                try:
                    current_emp_id = str(int(float(str(emp_val).strip())))
                except (ValueError, TypeError):
                    current_emp_id = str(emp_val).strip() or None
            else:
                current_emp_id = None
            continue

        if current_emp_id is None:
            continue

        for ci, rec_date in day_col_map.items():
            if ci >= len(row):
                continue
            cell_val = row[ci]
            if cell_val is None:
                continue

            swipe_times: list[dt_time] = []
            if isinstance(cell_val, dt_time):
                swipe_times = [cell_val]
            elif isinstance(cell_val, datetime):
                swipe_times = [cell_val.time()]
            else:
                cell_str = str(cell_val).strip()
                if cell_str:
                    swipe_times = _parse_concat_hhmm(cell_str)

            for t in swipe_times:
                utc_dt = (
                    datetime(rec_date.year, rec_date.month, rec_date.day,
                             t.hour, t.minute, tzinfo=IST)
                    .astimezone(timezone.utc)
                )
                results.append((current_emp_id, rec_date, utc_dt))

    return results


_EMP_KEYS = {
    'att.id', 'att id', 'emp id', 'empid', 'employee id', 'no.',
    'code', 'enrollment no', 'emp no', 'employee no', 'emp code',
    'employee code', 'enrollment number', 'id no', 'id', 'badge no',
}
_DT_KEYS = {'datetime', 'date/time', 'date time', 'att.datetime', 'att datetime'}
_DATE_KEYS = {'date'}
_TIME_KEYS = {'time', 'check time', 'att time'}


def _load_rows_from_excel(file_bytes: bytes) -> list[tuple]:
    """Load all rows from the correct sheet, handling both .xlsx and .xls formats."""
    # Detect format by magic bytes: xlsx = ZIP (PK\x03\x04), xls = OLE2 (\xd0\xcf\x11\xe0)
    is_xlsx = file_bytes[:4] == b'PK\x03\x04'
    is_xls = file_bytes[:8] == b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'

    if not is_xlsx and not is_xls:
        raise ValueError(
            "Unrecognised file format. Please export the attendance report directly "
            "from the bio-metric device as an Excel file (.xlsx or .xls)."
        )

    if is_xlsx:
        wb = openpyxl.load_workbook(io.BytesIO(file_bytes), read_only=True, data_only=True)
        sheet = None
        for name in wb.sheetnames:
            nl = name.lower()
            if 'att' in nl and ('log' in nl or 'report' in nl):
                sheet = wb[name]
                break
        if sheet is None:
            sheet = wb.worksheets[0]
        return list(sheet.iter_rows(values_only=True))

    # .xls — use xlrd
    wb = xlrd.open_workbook(file_contents=file_bytes)
    sheet = None
    for i, name in enumerate(wb.sheet_names()):
        nl = name.lower()
        if 'att' in nl and ('log' in nl or 'report' in nl):
            sheet = wb.sheet_by_index(i)
            break
    if sheet is None:
        sheet = wb.sheet_by_index(0)

    rows = []
    for rx in range(sheet.nrows):
        row = []
        for cx in range(sheet.ncols):
            cell = sheet.cell(rx, cx)
            if cell.ctype == xlrd.XL_CELL_DATE:
                # Convert Excel serial date to Python datetime
                dt_tuple = xlrd.xldate_as_tuple(cell.value, wb.datemode)
                if dt_tuple[0] == 0:  # time-only
                    val = dt_time(*dt_tuple[3:])
                elif dt_tuple[3:] == (0, 0, 0):  # date-only
                    val = date(*dt_tuple[:3])
                else:
                    val = datetime(*dt_tuple)
                row.append(val)
            elif cell.ctype == xlrd.XL_CELL_EMPTY:
                row.append(None)
            else:
                row.append(cell.value)
        rows.append(tuple(row))
    return rows


def _parse_biometric_excel(file_bytes: bytes) -> list[tuple[str, date, datetime]]:
    """Returns list of (emp_id_raw, date_IST, datetime_UTC) for each swipe event."""
    rows = _load_rows_from_excel(file_bytes)

    # Detect cross-tabular "Att.log report" format: rows that start with "ID:"
    is_att_log = any(
        row and row[0] is not None and str(row[0]).strip().lower() == 'id:'
        for row in rows[:60]
    )
    if is_att_log:
        results = _parse_biometric_att_log(rows)
        if not results:
            raise ValueError(
                "Detected 'Att.log report' cross-tabular format but could not extract "
                "attendance data. Ensure the sheet has a date range row "
                "('YYYY-MM-DD ~ YYYY-MM-DD') and a day-number header row (1, 2, 3, ...)."
            )
        return results

    # Locate header row — first row that contains a recognisable emp-id or time column
    header_idx = None
    col_emp = col_dt = col_date = col_time = None

    for ri, row in enumerate(rows):
        cells = [str(v).strip().lower() if v is not None else '' for v in row]
        for ci, c in enumerate(cells):
            if c in _EMP_KEYS and col_emp is None:
                col_emp = ci
            elif c in _DT_KEYS and col_dt is None:
                col_dt = ci
            elif c in _DATE_KEYS and col_date is None:
                col_date = ci
            elif c in _TIME_KEYS and col_time is None:
                col_time = ci
        if col_emp is not None and (col_dt is not None or (col_date is not None and col_time is not None)):
            header_idx = ri
            break

    if header_idx is None or col_emp is None:
        raise ValueError(
            "Could not find recognisable columns in the sheet. "
            "Expected columns like 'Att.ID'/'Emp Code' and 'DateTime'/'Date'+'Time'."
        )

    def _parse_dt(val) -> Optional[datetime]:
        if isinstance(val, datetime):
            return val.replace(tzinfo=None)
        if isinstance(val, date) and not isinstance(val, datetime):
            return datetime(val.year, val.month, val.day, 0, 0, 0)
        if isinstance(val, str):
            s = val.strip()
            for fmt in (
                '%Y-%m-%d %H:%M:%S', '%Y-%m-%d %H:%M',
                '%d/%m/%Y %H:%M:%S', '%d/%m/%Y %H:%M',
                '%d-%m-%Y %H:%M:%S', '%d-%m-%Y %H:%M',
                '%m/%d/%Y %H:%M:%S', '%m/%d/%Y %H:%M',
            ):
                try:
                    return datetime.strptime(s, fmt)
                except ValueError:
                    continue
        return None

    def _parse_date(val) -> Optional[date]:
        if isinstance(val, datetime):
            return val.date()
        if isinstance(val, date):
            return val
        if isinstance(val, str):
            s = val.strip()
            for fmt in ('%Y-%m-%d', '%d/%m/%Y', '%d-%m-%Y', '%m/%d/%Y'):
                try:
                    return datetime.strptime(s, fmt).date()
                except ValueError:
                    continue
        return None

    def _parse_time(val, base_date: date) -> Optional[datetime]:
        if isinstance(val, datetime):
            return datetime(base_date.year, base_date.month, base_date.day,
                            val.hour, val.minute, val.second)
        if isinstance(val, dt_time):
            return datetime(base_date.year, base_date.month, base_date.day,
                            val.hour, val.minute, val.second)
        if isinstance(val, str):
            s = val.strip()
            for fmt in ('%H:%M:%S', '%H:%M', '%I:%M:%S %p', '%I:%M %p'):
                try:
                    t = datetime.strptime(s, fmt)
                    return datetime(base_date.year, base_date.month, base_date.day,
                                    t.hour, t.minute, t.second)
                except ValueError:
                    continue
        return None

    results: list[tuple[str, date, datetime]] = []
    for row in rows[header_idx + 1:]:
        if all(v is None for v in row):
            continue
        emp_raw = str(row[col_emp]).strip() if row[col_emp] is not None else ''
        if not emp_raw or emp_raw.lower() in ('none', '', 'nan', '#n/a'):
            continue

        rec_dt: Optional[datetime] = None

        if col_dt is not None:
            rec_dt = _parse_dt(row[col_dt])

        if rec_dt is None and col_date is not None and col_time is not None:
            rec_date = _parse_date(row[col_date])
            if rec_date:
                rec_dt = _parse_time(row[col_time], rec_date)

        if rec_dt is None:
            continue

        rec_date_val = rec_dt.date()
        # Bio-metric device records are in IST; convert to UTC for storage
        utc_dt = rec_dt.replace(tzinfo=IST).astimezone(timezone.utc)
        results.append((emp_raw, rec_date_val, utc_dt))

    return results


@router.post("/biometric/import")
async def biometric_import(
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "write")),
):
    if current_user.role not in ('admin', 'hr'):
        raise HTTPException(status_code=403, detail="Admin or HR only")

    now_ist = datetime.now(IST)
    if now_ist.hour < 12:
        raise HTTPException(
            status_code=400,
            detail=f"Bio-metrics import is available only after 12:00 noon IST. Current IST time: {now_ist.strftime('%H:%M')}."
        )

    fname = file.filename or ''
    if not (fname.endswith('.xlsx') or fname.endswith('.xls')):
        raise HTTPException(status_code=400, detail="Please upload an Excel file (.xlsx or .xls)")

    contents = await file.read()
    try:
        swipes = _parse_biometric_excel(contents)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to parse Excel file: {exc}")

    if not swipes:
        raise HTTPException(status_code=400, detail="No attendance records found in the file")

    # Group by (emp_id_raw, date) → min time = sign_in, max time = sign_out
    groups: dict[tuple[str, date], list[datetime]] = defaultdict(list)
    for emp_raw, rec_date, utc_time in swipes:
        groups[(emp_raw, rec_date)].append(utc_time)

    # Build emp_id → user_id lookup; bio-metrics may store "240002" while DB has "Emp-240002".
    # Scoped to this company only — emp_id is now unique per (company_id, emp_id), not globally,
    # so an unscoped lookup here would risk matching another tenant's employee code.
    emp_ids = {k[0] for k in groups}
    emp_id_variants: set[str] = set()
    for eid in emp_ids:
        emp_id_variants.add(eid)
        emp_id_variants.add(f"Emp-{eid}")
    users_res = await db.execute(
        select(User).where(User.company_id == company_id, User.emp_id.in_(emp_id_variants))
    )
    user_map: dict[str, int] = {}
    for u in users_res.scalars():
        user_map[u.emp_id] = u.id
        numeric = u.emp_id.split('-', 1)[-1] if '-' in u.emp_id else u.emp_id
        if numeric not in user_map:
            user_map[numeric] = u.id

    matched_count = sum(1 for (eid, _) in groups if eid in user_map)

    batch = BioMetricImportBatch(
        company_id=company_id,
        file_name=fname,
        record_count=len(groups),
        matched_count=matched_count,
        imported_by=current_user.id,
    )
    db.add(batch)
    await db.flush()

    for (emp_raw, rec_date), times in groups.items():
        uid = user_map.get(emp_raw)
        sign_in = min(times)
        sign_out = max(times) if len(times) > 1 else None

        existing = await db.execute(
            select(BioMetricRecord).where(
                BioMetricRecord.company_id == company_id,
                BioMetricRecord.emp_id_raw == emp_raw,
                BioMetricRecord.date == rec_date,
            )
        )
        rec = existing.scalar_one_or_none()
        if rec:
            rec.batch_id = batch.id
            rec.user_id = uid
            rec.sign_in = sign_in
            rec.sign_out = sign_out
            rec.swipe_count = len(times)
            db.add(rec)
        else:
            db.add(BioMetricRecord(
                company_id=company_id,
                batch_id=batch.id,
                user_id=uid,
                emp_id_raw=emp_raw,
                date=rec_date,
                sign_in=sign_in,
                sign_out=sign_out,
                swipe_count=len(times),
            ))

    return {
        "message": (
            f"Import successful: {len(groups)} date-records processed, "
            f"{matched_count} matched to staff, {len(groups) - matched_count} unmatched."
        ),
        "batch_id": batch.id,
        "total_records": len(groups),
        "matched": matched_count,
        "unmatched": len(groups) - matched_count,
    }


@router.get("/biometric/records")
async def biometric_records(
    year: int,
    month: int,
    user_id: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "read")),
):
    if current_user.role not in ('admin', 'hr'):
        raise HTTPException(status_code=403, detail="Admin or HR only")

    q = select(BioMetricRecord).where(
        BioMetricRecord.company_id == company_id,
        extract("year", BioMetricRecord.date) == year,
        extract("month", BioMetricRecord.date) == month,
    )
    if user_id:
        q = q.where(BioMetricRecord.user_id == user_id)

    result = await db.execute(q.order_by(BioMetricRecord.date))
    return [bio_to_dict(r) for r in result.scalars()]


@router.get("/biometric/admin/records")
async def biometric_admin_records(
    year: int,
    month: int,
    day: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "read")),
):
    if current_user.role not in ('admin', 'hr'):
        raise HTTPException(status_code=403, detail="Admin or HR only")

    q = (
        select(BioMetricRecord, User)
        .outerjoin(User, and_(User.id == BioMetricRecord.user_id, User.company_id == company_id))
        .where(
            BioMetricRecord.company_id == company_id,
            extract("year", BioMetricRecord.date) == year,
            extract("month", BioMetricRecord.date) == month,
        )
    )
    if day:
        q = q.where(extract("day", BioMetricRecord.date) == day)

    result = await db.execute(q.order_by(BioMetricRecord.date, User.full_name))
    rows = []
    for rec, user in result.all():
        d = bio_to_dict(rec)
        d['full_name'] = user.full_name if user else None
        d['emp_id'] = user.emp_id if user else rec.emp_id_raw
        rows.append(d)
    return rows


class BioMetricEdit(BaseModel):
    sign_in: Optional[str] = None      # "HH:MM" IST
    sign_out: Optional[str] = None     # "HH:MM" IST
    clear_sign_out: bool = False


@router.put("/biometric/admin/records/{record_id}")
async def biometric_edit_record(
    record_id: int,
    data: BioMetricEdit,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "write")),
):
    if current_user.role not in ('admin', 'hr'):
        raise HTTPException(status_code=403, detail="Admin or HR only")

    res = await db.execute(select(BioMetricRecord).where(BioMetricRecord.id == record_id, BioMetricRecord.company_id == company_id))
    rec = res.scalar_one_or_none()
    if not rec:
        raise HTTPException(status_code=404, detail="Bio-metric record not found")

    rec_date = rec.date if isinstance(rec.date, date) else rec.date.date()

    def ist_to_utc(time_str: str) -> datetime:
        h, m = map(int, time_str.split(':'))
        return datetime(rec_date.year, rec_date.month, rec_date.day, h, m, tzinfo=IST).astimezone(timezone.utc)

    if data.sign_in:
        rec.sign_in = ist_to_utc(data.sign_in)
    if data.clear_sign_out:
        rec.sign_out = None
    elif data.sign_out:
        rec.sign_out = ist_to_utc(data.sign_out)

    db.add(rec)
    d = bio_to_dict(rec)
    user_res = await db.execute(select(User).where(User.company_id == company_id, User.id == rec.user_id))
    u = user_res.scalar_one_or_none()
    d['full_name'] = u.full_name if u else None
    d['emp_id'] = u.emp_id if u else rec.emp_id_raw
    return d


class BioMetricManualCreate(BaseModel):
    user_id: int
    date: str                          # "YYYY-MM-DD"
    sign_in: Optional[str] = None      # "HH:MM" IST
    sign_out: Optional[str] = None     # "HH:MM" IST


@router.post("/biometric/admin/records")
async def biometric_create_manual(
    data: BioMetricManualCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("attendance", "write")),
):
    if current_user.role not in ('admin', 'hr'):
        raise HTTPException(status_code=403, detail="Admin or HR only")

    user_res = await db.execute(select(User).where(User.company_id == company_id, User.id == data.user_id))
    target_user = user_res.scalar_one_or_none()
    if not target_user:
        raise HTTPException(status_code=404, detail="User not found")

    rec_date = date.fromisoformat(data.date)
    # Use numeric part of emp_id so it matches device-imported records
    numeric_id = target_user.emp_id.split('-', 1)[-1] if '-' in target_user.emp_id else target_user.emp_id

    existing = await db.execute(
        select(BioMetricRecord).where(
            BioMetricRecord.company_id == company_id,
            BioMetricRecord.user_id == data.user_id,
            BioMetricRecord.date == rec_date,
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=409,
            detail="A bio-metric record already exists for this employee on that date. Use Edit instead."
        )

    def ist_to_utc(time_str: str) -> datetime:
        h, m = map(int, time_str.split(':'))
        return datetime(rec_date.year, rec_date.month, rec_date.day, h, m, tzinfo=IST).astimezone(timezone.utc)

    swipe_count = sum([bool(data.sign_in), bool(data.sign_out)])
    rec = BioMetricRecord(
        company_id=company_id,
        user_id=data.user_id,
        emp_id_raw=numeric_id,
        date=rec_date,
        sign_in=ist_to_utc(data.sign_in) if data.sign_in else None,
        sign_out=ist_to_utc(data.sign_out) if data.sign_out else None,
        swipe_count=swipe_count,
    )
    db.add(rec)
    await db.flush()
    d = bio_to_dict(rec)
    d['full_name'] = target_user.full_name
    d['emp_id'] = target_user.emp_id
    return d


@router.get("/biometric/my-calendar")
async def my_biometric_calendar(
    year: int,
    month: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("attendance", "read")),
):
    result = await db.execute(
        select(BioMetricRecord).where(
            BioMetricRecord.company_id == company_id,
            BioMetricRecord.user_id == current_user.id,
            extract("year", BioMetricRecord.date) == year,
            extract("month", BioMetricRecord.date) == month,
        ).order_by(BioMetricRecord.date)
    )
    return [bio_to_dict(r) for r in result.scalars()]
