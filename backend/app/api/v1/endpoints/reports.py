from datetime import date, timedelta
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, extract, and_, case, literal, cast, Date
from sqlalchemy.orm import aliased

from app.core.database import get_db
from app.core.security import (
    require_admin_hr_manager, require_admin_director, get_current_user,
    require_module_access, get_current_company_id,
)
from app.models import User, Attendance, LeaveRequest, Revenue

router = APIRouter()


@router.get("/headcount")
async def headcount(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _ = Depends(require_admin_hr_manager),
    _rights = Depends(require_module_access("reports", "read")),
):
    result = await db.execute(
        select(User.department, func.count(User.id).label("count"))
        .where(User.company_id == company_id, User.is_active == True)
        .group_by(User.department)
        .order_by(User.department)
    )
    return [{"department": r.department, "count": r.count} for r in result]


@router.get("/attendance-summary")
async def attendance_summary(
    month: int,
    year: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _ = Depends(require_admin_hr_manager),
    _rights = Depends(require_module_access("reports", "read")),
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


@router.get("/leave-utilisation")
async def leave_utilisation(
    year: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _ = Depends(require_admin_hr_manager),
    _rights = Depends(require_module_access("reports", "read")),
):
    result = await db.execute(
        select(
            LeaveRequest.leave_type,
            func.count(LeaveRequest.id).label("requests"),
            func.sum(LeaveRequest.days).label("total_days"),
        )
        .where(
            and_(
                LeaveRequest.company_id == company_id,
                LeaveRequest.status == "approved",
                extract("year", LeaveRequest.from_date) == year,
            )
        )
        .group_by(LeaveRequest.leave_type)
    )
    return [
        {"leave_type": r.leave_type, "requests": r.requests,
         "total_days": float(r.total_days or 0)}
        for r in result
    ]


MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
               'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

# Computed expressions matching rev_to_dict logic in accounts.py
def _recv_expr():
    """Sum of instalments actually received (inst1..4), ignoring NULLs."""
    return (
        func.coalesce(Revenue.inst1, 0)
        + func.coalesce(Revenue.inst2, 0)
        + func.coalesce(Revenue.inst3, 0)
        + func.coalesce(Revenue.inst4, 0)
    )

def _ytr_expr():
    """Yet to receive = committed - received."""
    return Revenue.amt_committed - _recv_expr()

def _tcor_expr():
    """To confirm on receipt = bid_amount - received (only when bid_amount set)."""
    return case(
        (Revenue.bid_amount.is_not(None), Revenue.bid_amount - _recv_expr()),
        else_=literal(0),
    )

def _date_expr():
    """Effective date: doj if set, else fall back to created_at date."""
    return func.coalesce(Revenue.doj, cast(Revenue.created_at, Date))


@router.get("/overall-performance")
async def overall_performance(
    year: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _ = Depends(require_admin_director),
    _rights = Depends(require_module_access("reports", "read")),
):
    date_col = _date_expr()
    agg_result = await db.execute(
        select(
            extract("month", date_col).label("month_num"),
            func.sum(Revenue.amt_committed).label("committed"),
            func.sum(Revenue.bid_amount).label("bid"),
            func.sum(_recv_expr()).label("received"),
            func.sum(_ytr_expr()).label("ytr"),
            func.sum(_tcor_expr()).label("tcor"),
        )
        .where(and_(
            Revenue.company_id == company_id,
            Revenue.is_archived == False,
            extract("year", date_col) == year,
        ))
        .group_by(extract("month", date_col))
    )
    agg_map = {int(r.month_num): r for r in agg_result.all()}

    totals = {"committed": 0.0, "bid": 0.0, "received": 0.0, "ytr": 0.0, "tcor": 0.0}
    data = []
    for month_num in range(1, 13):
        r = agg_map.get(month_num)
        row = {
            "month": MONTH_NAMES[month_num - 1],
            "committed": float(r.committed or 0) if r else 0.0,
            "bid": float(r.bid or 0) if r else 0.0,
            "received": float(r.received or 0) if r else 0.0,
            "ytr": float(r.ytr or 0) if r else 0.0,
            "tcor": float(r.tcor or 0) if r else 0.0,
        }
        data.append(row)
        for k in totals:
            totals[k] += row[k]
    return {"rows": data, "total": totals}


@router.get("/revenue-from-leads")
async def revenue_from_leads(
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    name: Optional[str] = None,
    lead_owner: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("reports", "read")),
):
    LeadOwner = aliased(User, name="lead_owner")
    q = (
        select(Revenue, LeadOwner)
        .outerjoin(LeadOwner, and_(
            Revenue.lead_owner_id == LeadOwner.id,
            LeadOwner.company_id == company_id,
        ))
        .where(Revenue.company_id == company_id, Revenue.is_archived == False)
    )

    role = current_user.role.lower()
    if role in ("admin", "director"):
        pass  # sees all records
    elif role in ("manager", "dm"):
        q = q.where(LeadOwner.department == current_user.department)
    else:
        q = q.where(Revenue.lead_owner_id == current_user.id)

    if from_date:
        q = q.where(Revenue.doj >= from_date)
    if to_date:
        q = q.where(Revenue.doj <= to_date)
    if name:
        q = q.where(Revenue.name.ilike(f"%{name}%"))
    if lead_owner:
        q = q.where(LeadOwner.full_name.ilike(f"%{lead_owner}%"))

    q = q.order_by(Revenue.doj.desc())
    result = await db.execute(q)

    rows = []
    for rev, owner in result.all():
        total_recv = sum(
            float(x) for x in [rev.inst1, rev.inst2, rev.inst3, rev.inst4] if x is not None
        )
        rows.append({
            "id": rev.id,
            "code": rev.code,
            "rev_head": rev.rev_head,
            "name": rev.name,
            "doj": str(rev.doj) if rev.doj else None,
            "amt_committed": float(rev.amt_committed),
            "total_received": total_recv,
            "ytr": float(rev.amt_committed) - total_recv,
            "lead_owner_id": rev.lead_owner_id,
            "lead_owner_name": owner.full_name if owner else None,
            "lead_owner_department": owner.department if owner else None,
        })
    return rows


