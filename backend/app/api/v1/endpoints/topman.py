import calendar
import io
import os
import shutil
import uuid
from datetime import date, datetime, time, timedelta, timezone
from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, or_, and_
from sqlalchemy.orm import selectinload
from pydantic import BaseModel
import openpyxl

from app.core.config import settings
from app.core.database import get_db
from app.core.security import (
    require_admin, require_admin_director, require_module_access, get_current_user,
    get_current_company_id,
)
from app.models import (
    User, Project, Meeting, MeetingLog, MeetingParticipant, TopManProjection, MoU, ManagementEvent, Renewal,
    BoardMeeting, BoardMeetingParticipant, TopManContactCategory, TopManContact, TopManMyTask,
)

router = APIRouter()


# ── Shared "Repeat" expansion (daily / weekly / monthly) ────────────────────
# Used by both Meeting Log entries and My Tasks. A repeat materialises N
# concrete rows up front rather than storing a recurrence rule — simpler to
# query/edit, and each occurrence can be edited or deleted independently.
_REPEAT_FREQS = {"daily", "weekly", "monthly"}
_REPEAT_MAX_OCCURRENCES = 200  # hard safety cap regardless of repeat_until


def _add_months(d: date, months: int) -> date:
    total = d.month - 1 + months
    year = d.year + total // 12
    month = total % 12 + 1
    day = min(d.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def _default_repeat_until(start: date, freq: str) -> date:
    """When the user leaves 'repeat until' blank — a sensible bounded default
    per frequency, so repeat never requires an end date to be picked."""
    if freq == "daily":
        return start + timedelta(days=29)      # ~1 month
    if freq == "weekly":
        return start + timedelta(weeks=11)      # ~3 months
    return _add_months(start, 11)               # monthly → ~1 year


def _repeat_dates(start: date, freq: str, until: Optional[date]) -> List[date]:
    """Each occurrence is computed from `start` + i steps (never from the
    previous occurrence), so a monthly repeat anchored on the 31st doesn't
    permanently drift to the 28th/30th after a short month clamps it — e.g.
    Jan 31 → Feb 28 → Mar 31 → Apr 30, not Jan 31 → Feb 28 → Mar 28 → Apr 28."""
    if freq not in _REPEAT_FREQS:
        return [start]
    end = until or _default_repeat_until(start, freq)
    dates: List[date] = []
    i = 0
    while len(dates) < _REPEAT_MAX_OCCURRENCES:
        if freq == "daily":
            d = start + timedelta(days=i)
        elif freq == "weekly":
            d = start + timedelta(weeks=i)
        else:
            d = _add_months(start, i)
        if d > end:
            break
        dates.append(d)
        i += 1
    return dates


# ── Projects ──────────────────────────────────────────────────────

class ProjectCreate(BaseModel):
    title: str
    description: Optional[str] = None
    developed_for: Optional[str] = None
    lead_owner_type: Optional[str] = None
    lead_owner_id: Optional[int] = None
    lead_owner_external: Optional[str] = None
    project_lead_type: Optional[str] = None
    project_lead_id: Optional[int] = None
    project_lead_external: Optional[str] = None
    project_value: Optional[str] = None
    projected_cost: Optional[str] = None
    remarks: Optional[str] = None
    start_date: Optional[date] = None
    due_date: Optional[date] = None
    status: Optional[str] = "active"


class ProjectUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    developed_for: Optional[str] = None
    lead_owner_type: Optional[str] = None
    lead_owner_id: Optional[int] = None
    lead_owner_external: Optional[str] = None
    project_lead_type: Optional[str] = None
    project_lead_id: Optional[int] = None
    project_lead_external: Optional[str] = None
    project_value: Optional[str] = None
    projected_cost: Optional[str] = None
    remarks: Optional[str] = None
    start_date: Optional[date] = None
    due_date: Optional[date] = None
    status: Optional[str] = None


def _resolve_lead_name(user_rel, external_name: Optional[str]) -> Optional[str]:
    if user_rel is not None:
        return user_rel.full_name or user_rel.username
    return external_name


def project_to_dict(p: Project) -> dict:
    return {
        "id": p.id,
        "title": p.title,
        "description": p.description,
        "developed_for": p.developed_for,
        "lead_owner_type": p.lead_owner_type,
        "lead_owner_id": p.lead_owner_id,
        "lead_owner_external": p.lead_owner_external,
        "lead_owner_name": _resolve_lead_name(p.lead_owner_user, p.lead_owner_external),
        "project_lead_type": p.project_lead_type,
        "project_lead_id": p.project_lead_id,
        "project_lead_external": p.project_lead_external,
        "project_lead_name": _resolve_lead_name(p.project_lead_user, p.project_lead_external),
        "project_value": p.project_value,
        "projected_cost": p.projected_cost,
        "remarks": p.remarks,
        "start_date": str(p.start_date) if p.start_date else None,
        "due_date": str(p.due_date) if p.due_date else None,
        "status": p.status,
        "is_archived": p.is_archived,
        "created_at": p.created_at.isoformat() if p.created_at else None,
    }


def _project_query_with_leads(company_id: int):
    return select(Project).options(
        selectinload(Project.lead_owner_user),
        selectinload(Project.project_lead_user),
    ).where(Project.company_id == company_id)


@router.get("/projects")
async def list_projects(
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "read")),
    company_id: int = Depends(get_current_company_id),
):
    q = _project_query_with_leads(company_id).order_by(Project.created_at.desc())
    if not include_archived:
        q = q.where(Project.is_archived == False)
    result = await db.execute(q)
    return [project_to_dict(p) for p in result.scalars().all()]


