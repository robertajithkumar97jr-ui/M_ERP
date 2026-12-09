from datetime import date as date_type, time as time_type
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel

from app.core.database import get_db
from app.core.security import require_admin, require_module_access, get_current_company_id
from app.models import User, ERoyalMeeting, ERoyalMeetingEntry

router = APIRouter()


class MeetingCreate(BaseModel):
    date: date_type
    time: time_type
    description: Optional[str] = None


class MeetingUpdate(BaseModel):
    date: Optional[str] = None
    time: Optional[str] = None
    description: Optional[str] = None


class EntryCreate(BaseModel):
    date: date_type
    time: time_type
    description: Optional[str] = None


def meeting_to_dict(m: ERoyalMeeting) -> dict:
    return {
        "id": m.id,
        "date": str(m.date) if m.date else None,
        "time": str(m.time)[:5] if m.time else None,
        "description": m.description,
        "is_archived": m.is_archived,
        "created_at": m.created_at.isoformat() if m.created_at else None,
    }


def entry_to_dict(e: ERoyalMeetingEntry) -> dict:
    return {
        "id": e.id,
        "meeting_id": e.meeting_id,
        "date": str(e.date) if e.date else None,
        "time": str(e.time)[:5] if e.time else None,
        "description": e.description,
        "created_at": e.created_at.isoformat() if e.created_at else None,
    }


@router.get("/meetings")
async def list_meetings(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
    _rights: User = Depends(require_module_access("eroyal", "read")),
):
    result = await db.execute(
        select(ERoyalMeeting)
        .where(ERoyalMeeting.company_id == company_id, ERoyalMeeting.is_archived == False)
        .order_by(ERoyalMeeting.date.desc(), ERoyalMeeting.time.desc())
    )
    return [meeting_to_dict(m) for m in result.scalars().all()]


@router.post("/meetings")
async def create_meeting(
    body: MeetingCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin),
    _rights: User = Depends(require_module_access("eroyal", "write")),
):
    m = ERoyalMeeting(
        date=body.date,
        time=body.time,
        description=body.description,
        created_by=current_user.id,
        company_id=company_id,
    )
    db.add(m)
    await db.commit()
    await db.refresh(m)
    return meeting_to_dict(m)


@router.put("/meetings/{meeting_id}")
async def update_meeting(
    meeting_id: int,
    body: MeetingUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
    _rights: User = Depends(require_module_access("eroyal", "write")),
):
    result = await db.execute(
        select(ERoyalMeeting).where(ERoyalMeeting.id == meeting_id, ERoyalMeeting.company_id == company_id)
    )
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Meeting not found")
    if body.date is not None:
        m.date = date_type.fromisoformat(body.date)
    if body.time is not None:
        ts = body.time if len(body.time) > 5 else body.time + ':00'
        m.time = time_type.fromisoformat(ts)
    if body.description is not None:
        m.description = body.description
    await db.commit()
    await db.refresh(m)
    return meeting_to_dict(m)


@router.delete("/meetings/{meeting_id}")
async def delete_meeting(
    meeting_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
    _rights: User = Depends(require_module_access("eroyal", "write")),
):
    result = await db.execute(
        select(ERoyalMeeting).where(ERoyalMeeting.id == meeting_id, ERoyalMeeting.company_id == company_id)
    )
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Meeting not found")
    await db.delete(m)
    await db.commit()
    return {"ok": True}


@router.get("/meetings/{meeting_id}/entries")
async def list_entries(
    meeting_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
    _rights: User = Depends(require_module_access("eroyal", "read")),
):
    meeting_check = await db.execute(
        select(ERoyalMeeting.id).where(ERoyalMeeting.id == meeting_id, ERoyalMeeting.company_id == company_id)
    )
    if not meeting_check.scalar_one_or_none():
        raise HTTPException(404, "Meeting not found")
    result = await db.execute(
        select(ERoyalMeetingEntry)
        .where(ERoyalMeetingEntry.meeting_id == meeting_id, ERoyalMeetingEntry.company_id == company_id)
        .order_by(ERoyalMeetingEntry.date.desc(), ERoyalMeetingEntry.time.desc())
    )
    return [entry_to_dict(e) for e in result.scalars().all()]


@router.post("/meetings/{meeting_id}/entries")
async def add_entry(
    meeting_id: int,
    body: EntryCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
    _rights: User = Depends(require_module_access("eroyal", "write")),
):
    result = await db.execute(
        select(ERoyalMeeting).where(ERoyalMeeting.id == meeting_id, ERoyalMeeting.company_id == company_id)
    )
    if not result.scalar_one_or_none():
        raise HTTPException(404, "Meeting not found")
    e = ERoyalMeetingEntry(
        meeting_id=meeting_id,
        date=body.date,
        time=body.time,
        description=body.description,
        company_id=company_id,
    )
    db.add(e)
    await db.commit()
    await db.refresh(e)
    return entry_to_dict(e)


@router.put("/meetings/{meeting_id}/entries/{entry_id}")
async def update_entry(
    meeting_id: int,
    entry_id: int,
    body: EntryCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
    _rights: User = Depends(require_module_access("eroyal", "write")),
):
    result = await db.execute(
        select(ERoyalMeetingEntry).where(
            ERoyalMeetingEntry.id == entry_id,
            ERoyalMeetingEntry.meeting_id == meeting_id,
            ERoyalMeetingEntry.company_id == company_id,
        )
    )
    e = result.scalar_one_or_none()
    if not e:
        raise HTTPException(404, "Entry not found")
    e.date = body.date
    e.time = body.time
    e.description = body.description
    await db.commit()
    await db.refresh(e)
    return entry_to_dict(e)


@router.delete("/meetings/{meeting_id}/entries/{entry_id}")
async def delete_entry(
    meeting_id: int,
    entry_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
    _rights: User = Depends(require_module_access("eroyal", "write")),
):
    result = await db.execute(
        select(ERoyalMeetingEntry).where(
            ERoyalMeetingEntry.id == entry_id,
            ERoyalMeetingEntry.meeting_id == meeting_id,
            ERoyalMeetingEntry.company_id == company_id,
        )
    )
    e = result.scalar_one_or_none()
    if not e:
        raise HTTPException(404, "Entry not found")
    await db.delete(e)
    await db.commit()
    return {"ok": True}
