from datetime import datetime, timezone
from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.security import require_module_access, get_current_company_id
from app.models import User, WorkflowTask, WorkflowStageDef, WorkflowStageRound

router = APIRouter()


def utcnow():
    return datetime.now(timezone.utc)


# ── Pydantic models ───────────────────────────────────────────────
class WorkflowTaskCreate(BaseModel):
    client_name: str
    title: str
    description: Optional[str] = None
    manager_id: int
    extra_stages: Optional[List[str]] = None


class StageAssignPayload(BaseModel):
    assigned_to: int


# ── Helpers ────────────────────────────────────────────────────────
async def _wf_next_code(db: AsyncSession, company_id: int) -> str:
    # WorkflowTask.code is unique per-company (uq_workflow_tasks_company_code)
    # — scope the running sequence to this tenant, not global.
    result = await db.execute(
        select(func.count()).select_from(WorkflowTask).where(WorkflowTask.company_id == company_id)
    )
    n = (result.scalar() or 0) + 1
    return f"WFT{n:04d}"


async def _validate_active_user(user_id: int, db: AsyncSession, company_id: int) -> User:
    r = await db.execute(
        select(User).where(User.id == user_id, User.company_id == company_id, User.is_active == True)
    )
    u = r.scalar_one_or_none()
    if not u:
        raise HTTPException(status_code=404, detail=f"User {user_id} not found or inactive")
    return u


async def _get_workflow_task(task_id: int, db: AsyncSession, company_id: int) -> WorkflowTask:
    result = await db.execute(
        select(WorkflowTask)
        .options(selectinload(WorkflowTask.stages), selectinload(WorkflowTask.rounds))
        .where(WorkflowTask.id == task_id, WorkflowTask.company_id == company_id)
    )
    task = result.scalar_one_or_none()
    if not task:
        raise HTTPException(status_code=404, detail="Workflow task not found")
    return task


def _round_processed_seconds(r: WorkflowStageRound, as_of: datetime) -> int:
    if not r.started_at:
        return 0
    events = sorted(r.pause_log or [], key=lambda e: e["at"])
    cursor = r.started_at
    total = 0.0
    paused = False
    for e in events:
        at = datetime.fromisoformat(e["at"])
        if e.get("action") == "pause" and not paused:
            total += (at - cursor).total_seconds()
            paused = True
        elif e.get("action") == "resume" and paused:
            cursor = at
            paused = False
    if not paused:
        total += (as_of - cursor).total_seconds()
    return max(0, int(total))


async def _build_users_map(wtasks: List[WorkflowTask], db: AsyncSession, company_id: int) -> dict:
    user_ids = set()
    for t in wtasks:
        user_ids.add(t.created_by)
        user_ids.add(t.manager_id)
        for r in t.rounds:
            user_ids.add(r.assigned_by)
            user_ids.add(r.assigned_to)
    if not user_ids:
        return {}
    result = await db.execute(
        select(User).where(User.id.in_(user_ids), User.company_id == company_id)
    )
    return {u.id: u for u in result.scalars().all()}


def _stage_def_dict(s: WorkflowStageDef) -> dict:
    return {
        "id": s.id,
        "sequence": s.sequence,
        "name": s.name,
        "is_fixed": s.is_fixed,
    }


def _stage_round_dict(r: WorkflowStageRound, users_map: dict) -> dict:
    assigner = users_map.get(r.assigned_by)
    assignee = users_map.get(r.assigned_to)
    processed = r.processed_seconds if r.status == "completed" else _round_processed_seconds(r, utcnow())
    return {
        "id": r.id,
        "stage_def_id": r.stage_def_id,
        "assigned_by_id": r.assigned_by,
        "assigned_by_name": assigner.full_name if assigner else None,
        "assigned_to_id": r.assigned_to,
        "assigned_to_name": assignee.full_name if assignee else None,
        "assigned_at": r.assigned_at.isoformat() if r.assigned_at else None,
        "started_at": r.started_at.isoformat() if r.started_at else None,
        "ended_at": r.ended_at.isoformat() if r.ended_at else None,
        "is_paused": r.is_paused,
        "status": r.status,
        "processed_seconds": processed,
    }


def _workflow_task_dict(t: WorkflowTask, users_map: dict) -> dict:
    creator = users_map.get(t.created_by)
    manager = users_map.get(t.manager_id)
    stages_sorted = sorted(t.stages, key=lambda s: s.sequence)
    rounds_sorted = sorted(t.rounds, key=lambda r: r.id)
    current_stage = stages_sorted[t.current_stage_index] if t.current_stage_index < len(stages_sorted) else None
    return {
        "id": t.id,
        "code": t.code,
        "client_name": t.client_name,
        "title": t.title,
        "description": t.description,
        "created_by": t.created_by,
        "created_by_name": creator.full_name if creator else None,
        "manager_id": t.manager_id,
        "manager_name": manager.full_name if manager else None,
        "current_stage_index": t.current_stage_index,
        "current_stage_name": current_stage.name if current_stage else None,
        "state": t.state,
        "is_archived": t.is_archived,
        "created_at": t.created_at.isoformat() if t.created_at else None,
        "closed_at": t.closed_at.isoformat() if t.closed_at else None,
        "stages": [_stage_def_dict(s) for s in stages_sorted],
        "rounds": [_stage_round_dict(r, users_map) for r in rounds_sorted],
    }