@router.post("/projects")
async def create_project(
    body: ProjectCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    data = body.model_dump()
    if data.get("lead_owner_type") == "staff":
        data["lead_owner_external"] = None
    elif data.get("lead_owner_type") == "external":
        data["lead_owner_id"] = None
    if data.get("project_lead_type") == "staff":
        data["project_lead_external"] = None
    elif data.get("project_lead_type") == "external":
        data["project_lead_id"] = None
    p = Project(**data, created_by=current_user.id, company_id=company_id)
    db.add(p)
    await db.commit()
    result = await db.execute(_project_query_with_leads(company_id).where(Project.id == p.id))
    return project_to_dict(result.scalar_one())


@router.put("/projects/{project_id}")
async def update_project(
    project_id: int,
    body: ProjectUpdate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(Project).where(Project.id == project_id, Project.company_id == company_id))
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Project not found")
    data = body.model_dump(exclude_none=True)
    if "lead_owner_type" in data:
        if data["lead_owner_type"] == "staff":
            p.lead_owner_external = None
        elif data["lead_owner_type"] == "external":
            p.lead_owner_id = None
    if "project_lead_type" in data:
        if data["project_lead_type"] == "staff":
            p.project_lead_external = None
        elif data["project_lead_type"] == "external":
            p.project_lead_id = None
    for k, v in data.items():
        setattr(p, k, v)
    await db.commit()
    result2 = await db.execute(_project_query_with_leads(company_id).where(Project.id == project_id))
    return project_to_dict(result2.scalar_one())


@router.post("/projects/{project_id}/archive")
async def archive_project(
    project_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(Project).where(Project.id == project_id, Project.company_id == company_id))
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Project not found")
    p.is_archived = True
    await db.commit()
    return {"ok": True}


@router.post("/projects/{project_id}/restore")
async def restore_project(
    project_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(Project).where(Project.id == project_id, Project.company_id == company_id))
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Project not found")
    p.is_archived = False
    await db.commit()
    return {"ok": True}


@router.delete("/projects/{project_id}")
async def delete_project(
    project_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(Project).where(Project.id == project_id, Project.company_id == company_id))
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Project not found")
    await db.delete(p)
    await db.commit()
    return {"ok": True}


# ── Meetings ──────────────────────────────────────────────────────

class MeetingCreate(BaseModel):
    meeting_with: str
    status: Optional[str] = "active"
    date_time: datetime
    details: Optional[str] = None


class MeetingUpdate(BaseModel):
    meeting_with: Optional[str] = None
    status: Optional[str] = None


class MeetingLogCreate(BaseModel):
    date_time: datetime
    details: Optional[str] = None
    repeat: Optional[str] = None  # daily | weekly | monthly
    repeat_until: Optional[date] = None


def log_to_dict(log: MeetingLog) -> dict:
    return {
        "id": log.id,
        "meeting_id": log.meeting_id,
        "date_time": log.date_time.isoformat() if log.date_time else None,
        "details": log.details,
        "ppt_url": log.ppt_url,
        "created_at": log.created_at.isoformat() if log.created_at else None,
    }


def participant_to_dict(p: MeetingParticipant) -> dict:
    return {
        "id": p.id,
        "meeting_id": p.meeting_id,
        "participant_type": p.participant_type,
        "user_id": p.user_id,
        "name": p.name if p.participant_type == "external" else (
            f"{p.user.full_name}" if p.user and p.user.full_name else (p.user.username if p.user else None)
        ),
        "created_at": p.created_at.isoformat() if p.created_at else None,
    }


def meeting_to_dict(m: Meeting, latest_log: Optional[MeetingLog] = None, participants: Optional[list] = None) -> dict:
    d: dict = {
        "id": m.id,
        "meeting_with": m.meeting_with,
        "status": m.status,
        "is_archived": m.is_archived,
        "created_at": m.created_at.isoformat() if m.created_at else None,
        "latest_date_time": None,
        "latest_details": None,
        "participants": [participant_to_dict(p) for p in (participants or [])],
    }
    if latest_log:
        d["latest_date_time"] = latest_log.date_time.isoformat() if latest_log.date_time else None
        d["latest_details"] = latest_log.details
    return d


@router.get("/my-meetings")
async def my_meetings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    company_id: int = Depends(get_current_company_id),
):
    # Deliberately not gated by topman module rights: any staff member added
    # as a meeting participant needs to see it on their own Dashboard, even
    # though they have no Top-Man access otherwise. Self-scoped by
    # current_user.id (and company_id) below, so this can't leak other
    # people's — or another tenant's — meetings.
    part_result = await db.execute(
        select(MeetingParticipant).where(
            MeetingParticipant.user_id == current_user.id,
            MeetingParticipant.participant_type == "staff",
            MeetingParticipant.company_id == company_id,
        )
    )
    meeting_ids = [p.meeting_id for p in part_result.scalars().all()]
    if not meeting_ids:
        return []

    mtg_result = await db.execute(
        select(Meeting).where(
            Meeting.id.in_(meeting_ids),
            Meeting.is_archived == False,
            Meeting.company_id == company_id,
        )
    )
    meetings = mtg_result.scalars().all()

    out = []
    for m in meetings:
        log_result = await db.execute(
            select(MeetingLog)
            .where(MeetingLog.meeting_id == m.id, MeetingLog.company_id == company_id)
            .order_by(MeetingLog.date_time.desc())
            .limit(1)
        )
        latest = log_result.scalar_one_or_none()
        out.append(meeting_to_dict(m, latest))
    return out


@router.get("/meetings")
async def list_meetings(
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "read")),
    company_id: int = Depends(get_current_company_id),
):
    q = select(Meeting).where(Meeting.company_id == company_id).order_by(Meeting.created_at.desc())
    if not include_archived:
        q = q.where(Meeting.is_archived == False)
    result = await db.execute(q)
    meetings = result.scalars().all()
    out = []
    for m in meetings:
        log_result = await db.execute(
            select(MeetingLog)
            .where(MeetingLog.meeting_id == m.id, MeetingLog.company_id == company_id)
            .order_by(MeetingLog.date_time.desc())
            .limit(1)
        )
        latest = log_result.scalar_one_or_none()
        part_result = await db.execute(
            select(MeetingParticipant)
            .options(selectinload(MeetingParticipant.user))
            .where(MeetingParticipant.meeting_id == m.id, MeetingParticipant.company_id == company_id)
            .order_by(MeetingParticipant.created_at)
        )
        parts = part_result.scalars().all()
        out.append(meeting_to_dict(m, latest, list(parts)))
    return out


