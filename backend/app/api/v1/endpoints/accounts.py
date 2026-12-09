# accounts.py — Sales & Accounts (Finance)
#
# Ported 1:1 from intranet_iattechnologies_com, made tenant-aware: every
# query/insert/update/delete is scoped to the current user's company_id
# (see app.core.security.get_current_company_id). Business codes/numbers
# (ExpenseHead.code, Expense.code, Revenue.code, LoanRecord.code,
# Receipt.receipt_no) were globally unique in the source app; they are now
# unique per-company (see the composite UniqueConstraints in app.models),
# so every "next sequential number" helper below counts/searches within
# the current company only.
import secrets
import string
from datetime import date, datetime
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, and_, func, extract
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import aliased
from pydantic import BaseModel

from app.core.database import get_db
from app.core.security import (
    get_current_user, require_admin_hr_accounts_manager, hash_password,
    require_module_access, get_current_company_id,
)
from app.models import User, Expense, Revenue, Receipt, ExpenseHead, RevenueHead, CashflowItem, LoanRecord, LoanInstallment
from sqlalchemy.orm import selectinload
from app.services.skillmap_webhook import fire_student
from app.services.email import send_student_credentials

router = APIRouter()


# ── Revenue Heads ─────────────────────────────────────────────────
class RevenueHeadCreate(BaseModel):
    prefix: str
    name: str


class RevenueHeadUpdate(BaseModel):
    prefix: Optional[str] = None
    name: Optional[str] = None
    is_active: Optional[bool] = None


def _rh_dict(h: RevenueHead) -> dict:
    return {"id": h.id, "prefix": h.prefix, "name": h.name, "is_active": h.is_active}


@router.get("/revenue-heads/all")
async def list_revenue_heads_all(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "read")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    result = await db.execute(
        select(RevenueHead).where(RevenueHead.company_id == company_id).order_by(RevenueHead.id)
    )
    return [_rh_dict(h) for h in result.scalars()]


@router.get("/revenue-heads")
async def list_revenue_heads(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_module_access("accounts", "read")),
):
    result = await db.execute(
        select(RevenueHead)
        .where(RevenueHead.company_id == company_id, RevenueHead.is_active == True)
        .order_by(RevenueHead.name)
    )
    return [_rh_dict(h) for h in result.scalars()]


