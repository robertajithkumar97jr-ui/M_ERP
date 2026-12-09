from datetime import date
from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.security import require_module_access, get_current_company_id
from app.core.ws_manager import manager
from app.models import User, Task, TaskRound

router = APIRouter()


async def _notify_assignment(db: AsyncSession, task: Task, assigner: User, assignee_ids: List[int]):
    """Push a real-time 'new task' event to each newly-assigned user so it can
    pop a desktop notification while they have the intranet open."""
    if not assignee_ids:
        return
    await db.commit()
    await manager.broadcast(assignee_ids, {
        "type": "task_assigned",
        "task_id": task.id,
        "code": task.code,
        "title": task.title,
        "due_date": str(task.due_date) if task.due_date else None,
        "assigned_by_name": assigner.full_name,
    })


# ── Pydantic models ───────────────────────────────────────────────
class TaskCreate(BaseModel):
    title: str
    description: Optional[str] = None
    due_date: Optional[date] = None
    assigned_to: Optional[List[int]] = None


class TaskUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    due_date: Optional[date] = None
    assigned_to: Optional[List[int]] = None


class PushPayload(BaseModel):
    assigned_to: List[int]
    due_date: Optional[date] = None


class CompletePayload(BaseModel):
    completed_at: date
    remarks: Optional[str] = None
    forward_to: Optional[List[int]] = None
    forward_due_date: Optional[date] = None
    close_task: bool = False


# ── Serialization helpers ─────────────────────────────────────────
def _round_dict(r: TaskRound, users_map: dict) -> dict:
    assigner = users_map.get(r.assigned_by)
    assignee = users_map.get(r.assigned_to)
    return {
        "id": r.id,
        "round_number": r.round_number,
        "assigned_by_id": r.assigned_by,
        "assigned_by_name": assigner.full_name if assigner else None,
        "assigned_to_id": r.assigned_to,
        "assigned_to_name": assignee.full_name if assignee else None,
        "assigned_to_department": assignee.department if assignee else None,
        "assigned_at": r.assigned_at.isoformat() if r.assigned_at else None,
        "due_date": str(r.due_date) if r.due_date else None,
        "completed_at": str(r.completed_at) if r.completed_at else None,
        "remarks": r.remarks,
        "status": r.status,
    }


def _task_status(t: Task) -> str:
    if t.is_archived:
        return "archived"
    if not t.rounds:
        return "draft"
    if any(r.status == "pending" for r in t.rounds):
        return "assigned"
    return "returned"


def _task_dict(t: Task, users_map: dict) -> dict:
    rounds_sorted = sorted(t.rounds, key=lambda r: (r.round_number, r.id))
    rounds_data = [_round_dict(r, users_map) for r in rounds_sorted]
    pending = [r for r in t.rounds if r.status == "pending"]
    pending_data = [_round_dict(r, users_map) for r in sorted(pending, key=lambda r: r.id)]
    creator = users_map.get(t.created_by)
    return {
        "id": t.id,
        "code": t.code,
        "title": t.title,
        "description": t.description,
        "created_by": t.created_by,
        "created_by_name": creator.full_name if creator else None,
        "created_at": t.created_at.isoformat() if t.created_at else None,
        "due_date": str(t.due_date) if t.due_date else None,
        "is_archived": t.is_archived,
        "status": _task_status(t),
        "rounds": rounds_data,
        "latest_round": rounds_data[-1] if rounds_data else None,
        "pending_rounds": pending_data,
    }


async def _build_users_map(tasks_list, db: AsyncSession, company_id: int) -> dict:
    user_ids = set()
    for t in tasks_list:
        user_ids.add(t.created_by)
        for r in t.rounds:
            user_ids.add(r.assigned_by)
            user_ids.add(r.assigned_to)
    if not user_ids:
        return {}
    result = await db.execute(
        select(User).where(User.id.in_(user_ids), User.company_id == company_id)
    )
    return {u.id: u for u in result.scalars().all()}


async def _next_code(db: AsyncSession, company_id: int) -> str:
    # Task.code is unique per-company (see uq_tasks_company_code) — the
    # running sequence must therefore be scoped to this tenant, not global.
    result = await db.execute(
        select(func.count()).select_from(Task).where(Task.company_id == company_id)
    )
    n = (result.scalar() or 0) + 1
    return f"TASK{n:04d}"


async def _get_task(task_id: int, db: AsyncSession, company_id: int) -> Task:
    result = await db.execute(
        select(Task)
        .options(selectinload(Task.rounds))
        .where(Task.id == task_id, Task.company_id == company_id)
    )
    task = result.scalar_one_or_none()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


