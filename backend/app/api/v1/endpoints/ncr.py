# ncr.py — Non-Conformance Reports (ISO 9001 suite)
#
# Ported 1:1 from intranet_iattechnologies_com, made tenant-aware: every
# query/insert is scoped to the current user's company_id (see
# app.core.security.get_current_company_id), and NCR-number auto-numbering
# is scoped to the current company only (NCR.ncr_number is now unique per
# (company_id, ncr_number) — see models/__init__.py).
from typing import Optional
from datetime import date as dt_date
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload
from pydantic import BaseModel

from app.core.database import get_db
from app.core.security import require_module_access, get_current_company_id
from app.models import User
from app.models import NCR

router = APIRouter()


def _serialize(n: NCR, raiser: Optional[User] = None, responsible: Optional[User] = None) -> dict:
    return {
        "id": n.id,
        "ncr_number": n.ncr_number,
        "raised_date": str(n.raised_date) if n.raised_date else None,
        "raised_by": n.raised_by,
        "raiser_name": n.raiser.full_name if n.raiser else None,
        "responsible_person_id": n.responsible_person_id,
        "responsible_person_name": n.responsible_person.full_name if n.responsible_person else None,
        "problem_description": n.problem_description,
        "rca_description": n.rca_description,
        "remedy_description": n.remedy_description,
        "corrective_action": n.corrective_action,
        "preventive_action": n.preventive_action,
        "verification_notes": n.verification_notes,
        "stage": n.stage,
        "is_closed": n.is_closed,
        "created_at": n.created_at.isoformat() if n.created_at else None,
        "updated_at": n.updated_at.isoformat() if n.updated_at else None,
    }


async def _get_ncr_or_404(ncr_id: int, company_id: int, db: AsyncSession) -> NCR:
    result = await db.execute(
        select(NCR)
        .options(selectinload(NCR.raiser), selectinload(NCR.responsible_person))
        .where(NCR.id == ncr_id, NCR.company_id == company_id)
    )
    n = result.scalar_one_or_none()
    if not n:
        raise HTTPException(status_code=404, detail="NCR not found")
    return n


# ── List / Get ────────────────────────────────────────────────────

@router.get("/")
async def list_ncrs(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_module_access("iso9001", "read")),
):
    result = await db.execute(
        select(NCR)
        .options(selectinload(NCR.raiser), selectinload(NCR.responsible_person))
        .where(NCR.company_id == company_id)
        .order_by(NCR.id.desc())
    )
    return [_serialize(n) for n in result.scalars()]


@router.get("/{ncr_id}")
async def get_ncr(
    ncr_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_module_access("iso9001", "read")),
):
    n = await _get_ncr_or_404(ncr_id, company_id, db)
    return _serialize(n)


# ── Step 1: Raise NCR (any staff) ────────────────────────────────

class NCRCreate(BaseModel):
    responsible_person_id: Optional[int] = None
    problem_description: str


@router.post("/")
async def raise_ncr(
    data: NCRCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("iso9001", "write")),
):
    count_result = await db.execute(
        select(func.count()).select_from(NCR).where(NCR.company_id == company_id)
    )
    n_count = (count_result.scalar() or 0) + 1
    ncr_number = f"NCR-{n_count:04d}"

    n = NCR(
        company_id=company_id,
        ncr_number=ncr_number,
        raised_date=dt_date.today(),
        raised_by=current_user.id,
        responsible_person_id=data.responsible_person_id,
        problem_description=data.problem_description,
        stage=1,
    )
    db.add(n)
    await db.flush()
    return {"id": n.id, "ncr_number": n.ncr_number, "stage": n.stage}


# ── Step 2: RCA (manager / admin) ────────────────────────────────

class NCRRCAUpdate(BaseModel):
    rca_description: str


@router.put("/{ncr_id}/rca")
async def update_rca(
    ncr_id: int,
    data: NCRRCAUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("iso9001", "write")),
):
    if current_user.role not in ("admin", "manager"):
        raise HTTPException(status_code=403, detail="Only Manager or Admin can update RCA")
    n = await _get_ncr_or_404(ncr_id, company_id, db)
    n.rca_description = data.rca_description
    if n.stage < 2:
        n.stage = 2
    db.add(n)
    return _serialize(n)


# ── Step 3: Remedy (manager / admin) ─────────────────────────────

class NCRRemedyUpdate(BaseModel):
    remedy_description: str


@router.put("/{ncr_id}/remedy")
async def update_remedy(
    ncr_id: int,
    data: NCRRemedyUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("iso9001", "write")),
):
    if current_user.role not in ("admin", "manager"):
        raise HTTPException(status_code=403, detail="Only Manager or Admin can update Remedy")
    n = await _get_ncr_or_404(ncr_id, company_id, db)
    if not n.rca_description:
        raise HTTPException(status_code=400, detail="Complete RCA (Step 2) before Remedy")
    n.remedy_description = data.remedy_description
    if n.stage < 3:
        n.stage = 3
    db.add(n)
    return _serialize(n)


# ── Step 4: CAPA (manager / admin) ───────────────────────────────

class NCRCAPAUpdate(BaseModel):
    corrective_action: Optional[str] = None
    preventive_action: Optional[str] = None


@router.put("/{ncr_id}/capa")
async def update_capa(
    ncr_id: int,
    data: NCRCAPAUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("iso9001", "write")),
):
    if current_user.role not in ("admin", "manager"):
        raise HTTPException(status_code=403, detail="Only Manager or Admin can update CAPA")
    n = await _get_ncr_or_404(ncr_id, company_id, db)
    if not n.remedy_description:
        raise HTTPException(status_code=400, detail="Complete Remedy (Step 3) before CAPA")
    if data.corrective_action is not None:
        n.corrective_action = data.corrective_action
    if data.preventive_action is not None:
        n.preventive_action = data.preventive_action
    if n.stage < 4:
        n.stage = 4
    db.add(n)
    return _serialize(n)


# ── Step 5: Verification & Close (admin only) ─────────────────────

class NCRVerifyUpdate(BaseModel):
    verification_notes: str
    close: bool = False


@router.put("/{ncr_id}/verify")
async def verify_and_close(
    ncr_id: int,
    data: NCRVerifyUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("iso9001", "write")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Only Admin can verify/close NCR")
    n = await _get_ncr_or_404(ncr_id, company_id, db)
    if not n.corrective_action:
        raise HTTPException(status_code=400, detail="Complete CAPA (Step 4) before verification")
    n.verification_notes = data.verification_notes
    if n.stage < 5:
        n.stage = 5
    if data.close:
        n.is_closed = True
    db.add(n)
    return _serialize(n)