def _can_view(task: WorkflowTask, user: User) -> bool:
    if user.role == "admin":
        return True
    if task.created_by == user.id or task.manager_id == user.id:
        return True
    return any(r.assigned_to == user.id for r in task.rounds)


# ── Endpoints ─────────────────────────────────────────────────────
@router.post("/")
async def create_workflow_task(
    data: WorkflowTaskCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "write")),
):
    if current_user.department != "Sales" and current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Only Sales staff can create Workflow Tasks")
    if not data.client_name.strip():
        raise HTTPException(status_code=400, detail="Client name is required")
    if not data.title.strip():
        raise HTTPException(status_code=400, detail="Title is required")

    await _validate_active_user(data.manager_id, db, company_id)

    code = await _wf_next_code(db, company_id)
    task = WorkflowTask(
        company_id=company_id,
        code=code,
        client_name=data.client_name.strip(),
        title=data.title.strip(),
        description=(data.description or None),
        created_by=current_user.id,
        manager_id=data.manager_id,
        current_stage_index=0,
        state="awaiting_manager",
    )
    db.add(task)
    await db.flush()

    stage_names = ["Development", "QA"] + [s.strip() for s in (data.extra_stages or []) if s.strip()]
    for i, name in enumerate(stage_names):
        db.add(WorkflowStageDef(
            company_id=company_id,
            workflow_task_id=task.id,
            sequence=i,
            name=name,
            is_fixed=i < 2,
        ))
    await db.flush()

    task = await _get_workflow_task(task.id, db, company_id)
    users_map = await _build_users_map([task], db, company_id)
    users_map[current_user.id] = current_user
    return _workflow_task_dict(task, users_map)


@router.get("/")
async def list_workflow_tasks(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "read")),
):
    result = await db.execute(
        select(WorkflowTask)
        .options(selectinload(WorkflowTask.stages), selectinload(WorkflowTask.rounds))
        .where(
            WorkflowTask.company_id == company_id,
            (WorkflowTask.created_by == current_user.id)
            | (WorkflowTask.manager_id == current_user.id)
        )
        .order_by(WorkflowTask.created_at.desc())
    )
    candidate_tasks = list(result.scalars().unique().all())

    active_round_result = await db.execute(
        select(WorkflowStageRound)
        .where(
            WorkflowStageRound.company_id == company_id,
            WorkflowStageRound.assigned_to == current_user.id,
            WorkflowStageRound.status.in_(["pending", "running", "paused"]),
        )
        .order_by(WorkflowStageRound.assigned_at.desc())
    )
    active_rounds = active_round_result.scalars().all()
    active_task_ids = {r.workflow_task_id for r in active_rounds}

    extra_task_ids = active_task_ids - {t.id for t in candidate_tasks}
    if extra_task_ids:
        extra_result = await db.execute(
            select(WorkflowTask)
            .options(selectinload(WorkflowTask.stages), selectinload(WorkflowTask.rounds))
            .where(WorkflowTask.id.in_(extra_task_ids), WorkflowTask.company_id == company_id)
        )
        candidate_tasks += list(extra_result.scalars().unique().all())

    users_map = await _build_users_map(candidate_tasks, db, company_id)
    tasks_by_id = {t.id: t for t in candidate_tasks}

    created_by_me = [t for t in candidate_tasks if t.created_by == current_user.id]
    awaiting_my_close = [t for t in created_by_me if t.state == "awaiting_close"]
    awaiting_my_assignment = [
        t for t in candidate_tasks
        if t.manager_id == current_user.id and t.state == "awaiting_manager"
    ]
    my_active_rounds = [
        {
            "round": _stage_round_dict(r, users_map),
            "task": _workflow_task_dict(tasks_by_id[r.workflow_task_id], users_map),
        }
        for r in active_rounds
        if r.workflow_task_id in tasks_by_id
    ]

    return {
        "created_by_me": [_workflow_task_dict(t, users_map) for t in created_by_me],
        "awaiting_my_close": [_workflow_task_dict(t, users_map) for t in awaiting_my_close],
        "awaiting_my_assignment": [_workflow_task_dict(t, users_map) for t in awaiting_my_assignment],
        "my_active_rounds": my_active_rounds,
    }


@router.get("/admin/all")
async def list_all_workflow_tasks(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "read")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    result = await db.execute(
        select(WorkflowTask)
        .options(selectinload(WorkflowTask.stages), selectinload(WorkflowTask.rounds))
        .where(WorkflowTask.company_id == company_id)
        .order_by(WorkflowTask.created_at.desc())
    )
    wtasks = result.scalars().unique().all()
    users_map = await _build_users_map(wtasks, db, company_id)
    return [_workflow_task_dict(t, users_map) for t in wtasks]