async def _validate_users(user_ids: List[int], db: AsyncSession, company_id: int) -> List[User]:
    users = []
    for uid in user_ids:
        r = await db.execute(
            select(User).where(User.id == uid, User.company_id == company_id, User.is_active == True)
        )
        u = r.scalar_one_or_none()
        if not u:
            raise HTTPException(status_code=404, detail=f"User {uid} not found or inactive")
        users.append(u)
    return users


# ── Endpoints ─────────────────────────────────────────────────────
@router.get("/admin/all")
async def list_all_tasks(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "read")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    result = await db.execute(
        select(Task)
        .options(selectinload(Task.rounds))
        .where(Task.company_id == company_id)
        .order_by(Task.created_at.desc())
    )
    tasks = result.scalars().all()
    users_map = await _build_users_map(tasks, db, company_id)
    return [_task_dict(t, users_map) for t in tasks]


@router.get("/assignable-users")
async def get_assignable_users(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "read")),
):
    result = await db.execute(
        select(User)
        .where(User.company_id == company_id, User.is_active == True)
        .order_by(User.full_name)
    )
    return [
        {"id": u.id, "full_name": u.full_name, "department": u.department, "role": u.role}
        for u in result.scalars().all()
    ]


@router.get("/assigned-count")
async def assigned_count(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "read")),
):
    result = await db.execute(
        select(func.count()).select_from(TaskRound)
        .where(
            TaskRound.company_id == company_id,
            TaskRound.assigned_to == current_user.id,
            TaskRound.status == "pending",
        )
    )
    return {"count": result.scalar() or 0}


@router.get("/")
async def list_tasks(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "read")),
):
    my_result = await db.execute(
        select(Task)
        .options(selectinload(Task.rounds))
        .where(Task.company_id == company_id, Task.created_by == current_user.id)
        .order_by(Task.created_at.desc())
    )
    my_tasks = my_result.scalars().all()

    assigned_rounds_result = await db.execute(
        select(TaskRound)
        .where(
            TaskRound.company_id == company_id,
            TaskRound.assigned_to == current_user.id,
            TaskRound.status == "pending",
        )
        .order_by(TaskRound.assigned_at.desc())
    )
    assigned_rounds = assigned_rounds_result.scalars().all()

    assigned_task_ids = list({r.task_id for r in assigned_rounds})
    assigned_tasks_map: dict[int, Task] = {}
    if assigned_task_ids:
        at_result = await db.execute(
            select(Task)
            .options(selectinload(Task.rounds))
            .where(Task.id.in_(assigned_task_ids), Task.company_id == company_id)
        )
        assigned_tasks_map = {t.id: t for t in at_result.scalars().all()}

    all_tasks = list(my_tasks) + list(assigned_tasks_map.values())
    users_map = await _build_users_map(all_tasks, db, company_id)

    return {
        "my_tasks": [_task_dict(t, users_map) for t in my_tasks],
        "assigned_to_me": [
            {
                "round": _round_dict(r, users_map),
                "task": _task_dict(assigned_tasks_map[r.task_id], users_map),
            }
            for r in assigned_rounds
            if r.task_id in assigned_tasks_map
        ],
    }


@router.post("/")
async def create_task(
    data: TaskCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "write")),
):
    assignee_ids = data.assigned_to or []
    assignees = await _validate_users(assignee_ids, db, company_id)

    code = await _next_code(db, company_id)
    task = Task(
        company_id=company_id,
        code=code,
        title=data.title,
        description=data.description,
        due_date=data.due_date,
        created_by=current_user.id,
    )
    db.add(task)
    await db.flush()

    for assignee in assignees:
        db.add(TaskRound(
            company_id=company_id,
            task_id=task.id,
            round_number=1,
            assigned_by=current_user.id,
            assigned_to=assignee.id,
            due_date=data.due_date,
            status="pending",
        ))
    if assignees:
        await db.flush()

    await _notify_assignment(db, task, current_user, [a.id for a in assignees])

    task = await _get_task(task.id, db, company_id)
    users_map = await _build_users_map([task], db, company_id)
    users_map[current_user.id] = current_user
    return _task_dict(task, users_map)