@router.get("/sales-comparison")
async def sales_comparison(
    period: str,
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
    _rights: User = Depends(require_module_access("reports", "read")),
):
    role = current_user.role.lower()
    dept = (current_user.department or "").lower()
    is_admin = role == "admin"
    is_sales_manager = role in ("manager", "dm") and "sales" in dept
    if not (is_admin or is_sales_manager):
        raise HTTPException(status_code=403, detail="Access denied")

    today = date.today()
    if period == "day":
        fd, td = today, today
    elif period == "week":
        fd = today - timedelta(days=today.weekday())
        td = today
    elif period == "month":
        fd = today.replace(day=1)
        td = today
    elif period == "custom":
        if not from_date or not to_date:
            raise HTTPException(status_code=400, detail="from_date and to_date required for custom period")
        fd, td = from_date, to_date
    else:
        raise HTTPException(status_code=400, detail="Invalid period")

    date_col = _date_expr()
    LeadOwner = aliased(User, name="lo")

    result = await db.execute(
        select(
            Revenue.rev_head,
            LeadOwner.id.label("owner_id"),
            LeadOwner.full_name.label("owner_name"),
            func.count(Revenue.id).label("count"),
            func.sum(_recv_expr()).label("received"),
        )
        .outerjoin(LeadOwner, and_(
            Revenue.lead_owner_id == LeadOwner.id,
            LeadOwner.company_id == company_id,
        ))
        .where(and_(
            Revenue.company_id == company_id,
            Revenue.is_archived == False,
            date_col >= fd,
            date_col <= td,
        ))
        .group_by(Revenue.rev_head, LeadOwner.id, LeadOwner.full_name)
        .order_by(Revenue.rev_head, LeadOwner.full_name)
    )
    rows = result.all()

    staff_map: dict[int, str] = {}
    cat_data: dict[str, dict[int, dict]] = {}

    for row in rows:
        oid = row.owner_id or 0
        oname = row.owner_name or "Unassigned"
        staff_map[oid] = oname
        if row.rev_head not in cat_data:
            cat_data[row.rev_head] = {}
        cat_data[row.rev_head][oid] = {
            "count": int(row.count),
            "received": float(row.received or 0),
        }

    staff_list = sorted(
        [{"id": k, "name": v} for k, v in staff_map.items()],
        key=lambda x: x["name"],
    )
    staff_ids = [s["id"] for s in staff_list]

    pivot_rows = []
    total_counts: dict[int, int] = {sid: 0 for sid in staff_ids}
    total_amounts: dict[int, float] = {sid: 0.0 for sid in staff_ids}

    for cat in sorted(cat_data.keys()):
        cell = cat_data[cat]
        row_count_total = 0
        row_amount_total = 0.0
        counts: dict[str, int] = {}
        amounts: dict[str, float] = {}
        for sid in staff_ids:
            c = cell.get(sid, {}).get("count", 0)
            a = cell.get(sid, {}).get("received", 0.0)
            counts[str(sid)] = c
            amounts[str(sid)] = a
            total_counts[sid] += c
            total_amounts[sid] += a
            row_count_total += c
            row_amount_total += a
        pivot_rows.append({
            "rev_head": cat,
            "counts": counts,
            "amounts": amounts,
            "row_count_total": row_count_total,
            "row_amount_total": row_amount_total,
        })

    return {
        "period_from": str(fd),
        "period_to": str(td),
        "staff": staff_list,
        "rows": pivot_rows,
        "totals": {
            "counts": {str(k): v for k, v in total_counts.items()},
            "amounts": {str(k): v for k, v in total_amounts.items()},
            "count_grand": sum(total_counts.values()),
            "amount_grand": sum(total_amounts.values()),
        },
    }