@router.get("/{task_id}")
async def get_workflow_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "read")),
):
    task = await _get_workflow_task(task_id, db, company_id)
    if not _can_view(task, current_user):
        raise HTTPException(status_code=403, detail="Access denied")
    users_map = await _build_users_map([task], db, company_id)
    return _workflow_task_dict(task, users_map)


@router.post("/{task_id}/stages/assign")
async def assign_stage(
    task_id: int,
    data: StageAssignPayload,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "write")),
):
    task = await _get_workflow_task(task_id, db, company_id)
    if current_user.id != task.manager_id:
        raise HTTPException(status_code=403, detail="Only the assigned manager can assign this stage")
    if task.is_archived:
        raise HTTPException(status_code=400, detail="This workflow task is closed")
    if task.state != "awaiting_manager":
        raise HTTPException(status_code=400, detail="This task is not awaiting a stage assignment")

    stages_sorted = sorted(task.stages, key=lambda s: s.sequence)
    if task.current_stage_index >= len(stages_sorted):
        raise HTTPException(status_code=400, detail="No more stages to assign")
    stage_def = stages_sorted[task.current_stage_index]

    developer = await _validate_active_user(data.assigned_to, db, company_id)

    db.add(WorkflowStageRound(
        company_id=company_id,
        workflow_task_id=task.id,
        stage_def_id=stage_def.id,
        assigned_by=current_user.id,
        assigned_to=developer.id,
        status="pending",
    ))
    task.state = "in_progress"
    db.add(task)
    await db.flush()

    task = await _get_workflow_task(task_id, db, company_id)
    users_map = await _build_users_map([task], db, company_id)
    return _workflow_task_dict(task, users_map)


async def _get_active_round_for_user(task: WorkflowTask, current_user: User) -> WorkflowStageRound:
    stages_sorted = sorted(task.stages, key=lambda s: s.sequence)
    if task.current_stage_index >= len(stages_sorted):
        raise HTTPException(status_code=400, detail="No active stage on this task")
    stage_def = stages_sorted[task.current_stage_index]
    rounds = [r for r in task.rounds if r.stage_def_id == stage_def.id and r.assigned_to == current_user.id]
    if not rounds:
        raise HTTPException(status_code=404, detail="No stage round assigned to you on this task")
    return rounds[0]


@router.post("/{task_id}/timer/start")
async def timer_start(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "write")),
):
    task = await _get_workflow_task(task_id, db, company_id)
    r = await _get_active_round_for_user(task, current_user)
    if r.status != "pending":
        raise HTTPException(status_code=400, detail="Timer already started")
    r.started_at = utcnow()
    r.status = "running"
    db.add(r)
    await db.flush()
    users_map = await _build_users_map([task], db, company_id)
    return _workflow_task_dict(await _get_workflow_task(task_id, db, company_id), users_map)


@router.post("/{task_id}/timer/pause")
async def timer_pause(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "write")),
):
    task = await _get_workflow_task(task_id, db, company_id)
    r = await _get_active_round_for_user(task, current_user)
    if r.status not in ("running", "paused"):
        raise HTTPException(status_code=400, detail="Timer is not running")

    log = list(r.pause_log or [])
    now_iso = utcnow().isoformat()
    if r.status == "running":
        log.append({"action": "pause", "at": now_iso})
        r.status = "paused"
        r.is_paused = True
    else:
        log.append({"action": "resume", "at": now_iso})
        r.status = "running"
        r.is_paused = False
    r.pause_log = log
    db.add(r)
    await db.flush()
    users_map = await _build_users_map([task], db, company_id)
    return _workflow_task_dict(await _get_workflow_task(task_id, db, company_id), users_map)


@router.post("/{task_id}/timer/end")
async def timer_end(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "write")),
):
    task = await _get_workflow_task(task_id, db, company_id)
    r = await _get_active_round_for_user(task, current_user)
    if r.status not in ("running", "paused"):
        raise HTTPException(status_code=400, detail="Timer is not running")

    now = utcnow()
    r.ended_at = now
    r.processed_seconds = _round_processed_seconds(r, now)
    r.status = "completed"
    r.is_paused = False
    db.add(r)

    stages_sorted = sorted(task.stages, key=lambda s: s.sequence)
    task.current_stage_index += 1
    if task.current_stage_index < len(stages_sorted):
        task.state = "awaiting_manager"
    else:
        task.state = "awaiting_close"
    db.add(task)
    await db.flush()

    users_map = await _build_users_map([task], db, company_id)
    return _workflow_task_dict(await _get_workflow_task(task_id, db, company_id), users_map)


@router.post("/{task_id}/close")
async def close_workflow_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "write")),
):
    task = await _get_workflow_task(task_id, db, company_id)
    if current_user.id != task.created_by:
        raise HTTPException(status_code=403, detail="Only the creator can close this task")
    if task.state != "awaiting_close":
        raise HTTPException(status_code=400, detail="This task is not awaiting close")

    task.state = "closed"
    task.is_archived = True
    task.closed_at = utcnow()
    db.add(task)
    await db.flush()

    users_map = await _build_users_map([task], db, company_id)
    return _workflow_task_dict(await _get_workflow_task(task_id, db, company_id), users_map)
