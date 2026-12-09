from fastapi import APIRouter, Depends, Query, HTTPException
from typing import Optional
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from sqlalchemy.orm import aliased

from app.core.database import get_db
from app.core.api_key_auth import require_scope
from app.models import Revenue, User

router = APIRouter()

# Revenue heads that represent training students and interns
STUDENT_HEADS = {
    "Training",
    "Internship Development",
    "College Internship",
    "Interview Support",
    "Job Support",
    "Placement Support",
    "Software Testing",
}


def _student_dict(r: Revenue, lead_owner: Optional[User] = None) -> dict:
    return {
        "id": r.id,
        "code": r.code,
        "category": r.rev_head,
        "name": r.name,
        "detail": r.detail,
        "email": r.email,
        "mobile": r.mobile,
        "doj": str(r.doj) if r.doj else None,
        "amt_committed": float(r.amt_committed) if r.amt_committed is not None else 0.0,
        "fee_total": float(r.amt_committed) if r.amt_committed is not None else 0.0,
        "bid_amount": float(r.bid_amount) if r.bid_amount is not None else None,
        "inst1": float(r.inst1) if r.inst1 is not None else None,
        "inst1_date": str(r.inst1_date) if r.inst1_date else None,
        "inst2": float(r.inst2) if r.inst2 is not None else None,
        "inst2_date": str(r.inst2_date) if r.inst2_date else None,
        "inst3": float(r.inst3) if r.inst3 is not None else None,
        "inst3_date": str(r.inst3_date) if r.inst3_date else None,
        "inst4": float(r.inst4) if r.inst4 is not None else None,
        "inst4_date": str(r.inst4_date) if r.inst4_date else None,
        "total_received": float(r.total_received) if r.total_received is not None else 0.0,
        "last_recv_date": str(r.last_recv_date) if r.last_recv_date else None,
        "ytr": float(r.ytr) if r.ytr is not None else 0.0,
        "lead_owner": lead_owner.full_name if lead_owner else None,
        "lead_owner_id": r.lead_owner_id,
        "created_at": r.created_at.isoformat() if r.created_at else None,
    }


@router.get("/students", summary="Training students and interns with full data")
async def list_students(
    category: Optional[str] = Query(
        None,
        description="Filter by category: Training | Internship Development | College Internship | Interview Support | Job Support | Placement Support",
    ),
    search: Optional[str] = Query(None, description="Filter by student name"),
    db: AsyncSession = Depends(get_db),
    key=Depends(require_scope("students:read")),
):
    if category and category not in STUDENT_HEADS:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown category '{category}'. Valid: {sorted(STUDENT_HEADS)}",
        )

    # Scoped to the calling API key's own tenant — see staff.py for why the
    # key (not any caller-supplied value) is the source of truth here.
    heads = {category} if category else STUDENT_HEADS
    LeadOwner = aliased(User, name="lead_owner")
    q = (
        select(Revenue, LeadOwner)
        .outerjoin(LeadOwner, Revenue.lead_owner_id == LeadOwner.id)
        .where(
            Revenue.company_id == key.company_id,
            Revenue.rev_head.in_(heads),
            Revenue.is_archived == False,
        )
    )
    if search:
        q = q.where(Revenue.name.ilike(f"%{search}%"))
    q = q.order_by(Revenue.doj.desc().nullsfirst(), Revenue.name)
    result = await db.execute(q)
    return [_student_dict(r, lo) for r, lo in result.all()]


@router.get("/students/{student_id}", summary="Single student/intern record by ID")
async def get_student(
    student_id: int,
    db: AsyncSession = Depends(get_db),
    key=Depends(require_scope("students:read")),
):
    LeadOwner = aliased(User, name="lead_owner")
    result = await db.execute(
        select(Revenue, LeadOwner)
        .outerjoin(LeadOwner, Revenue.lead_owner_id == LeadOwner.id)
        .where(
            Revenue.id == student_id,
            Revenue.company_id == key.company_id,
            Revenue.rev_head.in_(STUDENT_HEADS),
            Revenue.is_archived == False,
        )
    )
    row = result.one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Student not found")
    r, lo = row
    return _student_dict(r, lo)


@router.get("/students/categories", summary="List available student/intern categories")
async def list_categories(_=Depends(require_scope("students:read"))):
    return {"categories": sorted(STUDENT_HEADS)}