@router.get("/category-performance")
async def category_performance(
    year: int,
    month: int = 0,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _ = Depends(require_admin_director),
    _rights = Depends(require_module_access("reports", "read")),
):
    date_col = _date_expr()
    conditions = [
        Revenue.company_id == company_id,
        Revenue.is_archived == False,
        extract("year", date_col) == year,
    ]
    if month > 0:
        conditions.append(extract("month", date_col) == month)

    # All distinct categories (non-archived), always shown
    all_cats_result = await db.execute(
        select(Revenue.rev_head)
        .where(Revenue.company_id == company_id, Revenue.is_archived == False)
        .distinct()
        .order_by(Revenue.rev_head)
    )
    all_categories = [r.rev_head for r in all_cats_result]

    # Aggregated data for the selected period
    agg_result = await db.execute(
        select(
            Revenue.rev_head,
            func.count(Revenue.id).label("count"),
            func.sum(Revenue.amt_committed).label("committed"),
            func.sum(Revenue.bid_amount).label("bid"),
            func.sum(_recv_expr()).label("received"),
            func.sum(_ytr_expr()).label("ytr"),
            func.sum(_tcor_expr()).label("tcor"),
        )
        .where(and_(*conditions))
        .group_by(Revenue.rev_head)
    )
    agg_map = {r.rev_head: r for r in agg_result.all()}

    totals = {"count": 0, "committed": 0.0, "bid": 0.0, "received": 0.0, "ytr": 0.0, "tcor": 0.0}
    data = []
    for cat in all_categories:
        r = agg_map.get(cat)
        row = {
            "rev_head": cat,
            "count": r.count if r else 0,
            "committed": float(r.committed or 0) if r else 0.0,
            "bid": float(r.bid or 0) if r else 0.0,
            "received": float(r.received or 0) if r else 0.0,
            "ytr": float(r.ytr or 0) if r else 0.0,
            "tcor": float(r.tcor or 0) if r else 0.0,
        }
        data.append(row)
        totals["count"] += row["count"]
        for k in ["committed", "bid", "received", "ytr", "tcor"]:
            totals[k] += row[k]
    return {"rows": data, "total": totals}
