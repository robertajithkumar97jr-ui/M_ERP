# payroll.py — combined payroll + reports
#
# Ported 1:1 from intranet_iattechnologies_com, made tenant-aware: every
# query/insert is scoped to the current user's company_id (see
# app.core.security.get_current_company_id). No hardcoded company name/PDF
# branding existed in the source file to fix — payslip PDF rendering (if any)
# lives elsewhere and reads User/Company fresh, not from a template here.
from datetime import datetime, timezone, date, timedelta
import calendar as cal_module
from collections import defaultdict
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, and_, func, extract
from typing import Optional, List
from pydantic import BaseModel

from app.core.database import get_db
from app.core.security import require_admin_hr_manager, require_admin, require_module_access, get_current_company_id
from app.core.holidays import is_second_saturday_holiday
from app.models import User, PayrollRecord, PayrollComponent, Attendance, SalaryMaster, PayrollMasterItem, LeaveRequest, FestivalHoliday

router = APIRouter()


class PayrollComponentCreate(BaseModel):
    name: str
    component_type: str   # earning | deduction
    is_percentage: bool = False
    value: float = 0
    applies_to: str = "all"


class PayrollProcess(BaseModel):
    user_id: int
    month: int
    year: int
    basic: float
    hra: float = 0
    allowances: float = 0
    custom_components: Optional[dict] = None


