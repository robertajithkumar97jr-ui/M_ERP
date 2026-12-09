# outsource.py — Outsourcing Vendor Salary Master, Staff Masterlist, Attendance Import, Payroll
#
# Ported from the source app's OutsourceCompany-based module. Per the plan,
# the source's `OutsourceCompany` model (table `outsource_companies`) is
# renamed `OutsourcingVendor` (table `outsourcing_vendors`) to avoid clashing
# with the new SaaS tenant `Company` — and its 4 dependent tables' original
# `company_id` column (which meant "which vendor") is renamed `vendor_id`,
# since `company_id` now uniformly means "the SaaS tenant" everywhere. Every
# route below therefore carries BOTH the tenant `company_id` (new, via
# get_current_company_id — enforced on every query/insert) and `vendor_id`
# (the pre-existing "which outsourcing vendor" filter, unchanged in spirit).
from datetime import datetime, timezone, date as datelib
from typing import Optional, List
from io import BytesIO
import re

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, and_
from pydantic import BaseModel

from app.core.database import get_db
from app.core.security import require_admin_hr_manager, require_module_access, get_current_company_id
from app.models import (
    User, OutsourcingVendor, OutsourcedStaff, OutsourcedAttendance, OutsourcedPayrollRecord,
    OutsourcedInvoice, OutsourcedInvoiceItem, OutsourcedInvoiceTax, OutsourcedInvoiceEmailLog
)

router = APIRouter()


def _comp_val(c: dict, gross: float) -> float:
    if c.get("calc_type") == "percentage":
        return round((float(c.get("percentage") or 0) / 100) * gross, 2)
    amt = c.get("amount")
    return float(amt) if amt is not None else float(c.get("value") or 0)


def vendor_to_dict(v: OutsourcingVendor) -> dict:
    return {
        "id": v.id, "name": v.name, "short_code": v.short_code, "email": v.email,
        "basic_pct": float(v.basic_pct), "hra_pct": float(v.hra_pct),
        "spl_allowance_pct": float(v.spl_allowance_pct), "conveyance_pct": float(v.conveyance_pct),
        "pf_rate": float(v.pf_rate), "pf_cap": float(v.pf_cap),
        "working_days_month": v.working_days_month,
        "esi_threshold": float(v.esi_threshold), "esi_rate": float(v.esi_rate),
        "prof_tax": float(v.prof_tax),
        "other_components": v.other_components or [],
        "attendance_notes": v.attendance_notes,
        "leave_notes": v.leave_notes,
        "is_active": v.is_active,
        "created_at": v.created_at.isoformat() if v.created_at else None,
    }


def staff_to_dict(s: OutsourcedStaff) -> dict:
    return {
        "id": s.id, "vendor_id": s.vendor_id, "name": s.name, "emp_ref": s.emp_ref,
        "designation": s.designation, "department": s.department,
        "doj": str(s.doj) if s.doj else None,
        "gross_salary": float(s.gross_salary),
        "bank_account": s.bank_account, "pf_number": s.pf_number,
        "is_active": s.is_active,
        "created_at": s.created_at.isoformat() if s.created_at else None,
    }


# ── Vendors (was "Companies" pre-rename) ──────────────────────────

class VendorCreate(BaseModel):
    name: str
    short_code: Optional[str] = None
    email: Optional[str] = None
    basic_pct: float = 45.0
    hra_pct: float = 35.0
    spl_allowance_pct: float = 15.0
    conveyance_pct: float = 5.0
    pf_rate: float = 12.0
    pf_cap: float = 1800.0
    working_days_month: int = 26
    esi_threshold: float = 21000.0
    esi_rate: float = 0.75
    prof_tax: float = 200.0
    other_components: Optional[List[dict]] = None
    attendance_notes: Optional[str] = None
    leave_notes: Optional[str] = None