@router.post("/revenue-heads")
async def create_revenue_head(
    data: RevenueHeadCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    h = RevenueHead(company_id=company_id, prefix=data.prefix.strip().upper(), name=data.name.strip())
    db.add(h)
    await db.flush()
    return _rh_dict(h)


@router.put("/revenue-heads/{head_id}")
async def update_revenue_head(
    head_id: int,
    data: RevenueHeadUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    result = await db.execute(
        select(RevenueHead).where(RevenueHead.id == head_id, RevenueHead.company_id == company_id)
    )
    h = result.scalar_one_or_none()
    if not h:
        raise HTTPException(status_code=404, detail="Revenue head not found")
    if data.prefix is not None:
        h.prefix = data.prefix.strip().upper()
    if data.name is not None:
        h.name = data.name.strip()
    if data.is_active is not None:
        h.is_active = data.is_active
    db.add(h)
    return _rh_dict(h)


# ── Expense Heads ─────────────────────────────────────────────────
class ExpenseHeadCreate(BaseModel):
    name: str
    parent_id: Optional[int] = None


class ExpenseHeadUpdate(BaseModel):
    name: Optional[str] = None
    parent_id: Optional[int] = None
    is_active: Optional[bool] = None


def _eh_dict(h: ExpenseHead) -> dict:
    return {
        "id": h.id, "code": h.code, "name": h.name,
        "parent_id": h.parent_id, "is_active": h.is_active,
    }


async def _next_eh_code(db: AsyncSession, company_id: int) -> str:
    result = await db.execute(
        select(func.count()).select_from(ExpenseHead).where(ExpenseHead.company_id == company_id)
    )
    n = (result.scalar() or 0) + 1
    return f"EH{n:03d}"


async def _get_company_expense_head(db: AsyncSession, head_id: int, company_id: int) -> ExpenseHead:
    """Load an ExpenseHead row, 404ing if it doesn't exist OR belongs to
    another company — a parent_id must never let one tenant link into
    another tenant's expense-head hierarchy."""
    result = await db.execute(
        select(ExpenseHead).where(ExpenseHead.id == head_id, ExpenseHead.company_id == company_id)
    )
    h = result.scalar_one_or_none()
    if not h:
        raise HTTPException(status_code=404, detail="Expense head not found")
    return h


@router.get("/expense-heads/all")
async def list_all_expense_heads(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "read")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    result = await db.execute(
        select(ExpenseHead)
        .options(selectinload(ExpenseHead.parent))
        .where(ExpenseHead.company_id == company_id)
        .order_by(ExpenseHead.id)
    )
    heads = result.scalars().all()
    return [
        {**_eh_dict(h), "parent_name": h.parent.name if h.parent else None}
        for h in heads
    ]


@router.get("/expense-heads")
async def list_expense_heads(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_module_access("accounts", "read")),
):
    result = await db.execute(
        select(ExpenseHead)
        .options(selectinload(ExpenseHead.children))
        .where(
            ExpenseHead.company_id == company_id,
            ExpenseHead.parent_id == None,
            ExpenseHead.is_active == True,
        )
        .order_by(ExpenseHead.name)
    )
    heads = result.scalars().all()
    return [
        {
            **_eh_dict(h),
            "children": [
                _eh_dict(c) for c in sorted(h.children, key=lambda c: c.name)
                if c.is_active and c.company_id == company_id
            ],
        }
        for h in heads
    ]


@router.post("/expense-heads")
async def create_expense_head(
    data: ExpenseHeadCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    if data.parent_id is not None:
        # Must belong to this company too — never let a parent_id bridge
        # into another tenant's expense-head hierarchy.
        await _get_company_expense_head(db, data.parent_id, company_id)
    code = await _next_eh_code(db, company_id)
    h = ExpenseHead(company_id=company_id, code=code, name=data.name.strip(), parent_id=data.parent_id)
    db.add(h)
    await db.flush()
    return _eh_dict(h)


@router.put("/expense-heads/{head_id}")
async def update_expense_head(
    head_id: int,
    data: ExpenseHeadUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    h = await _get_company_expense_head(db, head_id, company_id)
    if data.name is not None:
        h.name = data.name.strip()
    if data.parent_id is not None:
        await _get_company_expense_head(db, data.parent_id, company_id)
        h.parent_id = data.parent_id
    if data.is_active is not None:
        h.is_active = data.is_active
    db.add(h)
    return _eh_dict(h)


# ── Expense ───────────────────────────────────────────────────────
class ExpenseCreate(BaseModel):
    exp_head: str
    details: Optional[str] = None
    exp_date: date
    amount: float
    gst_applicable: bool = False
    gst_percent: Optional[float] = None
    amount_with_gst: Optional[float] = None
    amount_without_gst: Optional[float] = None


class ExpenseUpdate(BaseModel):
    exp_head: Optional[str] = None
    details: Optional[str] = None
    exp_date: Optional[date] = None
    amount: Optional[float] = None
    gst_applicable: Optional[bool] = None
    gst_percent: Optional[float] = None
    amount_with_gst: Optional[float] = None
    amount_without_gst: Optional[float] = None


def exp_to_dict(e: Expense) -> dict:
    return {
        "id": e.id, "code": e.code, "exp_head": e.exp_head,
        "details": e.details, "exp_date": str(e.exp_date),
        "amount": float(e.amount),
        "gst_applicable": bool(e.gst_applicable),
        "gst_percent": float(e.gst_percent) if e.gst_percent is not None else None,
        "amount_with_gst": float(e.amount_with_gst) if e.amount_with_gst is not None else None,
        "amount_without_gst": float(e.amount_without_gst) if e.amount_without_gst is not None else None,
        "is_archived": e.is_archived,
        "created_by": e.created_by,
        "created_at": e.created_at.isoformat() if e.created_at else None,
    }


async def _next_expense_code(db: AsyncSession, company_id: int) -> str:
    result = await db.execute(
        select(func.count()).select_from(Expense).where(Expense.company_id == company_id)
    )
    n = (result.scalar() or 0) + 1
    return f"IBH{n:04d}"


async def _get_company_expense(db: AsyncSession, exp_id: int, company_id: int) -> Expense:
    result = await db.execute(
        select(Expense).where(Expense.id == exp_id, Expense.company_id == company_id)
    )
    e = result.scalar_one_or_none()
    if not e:
        raise HTTPException(status_code=404, detail="Expense not found")
    return e


@router.get("/expenses")
async def list_expenses(
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    exp_head: Optional[str] = None,
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_accounts_manager),
    _rights: User = Depends(require_module_access("accounts", "read")),
):
    q = select(Expense).where(Expense.company_id == company_id)
    if not include_archived:
        q = q.where(Expense.is_archived == False)
    if from_date:
        q = q.where(Expense.exp_date >= from_date)
    if to_date:
        q = q.where(Expense.exp_date <= to_date)
    if exp_head:
        q = q.where(Expense.exp_head.ilike(f"%{exp_head}%"))
    q = q.order_by(Expense.exp_date.desc())
    result = await db.execute(q)
    return [exp_to_dict(e) for e in result.scalars()]


@router.post("/expenses")
async def create_expense(
    data: ExpenseCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    code = await _next_expense_code(db, company_id)
    e = Expense(company_id=company_id, code=code, created_by=current_user.id, **data.model_dump())
    db.add(e)
    return exp_to_dict(e)


@router.put("/expenses/{exp_id}")
async def update_expense(
    exp_id: int,
    data: ExpenseUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    e = await _get_company_expense(db, exp_id, company_id)
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(e, k, v)
    db.add(e)
    return exp_to_dict(e)


@router.delete("/expenses/{exp_id}/archive")
async def archive_expense(
    exp_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    e = await _get_company_expense(db, exp_id, company_id)
    e.is_archived = True
    db.add(e)
    return {"message": "Archived"}


@router.post("/expenses/{exp_id}/restore")
async def restore_expense(
    exp_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    e = await _get_company_expense(db, exp_id, company_id)
    e.is_archived = False
    db.add(e)
    return {"message": "Restored"}


@router.delete("/expenses/{exp_id}")
async def delete_expense(
    exp_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    e = await _get_company_expense(db, exp_id, company_id)
    await db.delete(e)
    return {"message": "Deleted"}


# ── Cashflow ──────────────────────────────────────────────────────
# Alias to prevent Pydantic v2 from resolving the `date` type annotation
# as the class attribute `date = None` when the field name and type share the same name.
_date_type = date


class CashflowCreate(BaseModel):
    date: _date_type
    description: str
    remarks: Optional[str] = None
    amount: float
    due_date: _date_type
    status: Optional[str] = "Due"
    flow_type: str = "Outflow"


class CashflowUpdate(BaseModel):
    date: Optional[_date_type] = None
    description: Optional[str] = None
    remarks: Optional[str] = None
    amount: Optional[float] = None
    due_date: Optional[_date_type] = None
    status: Optional[str] = None
    flow_type: Optional[str] = None


def cashflow_to_dict(c: CashflowItem) -> dict:
    return {
        "id": c.id,
        "date": str(c.date) if c.date else None,
        "description": c.description,
        "remarks": c.remarks,
        "amount": float(c.amount),
        "due_date": str(c.due_date) if c.due_date else None,
        "status": c.status,
        "flow_type": c.flow_type,
        "is_archived": c.is_archived,
        "created_by": c.created_by,
        "created_at": c.created_at.isoformat() if c.created_at else None,
    }


async def _get_company_cashflow(db: AsyncSession, cf_id: int, company_id: int) -> CashflowItem:
    result = await db.execute(
        select(CashflowItem).where(CashflowItem.id == cf_id, CashflowItem.company_id == company_id)
    )
    c = result.scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=404, detail="Cashflow item not found")
    return c


@router.get("/cashflow")
async def list_cashflow(
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_accounts_manager),
    _rights: User = Depends(require_module_access("accounts", "read")),
):
    q = select(CashflowItem).where(CashflowItem.company_id == company_id)
    if not include_archived:
        q = q.where(CashflowItem.is_archived == False)
    q = q.order_by(CashflowItem.due_date.asc())
    result = await db.execute(q)
    return [cashflow_to_dict(c) for c in result.scalars()]


@router.post("/cashflow")
async def create_cashflow(
    data: CashflowCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    c = CashflowItem(company_id=company_id, created_by=current_user.id, **data.model_dump())
    db.add(c)
    await db.flush()
    return cashflow_to_dict(c)


@router.put("/cashflow/{cf_id}")
async def update_cashflow(
    cf_id: int,
    data: CashflowUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    c = await _get_company_cashflow(db, cf_id, company_id)
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(c, k, v)
    db.add(c)
    return cashflow_to_dict(c)


@router.delete("/cashflow/{cf_id}/archive")
async def archive_cashflow(
    cf_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    c = await _get_company_cashflow(db, cf_id, company_id)
    c.is_archived = True
    db.add(c)
    return {"message": "Archived"}


@router.post("/cashflow/{cf_id}/restore")
async def restore_cashflow(
    cf_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    c = await _get_company_cashflow(db, cf_id, company_id)
    c.is_archived = False
    db.add(c)
    return {"message": "Restored"}


@router.delete("/cashflow/{cf_id}")
async def delete_cashflow(
    cf_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    c = await _get_company_cashflow(db, cf_id, company_id)
    await db.delete(c)
    return {"message": "Deleted"}


# ── Loans ─────────────────────────────────────────────────────────
LOAN_TYPES = ("Long Term", "Short Term")


class LoanCreate(BaseModel):
    loan_type: str
    details: Optional[str] = None
    in_date: _date_type
    loan_amount: float = 0


class LoanUpdate(BaseModel):
    loan_type: Optional[str] = None
    details: Optional[str] = None
    in_date: Optional[_date_type] = None
    loan_amount: Optional[float] = None


class LoanInstallmentCreate(BaseModel):
    returned_date: _date_type
    returned_amount: float


def loan_installment_to_dict(i: LoanInstallment) -> dict:
    return {
        "id": i.id,
        "returned_date": str(i.returned_date) if i.returned_date else None,
        "returned_amount": float(i.returned_amount),
    }


def loan_to_dict(l: LoanRecord) -> dict:
    installments = [loan_installment_to_dict(i) for i in sorted(l.installments, key=lambda x: x.returned_date)]
    total_returned = sum(i["returned_amount"] for i in installments)
    return {
        "id": l.id, "code": l.code, "loan_type": l.loan_type,
        "details": l.details, "in_date": str(l.in_date) if l.in_date else None,
        "loan_amount": float(l.loan_amount),
        "installments": installments, "total_returned": total_returned,
        "is_archived": l.is_archived,
        "created_by": l.created_by,
        "created_at": l.created_at.isoformat() if l.created_at else None,
    }


async def _next_loan_code(db: AsyncSession, company_id: int) -> str:
    result = await db.execute(
        select(func.count()).select_from(LoanRecord).where(LoanRecord.company_id == company_id)
    )
    n = (result.scalar() or 0) + 1
    return f"LN{n:03d}"


async def _get_loan_with_installments(db: AsyncSession, loan_id: int, company_id: int) -> Optional[LoanRecord]:
    result = await db.execute(
        select(LoanRecord)
        .options(selectinload(LoanRecord.installments))
        .where(LoanRecord.id == loan_id, LoanRecord.company_id == company_id)
    )
    return result.unique().scalar_one_or_none()


@router.get("/loans")
async def list_loans(
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_accounts_manager),
    _rights: User = Depends(require_module_access("accounts", "read")),
):
    q = select(LoanRecord).options(selectinload(LoanRecord.installments)).where(LoanRecord.company_id == company_id)
    if not include_archived:
        q = q.where(LoanRecord.is_archived == False)
    q = q.order_by(LoanRecord.in_date.desc())
    result = await db.execute(q)
    return [loan_to_dict(l) for l in result.scalars().unique()]


@router.post("/loans")
async def create_loan(
    data: LoanCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    if data.loan_type not in LOAN_TYPES:
        raise HTTPException(status_code=400, detail="loan_type must be 'Long Term' or 'Short Term'")
    code = await _next_loan_code(db, company_id)
    l = LoanRecord(company_id=company_id, code=code, created_by=current_user.id, **data.model_dump())
    db.add(l)
    await db.flush()
    l = await _get_loan_with_installments(db, l.id, company_id)
    return loan_to_dict(l)


@router.put("/loans/{loan_id}")
async def update_loan(
    loan_id: int,
    data: LoanUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    l = await _get_loan_with_installments(db, loan_id, company_id)
    if not l:
        raise HTTPException(status_code=404, detail="Loan not found")
    if data.loan_type is not None and data.loan_type not in LOAN_TYPES:
        raise HTTPException(status_code=400, detail="loan_type must be 'Long Term' or 'Short Term'")
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(l, k, v)
    db.add(l)
    return loan_to_dict(l)


@router.delete("/loans/{loan_id}/archive")
async def archive_loan(
    loan_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    result = await db.execute(
        select(LoanRecord).where(LoanRecord.id == loan_id, LoanRecord.company_id == company_id)
    )
    l = result.scalar_one_or_none()
    if not l:
        raise HTTPException(status_code=404, detail="Not found")
    l.is_archived = True
    db.add(l)
    return {"message": "Archived"}


@router.post("/loans/{loan_id}/restore")
async def restore_loan(
    loan_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    result = await db.execute(
        select(LoanRecord).where(LoanRecord.id == loan_id, LoanRecord.company_id == company_id)
    )
    l = result.scalar_one_or_none()
    if not l:
        raise HTTPException(status_code=404, detail="Not found")
    l.is_archived = False
    db.add(l)
    return {"message": "Restored"}


@router.delete("/loans/{loan_id}")
async def delete_loan(
    loan_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    result = await db.execute(
        select(LoanRecord).where(LoanRecord.id == loan_id, LoanRecord.company_id == company_id)
    )
    l = result.scalar_one_or_none()
    if not l:
        raise HTTPException(status_code=404, detail="Not found")
    await db.delete(l)
    return {"message": "Deleted"}


@router.post("/loans/{loan_id}/installments")
async def add_loan_installment(
    loan_id: int,
    data: LoanInstallmentCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    result = await db.execute(
        select(LoanRecord).where(LoanRecord.id == loan_id, LoanRecord.company_id == company_id)
    )
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Loan not found")
    inst = LoanInstallment(company_id=company_id, loan_id=loan_id, **data.model_dump())
    db.add(inst)
    await db.flush()
    l = await _get_loan_with_installments(db, loan_id, company_id)
    return loan_to_dict(l)


@router.delete("/loans/{loan_id}/installments/{inst_id}")
async def delete_loan_installment(
    loan_id: int,
    inst_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")
    result = await db.execute(
        select(LoanInstallment).where(
            LoanInstallment.id == inst_id,
            LoanInstallment.loan_id == loan_id,
            LoanInstallment.company_id == company_id,
        )
    )
    inst = result.scalar_one_or_none()
    if not inst:
        raise HTTPException(status_code=404, detail="Installment not found")
    await db.delete(inst)
    await db.flush()
    l = await _get_loan_with_installments(db, loan_id, company_id)
    return loan_to_dict(l)


# ── Revenue ───────────────────────────────────────────────────────
class RevenueCreate(BaseModel):
    rev_head: str
    name: str
    detail: Optional[str] = None
    doj: Optional[date] = None
    amt_committed: float = 0
    bid_amount: Optional[float] = None
    inst1: Optional[float] = None
    inst1_date: Optional[date] = None
    inst2: Optional[float] = None
    inst2_date: Optional[date] = None
    inst3: Optional[float] = None
    inst3_date: Optional[date] = None
    inst4: Optional[float] = None
    inst4_date: Optional[date] = None
    bid_inst1: Optional[float] = None
    bid_inst1_date: Optional[date] = None
    bid_inst2: Optional[float] = None
    bid_inst2_date: Optional[date] = None
    bid_inst3: Optional[float] = None
    bid_inst3_date: Optional[date] = None
    bid_inst4: Optional[float] = None
    bid_inst4_date: Optional[date] = None
    email: Optional[str] = None
    mobile: Optional[str] = None
    lead_owner_id: Optional[int] = None


def rev_to_dict(r: Revenue, lead_owner: Optional[User] = None) -> dict:
    total_recv = sum(float(x) for x in [r.inst1, r.inst2, r.inst3, r.inst4] if x is not None)
    bid_total_recv = sum(float(x) for x in [r.bid_inst1, r.bid_inst2, r.bid_inst3, r.bid_inst4] if x is not None)
    ytr = float(r.amt_committed) - total_recv
    bid_ytr = (float(r.bid_amount) - bid_total_recv) if r.bid_amount is not None else None
    revenue = total_recv + bid_total_recv
    return {
        "id": r.id, "code": r.code, "rev_head": r.rev_head, "name": r.name,
        "detail": r.detail, "doj": str(r.doj) if r.doj else None,
        "amt_committed": float(r.amt_committed),
        "bid_amount": float(r.bid_amount) if r.bid_amount is not None else None,
        "inst1": float(r.inst1) if r.inst1 is not None else None, "inst1_date": str(r.inst1_date) if r.inst1_date else None,
        "inst2": float(r.inst2) if r.inst2 is not None else None, "inst2_date": str(r.inst2_date) if r.inst2_date else None,
        "inst3": float(r.inst3) if r.inst3 is not None else None, "inst3_date": str(r.inst3_date) if r.inst3_date else None,
        "inst4": float(r.inst4) if r.inst4 is not None else None, "inst4_date": str(r.inst4_date) if r.inst4_date else None,
        "bid_inst1": float(r.bid_inst1) if r.bid_inst1 is not None else None, "bid_inst1_date": str(r.bid_inst1_date) if r.bid_inst1_date else None,
        "bid_inst2": float(r.bid_inst2) if r.bid_inst2 is not None else None, "bid_inst2_date": str(r.bid_inst2_date) if r.bid_inst2_date else None,
        "bid_inst3": float(r.bid_inst3) if r.bid_inst3 is not None else None, "bid_inst3_date": str(r.bid_inst3_date) if r.bid_inst3_date else None,
        "bid_inst4": float(r.bid_inst4) if r.bid_inst4 is not None else None, "bid_inst4_date": str(r.bid_inst4_date) if r.bid_inst4_date else None,
        "total_received": total_recv, "bid_total_received": bid_total_recv,
        "ytr": ytr, "bid_ytr": bid_ytr, "revenue": revenue,
        "last_recv_date": str(r.last_recv_date) if r.last_recv_date else None,
        "email": r.email, "mobile": r.mobile,
        "lead_owner_id": r.lead_owner_id,
        "lead_owner_name": lead_owner.full_name if lead_owner else None,
        "lead_owner_department": lead_owner.department if lead_owner else None,
        "is_archived": r.is_archived, "created_by": r.created_by,
        "created_at": r.created_at.isoformat() if r.created_at else None,
        "student_user_id": r.student_user_id,
    }


async def _next_revenue_code(db: AsyncSession, company_id: int, rev_head: str) -> str:
    rh = await db.execute(
        select(RevenueHead).where(RevenueHead.company_id == company_id, RevenueHead.name == rev_head)
    )
    head = rh.scalar_one_or_none()
    prefix = head.prefix if head else "".join(w[0] for w in rev_head.split()[:2]).upper()
    # `code` is unique per-company, and legacy rows (e.g. "IATT0166") share a rev_head
    # with newer "{prefix}-NNN" rows without following the numbering — counting rows
    # drifts from the actual highest used suffix and produces collisions. Derive the
    # next number from the max existing suffix for this prefix within this company.
    existing = await db.execute(
        select(Revenue.code).where(Revenue.company_id == company_id, Revenue.code.like(f"{prefix}-%"))
    )
    max_n = 0
    for (code,) in existing.all():
        suffix = code[len(prefix) + 1:]
        if suffix.isdigit():
            max_n = max(max_n, int(suffix))
    return f"{prefix}-{max_n + 1:03d}"


async def _get_company_revenue(db: AsyncSession, rev_id: int, company_id: int) -> Revenue:
    result = await db.execute(
        select(Revenue).where(Revenue.id == rev_id, Revenue.company_id == company_id)
    )
    r = result.scalar_one_or_none()
    if not r:
        raise HTTPException(status_code=404, detail="Revenue record not found")
    return r


_STUDENT_HEADS = {
    "Training", "Internship Development", "College Internship",
    "Interview Support", "Job Support", "Placement Support", "Software Testing",
}


@router.get("/revenue")
async def list_revenue(
    from_doj: Optional[date] = None,
    to_doj: Optional[date] = None,
    rev_head: Optional[str] = None,
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_accounts_manager),
    _rights: User = Depends(require_module_access("accounts", "read")),
):
    LeadOwner = aliased(User, name="lead_owner")
    q = (
        select(Revenue, LeadOwner)
        .outerjoin(
            LeadOwner,
            and_(Revenue.lead_owner_id == LeadOwner.id, LeadOwner.company_id == company_id),
        )
        .where(Revenue.company_id == company_id)
    )
    if not include_archived:
        q = q.where(Revenue.is_archived == False)
    if from_doj:
        q = q.where(Revenue.doj >= from_doj)
    if to_doj:
        q = q.where(Revenue.doj <= to_doj)
    if rev_head:
        q = q.where(Revenue.rev_head.ilike(f"%{rev_head}%"))
    q = q.order_by(Revenue.doj.desc())
    result = await db.execute(q)
    return [rev_to_dict(r, u) for r, u in result.all()]


@router.post("/revenue")
async def create_revenue(
    data: RevenueCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts", "manager"):
        raise HTTPException(status_code=403, detail="Access denied")
    r = None
    for attempt in range(5):
        code = await _next_revenue_code(db, company_id, data.rev_head)
        r = Revenue(company_id=company_id, code=code, created_by=current_user.id, **data.model_dump())
        db.add(r)
        try:
            async with db.begin_nested():
                await db.flush()
            break
        except IntegrityError as exc:
            if "uq_revenue_company_code" not in str(getattr(exc, "orig", exc)) or attempt == 4:
                raise
    lead_user = None
    if data.lead_owner_id:
        lu = await db.execute(
            select(User).where(User.id == data.lead_owner_id, User.company_id == company_id)
        )
        lead_user = lu.scalar_one_or_none()

    if data.rev_head in _STUDENT_HEADS:
        fire_student(company_id, {
            "id": r.id,
            "name": r.name,
            "email": r.email,
            "phone": r.mobile,
            "category": r.rev_head,
            "detail": r.detail,
            "fee_total": float(r.amt_committed) if r.amt_committed else None,
            "fee_paid": float(r.total_received) if r.total_received is not None else 0.0,
            "lead_owner": lead_user.full_name if lead_user else None,
            "payments": [
                {"amount": float(getattr(r, f"inst{i}")), "date": str(getattr(r, f"inst{i}_date") or "")}
                for i in range(1, 5) if getattr(r, f"inst{i}") is not None
            ],
        })

    return rev_to_dict(r, lead_user)


@router.put("/revenue/{rev_id}")
async def update_revenue(
    rev_id: int,
    data: RevenueCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts", "manager"):
        raise HTTPException(status_code=403, detail="Access denied")
    r = await _get_company_revenue(db, rev_id, company_id)
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(r, k, v)
    db.add(r)
    await db.flush()
    lead_user = None
    if r.lead_owner_id:
        lu = await db.execute(
            select(User).where(User.id == r.lead_owner_id, User.company_id == company_id)
        )
        lead_user = lu.scalar_one_or_none()

    if r.rev_head in _STUDENT_HEADS:
        fire_student(company_id, {
            "id": r.id,
            "name": r.name,
            "email": r.email,
            "phone": r.mobile,
            "category": r.rev_head,
            "detail": r.detail,
            "fee_total": float(r.amt_committed) if r.amt_committed else None,
            "fee_paid": float(r.total_received) if r.total_received is not None else 0.0,
            "lead_owner": lead_user.full_name if lead_user else None,
            "payments": [
                {"amount": float(getattr(r, f"inst{i}")), "date": str(getattr(r, f"inst{i}_date") or "")}
                for i in range(1, 5) if getattr(r, f"inst{i}") is not None
            ],
        })

    return rev_to_dict(r, lead_user)


@router.delete("/revenue/{rev_id}/archive")
async def archive_revenue(
    rev_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts", "manager"):
        raise HTTPException(status_code=403, detail="Access denied")
    r = await _get_company_revenue(db, rev_id, company_id)
    r.is_archived = True
    db.add(r)
    return {"message": "Archived"}


@router.post("/revenue/{rev_id}/restore")
async def restore_revenue(
    rev_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts", "manager"):
        raise HTTPException(status_code=403, detail="Access denied")
    r = await _get_company_revenue(db, rev_id, company_id)
    r.is_archived = False
    db.add(r)
    return {"message": "Restored"}


@router.delete("/revenue/{rev_id}")
async def delete_revenue(
    rev_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    r = await _get_company_revenue(db, rev_id, company_id)
    await db.delete(r)
    return {"message": "Deleted"}


class ProvisionStudentRequest(BaseModel):
    send_email: bool = True


@router.post("/revenue/{rev_id}/provision-student")
async def provision_student_login(
    rev_id: int,
    body: ProvisionStudentRequest = ProvisionStudentRequest(),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    """Create an intranet login for a student revenue entry.
    send_email=true  → email credentials to the student.
    send_email=false → return credentials in response for manual sharing.
    """
    if current_user.role not in ("admin", "hr", "manager"):
        raise HTTPException(status_code=403, detail="Access denied")

    result = await db.execute(
        select(Revenue).where(
            Revenue.id == rev_id, Revenue.company_id == company_id, Revenue.is_archived == False
        )
    )
    rev = result.scalar_one_or_none()
    if not rev:
        raise HTTPException(status_code=404, detail="Revenue entry not found")
    if rev.rev_head not in _STUDENT_HEADS:
        raise HTTPException(status_code=400, detail="Not a student category entry")
    if not rev.email:
        raise HTTPException(status_code=400, detail="Student email is required before provisioning")
    if rev.student_user_id:
        raise HTTPException(status_code=400, detail="Student login already provisioned")

    # If a student user with this email already exists (within this company),
    # just link it.
    existing = await db.execute(
        select(User).where(
            User.username == rev.email, User.company_id == company_id, User.is_active == True
        )
    )
    existing_user = existing.scalar_one_or_none()
    if existing_user:
        rev.student_user_id = existing_user.id
        db.add(rev)
        await db.commit()
        return {"message": "Linked to existing account", "username": existing_user.username}

    temp_password = "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(12))
    course = rev.detail or rev.rev_head

    new_user = User(
        company_id=company_id,
        emp_id=rev.code,
        username=rev.email,
        password_hash=hash_password(temp_password),
        full_name=rev.name,
        role="student",
        department=rev.rev_head,
        doj=rev.doj or date.today(),
        email=rev.email,
        phone=rev.mobile,
        is_active=True,
    )
    db.add(new_user)
    await db.flush()

    rev.student_user_id = new_user.id
    db.add(rev)
    await db.commit()

    # Fire webhook so SkillMap is aware (non-blocking)
    fire_student(company_id, {
        "id": rev.id,
        "name": rev.name,
        "email": rev.email,
        "phone": rev.mobile,
        "category": rev.rev_head,
        "detail": rev.detail,
        "fee_total": float(rev.amt_committed) if rev.amt_committed else None,
        "fee_paid": float(rev.total_received) if rev.total_received is not None else 0.0,
    })

    if body.send_email:
        import asyncio
        asyncio.create_task(send_student_credentials(
            to_email=rev.email,
            student_name=rev.name,
            username=rev.email,
            password=temp_password,
            course=course,
        ))
        return {"message": "Student login provisioned and credentials emailed", "username": rev.email}

    # Manual mode — return credentials in response for staff to share directly
    return {
        "message": "Student login provisioned",
        "username": rev.email,
        "password": temp_password,
        "portal_url": "https://intranet.iattechnologies.com",
    }


@router.post("/revenue/{rev_id}/receipt/{inst_no}")
async def get_or_create_receipt(
    rev_id: int,
    inst_no: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts", "manager"):
        raise HTTPException(status_code=403, detail="Access denied")
    if inst_no not in (1, 2, 3, 4):
        raise HTTPException(status_code=400, detail="inst_no must be 1-4")

    existing = await db.execute(
        select(Receipt).where(
            Receipt.revenue_id == rev_id, Receipt.inst_no == inst_no, Receipt.company_id == company_id
        )
    )
    rec = existing.scalar_one_or_none()
    if rec:
        return {"receipt_no": rec.receipt_no}

    rev_res = await db.execute(
        select(Revenue).where(Revenue.id == rev_id, Revenue.company_id == company_id)
    )
    rev = rev_res.scalar_one_or_none()
    if not rev:
        raise HTTPException(status_code=404, detail="Revenue record not found")

    inst_amount = getattr(rev, f"inst{inst_no}", None)
    if not inst_amount:
        raise HTTPException(status_code=400, detail="Instalment has no amount")

    inst_date = getattr(rev, f"inst{inst_no}_date", None)

    year = datetime.now().year
    yy = f"{year % 100:02d}"
    count_res = await db.execute(
        select(func.count()).select_from(Receipt).where(
            Receipt.company_id == company_id, Receipt.receipt_no.like(f"{yy}%")
        )
    )
    n = (count_res.scalar() or 0) + 1
    receipt_no = f"{yy}{n:05d}"

    receipt = Receipt(
        company_id=company_id,
        receipt_no=receipt_no,
        revenue_id=rev_id,
        inst_no=inst_no,
        amount=float(inst_amount),
        receipt_date=inst_date,
        created_by=current_user.id,
    )
    db.add(receipt)
    await db.flush()
    return {"receipt_no": receipt_no}


class BulkImportRequest(BaseModel):
    expenses: list = []
    revenues: list = []


@router.post("/import")
async def bulk_import(
    data: BulkImportRequest,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("accounts", "write")),
):
    if current_user.role not in ("admin", "accounts"):
        raise HTTPException(status_code=403, detail="Access denied")

    imported_exp = 0
    imported_rev = 0
    skipped = 0

    for exp in data.expenses:
        existing = await db.execute(
            select(Expense).where(Expense.code == exp.get("code"), Expense.company_id == company_id)
        )
        if existing.scalar_one_or_none():
            skipped += 1
            continue
        e = Expense(
            company_id=company_id,
            code=exp["code"],
            exp_head=exp["exp_head"],
            details=exp.get("details"),
            exp_date=date.fromisoformat(exp["exp_date"]),
            amount=float(exp.get("amount") or 0),
            created_by=current_user.id,
        )
        db.add(e)
        imported_exp += 1

    for rev in data.revenues:
        existing = await db.execute(
            select(Revenue).where(Revenue.code == rev.get("code"), Revenue.company_id == company_id)
        )
        if existing.scalar_one_or_none():
            skipped += 1
            continue

        def _parse_date(v):
            if not v:
                return None
            if isinstance(v, date):
                return v
            try:
                return date.fromisoformat(str(v)[:10])
            except Exception:
                return None

        r = Revenue(
            company_id=company_id,
            code=rev["code"],
            rev_head=rev["rev_head"],
            name=rev["name"],
            detail=rev.get("detail"),
            doj=_parse_date(rev.get("doj")),
            amt_committed=float(rev.get("amt_committed") or 0),
            bid_amount=float(rev["bid_amount"]) if rev.get("bid_amount") else None,
            inst1=float(rev["inst1"]) if rev.get("inst1") else None,
            inst1_date=_parse_date(rev.get("inst1_date")),
            inst2=float(rev["inst2"]) if rev.get("inst2") else None,
            inst2_date=_parse_date(rev.get("inst2_date")),
            inst3=float(rev["inst3"]) if rev.get("inst3") else None,
            inst3_date=_parse_date(rev.get("inst3_date")),
            inst4=float(rev["inst4"]) if rev.get("inst4") else None,
            inst4_date=_parse_date(rev.get("inst4_date")),
            created_by=current_user.id,
        )
        db.add(r)
        imported_rev += 1

    return {
        "imported_expenses": imported_exp,
        "imported_revenues": imported_rev,
        "skipped": skipped,
    }


@router.get("/summary")
async def summary(
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_accounts_manager),
    _rights: User = Depends(require_module_access("accounts", "read")),
):
    base_exp = select(Expense).where(Expense.company_id == company_id, Expense.is_archived == False)
    rev_q = select(Revenue).where(Revenue.company_id == company_id, Revenue.is_archived == False)
    if from_date:
        base_exp = base_exp.where(Expense.exp_date >= from_date)
        rev_q = rev_q.where(Revenue.doj >= from_date)
    if to_date:
        base_exp = base_exp.where(Expense.exp_date <= to_date)
        rev_q = rev_q.where(Revenue.doj <= to_date)

    exp_rows = (await db.execute(base_exp)).scalars().all()
    rev_rows = (await db.execute(rev_q)).scalars().all()
    total_rev = sum(
        sum(float(x) for x in [r.inst1, r.inst2, r.inst3, r.inst4,
                                r.bid_inst1, r.bid_inst2, r.bid_inst3, r.bid_inst4] if x is not None)
        for r in rev_rows
    )

    total_exp = sum(float(e.amount) for e in exp_rows)
    exp_with_gst = sum(float(e.amount_with_gst or e.amount) for e in exp_rows if e.gst_applicable)
    exp_without_gst = sum(float(e.amount_without_gst or e.amount) for e in exp_rows if not e.gst_applicable)
    # Also provide breakdown of gst-inclusive vs non-gst total
    gst_count = sum(1 for e in exp_rows if e.gst_applicable)
    non_gst_count = len(exp_rows) - gst_count

    return {
        "total_revenue": total_rev,
        "total_expense": total_exp,
        "net": total_rev - total_exp,
        "expense_with_gst": exp_with_gst,
        "expense_without_gst": exp_without_gst,
        "gst_count": gst_count,
        "non_gst_count": non_gst_count,
    }