@router.get("/components")
async def list_components(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    result = await db.execute(
        select(PayrollComponent).where(
            PayrollComponent.company_id == company_id,
            PayrollComponent.is_active == True,
        )
    )
    return [
        {"id": c.id, "name": c.name, "component_type": c.component_type,
         "is_percentage": c.is_percentage, "value": float(c.value)}
        for c in result.scalars()
    ]


@router.post("/components")
async def add_component(
    data: PayrollComponentCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    c = PayrollComponent(**data.model_dump(), company_id=company_id)
    db.add(c)
    return {"message": f"Component '{data.name}' added"}


async def _get_company_user(db: AsyncSession, user_id: int, company_id: int) -> User:
    """Load a User row, 404ing if it doesn't exist OR belongs to another
    company — never let one tenant probe/act on another tenant's employee
    IDs just because they guessed a numeric id."""
    result = await db.execute(
        select(User).where(User.id == user_id, User.company_id == company_id)
    )
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user


@router.post("/process")
async def process_payroll(
    data: PayrollProcess,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    await _get_company_user(db, data.user_id, company_id)

    existing = await db.execute(
        select(PayrollRecord).where(
            and_(
                PayrollRecord.company_id == company_id,
                PayrollRecord.user_id == data.user_id,
                PayrollRecord.month == data.month,
                PayrollRecord.year == data.year,
            )
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Payroll already processed for this period")

    gross = data.basic + data.hra + data.allowances
    pf_employee = round(data.basic * 0.12, 2)
    pf_employer = round(data.basic * 0.12, 2)
    tds = round(max(0, (gross * 12 - 250000) / 12 * 0.05), 2)
    total_deductions = pf_employee + tds
    net = gross - total_deductions

    pr = PayrollRecord(
        company_id=company_id,
        user_id=data.user_id,
        month=data.month,
        year=data.year,
        basic=data.basic,
        hra=data.hra,
        allowances=data.allowances,
        gross=gross,
        pf_employee=pf_employee,
        tds=tds,
        total_deductions=total_deductions,
        net=net,
        custom_components=data.custom_components,
        status="processed",
    )
    db.add(pr)
    return {
        "gross": gross, "net": net, "pf_employee": pf_employee,
        "tds": tds, "total_deductions": total_deductions,
    }


@router.get("/my-slip")
async def my_payslip(
    month: int,
    year: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("payroll", "read")),
):
    result = await db.execute(
        select(PayrollRecord).where(
            and_(
                PayrollRecord.company_id == company_id,
                PayrollRecord.user_id == current_user.id,
                PayrollRecord.month == month,
                PayrollRecord.year == year,
            )
        )
    )
    pr = result.scalar_one_or_none()
    if not pr:
        raise HTTPException(status_code=404, detail="Pay slip not found for this period")
    return {
        "month": pr.month, "year": pr.year, "basic": float(pr.basic),
        "hra": float(pr.hra), "allowances": float(pr.allowances),
        "gross": float(pr.gross), "pf_employee": float(pr.pf_employee),
        "tds": float(pr.tds), "total_deductions": float(pr.total_deductions),
        "net": float(pr.net), "status": pr.status,
    }


# ── Salary Master ─────────────────────────────────────────────────

# ── Payroll Master Items ──────────────────────────────────────────

class MasterItemCreate(BaseModel):
    name: str
    item_type: str                     # benefit | deduction
    scope: str = "individual"          # all | individual
    calc_type: str = "bulk"            # bulk | percentage
    value: Optional[float] = None
    percentage: Optional[float] = None
    frequency: str = "monthly"
    basis: Optional[str] = None
    add_to: str = "gross"
    is_active: bool = True


def mi_to_dict(m: PayrollMasterItem) -> dict:
    return {
        "id": m.id, "name": m.name,
        "item_type": m.item_type, "scope": m.scope,
        "calc_type": m.calc_type,
        "value": float(m.value) if m.value is not None else None,
        "percentage": float(m.percentage) if m.percentage is not None else None,
        "frequency": m.frequency, "basis": m.basis, "add_to": m.add_to,
        "is_active": m.is_active,
    }


@router.get("/master-items")
async def list_master_items(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    result = await db.execute(
        select(PayrollMasterItem)
        .where(PayrollMasterItem.company_id == company_id)
        .order_by(PayrollMasterItem.name)
    )
    return [mi_to_dict(m) for m in result.scalars().all()]


@router.post("/master-items")
async def create_master_item(
    data: MasterItemCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    m = PayrollMasterItem(**data.model_dump(), created_by=current_user.id, company_id=company_id)
    db.add(m)
    await db.flush()
    await db.refresh(m)
    return mi_to_dict(m)


async def _get_company_master_item(db: AsyncSession, item_id: int, company_id: int) -> PayrollMasterItem:
    result = await db.execute(
        select(PayrollMasterItem).where(
            PayrollMasterItem.id == item_id, PayrollMasterItem.company_id == company_id
        )
    )
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(status_code=404, detail="Item not found")
    return m


@router.put("/master-items/{item_id}")
async def update_master_item(
    item_id: int,
    data: MasterItemCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    m = await _get_company_master_item(db, item_id, company_id)
    for field, val in data.model_dump().items():
        setattr(m, field, val)
    return mi_to_dict(m)


@router.delete("/master-items/{item_id}")
async def delete_master_item(
    item_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    m = await _get_company_master_item(db, item_id, company_id)
    m.is_active = False
    return {"ok": True}


# ── Salary Master ─────────────────────────────────────────────────

class GrossExclusive(BaseModel):
    description: str
    amount: float = 0
    calc_type: Optional[str] = "bulk"   # bulk | percentage
    percentage: Optional[float] = None


class OtherComponent(BaseModel):
    type: str                               # benefit | deduction
    description: str
    frequency: Optional[str] = "monthly"   # monthly | annually | 2x_annually | attendance_based
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    amount: Optional[float] = None
    calc_type: Optional[str] = None         # bulk | percentage
    percentage: Optional[float] = None
    basis: Optional[str] = None             # full_month | attendance_based (monthly+percentage only)
    add_to: Optional[str] = "gross"         # gross | gross_exclusive
    value: Optional[float] = None           # legacy field


class SalaryMasterSave(BaseModel):
    gross_salary: float
    bank_account: Optional[str] = None
    pf_number: Optional[str] = None
    gross_exclusives: Optional[List[GrossExclusive]] = None
    other_components: Optional[List[OtherComponent]] = None


def _component_value(c: dict, gross: float) -> float:
    """Compute the per-occurrence value of a benefit/deduction component."""
    if c.get("calc_type") == "percentage":
        freq = c.get("frequency", "monthly")
        multiplier = 12 if freq == "annually" else 6 if freq == "2x_annually" else 1
        return round((float(c.get("percentage") or 0) / 100) * gross * multiplier, 2)
    amt = c.get("amount")
    if amt is not None:
        return float(amt)
    return float(c.get("value") or 0)  # backward compat


def sm_to_dict(sm: SalaryMaster, u: User, global_items: list = None) -> dict:
    g = float(sm.gross_salary)
    annual_gross = g * 12
    is_contract = (u.category or "").strip().lower() == "contract"

    if is_contract:
        # Contract staff: consolidated salary only — no statutory breakup.
        basic = hra = spl_allowance = conveyance = 0.0
        pf = esi = 0.0
        prof_tax = 0.0
        total_deductions = 0.0
        employer_pf = employer_esi = 0.0
    else:
        basic = round(g * 0.45, 2)
        hra = round(g * 0.35, 2)
        spl_allowance = round(g * 0.15, 2)
        conveyance = round(g * 0.05, 2)
        taxable_base = g - hra
        pf = min(round(taxable_base * 0.12, 2), 1800.0)
        esi = round(g * 0.0075, 2) if g <= 21000 else 0.0
        prof_tax = 200.0
        total_deductions = pf + esi + prof_tax
        # Employer-side statutory contributions (added to CTC, not to the payslip)
        employer_pf = pf
        employer_esi = round(g * 0.0325, 2) if g <= 21000 else 0.0

    other = sm.other_components or []

    # Monthly payslip: benefits add to earnings, deductions add to deductions
    extra_benefits = 0.0
    for c in other:
        freq = c.get("frequency", "monthly")
        if c.get("add_to", "gross") != "gross":
            continue
        if freq in ("annually", "2x_annually"):
            continue
        val = _component_value(c, g)
        if c.get("type") == "benefit":
            extra_benefits += val
        elif c.get("type") == "deduction":
            total_deductions += val

    net = round(g + extra_benefits - total_deductions, 2)

    # Monthly CTC: gross + monthly gross-exclusive other_components
    monthly_ge_net = 0.0
    for c in other:
        freq = c.get("frequency", "monthly")
        if c.get("add_to") != "gross_exclusive" or freq in ("annually", "2x_annually"):
            continue
        val = _component_value(c, g)
        monthly_ge_net += val if c.get("type") == "benefit" else -val
    ctc_monthly = g + monthly_ge_net + employer_pf + employer_esi

    # Annual additions: annually + 2x_annually components
    annually_total = sum(
        _component_value(c, g) for c in other if c.get("frequency") == "annually"
    )
    biannually_total = sum(
        _component_value(c, g) * 2 for c in other if c.get("frequency") == "2x_annually"
    )

    # Gross exclusives annual amounts (bulk or percentage of annual gross)
    gross_exclusives = sm.gross_exclusives or []
    ge_total = 0.0
    for ge in gross_exclusives:
        if ge.get("calc_type") == "percentage":
            ge_total += round((float(ge.get("percentage") or 0) / 100) * annual_gross, 2)
        else:
            ge_total += float(ge.get("amount") or 0)

    ctc_annual = round(ctc_monthly * 12 + annually_total + biannually_total + ge_total, 2)

    result = {
        "user_id": u.id, "emp_id": u.emp_id, "full_name": u.full_name,
        "designation": u.designation, "department": u.department,
        "category": u.category, "is_contract": is_contract,
        "doj": str(u.doj) if u.doj else None,
        "gross_salary": g, "basic": basic, "hra": hra,
        "spl_allowance": spl_allowance, "conveyance": conveyance,
        "pf": pf, "esi": esi, "prof_tax": prof_tax,
        "net_salary": net,
        "total_deductions": round(total_deductions, 2),
        "bank_account": sm.bank_account, "pf_number": sm.pf_number,
        "other_components": other,
        "gross_exclusives": gross_exclusives,
        "ctc": ctc_annual,
        "updated_at": sm.updated_at.isoformat() if sm.updated_at else None,
    }
    if global_items is not None:
        result["global_items"] = global_items
    return result


@router.get("/salary-master")
async def list_salary_masters(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    users_result = await db.execute(
        select(User).where(
            User.company_id == company_id, User.is_active == True, User.is_archived == False
        ).order_by(User.full_name)
    )
    all_users = users_result.scalars().all()

    sm_result = await db.execute(
        select(SalaryMaster).join(User, User.id == SalaryMaster.user_id).where(User.company_id == company_id)
    )
    sm_map = {sm.user_id: sm for sm in sm_result.scalars()}

    rows = []
    for u in all_users:
        sm = sm_map.get(u.id)
        if sm:
            rows.append(sm_to_dict(sm, u))
        else:
            rows.append({
                "user_id": u.id, "emp_id": u.emp_id, "full_name": u.full_name,
                "designation": u.designation, "department": u.department,
                "category": u.category,
                "is_contract": (u.category or "").strip().lower() == "contract",
                "doj": str(u.doj) if u.doj else None,
                "gross_salary": None, "bank_account": None, "pf_number": None,
                "other_components": [], "updated_at": None,
            })
    return rows


@router.get("/salary-master/{user_id}")
async def get_salary_master(
    user_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    u = await _get_company_user(db, user_id, company_id)

    sm_result = await db.execute(select(SalaryMaster).where(SalaryMaster.user_id == user_id))
    sm = sm_result.scalar_one_or_none()
    if not sm:
        raise HTTPException(status_code=404, detail="Salary master not configured for this user")

    gi_result = await db.execute(
        select(PayrollMasterItem).where(
            PayrollMasterItem.company_id == company_id,
            PayrollMasterItem.is_active == True,
            PayrollMasterItem.scope == "all",
        )
    )
    global_items = [mi_to_dict(m) for m in gi_result.scalars().all()]
    return sm_to_dict(sm, u, global_items=global_items)


@router.put("/salary-master/{user_id}")
async def save_salary_master(
    user_id: int,
    data: SalaryMasterSave,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    u = await _get_company_user(db, user_id, company_id)

    sm_result = await db.execute(select(SalaryMaster).where(SalaryMaster.user_id == user_id))
    sm = sm_result.scalar_one_or_none()

    components = [c.model_dump() for c in data.other_components] if data.other_components else []
    ge = [e.model_dump() for e in data.gross_exclusives] if data.gross_exclusives else []

    if sm:
        sm.gross_salary = data.gross_salary
        sm.bank_account = data.bank_account
        sm.pf_number = data.pf_number
        sm.other_components = components
        sm.gross_exclusives = ge
        sm.updated_at = datetime.now(timezone.utc)
        sm.updated_by = current_user.id
    else:
        sm = SalaryMaster(
            company_id=company_id,
            user_id=user_id,
            gross_salary=data.gross_salary,
            bank_account=data.bank_account,
            pf_number=data.pf_number,
            other_components=components,
            gross_exclusives=ge,
            updated_by=current_user.id,
        )
    db.add(sm)
    return sm_to_dict(sm, u)


# ── Run Payroll (bulk monthly summary for all staff in this company) ────

def _is_working_day(d: date, festival_dates: Optional[set] = None) -> bool:
    if d.weekday() == 6:           # Sunday
        return False
    if is_second_saturday_holiday(d):   # 2nd Saturday (unless declared a working day)
        return False
    if festival_dates and d in festival_dates:  # declared Festival Holiday
        return False
    return True


def _working_days_between(start: date, end: date, festival_dates: Optional[set] = None) -> int:
    if end < start:
        return 0
    return sum(
        1 for i in range((end - start).days + 1)
        if _is_working_day(start + timedelta(days=i), festival_dates)
    )


def _is_bridgeable_off_day(d: date, festival_dates: set) -> bool:
    """Sunday, 2nd Saturday, or a declared Festival Holiday — off days the
    sandwich-leave rule can bridge. Any of these stays paid for someone
    working normally around it, but is charged as LOP too when the nearest
    working day on both sides is absent (otherwise a fully-absent month
    always leaves one calendar day — the 2nd Saturday — unpaid-for-free,
    since it's never a working day and previously could never be bridged)."""
    if d.weekday() == 6 or d in festival_dates:
        return True
    return is_second_saturday_holiday(d)


def _nearest_working_day(d: date, step: int, floor: date, ceil_: date, festival_dates: set) -> Optional[date]:
    """Walk from d in the given direction (step=+/-1 day), skipping non-working
    days, until a working day is found within [floor, ceil_]. None if none found."""
    cur = d + timedelta(days=step)
    while floor <= cur <= ceil_:
        if _is_working_day(cur, festival_dates):
            return cur
        cur += timedelta(days=step)
    return None


def _sandwich_bridge_days(
    effective_start: date, effective_end: date, festival_dates: set,
    is_absent,
) -> list:
    """
    Sandwich-leave rule: if the nearest working day before AND after a Sunday
    or Festival Holiday are both absent/unpaid for this user, that off day is
    charged as an extra LOP day too (it was "encompassed" by the leave).
    Returns the list of bridged dates (len() gives the day count).
    """
    bridged = []
    d = effective_start
    while d <= effective_end:
        if _is_bridgeable_off_day(d, festival_dates):
            prev_wd = _nearest_working_day(d, -1, effective_start, effective_end, festival_dates)
            next_wd = _nearest_working_day(d, 1, effective_start, effective_end, festival_dates)
            if prev_wd is not None and next_wd is not None and is_absent(prev_wd) and is_absent(next_wd):
                bridged.append(d)
        d += timedelta(days=1)
    return bridged


@router.get("/run-payroll")
async def run_payroll_summary(
    month: int,
    year: int,
    user_id: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    today = date.today()

    # Period end: today if current month, else last day of month
    if year == today.year and month == today.month:
        period_end = today
    else:
        _, last = cal_module.monthrange(year, month)
        period_end = date(year, month, last)

    period_start = date(year, month, 1)

    # Salary is prorated over the full calendar month (e.g. 31 days in July),
    # not just working days — LOP days are still counted using working-day
    # attendance, but the earned-salary ratio divides into all calendar days.
    _, calendar_days = cal_module.monthrange(year, month)

    # Declared Festival Holidays in the period — excluded from working days,
    # same as Sunday/2nd Saturday, and eligible for sandwich-leave bridging.
    fh_res = await db.execute(
        select(FestivalHoliday.holiday_date).where(
            and_(
                FestivalHoliday.company_id == company_id,
                FestivalHoliday.is_active == True,
                FestivalHoliday.holiday_date >= period_start,
                FestivalHoliday.holiday_date <= period_end,
            )
        )
    )
    festival_dates: set = {hd for (hd,) in fh_res}

    # Count working days in the period
    working_days = _working_days_between(period_start, period_end, festival_dates)

    # Staff base: every active, non-archived user in THIS company (so mid-month
    # joiners with no attendance/leave rows yet still get a row instead of
    # silently defaulting to zero LOP / full salary). When a specific user_id
    # is requested (e.g. the payslip screen), include them even if already
    # archived — that's the normal state for someone whose last working day
    # has passed this month — but still only within this company.
    user_q = select(User.id, User.role, User.doj, User.last_working_day, User.payroll_lop_exempt).where(
        User.company_id == company_id
    )
    if user_id is not None:
        user_q = user_q.where(User.id == user_id)
    else:
        user_q = user_q.where(User.is_active == True, User.is_archived == False)
    user_res = await db.execute(user_q)
    user_rows = user_res.all()
    all_uids = {r.id for r in user_rows}
    # Full salary regardless of attendance/leave: admins, plus any staff
    # individually marked payroll_lop_exempt (e.g. via Users admin).
    admin_uids: set[int] = {
        r.id for r in user_rows if r.role == "admin" or r.payroll_lop_exempt
    }
    doj_map: dict[int, date] = {r.id: r.doj for r in user_rows if r.doj}
    lwd_map: dict[int, date] = {r.id: r.last_working_day for r in user_rows if r.last_working_day}

    if not all_uids:
        return {
            "month": month, "year": year, "working_days": working_days,
            "calendar_days": calendar_days,
            "up_to_date": str(period_end), "rows": [],
        }

    # Attendance: present days per user in period (day-level, so the sandwich
    # check below can tell which specific working days were absent)
    att_res = await db.execute(
        select(Attendance.user_id, Attendance.date)
        .where(
            and_(
                Attendance.company_id == company_id,
                Attendance.status == "present",
                Attendance.date >= period_start,
                Attendance.date <= period_end,
                Attendance.user_id.in_(all_uids),
            )
        )
    )
    present_days_map: dict[int, set] = defaultdict(set)
    for r in att_res:
        present_days_map[r.user_id].add(r.date)
    present_map: dict[int, int] = {uid: len(days) for uid, days in present_days_map.items()}

    # Attendance: total late_minutes per user in period
    late_res = await db.execute(
        select(Attendance.user_id, func.coalesce(func.sum(Attendance.late_minutes), 0).label("late_min"))
        .where(
            and_(
                Attendance.company_id == company_id,
                Attendance.date >= period_start,
                Attendance.date <= period_end,
                Attendance.user_id.in_(all_uids),
            )
        )
        .group_by(Attendance.user_id)
    )
    late_map: dict[int, int] = {r.user_id: int(r.late_min) for r in late_res}

    # Approved leaves that overlap the period
    leave_res = await db.execute(
        select(LeaveRequest)
        .where(
            and_(
                LeaveRequest.company_id == company_id,
                LeaveRequest.status == "approved",
                LeaveRequest.leave_type != "LOP",
                LeaveRequest.from_date <= period_end,
                LeaveRequest.to_date >= period_start,
                LeaveRequest.user_id.in_(all_uids),
            )
        )
    )
    leave_days_map: dict[int, float] = {}
    paid_leave_dates: dict[int, set] = defaultdict(set)
    for lr in leave_res.scalars():
        eff_from = max(lr.from_date, period_start)
        eff_to = min(lr.to_date, period_end)
        total_span = (lr.to_date - lr.from_date).days + 1
        period_span = (eff_to - eff_from).days + 1
        days_in_period = round(float(lr.days) * period_span / total_span, 1) if total_span > 0 else 0.0
        uid = lr.user_id
        leave_days_map[uid] = leave_days_map.get(uid, 0.0) + days_in_period
        d = eff_from
        while d <= eff_to:
            paid_leave_dates[uid].add(d)
            d += timedelta(days=1)

    staff_data = []
    for uid in all_uids:
        doj = doj_map.get(uid)
        lwd = lwd_map.get(uid)

        # Days before DOJ (within this period) are unpaid regardless of
        # attendance data — e.g. joining on the 9th means 8 days LOP even
        # though no attendance rows exist for those days at all.
        pre_doj_days = 0
        if doj and doj > period_start:
            pre_doj_end = min(doj - timedelta(days=1), period_end)
            pre_doj_days = _working_days_between(period_start, pre_doj_end, festival_dates)

        # Days after the last working day (within this period) are unpaid too —
        # e.g. resigning with LWD on the 20th means the remaining working days
        # of that month are LOP, regardless of any attendance rows.
        post_lwd_days = 0
        if lwd and lwd < period_end:
            post_start = max(lwd + timedelta(days=1), period_start)
            if post_start <= period_end:
                post_lwd_days = _working_days_between(post_start, period_end, festival_dates)

        edge_lop_days = pre_doj_days + post_lwd_days

        if uid in admin_uids:
            staff_data.append({
                "user_id": uid,
                "present_days": max(0, working_days - edge_lop_days),
                "leave_days": 0,
                "late_minutes": 0,
                "late_lop_days": 0,
                "lop_days": edge_lop_days,
            })
        else:
            present_days = present_map.get(uid, 0)
            leave_days = leave_days_map.get(uid, 0.0)
            late_min = late_map.get(uid, 0)
            late_lop = 0.5 if late_min > 60 else 0.0
            attendance_working_days = max(0, working_days - edge_lop_days)

            # Sandwich-leave: a Sunday/Festival Holiday bracketed by absent
            # working days on both sides is charged as an extra LOP day.
            effective_start = max(period_start, doj) if doj else period_start
            effective_end = min(period_end, lwd) if lwd else period_end
            user_present = present_days_map.get(uid, set())
            user_paid_leave = paid_leave_dates.get(uid, set())

            def _is_absent(d: date, _present=user_present, _paid=user_paid_leave) -> bool:
                return d not in _present and d not in _paid

            bridged_dates = []
            if effective_start <= effective_end:
                bridged_dates = _sandwich_bridge_days(
                    effective_start, effective_end, festival_dates, _is_absent,
                )
            sandwich_days = len(bridged_dates)

            lop_days = round(
                edge_lop_days + max(0.0, attendance_working_days - present_days - leave_days)
                + sandwich_days + late_lop, 1
            )
            staff_data.append({
                "user_id": uid,
                "present_days": present_days,
                "leave_days": leave_days,
                "late_minutes": late_min,
                "late_lop_days": late_lop,
                "sandwich_lop_days": sandwich_days,
                "sandwich_dates": [str(d) for d in bridged_dates],
                "present_dates": sorted(str(d) for d in user_present),
                "paid_leave_dates": sorted(str(d) for d in user_paid_leave),
                "effective_start": str(effective_start),
                "effective_end": str(effective_end),
                "lop_days": lop_days,
            })

    return {
        "month": month,
        "year": year,
        "working_days": working_days,
        "calendar_days": calendar_days,
        "up_to_date": str(period_end),
        "rows": staff_data,
    }


# ── Reports (separate prefix but same file for simplicity) ─────────
reports_router = APIRouter()


@reports_router.get("/headcount")
async def headcount_report(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    result = await db.execute(
        select(User.department, func.count(User.id).label("count"))
        .where(User.company_id == company_id, User.is_active == True)
        .group_by(User.department)
        .order_by(User.department)
    )
    return [{"department": r.department, "count": r.count} for r in result]


@reports_router.get("/attendance-summary")
async def attendance_summary(
    month: int,
    year: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    result = await db.execute(
        select(
            User.full_name, User.emp_id, User.department,
            func.count(Attendance.id).label("days_present"),
        )
        .join(Attendance, and_(
            Attendance.user_id == User.id,
            Attendance.company_id == company_id,
            Attendance.status == "present",
            extract("month", Attendance.date) == month,
            extract("year", Attendance.date) == year,
        ), isouter=True)
        .where(User.company_id == company_id, User.is_active == True)
        .group_by(User.id, User.full_name, User.emp_id, User.department)
        .order_by(User.full_name)
    )
    return [
        {"full_name": r.full_name, "emp_id": r.emp_id,
         "department": r.department, "days_present": r.days_present or 0}
        for r in result
    ]