@router.get("/companies")
async def list_vendors(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    result = await db.execute(
        select(OutsourcingVendor)
        .where(OutsourcingVendor.company_id == company_id)
        .order_by(OutsourcingVendor.name)
    )
    return [vendor_to_dict(v) for v in result.scalars()]


@router.post("/companies")
async def add_vendor(
    data: VendorCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    v = OutsourcingVendor(
        company_id=company_id,
        name=data.name, short_code=data.short_code, email=data.email,
        basic_pct=data.basic_pct, hra_pct=data.hra_pct,
        spl_allowance_pct=data.spl_allowance_pct, conveyance_pct=data.conveyance_pct,
        pf_rate=data.pf_rate, pf_cap=data.pf_cap,
        working_days_month=data.working_days_month,
        esi_threshold=data.esi_threshold, esi_rate=data.esi_rate, prof_tax=data.prof_tax,
        other_components=data.other_components or [],
        attendance_notes=data.attendance_notes, leave_notes=data.leave_notes,
        created_by=current_user.id,
    )
    db.add(v)
    await db.flush()
    await db.refresh(v)
    return vendor_to_dict(v)


@router.put("/companies/{vendor_id}")
async def update_vendor(
    vendor_id: int,
    data: VendorCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    result = await db.execute(
        select(OutsourcingVendor).where(
            OutsourcingVendor.id == vendor_id, OutsourcingVendor.company_id == company_id
        )
    )
    v = result.scalar_one_or_none()
    if not v:
        raise HTTPException(status_code=404, detail="Company not found")
    v.name = data.name
    v.short_code = data.short_code
    v.email = data.email
    v.basic_pct = data.basic_pct
    v.hra_pct = data.hra_pct
    v.spl_allowance_pct = data.spl_allowance_pct
    v.conveyance_pct = data.conveyance_pct
    v.pf_rate = data.pf_rate
    v.pf_cap = data.pf_cap
    v.working_days_month = data.working_days_month
    v.esi_threshold = data.esi_threshold
    v.esi_rate = data.esi_rate
    v.prof_tax = data.prof_tax
    v.other_components = data.other_components or []
    v.attendance_notes = data.attendance_notes
    v.leave_notes = data.leave_notes
    v.updated_at = datetime.now(timezone.utc)
    return vendor_to_dict(v)


# ── Staff ──────────────────────────────────────────────────────────

class StaffCreate(BaseModel):
    vendor_id: int
    name: str
    emp_ref: Optional[str] = None
    designation: Optional[str] = None
    department: Optional[str] = None
    doj: Optional[str] = None
    gross_salary: float = 0.0
    bank_account: Optional[str] = None
    pf_number: Optional[str] = None


@router.get("/staff")
async def list_staff(
    vendor_id: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    q = select(OutsourcedStaff).where(
        OutsourcedStaff.company_id == company_id,
        OutsourcedStaff.is_active == True,
    )
    if vendor_id:
        q = q.where(OutsourcedStaff.vendor_id == vendor_id)
    result = await db.execute(q.order_by(OutsourcedStaff.name))
    return [staff_to_dict(s) for s in result.scalars()]


@router.post("/staff")
async def add_staff(
    data: StaffCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    doj = None
    if data.doj:
        try:
            doj = datelib.fromisoformat(data.doj)
        except ValueError:
            pass
    s = OutsourcedStaff(
        company_id=company_id, vendor_id=data.vendor_id, name=data.name, emp_ref=data.emp_ref,
        designation=data.designation, department=data.department, doj=doj,
        gross_salary=data.gross_salary, bank_account=data.bank_account, pf_number=data.pf_number,
    )
    db.add(s)
    await db.flush()
    await db.refresh(s)
    return staff_to_dict(s)


@router.put("/staff/{staff_id}")
async def update_staff(
    staff_id: int,
    data: StaffCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    result = await db.execute(
        select(OutsourcedStaff).where(
            OutsourcedStaff.id == staff_id, OutsourcedStaff.company_id == company_id
        )
    )
    s = result.scalar_one_or_none()
    if not s:
        raise HTTPException(status_code=404, detail="Staff not found")
    s.name = data.name
    s.emp_ref = data.emp_ref
    s.designation = data.designation
    s.department = data.department
    s.gross_salary = data.gross_salary
    s.bank_account = data.bank_account
    s.pf_number = data.pf_number
    if data.doj:
        try:
            s.doj = datelib.fromisoformat(data.doj)
        except ValueError:
            pass
    return staff_to_dict(s)


@router.delete("/staff/{staff_id}")
async def remove_staff(
    staff_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    result = await db.execute(
        select(OutsourcedStaff).where(
            OutsourcedStaff.id == staff_id, OutsourcedStaff.company_id == company_id
        )
    )
    s = result.scalar_one_or_none()
    if not s:
        raise HTTPException(status_code=404, detail="Staff not found")
    s.is_active = False
    return {"message": "Staff removed"}


# ── Attendance Import ──────────────────────────────────────────────

def _normalize(name: str) -> str:
    return re.sub(r'\s+', ' ', name.strip().lower())


@router.post("/attendance/import")
async def import_attendance(
    vendor_id: int = Form(...),
    month: int = Form(...),
    year: int = Form(...),
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    import openpyxl
    content = await file.read()
    try:
        wb = openpyxl.load_workbook(BytesIO(content))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid Excel file: {exc}")

    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    if len(rows) < 2:
        raise HTTPException(status_code=400, detail="Excel has no data rows")

    headers = [str(h).strip().lower() if h is not None else "" for h in rows[0]]

    name_col = next((i for i, h in enumerate(headers)
                     if h in ("name", "staff name", "staff_name", "employee name", "emp name", "employee")), None)
    days_col = next((i for i, h in enumerate(headers)
                     if h in ("days_present", "days present", "present days", "working days",
                               "days worked", "days", "present")), None)
    lop_col  = next((i for i, h in enumerate(headers)
                     if h in ("lop", "lop_days", "lop days", "loss of pay", "absent days")), None)

    if name_col is None:
        raise HTTPException(status_code=400, detail="Column 'Name' not found. Expected: Name / Staff Name / Employee")
    if days_col is None:
        raise HTTPException(status_code=400, detail="Column 'Days Present' not found. Expected: Days Present / Days Worked / Present")

    staff_result = await db.execute(
        select(OutsourcedStaff).where(
            OutsourcedStaff.company_id == company_id,
            OutsourcedStaff.vendor_id == vendor_id,
            OutsourcedStaff.is_active == True,
        )
    )
    staff_map = {_normalize(s.name): s for s in staff_result.scalars()}

    matched, unmatched = [], []

    for row in rows[1:]:
        if not any(c is not None for c in row):
            continue
        raw_name = row[name_col]
        if raw_name is None:
            continue
        norm = _normalize(str(raw_name))
        staff = staff_map.get(norm)

        try:
            days_present = float(row[days_col]) if row[days_col] is not None else 0.0
        except (ValueError, TypeError):
            days_present = 0.0

        try:
            lop_days = float(row[lop_col]) if (lop_col is not None and row[lop_col] is not None) else 0.0
        except (ValueError, TypeError):
            lop_days = 0.0

        if staff:
            att_result = await db.execute(
                select(OutsourcedAttendance).where(
                    and_(
                        OutsourcedAttendance.company_id == company_id,
                        OutsourcedAttendance.staff_id == staff.id,
                        OutsourcedAttendance.month == month,
                        OutsourcedAttendance.year == year,
                    )
                )
            )
            att = att_result.scalar_one_or_none()
            if att:
                att.days_present = days_present
                att.lop_days = lop_days
                att.imported_at = datetime.now(timezone.utc)
                att.imported_by = current_user.id
            else:
                att = OutsourcedAttendance(
                    company_id=company_id, vendor_id=vendor_id, staff_id=staff.id,
                    month=month, year=year,
                    days_present=days_present, lop_days=lop_days,
                    imported_by=current_user.id,
                )
                db.add(att)
            matched.append({"name": str(raw_name), "staff_id": staff.id,
                             "days_present": days_present, "lop_days": lop_days})
        else:
            unmatched.append({"name": str(raw_name), "days_present": days_present})

    return {"matched": matched, "unmatched": unmatched, "total_rows": len(rows) - 1}


@router.get("/attendance")
async def list_attendance(
    vendor_id: Optional[int] = None,
    month: Optional[int] = None,
    year: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    q = select(OutsourcedAttendance, OutsourcedStaff).join(
        OutsourcedStaff, OutsourcedAttendance.staff_id == OutsourcedStaff.id
    ).where(OutsourcedAttendance.company_id == company_id)
    if vendor_id:
        q = q.where(OutsourcedAttendance.vendor_id == vendor_id)
    if month:
        q = q.where(OutsourcedAttendance.month == month)
    if year:
        q = q.where(OutsourcedAttendance.year == year)
    result = await db.execute(q.order_by(OutsourcedStaff.name))
    return [
        {
            "id": att.id, "staff_id": att.staff_id, "staff_name": staff.name,
            "vendor_id": att.vendor_id, "month": att.month, "year": att.year,
            "days_present": float(att.days_present),
            "lop_days": float(att.lop_days or 0),
        }
        for att, staff in result
    ]


@router.delete("/attendance")
async def clear_attendance(
    vendor_id: int,
    month: int,
    year: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    """Remove all imported attendance for a vendor/month/year (e.g. after importing the wrong file)."""
    result = await db.execute(
        select(OutsourcedAttendance).where(
            and_(
                OutsourcedAttendance.company_id == company_id,
                OutsourcedAttendance.vendor_id == vendor_id,
                OutsourcedAttendance.month == month,
                OutsourcedAttendance.year == year,
            )
        )
    )
    records = result.scalars().all()
    for r in records:
        await db.delete(r)
    return {"deleted": len(records)}


# ── Payroll ────────────────────────────────────────────────────────

class ProcessPayrollRequest(BaseModel):
    vendor_id: int
    month: int
    year: int


def _compute_pay(staff: OutsourcedStaff, vendor: OutsourcingVendor, att: OutsourcedAttendance) -> dict:
    g = float(staff.gross_salary)
    working_days = vendor.working_days_month or 26
    days_present = float(att.days_present)
    lop = float(att.lop_days or 0)

    earned_ratio = min(days_present / working_days, 1.0) if working_days > 0 else 1.0
    earned = round(g * earned_ratio, 2)

    basic = round(earned * float(vendor.basic_pct) / 100, 2)
    hra   = round(earned * float(vendor.hra_pct) / 100, 2)
    spl   = round(earned * float(vendor.spl_allowance_pct) / 100, 2)
    conv  = round(earned * float(vendor.conveyance_pct) / 100, 2)

    pf       = min(round(basic * float(vendor.pf_rate) / 100, 2), float(vendor.pf_cap))
    esi      = round(earned * float(vendor.esi_rate) / 100, 2) if g <= float(vendor.esi_threshold) else 0.0
    prof_tax = float(vendor.prof_tax)

    other_benefits    = 0.0
    other_deductions  = 0.0
    for c in (vendor.other_components or []):
        val = _comp_val(c, g)
        if c.get("type") == "benefit":
            other_benefits += val
        else:
            other_deductions += val

    total_earnings   = round(earned + other_benefits, 2)
    total_deductions = round(pf + esi + prof_tax + other_deductions, 2)
    net              = round(max(0.0, total_earnings - total_deductions), 2)

    return {
        "gross_salary": g, "days_present": days_present, "lop_days": lop,
        "earned": earned, "basic": basic, "hra": hra, "spl_allowance": spl, "conveyance": conv,
        "pf": pf, "esi": esi, "prof_tax": prof_tax,
        "other_benefits": round(other_benefits, 2), "other_deductions": round(other_deductions, 2),
        "total_earnings": total_earnings, "total_deductions": total_deductions, "net": net,
    }


@router.post("/payroll/process")
async def process_payroll(
    data: ProcessPayrollRequest,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    vendor_result = await db.execute(
        select(OutsourcingVendor).where(
            OutsourcingVendor.id == data.vendor_id, OutsourcingVendor.company_id == company_id
        )
    )
    vendor = vendor_result.scalar_one_or_none()
    if not vendor:
        raise HTTPException(status_code=404, detail="Company not found")

    att_result = await db.execute(
        select(OutsourcedAttendance, OutsourcedStaff).join(
            OutsourcedStaff, OutsourcedAttendance.staff_id == OutsourcedStaff.id
        ).where(
            and_(
                OutsourcedAttendance.company_id == company_id,
                OutsourcedAttendance.vendor_id == data.vendor_id,
                OutsourcedAttendance.month == data.month,
                OutsourcedAttendance.year == data.year,
            )
        )
    )

    processed = []
    for att, staff in att_result:
        pay = _compute_pay(staff, vendor, att)

        pr_result = await db.execute(
            select(OutsourcedPayrollRecord).where(
                and_(
                    OutsourcedPayrollRecord.company_id == company_id,
                    OutsourcedPayrollRecord.staff_id == staff.id,
                    OutsourcedPayrollRecord.month == data.month,
                    OutsourcedPayrollRecord.year == data.year,
                )
            )
        )
        pr = pr_result.scalar_one_or_none()
        if pr:
            for k, v in pay.items():
                setattr(pr, k, v)
            pr.processed_at  = datetime.now(timezone.utc)
            pr.processed_by  = current_user.id
        else:
            pr = OutsourcedPayrollRecord(
                company_id=company_id, vendor_id=data.vendor_id, staff_id=staff.id,
                month=data.month, year=data.year,
                processed_by=current_user.id, **pay,
            )
            db.add(pr)

        processed.append({"staff_name": staff.name, **pay})

    return {"processed": processed, "count": len(processed)}


@router.get("/payroll")
async def list_payroll(
    vendor_id: Optional[int] = None,
    month: Optional[int] = None,
    year: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    q = select(OutsourcedPayrollRecord, OutsourcedStaff).join(
        OutsourcedStaff, OutsourcedPayrollRecord.staff_id == OutsourcedStaff.id
    ).where(OutsourcedPayrollRecord.company_id == company_id)
    if vendor_id:
        q = q.where(OutsourcedPayrollRecord.vendor_id == vendor_id)
    if month:
        q = q.where(OutsourcedPayrollRecord.month == month)
    if year:
        q = q.where(OutsourcedPayrollRecord.year == year)
    result = await db.execute(q.order_by(OutsourcedStaff.name))
    return [
        {
            "id": pr.id, "staff_id": pr.staff_id, "staff_name": staff.name,
            "vendor_id": pr.vendor_id, "month": pr.month, "year": pr.year,
            "gross_salary": float(pr.gross_salary), "days_present": float(pr.days_present),
            "lop_days": float(pr.lop_days or 0), "earned": float(pr.earned),
            "basic": float(pr.basic), "hra": float(pr.hra),
            "spl_allowance": float(pr.spl_allowance), "conveyance": float(pr.conveyance),
            "other_benefits": float(pr.other_benefits or 0),
            "pf": float(pr.pf), "esi": float(pr.esi), "prof_tax": float(pr.prof_tax),
            "other_deductions": float(pr.other_deductions or 0),
            "total_earnings": float(pr.total_earnings), "total_deductions": float(pr.total_deductions),
            "net": float(pr.net),
            "processed_at": pr.processed_at.isoformat() if pr.processed_at else None,
        }
        for pr, staff in result
    ]


# ── Create Invoice ─────────────────────────────────────────────────

@router.get("/invoice/staff-summary")
async def invoice_staff_summary(
    vendor_id: int,
    month: int,
    year: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    """Number of staff per designation, based on imported attendance for the period."""
    result = await db.execute(
        select(OutsourcedStaff, OutsourcedAttendance).join(
            OutsourcedAttendance, OutsourcedAttendance.staff_id == OutsourcedStaff.id
        ).where(
            and_(
                OutsourcedAttendance.company_id == company_id,
                OutsourcedAttendance.vendor_id == vendor_id,
                OutsourcedAttendance.month == month,
                OutsourcedAttendance.year == year,
                OutsourcedAttendance.days_present > 0,
            )
        )
    )
    counts: dict[str, int] = {}
    for staff, _att in result:
        key = staff.designation or "Unspecified"
        counts[key] = counts.get(key, 0) + 1
    return [{"designation": d, "num_staff": n} for d, n in sorted(counts.items())]


def invoice_to_dict(inv: OutsourcedInvoice, vendor: Optional[OutsourcingVendor] = None) -> dict:
    return {
        "id": inv.id,
        "vendor_id": inv.vendor_id,
        "company_name": vendor.name if vendor else (inv.vendor.name if inv.vendor else None),
        "invoice_no": inv.invoice_no,
        "invoice_date": str(inv.invoice_date) if inv.invoice_date else None,
        "month": inv.month,
        "year": inv.year,
        "subtotal": float(inv.subtotal),
        "commission_percent": float(inv.commission_percent),
        "commission_amount": float(inv.commission_amount),
        "sub_grand_total": float(inv.sub_grand_total),
        "tax_amount": float(inv.tax_amount),
        "grand_total": float(inv.grand_total),
        "created_at": inv.created_at.isoformat() if inv.created_at else None,
        "items": [
            {
                "id": it.id,
                "designation": it.designation,
                "num_staff": it.num_staff,
                "amount": float(it.amount),
            }
            for it in (inv.items or [])
        ],
        "taxes": [
            {
                "id": t.id,
                "description": t.description,
                "percent": float(t.percent),
                "amount": float(t.amount),
            }
            for t in (inv.taxes or [])
        ],
    }


class InvoiceItemInput(BaseModel):
    designation: str
    num_staff: int
    amount: float


class InvoiceTaxInput(BaseModel):
    description: str
    percent: float


class RunInvoiceRequest(BaseModel):
    vendor_id: int
    month: int
    year: int
    invoice_date: Optional[str] = None
    commission_percent: float = 0.0
    items: List[InvoiceItemInput]
    taxes: List[InvoiceTaxInput] = []


@router.post("/invoice/run")
async def run_invoice(
    data: RunInvoiceRequest,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    vendor_result = await db.execute(
        select(OutsourcingVendor).where(
            OutsourcingVendor.id == data.vendor_id, OutsourcingVendor.company_id == company_id
        )
    )
    vendor = vendor_result.scalar_one_or_none()
    if not vendor:
        raise HTTPException(status_code=404, detail="Company not found")
    if not data.items:
        raise HTTPException(status_code=400, detail="At least one line item is required")

    invoice_date = datelib.today()
    if data.invoice_date:
        try:
            invoice_date = datelib.fromisoformat(data.invoice_date)
        except ValueError:
            pass

    prefix = (vendor.short_code or vendor.name[:3]).upper()
    # Invoice numbers are unique per TENANT now (see uq_out_invoice_company_no
    # = company_id + invoice_no on OutsourcedInvoice), not per vendor as in the
    # source app — so the running sequence is scoped to the tenant company_id.
    count_result = await db.execute(
        select(OutsourcedInvoice).where(OutsourcedInvoice.company_id == company_id)
    )
    seq = len(count_result.scalars().all()) + 1
    invoice_no = f"{prefix}{seq:04d}"

    taxes = [t for t in data.taxes if t.description.strip() or t.percent]

    subtotal = round(sum(i.amount for i in data.items), 2)
    commission_amount = round(subtotal * data.commission_percent / 100, 2)
    sub_grand_total = round(subtotal + commission_amount, 2)
    tax_amount = round(sum(sub_grand_total * t.percent / 100 for t in taxes), 2)
    grand_total = round(sub_grand_total + tax_amount, 2)

    inv = OutsourcedInvoice(
        company_id=company_id,
        vendor_id=data.vendor_id,
        invoice_no=invoice_no,
        invoice_date=invoice_date,
        month=data.month,
        year=data.year,
        subtotal=subtotal,
        commission_percent=data.commission_percent,
        commission_amount=commission_amount,
        sub_grand_total=sub_grand_total,
        tax_amount=tax_amount,
        grand_total=grand_total,
        created_by=current_user.id,
    )
    db.add(inv)
    await db.flush()

    for i in data.items:
        db.add(OutsourcedInvoiceItem(
            company_id=company_id,
            invoice_id=inv.id,
            designation=i.designation,
            num_staff=i.num_staff,
            amount=i.amount,
        ))

    for t in taxes:
        db.add(OutsourcedInvoiceTax(
            company_id=company_id,
            invoice_id=inv.id,
            description=t.description.strip() or "Tax",
            percent=t.percent,
            amount=round(sub_grand_total * t.percent / 100, 2),
        ))

    await db.flush()
    await db.refresh(inv, attribute_names=["items", "taxes"])
    return invoice_to_dict(inv, vendor)


@router.get("/invoice")
async def list_invoices(
    vendor_id: Optional[int] = None,
    month: Optional[int] = None,
    year: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    q = select(OutsourcedInvoice, OutsourcingVendor).join(
        OutsourcingVendor, OutsourcedInvoice.vendor_id == OutsourcingVendor.id
    ).where(OutsourcedInvoice.company_id == company_id)
    if vendor_id:
        q = q.where(OutsourcedInvoice.vendor_id == vendor_id)
    if month:
        q = q.where(OutsourcedInvoice.month == month)
    if year:
        q = q.where(OutsourcedInvoice.year == year)
    result = await db.execute(q.order_by(OutsourcedInvoice.created_at.desc()))
    rows = result.all()
    invoices = []
    for inv, vendor in rows:
        await db.refresh(inv, attribute_names=["items", "taxes"])
        invoices.append(invoice_to_dict(inv, vendor))
    return invoices


@router.get("/invoice/{invoice_id}")
async def get_invoice(
    invoice_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    result = await db.execute(
        select(OutsourcedInvoice, OutsourcingVendor).join(
            OutsourcingVendor, OutsourcedInvoice.vendor_id == OutsourcingVendor.id
        ).where(OutsourcedInvoice.id == invoice_id, OutsourcedInvoice.company_id == company_id)
    )
    row = result.first()
    if not row:
        raise HTTPException(status_code=404, detail="Invoice not found")
    inv, vendor = row
    await db.refresh(inv, attribute_names=["items", "taxes"])
    return invoice_to_dict(inv, vendor)


class SendInvoiceEmailRequest(BaseModel):
    email: Optional[str] = None


@router.post("/invoice/{invoice_id}/send-email")
async def send_invoice_email_endpoint(
    invoice_id: int,
    data: SendInvoiceEmailRequest,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "write")),
):
    result = await db.execute(
        select(OutsourcedInvoice, OutsourcingVendor).join(
            OutsourcingVendor, OutsourcedInvoice.vendor_id == OutsourcingVendor.id
        ).where(OutsourcedInvoice.id == invoice_id, OutsourcedInvoice.company_id == company_id)
    )
    row = result.first()
    if not row:
        raise HTTPException(status_code=404, detail="Invoice not found")
    inv, vendor = row
    await db.refresh(inv, attribute_names=["items", "taxes"])

    to_email = data.email or vendor.email
    if not to_email:
        raise HTTPException(status_code=400, detail="This company has no email on file. Add one in Company Master or enter one manually.")

    from app.services.email import send_invoice_email
    try:
        # Sender identity is this request's own tenant, never a hardcoded
        # "IAT Technologies" — current_user.company is eager-loaded by
        # get_current_user, so no extra query needed here.
        sent = await send_invoice_email(
            to_email, invoice_to_dict(inv, vendor), current_user.company.display_name,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to send email: {exc}")

    db.add(OutsourcedInvoiceEmailLog(
        company_id=company_id,
        invoice_id=invoice_id,
        sent_to=to_email,
        sent_from=sent.get("sent_from"),
        sent_by=current_user.id,
        subject=sent["subject"],
        body_html=sent["body_html"],
    ))

    return {"message": f"Invoice emailed to {to_email} from {sent.get('sent_from') or 'the configured sender'}"}


@router.get("/invoice/{invoice_id}/email-log")
async def list_invoice_email_log(
    invoice_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    result = await db.execute(
        select(OutsourcedInvoiceEmailLog, User)
        .join(User, OutsourcedInvoiceEmailLog.sent_by == User.id)
        .where(
            OutsourcedInvoiceEmailLog.invoice_id == invoice_id,
            OutsourcedInvoiceEmailLog.company_id == company_id,
        )
        .order_by(OutsourcedInvoiceEmailLog.sent_at.desc())
    )
    return [
        {
            "id": log.id,
            "sent_at": log.sent_at.isoformat() if log.sent_at else None,
            "sent_to": log.sent_to,
            "sent_from": log.sent_from,
            "sent_by_name": user.full_name,
            "subject": log.subject,
        }
        for log, user in result
    ]


@router.get("/invoice/email-log/{log_id}")
async def get_invoice_email_log_detail(
    log_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("payroll", "read")),
):
    result = await db.execute(
        select(OutsourcedInvoiceEmailLog, User)
        .join(User, OutsourcedInvoiceEmailLog.sent_by == User.id)
        .where(
            OutsourcedInvoiceEmailLog.id == log_id,
            OutsourcedInvoiceEmailLog.company_id == company_id,
        )
    )
    row = result.first()
    if not row:
        raise HTTPException(status_code=404, detail="Email log entry not found")
    log, user = row
    return {
        "id": log.id,
        "sent_at": log.sent_at.isoformat() if log.sent_at else None,
        "sent_to": log.sent_to,
        "sent_from": log.sent_from,
        "sent_by_name": user.full_name,
        "subject": log.subject,
        "body_html": log.body_html,
    }
