# requirements.py — Notes & Appointments ("requirements" is a legacy filename)
#
# Ported 1:1 from intranet_iattechnologies_com, made tenant-aware: every
# query/insert is scoped to the current user's company_id (see
# app.core.security.get_current_company_id). The `_require_nalla`
# username-gate is preserved unchanged — it is per-user, not tenant-related.
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel

from app.core.database import get_db
from app.core.security import get_current_user, get_current_company_id, require_module_access
from app.models import User, NewRequirement

router = APIRouter()


def _require_nalla(current_user: User = Depends(get_current_user)) -> User:
    if current_user.username.lower() != 'nalla':
        raise HTTPException(status_code=403, detail="Access denied.")
    return current_user


CATEGORIES = ["MoU-Points", "Costing", "Expenses", "General"]


class NoteCreate(BaseModel):
    category: Optional[str] = None
    title: Optional[str] = None
    requirement_details: str


class NoteUpdate(BaseModel):
    category: Optional[str] = None
    title: Optional[str] = None
    requirement_details: Optional[str] = None


def req_to_dict(r: NewRequirement) -> dict:
    return {
        "id": r.id,
        "category": r.category,
        "title": r.title,
        "requirement_details": r.requirement_details,
        "is_archived": r.is_archived,
        "created_at": r.created_at.isoformat() if r.created_at else None,
        "updated_at": r.updated_at.isoformat() if r.updated_at else None,
    }


async def _get_company_requirement(db: AsyncSession, req_id: int, company_id: int) -> NewRequirement:
    result = await db.execute(
        select(NewRequirement).where(
            NewRequirement.id == req_id, NewRequirement.company_id == company_id
        )
    )
    r = result.scalar_one_or_none()
    if not r:
        raise HTTPException(404, "Note not found")
    return r


@router.get("/")
async def list_requirements(
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(_require_nalla),
    _rights: User = Depends(require_module_access("notes_appointments", "read")),
):
    q = select(NewRequirement).where(NewRequirement.company_id == company_id)
    if not include_archived:
        q = q.where(NewRequirement.is_archived == False)
    q = q.order_by(NewRequirement.created_at.desc())
    result = await db.execute(q)
    return [req_to_dict(r) for r in result.scalars().all()]


@router.post("/")
async def create_requirement(
    body: NoteCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(_require_nalla),
    _rights: User = Depends(require_module_access("notes_appointments", "write")),
):
    r = NewRequirement(
        company_id=company_id,
        category=body.category,
        title=body.title,
        requirement_details=body.requirement_details,
        created_by=current_user.id,
    )
    db.add(r)
    await db.commit()
    await db.refresh(r)
    return req_to_dict(r)


@router.put("/{req_id}")
async def update_requirement(
    req_id: int,
    body: NoteUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(_require_nalla),
    _rights: User = Depends(require_module_access("notes_appointments", "write")),
):
    r = await _get_company_requirement(db, req_id, company_id)
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(r, k, v)
    await db.commit()
    await db.refresh(r)
    return req_to_dict(r)


@router.post("/{req_id}/archive")
async def archive_requirement(
    req_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(_require_nalla),
    _rights: User = Depends(require_module_access("notes_appointments", "write")),
):
    r = await _get_company_requirement(db, req_id, company_id)
    r.is_archived = True
    await db.commit()
    return {"ok": True}


@router.post("/{req_id}/restore")
async def restore_requirement(
    req_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(_require_nalla),
    _rights: User = Depends(require_module_access("notes_appointments", "write")),
):
    r = await _get_company_requirement(db, req_id, company_id)
    r.is_archived = False
    await db.commit()
    return {"ok": True}


@router.delete("/{req_id}")
async def delete_requirement(
    req_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(_require_nalla),
    _rights: User = Depends(require_module_access("notes_appointments", "write")),
):
    r = await _get_company_requirement(db, req_id, company_id)
    await db.delete(r)
    await db.commit()
    return {"ok": True}