@router.post("/meetings")
async def create_meeting(
    body: MeetingCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    m = Meeting(
        meeting_with=body.meeting_with,
        status=body.status or "active",
        created_by=current_user.id,
        company_id=company_id,
    )
    db.add(m)
    await db.flush()
    log = MeetingLog(
        meeting_id=m.id,
        date_time=body.date_time,
        details=body.details,
        company_id=company_id,
    )
    db.add(log)
    await db.commit()
    await db.refresh(m)
    await db.refresh(log)
    return meeting_to_dict(m, log)


@router.put("/meetings/{meeting_id}")
async def update_meeting(
    meeting_id: int,
    body: MeetingUpdate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(Meeting).where(Meeting.id == meeting_id, Meeting.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Meeting not found")
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(m, k, v)
    await db.commit()
    await db.refresh(m)
    log_result = await db.execute(
        select(MeetingLog)
        .where(MeetingLog.meeting_id == m.id, MeetingLog.company_id == company_id)
        .order_by(MeetingLog.date_time.desc())
        .limit(1)
    )
    return meeting_to_dict(m, log_result.scalar_one_or_none())


@router.post("/meetings/{meeting_id}/archive")
async def archive_meeting(
    meeting_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(Meeting).where(Meeting.id == meeting_id, Meeting.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Meeting not found")
    m.is_archived = True
    await db.commit()
    return {"ok": True}


@router.post("/meetings/{meeting_id}/restore")
async def restore_meeting(
    meeting_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(Meeting).where(Meeting.id == meeting_id, Meeting.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Meeting not found")
    m.is_archived = False
    await db.commit()
    return {"ok": True}


@router.delete("/meetings/{meeting_id}")
async def delete_meeting(
    meeting_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(Meeting).where(Meeting.id == meeting_id, Meeting.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Meeting not found")
    await db.delete(m)
    await db.commit()
    return {"ok": True}


@router.get("/meetings/{meeting_id}/logs")
async def get_meeting_logs(
    meeting_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "read")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(
        select(MeetingLog)
        .where(MeetingLog.meeting_id == meeting_id, MeetingLog.company_id == company_id)
        .order_by(MeetingLog.date_time.desc())
    )
    return [log_to_dict(log) for log in result.scalars().all()]


@router.post("/meetings/{meeting_id}/logs")
async def add_meeting_log(
    meeting_id: int,
    body: MeetingLogCreate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(Meeting).where(Meeting.id == meeting_id, Meeting.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Meeting not found")

    if body.repeat in _REPEAT_FREQS:
        occ_dates = _repeat_dates(body.date_time.date(), body.repeat, body.repeat_until)
        created = []
        for d in occ_dates:
            dt = datetime.combine(d, body.date_time.time(), tzinfo=body.date_time.tzinfo)
            log = MeetingLog(meeting_id=meeting_id, date_time=dt, details=body.details, company_id=company_id)
            db.add(log)
            created.append(log)
        await db.commit()
        for log in created:
            await db.refresh(log)
        return {"ok": True, "count": len(created), "logs": [log_to_dict(l) for l in created]}

    log = MeetingLog(meeting_id=meeting_id, date_time=body.date_time, details=body.details, company_id=company_id)
    db.add(log)
    await db.commit()
    await db.refresh(log)
    return log_to_dict(log)


@router.put("/meetings/{meeting_id}/logs/{log_id}")
async def update_meeting_log(
    meeting_id: int,
    log_id: int,
    body: MeetingLogCreate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(
        select(MeetingLog).where(
            MeetingLog.id == log_id, MeetingLog.meeting_id == meeting_id, MeetingLog.company_id == company_id,
        )
    )
    log = result.scalar_one_or_none()
    if not log:
        raise HTTPException(404, "Log entry not found")
    log.date_time = body.date_time
    log.details = body.details
    await db.commit()
    await db.refresh(log)
    return log_to_dict(log)


@router.delete("/meetings/{meeting_id}/logs/{log_id}")
async def delete_meeting_log(
    meeting_id: int,
    log_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(
        select(MeetingLog).where(
            MeetingLog.id == log_id, MeetingLog.meeting_id == meeting_id, MeetingLog.company_id == company_id,
        )
    )
    log = result.scalar_one_or_none()
    if not log:
        raise HTTPException(404, "Log entry not found")
    await db.delete(log)
    await db.commit()
    return {"ok": True}


@router.post("/meetings/{meeting_id}/logs/{log_id}/ppt")
async def upload_meeting_log_ppt(
    meeting_id: int,
    log_id: int,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(
        select(MeetingLog).where(
            MeetingLog.id == log_id, MeetingLog.meeting_id == meeting_id, MeetingLog.company_id == company_id,
        )
    )
    log = result.scalar_one_or_none()
    if not log:
        raise HTTPException(404, "Log entry not found")
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in (".ppt", ".pptx"):
        raise HTTPException(400, "Only PPT/PPTX allowed")
    fname = f"meetinglog_{log_id}_{uuid.uuid4().hex[:8]}{ext}"
    path = os.path.join(settings.MEDIA_DIR, "meetings", fname)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        shutil.copyfileobj(file.file, f)
    log.ppt_url = f"/media/meetings/{fname}"
    await db.commit()
    return {"ppt_url": log.ppt_url}


@router.delete("/meetings/{meeting_id}/logs/{log_id}/ppt")
async def delete_meeting_log_ppt(
    meeting_id: int,
    log_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(
        select(MeetingLog).where(
            MeetingLog.id == log_id, MeetingLog.meeting_id == meeting_id, MeetingLog.company_id == company_id,
        )
    )
    log = result.scalar_one_or_none()
    if not log:
        raise HTTPException(404, "Log entry not found")
    log.ppt_url = None
    await db.commit()
    return {"ok": True}


# ── Meeting Participants ───────────────────────────────────────────

class ParticipantCreate(BaseModel):
    participant_type: str  # staff | external
    user_id: Optional[int] = None
    name: Optional[str] = None


class ParticipantUpdate(BaseModel):
    participant_type: Optional[str] = None
    user_id: Optional[int] = None
    name: Optional[str] = None


@router.get("/meetings/{meeting_id}/participants")
async def get_meeting_participants(
    meeting_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "read")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(
        select(MeetingParticipant)
        .options(selectinload(MeetingParticipant.user))
        .where(MeetingParticipant.meeting_id == meeting_id, MeetingParticipant.company_id == company_id)
        .order_by(MeetingParticipant.created_at)
    )
    return [participant_to_dict(p) for p in result.scalars().all()]


@router.post("/meetings/{meeting_id}/participants")
async def add_meeting_participant(
    meeting_id: int,
    body: ParticipantCreate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    mtg_result = await db.execute(select(Meeting).where(Meeting.id == meeting_id, Meeting.company_id == company_id))
    if not mtg_result.scalar_one_or_none():
        raise HTTPException(404, "Meeting not found")
    p = MeetingParticipant(
        meeting_id=meeting_id,
        participant_type=body.participant_type,
        user_id=body.user_id if body.participant_type == "staff" else None,
        name=body.name if body.participant_type == "external" else None,
        company_id=company_id,
    )
    db.add(p)
    await db.commit()
    result2 = await db.execute(
        select(MeetingParticipant)
        .options(selectinload(MeetingParticipant.user))
        .where(MeetingParticipant.id == p.id)
    )
    return participant_to_dict(result2.scalar_one())


@router.put("/meetings/{meeting_id}/participants/{participant_id}")
async def update_meeting_participant(
    meeting_id: int,
    participant_id: int,
    body: ParticipantUpdate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(
        select(MeetingParticipant).where(
            MeetingParticipant.id == participant_id,
            MeetingParticipant.meeting_id == meeting_id,
            MeetingParticipant.company_id == company_id,
        )
    )
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Participant not found")
    if body.participant_type is not None:
        p.participant_type = body.participant_type
    if body.participant_type == "staff":
        p.user_id = body.user_id
        p.name = None
    elif body.participant_type == "external":
        p.user_id = None
        p.name = body.name
    await db.commit()
    result2 = await db.execute(
        select(MeetingParticipant)
        .options(selectinload(MeetingParticipant.user))
        .where(MeetingParticipant.id == participant_id)
    )
    return participant_to_dict(result2.scalar_one())


@router.delete("/meetings/{meeting_id}/participants/{participant_id}")
async def delete_meeting_participant(
    meeting_id: int,
    participant_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(
        select(MeetingParticipant).where(
            MeetingParticipant.id == participant_id,
            MeetingParticipant.meeting_id == meeting_id,
            MeetingParticipant.company_id == company_id,
        )
    )
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Participant not found")
    await db.delete(p)
    await db.commit()
    return {"ok": True}


# ── Board Meetings ────────────────────────────────────────────────

class BoardMeetingParticipantInput(BaseModel):
    participant_type: str  # staff | external
    user_id: Optional[int] = None
    name: Optional[str] = None


class BoardMeetingCreate(BaseModel):
    date: date
    points_discussed: Optional[str] = None
    participants: Optional[List[BoardMeetingParticipantInput]] = None


class BoardMeetingUpdate(BaseModel):
    date: Optional[date] = None
    points_discussed: Optional[str] = None


def board_meeting_participant_to_dict(p: BoardMeetingParticipant) -> dict:
    return {
        "id": p.id,
        "board_meeting_id": p.board_meeting_id,
        "participant_type": p.participant_type,
        "user_id": p.user_id,
        "name": p.name if p.participant_type == "external" else (
            f"{p.user.full_name}" if p.user and p.user.full_name else (p.user.username if p.user else None)
        ),
        "created_at": p.created_at.isoformat() if p.created_at else None,
    }


def board_meeting_to_dict(m: BoardMeeting, participants: Optional[list] = None) -> dict:
    return {
        "id": m.id,
        "date": m.date.isoformat() if m.date else None,
        "points_discussed": m.points_discussed,
        "ppt_url": m.ppt_url,
        "is_archived": m.is_archived,
        "created_at": m.created_at.isoformat() if m.created_at else None,
        "participants": [board_meeting_participant_to_dict(p) for p in (participants if participants is not None else m.participants)],
    }


@router.get("/board-meetings")
async def list_board_meetings(
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "read")),
    company_id: int = Depends(get_current_company_id),
):
    q = select(BoardMeeting).options(
        selectinload(BoardMeeting.participants).selectinload(BoardMeetingParticipant.user)
    ).where(BoardMeeting.company_id == company_id).order_by(BoardMeeting.date.desc(), BoardMeeting.created_at.desc())
    if not include_archived:
        q = q.where(BoardMeeting.is_archived == False)
    result = await db.execute(q)
    return [board_meeting_to_dict(m) for m in result.scalars().all()]


@router.post("/board-meetings")
async def create_board_meeting(
    body: BoardMeetingCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    m = BoardMeeting(
        date=body.date,
        points_discussed=body.points_discussed,
        created_by=current_user.id,
        company_id=company_id,
    )
    db.add(m)
    await db.flush()
    for item in (body.participants or []):
        db.add(BoardMeetingParticipant(
            board_meeting_id=m.id,
            participant_type=item.participant_type,
            user_id=item.user_id if item.participant_type == "staff" else None,
            name=item.name if item.participant_type == "external" else None,
            company_id=company_id,
        ))
    await db.commit()
    result = await db.execute(
        select(BoardMeeting)
        .options(selectinload(BoardMeeting.participants).selectinload(BoardMeetingParticipant.user))
        .where(BoardMeeting.id == m.id)
    )
    return board_meeting_to_dict(result.scalar_one())


@router.get("/board-meetings/{board_meeting_id}")
async def get_board_meeting(
    board_meeting_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "read")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(
        select(BoardMeeting)
        .options(selectinload(BoardMeeting.participants).selectinload(BoardMeetingParticipant.user))
        .where(BoardMeeting.id == board_meeting_id, BoardMeeting.company_id == company_id)
    )
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Board meeting not found")
    return board_meeting_to_dict(m)


@router.put("/board-meetings/{board_meeting_id}")
async def update_board_meeting(
    board_meeting_id: int,
    body: BoardMeetingUpdate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(BoardMeeting).where(BoardMeeting.id == board_meeting_id, BoardMeeting.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Board meeting not found")
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(m, k, v)
    await db.commit()
    result2 = await db.execute(
        select(BoardMeeting)
        .options(selectinload(BoardMeeting.participants).selectinload(BoardMeetingParticipant.user))
        .where(BoardMeeting.id == board_meeting_id)
    )
    return board_meeting_to_dict(result2.scalar_one())


@router.post("/board-meetings/{board_meeting_id}/archive")
async def archive_board_meeting(
    board_meeting_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(BoardMeeting).where(BoardMeeting.id == board_meeting_id, BoardMeeting.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Board meeting not found")
    m.is_archived = True
    await db.commit()
    return {"ok": True}


@router.post("/board-meetings/{board_meeting_id}/restore")
async def restore_board_meeting(
    board_meeting_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(BoardMeeting).where(BoardMeeting.id == board_meeting_id, BoardMeeting.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Board meeting not found")
    m.is_archived = False
    await db.commit()
    return {"ok": True}


@router.post("/board-meetings/{board_meeting_id}/ppt")
async def upload_board_meeting_ppt(
    board_meeting_id: int,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(BoardMeeting).where(BoardMeeting.id == board_meeting_id, BoardMeeting.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Board meeting not found")
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in (".ppt", ".pptx"):
        raise HTTPException(400, "Only PPT/PPTX allowed")
    fname = f"boardmeeting_{board_meeting_id}_{uuid.uuid4().hex[:8]}{ext}"
    path = os.path.join(settings.MEDIA_DIR, "meetings", fname)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        shutil.copyfileobj(file.file, f)
    m.ppt_url = f"/media/meetings/{fname}"
    await db.commit()
    return {"ppt_url": m.ppt_url}


@router.delete("/board-meetings/{board_meeting_id}/ppt")
async def delete_board_meeting_ppt(
    board_meeting_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(BoardMeeting).where(BoardMeeting.id == board_meeting_id, BoardMeeting.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Board meeting not found")
    m.ppt_url = None
    await db.commit()
    return {"ok": True}


@router.delete("/board-meetings/{board_meeting_id}")
async def delete_board_meeting(
    board_meeting_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(BoardMeeting).where(BoardMeeting.id == board_meeting_id, BoardMeeting.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Board meeting not found")
    await db.delete(m)
    await db.commit()
    return {"ok": True}


@router.post("/board-meetings/{board_meeting_id}/participants")
async def add_board_meeting_participant(
    board_meeting_id: int,
    body: BoardMeetingParticipantInput,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    mtg_result = await db.execute(select(BoardMeeting).where(BoardMeeting.id == board_meeting_id, BoardMeeting.company_id == company_id))
    if not mtg_result.scalar_one_or_none():
        raise HTTPException(404, "Board meeting not found")
    p = BoardMeetingParticipant(
        board_meeting_id=board_meeting_id,
        participant_type=body.participant_type,
        user_id=body.user_id if body.participant_type == "staff" else None,
        name=body.name if body.participant_type == "external" else None,
        company_id=company_id,
    )
    db.add(p)
    await db.commit()
    result2 = await db.execute(
        select(BoardMeetingParticipant)
        .options(selectinload(BoardMeetingParticipant.user))
        .where(BoardMeetingParticipant.id == p.id)
    )
    return board_meeting_participant_to_dict(result2.scalar_one())


@router.delete("/board-meetings/{board_meeting_id}/participants/{participant_id}")
async def delete_board_meeting_participant(
    board_meeting_id: int,
    participant_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(
        select(BoardMeetingParticipant).where(
            BoardMeetingParticipant.id == participant_id,
            BoardMeetingParticipant.board_meeting_id == board_meeting_id,
            BoardMeetingParticipant.company_id == company_id,
        )
    )
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Participant not found")
    await db.delete(p)
    await db.commit()
    return {"ok": True}


# ── Projections ───────────────────────────────────────────────────

class ProjectionCreate(BaseModel):
    name: str
    data: dict = {}


class ProjectionUpdate(BaseModel):
    name: Optional[str] = None
    data: Optional[dict] = None


def projection_to_dict(p: TopManProjection) -> dict:
    return {
        "id": p.id,
        "name": p.name,
        "data": p.data,
        "ppt_url": p.ppt_url,
        "created_at": p.created_at.isoformat() if p.created_at else None,
        "updated_at": p.updated_at.isoformat() if p.updated_at else None,
    }


@router.get("/projections")
async def list_projections(
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "read")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(
        select(TopManProjection).where(TopManProjection.company_id == company_id).order_by(TopManProjection.created_at.desc())
    )
    return [
        {"id": p.id, "name": p.name, "created_at": p.created_at.isoformat() if p.created_at else None}
        for p in result.scalars().all()
    ]


@router.post("/projections")
async def create_projection(
    body: ProjectionCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    p = TopManProjection(name=body.name, data=body.data, created_by=current_user.id, company_id=company_id)
    db.add(p)
    await db.commit()
    await db.refresh(p)
    return projection_to_dict(p)


@router.get("/projections/{proj_id}")
async def get_projection(
    proj_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "read")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(TopManProjection).where(TopManProjection.id == proj_id, TopManProjection.company_id == company_id))
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Projection not found")
    return projection_to_dict(p)


@router.put("/projections/{proj_id}")
async def update_projection(
    proj_id: int,
    body: ProjectionUpdate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(TopManProjection).where(TopManProjection.id == proj_id, TopManProjection.company_id == company_id))
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Projection not found")
    if body.name is not None:
        p.name = body.name
    if body.data is not None:
        p.data = body.data
    p.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(p)
    return projection_to_dict(p)


@router.post("/projections/{proj_id}/ppt")
async def upload_projection_ppt(
    proj_id: int,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(TopManProjection).where(TopManProjection.id == proj_id, TopManProjection.company_id == company_id))
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Projection not found")
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in (".ppt", ".pptx"):
        raise HTTPException(400, "Only PPT/PPTX allowed")
    fname = f"projection_{proj_id}_{uuid.uuid4().hex[:8]}{ext}"
    path = os.path.join(settings.MEDIA_DIR, "projections", fname)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        shutil.copyfileobj(file.file, f)
    p.ppt_url = f"/media/projections/{fname}"
    p.updated_at = datetime.now(timezone.utc)
    await db.commit()
    return {"ppt_url": p.ppt_url}


@router.delete("/projections/{proj_id}/ppt")
async def delete_projection_ppt(
    proj_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(TopManProjection).where(TopManProjection.id == proj_id, TopManProjection.company_id == company_id))
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Projection not found")
    p.ppt_url = None
    p.updated_at = datetime.now(timezone.utc)
    await db.commit()
    return {"ok": True}


@router.delete("/projections/{proj_id}")
async def delete_projection(
    proj_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(TopManProjection).where(TopManProjection.id == proj_id, TopManProjection.company_id == company_id))
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Projection not found")
    await db.delete(p)
    await db.commit()
    return {"ok": True}


# ── MoU ───────────────────────────────────────────────────────────
# Alias to prevent Pydantic v2 from resolving the `date` type annotation
# as the class attribute `date = None` when the field name and type share the same name.
_date_type = date


class MoUCreate(BaseModel):
    date: _date_type
    title: str
    party_type: str
    details: Optional[str] = None
    stage: Optional[str] = "Draft"


class MoUUpdate(BaseModel):
    date: Optional[_date_type] = None
    title: Optional[str] = None
    party_type: Optional[str] = None
    details: Optional[str] = None
    stage: Optional[str] = None


def mou_to_dict(m: MoU) -> dict:
    return {
        "id": m.id,
        "date": str(m.date) if m.date else None,
        "title": m.title,
        "party_type": m.party_type,
        "details": m.details,
        "stage": m.stage,
        "is_archived": m.is_archived,
        "created_at": m.created_at.isoformat() if m.created_at else None,
    }


@router.get("/mous")
async def list_mous(
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "read")),
    company_id: int = Depends(get_current_company_id),
):
    q = select(MoU).where(MoU.company_id == company_id).order_by(MoU.created_at.desc())
    if not include_archived:
        q = q.where(MoU.is_archived == False)
    result = await db.execute(q)
    return [mou_to_dict(m) for m in result.scalars().all()]


@router.post("/mous")
async def create_mou(
    body: MoUCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    m = MoU(**body.model_dump(), created_by=current_user.id, company_id=company_id)
    db.add(m)
    await db.commit()
    await db.refresh(m)
    return mou_to_dict(m)


@router.put("/mous/{mou_id}")
async def update_mou(
    mou_id: int,
    body: MoUUpdate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(MoU).where(MoU.id == mou_id, MoU.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "MoU not found")
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(m, k, v)
    await db.commit()
    await db.refresh(m)
    return mou_to_dict(m)


@router.post("/mous/{mou_id}/archive")
async def archive_mou(
    mou_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(MoU).where(MoU.id == mou_id, MoU.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "MoU not found")
    m.is_archived = True
    await db.commit()
    return {"ok": True}


@router.post("/mous/{mou_id}/restore")
async def restore_mou(
    mou_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(MoU).where(MoU.id == mou_id, MoU.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "MoU not found")
    m.is_archived = False
    await db.commit()
    return {"ok": True}


@router.delete("/mous/{mou_id}")
async def delete_mou(
    mou_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(MoU).where(MoU.id == mou_id, MoU.company_id == company_id))
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(404, "MoU not found")
    await db.delete(m)
    await db.commit()
    return {"ok": True}


# ── Management Events ─────────────────────────────────────────────

class MgmtEventCreate(BaseModel):
    date_time: datetime
    title: str
    description: Optional[str] = None
    picture_available: bool = False
    target_date_reqd: bool = False
    target_date: Optional[_date_type] = None


class MgmtEventUpdate(BaseModel):
    date_time: Optional[datetime] = None
    title: Optional[str] = None
    description: Optional[str] = None
    picture_available: Optional[bool] = None
    target_date_reqd: Optional[bool] = None
    target_date: Optional[_date_type] = None


def mgmt_event_to_dict(e: ManagementEvent) -> dict:
    return {
        "id": e.id,
        "date_time": e.date_time.isoformat() if e.date_time else None,
        "title": e.title,
        "description": e.description,
        "picture_available": e.picture_available,
        "picture_url": e.picture_url,
        "target_date_reqd": e.target_date_reqd,
        "target_date": str(e.target_date) if e.target_date else None,
        "is_archived": e.is_archived,
        "created_at": e.created_at.isoformat() if e.created_at else None,
    }


@router.get("/mgmt-events")
async def list_mgmt_events(
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "read")),
    company_id: int = Depends(get_current_company_id),
):
    q = select(ManagementEvent).where(ManagementEvent.company_id == company_id).order_by(ManagementEvent.date_time.desc())
    if not include_archived:
        q = q.where(ManagementEvent.is_archived == False)
    result = await db.execute(q)
    return [mgmt_event_to_dict(e) for e in result.scalars().all()]


@router.post("/mgmt-events")
async def create_mgmt_event(
    body: MgmtEventCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    e = ManagementEvent(**body.model_dump(), created_by=current_user.id, company_id=company_id)
    db.add(e)
    await db.commit()
    await db.refresh(e)
    return mgmt_event_to_dict(e)


@router.put("/mgmt-events/{event_id}")
async def update_mgmt_event(
    event_id: int,
    body: MgmtEventUpdate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(ManagementEvent).where(ManagementEvent.id == event_id, ManagementEvent.company_id == company_id))
    e = result.scalar_one_or_none()
    if not e:
        raise HTTPException(404, "Event not found")
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(e, k, v)
    await db.commit()
    await db.refresh(e)
    return mgmt_event_to_dict(e)


@router.post("/mgmt-events/{event_id}/picture")
async def upload_mgmt_event_picture(
    event_id: int,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(ManagementEvent).where(ManagementEvent.id == event_id, ManagementEvent.company_id == company_id))
    e = result.scalar_one_or_none()
    if not e:
        raise HTTPException(404, "Event not found")
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in (".jpg", ".jpeg", ".png", ".webp", ".gif"):
        raise HTTPException(400, "Only JPG/PNG/WEBP/GIF allowed")
    fname = f"mgmtevent_{event_id}_{uuid.uuid4().hex[:8]}{ext}"
    path = os.path.join(settings.MEDIA_DIR, "events", fname)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        shutil.copyfileobj(file.file, f)
    e.picture_url = f"/media/events/{fname}"
    await db.commit()
    return {"picture_url": e.picture_url}


@router.post("/mgmt-events/{event_id}/archive")
async def archive_mgmt_event(
    event_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(ManagementEvent).where(ManagementEvent.id == event_id, ManagementEvent.company_id == company_id))
    e = result.scalar_one_or_none()
    if not e:
        raise HTTPException(404, "Event not found")
    e.is_archived = True
    await db.commit()
    return {"ok": True}


@router.post("/mgmt-events/{event_id}/restore")
async def restore_mgmt_event(
    event_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(ManagementEvent).where(ManagementEvent.id == event_id, ManagementEvent.company_id == company_id))
    e = result.scalar_one_or_none()
    if not e:
        raise HTTPException(404, "Event not found")
    e.is_archived = False
    await db.commit()
    return {"ok": True}


@router.delete("/mgmt-events/{event_id}")
async def delete_mgmt_event(
    event_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(ManagementEvent).where(ManagementEvent.id == event_id, ManagementEvent.company_id == company_id))
    e = result.scalar_one_or_none()
    if not e:
        raise HTTPException(404, "Event not found")
    await db.delete(e)
    await db.commit()
    return {"ok": True}


# ── Renewals ──────────────────────────────────────────────────────
# Notification window: renewals within this many days of expiry (or overdue)
# are surfaced with an escalating status label and a flashing row until renewed.
RENEWAL_NOTICE_DAYS = 10


class RenewalCreate(BaseModel):
    description: str
    remarks: Optional[str] = None
    effective_from: Optional[_date_type] = None
    expires_on: _date_type
    is_renewed: bool = False
    renewed_on: Optional[_date_type] = None


class RenewalUpdate(BaseModel):
    description: Optional[str] = None
    remarks: Optional[str] = None
    effective_from: Optional[_date_type] = None
    expires_on: Optional[_date_type] = None
    is_renewed: Optional[bool] = None
    renewed_on: Optional[_date_type] = None


def _renewal_status(r: Renewal) -> tuple[str, Optional[int]]:
    if r.is_renewed:
        return "Renewed and Active", None
    if not r.expires_on:
        return "Active", None
    days_left = (r.expires_on - date.today()).days
    if days_left < 0:
        n = abs(days_left)
        return f"Overdue by {n} day{'s' if n != 1 else ''}", days_left
    if days_left == 0:
        return "Expiring Today", days_left
    if days_left <= RENEWAL_NOTICE_DAYS:
        return f"Due in {days_left} day{'s' if days_left != 1 else ''}", days_left
    return "Active", days_left


def renewal_to_dict(r: Renewal) -> dict:
    status, days_left = _renewal_status(r)
    return {
        "id": r.id,
        "description": r.description,
        "remarks": r.remarks,
        "effective_from": str(r.effective_from) if r.effective_from else None,
        "expires_on": str(r.expires_on) if r.expires_on else None,
        "renewed_on": str(r.renewed_on) if r.renewed_on else None,
        "is_renewed": r.is_renewed,
        "status": status,
        "days_left": days_left,
        "is_archived": r.is_archived,
        "created_at": r.created_at.isoformat() if r.created_at else None,
    }


@router.get("/renewals")
async def list_renewals(
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "read")),
    company_id: int = Depends(get_current_company_id),
):
    q = select(Renewal).where(Renewal.company_id == company_id).order_by(Renewal.expires_on.asc())
    if not include_archived:
        q = q.where(Renewal.is_archived == False)
    result = await db.execute(q)
    return [renewal_to_dict(r) for r in result.scalars().all()]


@router.post("/renewals")
async def create_renewal(
    body: RenewalCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    r = Renewal(**body.model_dump(), created_by=current_user.id, company_id=company_id)
    db.add(r)
    await db.commit()
    await db.refresh(r)
    return renewal_to_dict(r)


@router.put("/renewals/{renewal_id}")
async def update_renewal(
    renewal_id: int,
    body: RenewalUpdate,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(Renewal).where(Renewal.id == renewal_id, Renewal.company_id == company_id))
    r = result.scalar_one_or_none()
    if not r:
        raise HTTPException(404, "Renewal not found")
    # exclude_unset (not exclude_none) so an explicit renewed_on: null can clear the field
    # when an item is reopened for a new renewal cycle.
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(r, k, v)
    await db.commit()
    await db.refresh(r)
    return renewal_to_dict(r)


@router.post("/renewals/{renewal_id}/archive")
async def archive_renewal(
    renewal_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(Renewal).where(Renewal.id == renewal_id, Renewal.company_id == company_id))
    r = result.scalar_one_or_none()
    if not r:
        raise HTTPException(404, "Renewal not found")
    r.is_archived = True
    await db.commit()
    return {"ok": True}


@router.post("/renewals/{renewal_id}/restore")
async def restore_renewal(
    renewal_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(Renewal).where(Renewal.id == renewal_id, Renewal.company_id == company_id))
    r = result.scalar_one_or_none()
    if not r:
        raise HTTPException(404, "Renewal not found")
    r.is_archived = False
    await db.commit()
    return {"ok": True}


@router.delete("/renewals/{renewal_id}")
async def delete_renewal(
    renewal_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin_director),
    _rights: User = Depends(require_module_access("topman", "write")),
    company_id: int = Depends(get_current_company_id),
):
    result = await db.execute(select(Renewal).where(Renewal.id == renewal_id, Renewal.company_id == company_id))
    r = result.scalar_one_or_none()
    if not r:
        raise HTTPException(404, "Renewal not found")
    await db.delete(r)
    await db.commit()
    return {"ok": True}


# ── Top Management Contacts (Admin role only — not gated by the Rights matrix) ──
# Same shape as the Marketing "Contacts" module, plus Remarks and multi-value
# addresses / mobile numbers / websites. Exclusively for the Admin role: every
# endpoint below requires `require_admin` directly instead of the usual
# `require_module_access("topman", …)`, so even a Director/Manager with
# Top-Man access cannot see or touch this data.

class TopManContactCategoryCreate(BaseModel):
    name: str


class TopManContactCreate(BaseModel):
    category_id: Optional[int] = None
    name: str
    designation: Optional[str] = None
    company_name: Optional[str] = None
    reference: Optional[str] = None
    addresses: Optional[List[str]] = None
    country: Optional[str] = None
    tel_no: Optional[str] = None
    mobile_numbers: Optional[List[str]] = None
    emails: Optional[List[str]] = None
    websites: Optional[List[str]] = None
    remarks: Optional[str] = None


class TopManContactUpdate(TopManContactCreate):
    pass


class TopManContactArchiveBody(BaseModel):
    archived: bool


def _serialize_tm_contact_category(cat: TopManContactCategory) -> dict:
    return {"id": cat.id, "name": cat.name, "is_custom": cat.is_custom}


def _serialize_tm_contact(c: TopManContact) -> dict:
    return {
        "id": c.id,
        "category_id": c.category_id,
        "category_name": c.category.name if c.category else None,
        "name": c.name,
        "designation": c.designation,
        "company_name": c.company_name,
        "reference": c.reference,
        "addresses": c.addresses or [],
        "country": c.country,
        "tel_no": c.tel_no,
        "mobile_numbers": c.mobile_numbers or [],
        "emails": c.emails or [],
        "websites": c.websites or [],
        "remarks": c.remarks,
        "is_archived": c.is_archived,
        "created_by": c.created_by,
        "created_at": c.created_at.isoformat() if c.created_at else None,
        "updated_at": c.updated_at.isoformat() if c.updated_at else None,
    }


@router.get("/contacts/categories")
async def list_tm_contact_categories(
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
):
    res = await db.execute(
        select(TopManContactCategory)
        .where(TopManContactCategory.company_id == company_id)
        .order_by(TopManContactCategory.is_custom, TopManContactCategory.name)
    )
    return [_serialize_tm_contact_category(c) for c in res.scalars().all()]


@router.post("/contacts/categories")
async def create_tm_contact_category(
    body: TopManContactCategoryCreate,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Category name required")
    existing = await db.execute(select(TopManContactCategory).where(
        func.lower(TopManContactCategory.name) == name.lower(),
        TopManContactCategory.company_id == company_id,
    ))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Category already exists")
    cat = TopManContactCategory(name=name, is_custom=True, company_id=company_id)
    db.add(cat)
    await db.commit()
    await db.refresh(cat)
    return _serialize_tm_contact_category(cat)


@router.delete("/contacts/categories/{cat_id}")
async def delete_tm_contact_category(
    cat_id: int,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
):
    cat_res = await db.execute(select(TopManContactCategory).where(TopManContactCategory.id == cat_id, TopManContactCategory.company_id == company_id))
    cat = cat_res.scalar_one_or_none()
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")
    if not cat.is_custom:
        raise HTTPException(status_code=400, detail="Cannot delete built-in categories")
    count_res = await db.execute(
        select(func.count()).select_from(TopManContact).where(
            TopManContact.category_id == cat_id, TopManContact.company_id == company_id,
        )
    )
    if (count_res.scalar() or 0) > 0:
        raise HTTPException(status_code=400, detail="Category is in use by contacts")
    await db.delete(cat)
    await db.commit()
    return {"ok": True}


@router.get("/contacts")
async def list_tm_contacts(
    category_id: Optional[int] = Query(None),
    archived: bool = Query(False),
    q: Optional[str] = Query(None),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
):
    stmt = (
        select(TopManContact)
        .options(selectinload(TopManContact.category))
        .where(TopManContact.is_archived == archived, TopManContact.company_id == company_id)
    )
    if category_id is not None:
        stmt = stmt.where(TopManContact.category_id == category_id)
    if q:
        term = f"%{q}%"
        stmt = stmt.where(or_(
            TopManContact.name.ilike(term),
            TopManContact.reference.ilike(term),
            TopManContact.designation.ilike(term),
            TopManContact.company_name.ilike(term),
        ))
    stmt = stmt.order_by(TopManContact.name)
    res = await db.execute(stmt)
    return [_serialize_tm_contact(c) for c in res.scalars().all()]


@router.post("/contacts")
async def create_tm_contact(
    body: TopManContactCreate,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
):
    if not body.name.strip():
        raise HTTPException(status_code=400, detail="Name is required")
    contact = TopManContact(
        category_id=body.category_id,
        name=body.name.strip(),
        designation=body.designation,
        company_name=body.company_name,
        reference=body.reference,
        addresses=body.addresses or [],
        country=body.country,
        tel_no=body.tel_no,
        mobile_numbers=body.mobile_numbers or [],
        emails=body.emails or [],
        websites=body.websites or [],
        remarks=body.remarks,
        created_by=current_user.id,
        company_id=company_id,
    )
    db.add(contact)
    await db.commit()
    await db.refresh(contact)
    res = await db.execute(
        select(TopManContact).options(selectinload(TopManContact.category)).where(TopManContact.id == contact.id)
    )
    return _serialize_tm_contact(res.scalar_one())


@router.put("/contacts/{contact_id}")
async def update_tm_contact(
    contact_id: int,
    body: TopManContactUpdate,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
):
    res = await db.execute(
        select(TopManContact).options(selectinload(TopManContact.category)).where(
            TopManContact.id == contact_id, TopManContact.company_id == company_id,
        )
    )
    contact = res.scalar_one_or_none()
    if not contact:
        raise HTTPException(status_code=404, detail="Contact not found")
    if not body.name.strip():
        raise HTTPException(status_code=400, detail="Name is required")
    contact.category_id = body.category_id
    contact.name = body.name.strip()
    contact.designation = body.designation
    contact.company_name = body.company_name
    contact.reference = body.reference
    contact.addresses = body.addresses or []
    contact.country = body.country
    contact.tel_no = body.tel_no
    contact.mobile_numbers = body.mobile_numbers or []
    contact.emails = body.emails or []
    contact.websites = body.websites or []
    contact.remarks = body.remarks
    await db.commit()
    await db.refresh(contact)
    res2 = await db.execute(
        select(TopManContact).options(selectinload(TopManContact.category)).where(TopManContact.id == contact_id)
    )
    return _serialize_tm_contact(res2.scalar_one())


@router.patch("/contacts/{contact_id}/archive")
async def archive_tm_contact(
    contact_id: int,
    body: TopManContactArchiveBody,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
):
    res = await db.execute(select(TopManContact).where(TopManContact.id == contact_id, TopManContact.company_id == company_id))
    contact = res.scalar_one_or_none()
    if not contact:
        raise HTTPException(status_code=404, detail="Contact not found")
    contact.is_archived = body.archived
    await db.commit()
    return {"ok": True, "is_archived": contact.is_archived}


@router.delete("/contacts/{contact_id}")
async def delete_tm_contact(
    contact_id: int,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
):
    res = await db.execute(select(TopManContact).where(TopManContact.id == contact_id, TopManContact.company_id == company_id))
    contact = res.scalar_one_or_none()
    if not contact:
        raise HTTPException(status_code=404, detail="Contact not found")
    await db.delete(contact)
    await db.commit()
    return {"ok": True}


@router.post("/contacts/import")
async def import_tm_contacts(
    file: UploadFile = File(...),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
):
    if not file.filename or not file.filename.lower().endswith((".xlsx", ".xls")):
        raise HTTPException(status_code=400, detail="Only .xlsx or .xls files are accepted")

    contents = await file.read()
    try:
        wb = openpyxl.load_workbook(io.BytesIO(contents), read_only=True, data_only=True)
        ws = wb.active
    except Exception:
        raise HTTPException(status_code=400, detail="Could not parse Excel file")

    cats_res = await db.execute(select(TopManContactCategory).where(TopManContactCategory.company_id == company_id))
    cats_by_name = {c.name.lower(): c for c in cats_res.scalars().all()}

    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        return {"imported": 0, "skipped": 0, "errors": []}

    raw_headers = [str(h).strip().lower() if h else "" for h in rows[0]]
    col_map = {h: i for i, h in enumerate(raw_headers)}

    def get_val(row, key):
        idx = col_map.get(key)
        if idx is None:
            return None
        v = row[idx]
        return str(v).strip() if v is not None else None

    def get_list(row, key):
        raw = get_val(row, key) or ""
        return [v.strip() for v in raw.split(",") if v.strip()]

    imported = 0
    skipped = 0
    errors: list[str] = []

    for row_num, row in enumerate(rows[1:], start=2):
        name = get_val(row, "name")
        if not name:
            skipped += 1
            continue
        try:
            category_name = get_val(row, "category")
            cat_id = None
            if category_name:
                cat = cats_by_name.get(category_name.lower())
                if cat:
                    cat_id = cat.id

            contact = TopManContact(
                category_id=cat_id,
                name=name,
                designation=get_val(row, "designation"),
                company_name=get_val(row, "company_name"),
                reference=get_val(row, "reference"),
                addresses=get_list(row, "address"),
                country=get_val(row, "country"),
                tel_no=get_val(row, "tel_no"),
                mobile_numbers=get_list(row, "mobile_no"),
                emails=get_list(row, "email"),
                websites=get_list(row, "website"),
                remarks=get_val(row, "remarks"),
                created_by=current_user.id,
                company_id=company_id,
            )
            db.add(contact)
            imported += 1
        except Exception as e:
            errors.append(f"Row {row_num}: {e}")
            skipped += 1

    await db.commit()
    return {"imported": imported, "skipped": skipped, "errors": errors}


# ── "My Tasks" — private per-user calendar/task list (Admin role only) ──
# Every endpoint requires `require_admin` directly (like Contacts, above) and
# every query is additionally scoped to `TopManMyTask.user_id == current_user.id`
# (plus company_id, belt-and-suspenders), so even though any admin can open
# the tab, each admin only ever sees and edits their own tasks — never another
# admin's, and never another tenant's.

class MyTaskCreate(BaseModel):
    title: str
    description: Optional[str] = None
    task_date: Optional[date] = None  # null = standing reminder, always shown until dated or deleted
    start_time: Optional[time] = None
    end_time: Optional[time] = None
    status: Optional[str] = "pending"
    repeat: Optional[str] = None  # daily | weekly | monthly — create only, ignored on update
    repeat_until: Optional[date] = None


class MyTaskUpdate(MyTaskCreate):
    # 'this' (default) = only this row. 'following' = this row's date onward
    # in the same series. 'all' = every occurrence in the series. The latter
    # two only ever touch title/description/start_time/end_time/status on the
    # sibling rows — never their task_date, since each keeps its own day.
    apply_to_series: Optional[str] = "this"


def _serialize_my_task(t: TopManMyTask) -> dict:
    return {
        "id": t.id,
        "title": t.title,
        "description": t.description,
        "task_date": t.task_date.isoformat() if t.task_date else None,
        "start_time": t.start_time.strftime("%H:%M") if t.start_time else None,
        "end_time": t.end_time.strftime("%H:%M") if t.end_time else None,
        "status": t.status,
        "repeat_group_id": t.repeat_group_id,
        "repeat_freq": t.repeat_freq,
        "repeat_until": t.repeat_until.isoformat() if t.repeat_until else None,
        "created_at": t.created_at.isoformat() if t.created_at else None,
        "updated_at": t.updated_at.isoformat() if t.updated_at else None,
    }


@router.get("/my-tasks")
async def list_my_tasks(
    date_from: Optional[date] = Query(None),
    date_to: Optional[date] = Query(None),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
):
    stmt = select(TopManMyTask).where(TopManMyTask.user_id == current_user.id, TopManMyTask.company_id == company_id)
    range_filters = []
    if date_from is not None:
        range_filters.append(TopManMyTask.task_date >= date_from)
    if date_to is not None:
        range_filters.append(TopManMyTask.task_date <= date_to)
    if range_filters:
        # Dateless tasks are standing reminders — always included regardless
        # of the requested range, alongside whatever falls inside that range.
        stmt = stmt.where(or_(TopManMyTask.task_date.is_(None), and_(*range_filters)))
    stmt = stmt.order_by(TopManMyTask.task_date, TopManMyTask.start_time)
    res = await db.execute(stmt)
    return [_serialize_my_task(t) for t in res.scalars().all()]


@router.post("/my-tasks")
async def create_my_task(
    body: MyTaskCreate,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
):
    if not body.title.strip():
        raise HTTPException(status_code=400, detail="Title is required")
    if body.repeat in _REPEAT_FREQS and body.task_date is None:
        raise HTTPException(status_code=400, detail="A start date is required to repeat a task")

    if body.repeat in _REPEAT_FREQS:
        resolved_until = body.repeat_until or _default_repeat_until(body.task_date, body.repeat)
        occ_dates = _repeat_dates(body.task_date, body.repeat, resolved_until)
        group_id = str(uuid.uuid4())
        created = []
        for d in occ_dates:
            task = TopManMyTask(
                user_id=current_user.id,
                title=body.title.strip(),
                description=body.description,
                task_date=d,
                start_time=body.start_time,
                end_time=body.end_time,
                status=body.status or "pending",
                repeat_group_id=group_id,
                repeat_freq=body.repeat,
                repeat_until=resolved_until,
                company_id=company_id,
            )
            db.add(task)
            created.append(task)
        await db.commit()
        for t in created:
            await db.refresh(t)
        return {"ok": True, "count": len(created), "tasks": [_serialize_my_task(t) for t in created]}

    task = TopManMyTask(
        user_id=current_user.id,
        title=body.title.strip(),
        description=body.description,
        task_date=body.task_date,
        start_time=body.start_time,
        end_time=body.end_time,
        status=body.status or "pending",
        company_id=company_id,
    )
    db.add(task)
    await db.commit()
    await db.refresh(task)
    return _serialize_my_task(task)


@router.put("/my-tasks/{task_id}")
async def update_my_task(
    task_id: int,
    body: MyTaskUpdate,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
):
    res = await db.execute(
        select(TopManMyTask).where(
            TopManMyTask.id == task_id, TopManMyTask.user_id == current_user.id, TopManMyTask.company_id == company_id,
        )
    )
    task = res.scalar_one_or_none()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    if not body.title.strip():
        raise HTTPException(status_code=400, detail="Title is required")

    apply_mode = body.apply_to_series or "this"
    if apply_mode in ("all", "following") and task.repeat_group_id:
        sib_stmt = select(TopManMyTask).where(
            TopManMyTask.repeat_group_id == task.repeat_group_id,
            TopManMyTask.user_id == current_user.id,
            TopManMyTask.company_id == company_id,
        )
        if apply_mode == "following":
            sib_stmt = sib_stmt.where(TopManMyTask.task_date >= task.task_date)
        sib_res = await db.execute(sib_stmt)
        siblings = sib_res.scalars().all()
        for sib in siblings:
            sib.title = body.title.strip()
            sib.description = body.description
            sib.start_time = body.start_time
            sib.end_time = body.end_time
            sib.status = body.status or "pending"
            if sib.id == task.id:
                sib.task_date = body.task_date  # only the edited row's own date can move
        await db.commit()
        await db.refresh(task)
        return {"ok": True, "count": len(siblings), "task": _serialize_my_task(task)}

    task.title = body.title.strip()
    task.description = body.description
    task.task_date = body.task_date
    task.start_time = body.start_time
    task.end_time = body.end_time
    task.status = body.status or "pending"
    await db.commit()
    await db.refresh(task)
    return _serialize_my_task(task)


@router.delete("/my-tasks/{task_id}")
async def delete_my_task(
    task_id: int,
    apply_to_series: str = Query("this"),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
):
    res = await db.execute(
        select(TopManMyTask).where(
            TopManMyTask.id == task_id, TopManMyTask.user_id == current_user.id, TopManMyTask.company_id == company_id,
        )
    )
    task = res.scalar_one_or_none()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    if apply_to_series in ("all", "following") and task.repeat_group_id:
        del_stmt = select(TopManMyTask).where(
            TopManMyTask.repeat_group_id == task.repeat_group_id,
            TopManMyTask.user_id == current_user.id,
            TopManMyTask.company_id == company_id,
        )
        if apply_to_series == "following":
            del_stmt = del_stmt.where(TopManMyTask.task_date >= task.task_date)
        del_res = await db.execute(del_stmt)
        siblings = del_res.scalars().all()
        count = len(siblings)
        for sib in siblings:
            await db.delete(sib)
        await db.commit()
        return {"ok": True, "count": count}

    await db.delete(task)
    await db.commit()
    return {"ok": True, "count": 1}