@router.put("/{task_id}")
async def update_task(
    task_id: int,
    data: TaskUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "write")),
):
    task = await _get_task(task_id, db, company_id)
    if task.created_by != current_user.id:
        raise HTTPException(status_code=403, detail="Only task creator can edit")
    if task.is_archived:
        raise HTTPException(status_code=400, detail="Cannot edit archived task")

    if data.title is not None:
        task.title = data.title
    if data.description is not None:
        task.description = data.description
    if data.due_date is not None:
        task.due_date = data.due_date
    db.add(task)

    new_assignees: List[User] = []
    if data.assigned_to:
        if task.rounds:
            raise HTTPException(status_code=400, detail="Task is already assigned; use Assign Next Round instead")
        new_assignees = await _validate_users(data.assigned_to, db, company_id)
        for assignee in new_assignees:
            db.add(TaskRound(
                company_id=company_id,
                task_id=task.id,
                round_number=1,
                assigned_by=current_user.id,
                assigned_to=assignee.id,
                due_date=task.due_date,
                status="pending",
            ))
    await db.flush()

    if new_assignees:
        await _notify_assignment(db, task, current_user, [a.id for a in new_assignees])

    task = await _get_task(task_id, db, company_id)
    users_map = await _build_users_map([task], db, company_id)
    return _task_dict(task, users_map)


@router.post("/{task_id}/archive")
async def archive_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "write")),
):
    task = await _get_task(task_id, db, company_id)
    if task.created_by != current_user.id:
        raise HTTPException(status_code=403, detail="Only task creator can archive")
    task.is_archived = True
    db.add(task)
    return {"message": "Task archived"}


@router.post("/{task_id}/restore")
async def restore_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "write")),
):
    task = await _get_task(task_id, db, company_id)
    if current_user.role != "admin" and task.created_by != current_user.id:
        raise HTTPException(status_code=403, detail="Access denied")
    task.is_archived = False
    db.add(task)
    return {"message": "Task restored"}


@router.delete("/{task_id}")
async def delete_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "write")),
):
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    task = await _get_task(task_id, db, company_id)
    await db.delete(task)
    return {"message": "Task deleted"}


@router.post("/{task_id}/push")
async def push_task(
    task_id: int,
    data: PushPayload,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "write")),
):
    task = await _get_task(task_id, db, company_id)
    if task.created_by != current_user.id:
        raise HTTPException(status_code=403, detail="Only task creator can push")
    if task.is_archived:
        raise HTTPException(status_code=400, detail="Cannot push archived task")
    if _task_status(task) == "assigned":
        raise HTTPException(status_code=400, detail="Task still has pending assignees")
    if not data.assigned_to:
        raise HTTPException(status_code=400, detail="Select at least one assignee")

    assignees = await _validate_users(data.assigned_to, db, company_id)
    next_round = max((r.round_number for r in task.rounds), default=0) + 1

    for assignee in assignees:
        db.add(TaskRound(
            company_id=company_id,
            task_id=task.id,
            round_number=next_round,
            assigned_by=current_user.id,
            assigned_to=assignee.id,
            due_date=data.due_date,
            status="pending",
        ))
    await db.flush()

    await _notify_assignment(db, task, current_user, [a.id for a in assignees])

    task = await _get_task(task_id, db, company_id)
    users_map = await _build_users_map([task], db, company_id)
    return _task_dict(task, users_map)


@router.post("/{task_id}/complete")
async def complete_round(
    task_id: int,
    data: CompletePayload,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("task_manager", "write")),
):
    task = await _get_task(task_id, db, company_id)
    if task.is_archived:
        raise HTTPException(status_code=400, detail="This task has been closed")

    pending = [r for r in task.rounds if r.status == "pending" and r.assigned_to == current_user.id]
    if not pending:
        raise HTTPException(status_code=400, detail="No pending round assigned to you")

    latest = max(pending, key=lambda r: r.round_number)
    latest.status = "completed"
    latest.completed_at = data.completed_at
    latest.remarks = data.remarks
    db.add(latest)
    await db.flush()

    if data.forward_to:
        forward_assignees = await _validate_users(data.forward_to, db, company_id)
        next_round = latest.round_number + 1
        for assignee in forward_assignees:
            db.add(TaskRound(
                company_id=company_id,
                task_id=task.id,
                round_number=next_round,
                assigned_by=current_user.id,
                assigned_to=assignee.id,
                due_date=data.forward_due_date,
                status="pending",
            ))
        await db.flush()
        await _notify_assignment(db, task, current_user, [a.id for a in forward_assignees])
    elif data.close_task:
        task.is_archived = True
        db.add(task)
        await db.flush()

    task = await _get_task(task_id, db, company_id)
    users_map = await _build_users_map([task], db, company_id)
    return _task_dict(task, users_map)
