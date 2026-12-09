from typing import Optional, List
import os, uuid, shutil
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel

from app.core.database import get_db
from app.core.config import settings
from app.core.security import (
    get_current_user, require_admin, require_admin_hr, require_admin_hr_dm,
    require_module_access, get_current_company_id,
)
from app.models import User, Policy, NewsEvent, HRNotification
from app.services.app_settings import ALLOWED_KEYS, get_app_setting, set_app_setting
from app.services.skillmap_modules import get_skillmap_modules

router = APIRouter()


# ── SkillMap module registry (drives the SkillMaP sidebar/routes) ──
@router.get("/skillmap-modules")
async def list_skillmap_modules(
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(get_current_user),
):
    return {"modules": await get_skillmap_modules(company_id)}


# ── SkillMap integration settings (DB fallback for .env) ───────────
class AppSettingUpdate(BaseModel):
    value: str


@router.get("/skillmap-settings")
async def get_skillmap_settings(
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
):
    result = {}
    for key in sorted(ALLOWED_KEYS):
        env_value = getattr(settings, key, "")
        db_value = await get_app_setting(company_id, key)
        active = env_value or db_value or ""
        result[key] = {
            "configured": bool(active),
            "source": "env" if env_value else ("db" if db_value else None),
            "preview": (active[:4] + "…") if active else None,
        }
    return result


@router.put("/skillmap-settings/{key}")
async def set_skillmap_setting(
    key: str,
    data: AppSettingUpdate,
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
):
    if key not in ALLOWED_KEYS:
        raise HTTPException(status_code=400, detail=f"Unknown key. Allowed: {sorted(ALLOWED_KEYS)}")
    await set_app_setting(company_id, key, data.value.strip())
    return {"ok": True}


# ── Policies ──────────────────────────────────────────────────────
class PolicyCreate(BaseModel):
    title: str
    content: Optional[str] = None


@router.get("/policies")
async def list_policies(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_module_access("policies", "read")),
):
    result = await db.execute(
        select(Policy)
        .where(Policy.company_id == company_id, Policy.is_active == True)
        .order_by(Policy.code)
    )
    return [
        {"id": p.id, "code": p.code, "title": p.title,
         "content": p.content, "file_url": p.file_url,
         "created_at": p.created_at.isoformat() if p.created_at else None}
        for p in result.scalars()
    ]


@router.post("/policies")
async def create_policy(
    data: PolicyCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("policies", "write")),
):
    from sqlalchemy import func
    count_result = await db.execute(
        select(func.count()).select_from(Policy).where(Policy.company_id == company_id)
    )
    n = (count_result.scalar() or 0) + 1
    code = f"IATT {n:03d}"
    p = Policy(company_id=company_id, code=code, title=data.title, content=data.content,
               created_by=current_user.id)
    db.add(p)
    return {"id": p.id, "code": code, "title": p.title}


@router.post("/policies/{policy_id}/upload")
async def upload_policy_doc(
    policy_id: int,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("policies", "write")),
):
    result = await db.execute(
        select(Policy).where(Policy.id == policy_id, Policy.company_id == company_id)
    )
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(status_code=404, detail="Policy not found")

    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in (".pdf", ".docx", ".doc"):
        raise HTTPException(status_code=400, detail="Only PDF/DOCX allowed")

    fname = f"policy_{policy_id}_{uuid.uuid4().hex[:6]}{ext}"
    path = os.path.join(settings.MEDIA_DIR, "docs", fname)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        shutil.copyfileobj(file.file, f)

    p.file_url = f"/media/docs/{fname}"
    db.add(p)
    return {"file_url": p.file_url}


class PolicyUpdate(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None


@router.put("/policies/{policy_id}")
async def update_policy(
    policy_id: int,
    data: PolicyUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("policies", "write")),
):
    result = await db.execute(
        select(Policy).where(Policy.id == policy_id, Policy.company_id == company_id)
    )
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(status_code=404, detail="Policy not found")
    if data.title is not None:
        p.title = data.title
    if data.content is not None:
        p.content = data.content
    db.add(p)
    return {"id": p.id, "code": p.code, "title": p.title,
            "content": p.content, "file_url": p.file_url}


@router.delete("/policies/{policy_id}")
async def delete_policy(
    policy_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("policies", "write")),
):
    result = await db.execute(
        select(Policy).where(Policy.id == policy_id, Policy.company_id == company_id)
    )
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(status_code=404, detail="Not found")
    p.is_active = False
    db.add(p)
    return {"message": "Policy removed"}


# ── News & Events ─────────────────────────────────────────────────
class NewsCreate(BaseModel):
    event_type: str         # event | news | birthday
    title: str
    description: Optional[str] = None
    event_date: Optional[str] = None


@router.get("/news-events")
async def list_news_events(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_module_access("news_events", "read")),
):
    result = await db.execute(
        select(NewsEvent)
        .where(NewsEvent.company_id == company_id, NewsEvent.is_active == True)
        # newest event date first; undated events fall to the bottom
        .order_by(NewsEvent.event_date.desc().nullslast(), NewsEvent.created_at.desc())
        .limit(50)
    )
    return [
        {"id": e.id, "event_type": e.event_type, "title": e.title,
         "description": e.description, "event_date": str(e.event_date) if e.event_date else None,
         "photo_urls": e.photo_urls or [],
         "created_at": e.created_at.isoformat() if e.created_at else None}
        for e in result.scalars()
    ]


@router.post("/news-events")
async def create_news_event(
    data: NewsCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_dm),
    _rights: User = Depends(require_module_access("news_events", "write")),
):
    from datetime import date as dt
    event_date = dt.fromisoformat(data.event_date[:10]) if data.event_date else None
    e = NewsEvent(
        company_id=company_id,
        event_type=data.event_type, title=data.title,
        description=data.description, event_date=event_date,
        created_by=current_user.id,
    )
    db.add(e)
    await db.flush()  # get auto-generated id before returning
    return {"id": e.id, "title": e.title}


@router.put("/news-events/{event_id}")
async def update_news_event(
    event_id: int,
    data: NewsCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_dm),
    _rights: User = Depends(require_module_access("news_events", "write")),
):
    result = await db.execute(
        select(NewsEvent).where(NewsEvent.id == event_id, NewsEvent.company_id == company_id)
    )
    e = result.scalar_one_or_none()
    if not e:
        raise HTTPException(status_code=404, detail="Event not found")
    from datetime import date as dt
    e.event_type = data.event_type
    e.title = data.title
    e.description = data.description
    e.event_date = dt.fromisoformat(data.event_date[:10]) if data.event_date else None
    db.add(e)
    return {"id": e.id, "title": e.title}


@router.delete("/news-events/{event_id}")
async def delete_news_event(
    event_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_dm),
    _rights: User = Depends(require_module_access("news_events", "write")),
):
    result = await db.execute(
        select(NewsEvent).where(NewsEvent.id == event_id, NewsEvent.company_id == company_id)
    )
    e = result.scalar_one_or_none()
    if not e:
        raise HTTPException(status_code=404, detail="Event not found")
    e.is_active = False
    db.add(e)
    return {"message": "Deleted"}


@router.post("/news-events/{event_id}/photos")
async def upload_event_photos(
    event_id: int,
    files: List[UploadFile] = File(...),
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr),
    _rights: User = Depends(require_module_access("news_events", "write")),
):
    result = await db.execute(
        select(NewsEvent).where(NewsEvent.id == event_id, NewsEvent.company_id == company_id)
    )
    e = result.scalar_one_or_none()
    if not e:
        raise HTTPException(status_code=404, detail="Event not found")

    urls = list(e.photo_urls or [])
    for file in files:
        ext = os.path.splitext(file.filename)[1].lower()
        if ext not in (".jpg", ".jpeg", ".png", ".webp"):
            continue
        fname = f"event_{event_id}_{uuid.uuid4().hex[:8]}{ext}"
        path = os.path.join(settings.MEDIA_DIR, "events", fname)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            shutil.copyfileobj(file.file, f)
        urls.append(f"/media/events/{fname}")

    e.photo_urls = urls
    db.add(e)
    return {"photo_urls": urls}


# ── HR Notifications ──────────────────────────────────────────────
class NotifCreate(BaseModel):
    notif_type: str         # notification | news | policy_update
    title: str
    body: str


@router.get("/notifications")
async def list_notifications(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(get_current_user),
):
    result = await db.execute(
        select(HRNotification)
        .where(HRNotification.company_id == company_id, HRNotification.is_active == True)
        .order_by(HRNotification.created_at.desc())
        .limit(20)
    )
    return [
        {"id": n.id, "notif_type": n.notif_type, "title": n.title,
         "body": n.body, "created_at": n.created_at.isoformat() if n.created_at else None}
        for n in result.scalars()
    ]


@router.post("/notifications")
async def post_notification(
    data: NotifCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
):
    if current_user.role not in ("admin", "hr"):
        raise HTTPException(status_code=403, detail="Only Admin and HR can post notifications")
    n = HRNotification(
        company_id=company_id,
        notif_type=data.notif_type, title=data.title,
        body=data.body, created_by=current_user.id,
    )
    db.add(n)
    return {"id": n.id, "title": n.title}


@router.put("/notifications/{notif_id}")
async def update_notification(
    notif_id: int,
    data: NotifCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
):
    if current_user.role not in ("admin", "hr"):
        raise HTTPException(status_code=403, detail="Access denied")
    result = await db.execute(
        select(HRNotification).where(
            HRNotification.id == notif_id, HRNotification.company_id == company_id
        )
    )
    n = result.scalar_one_or_none()
    if not n:
        raise HTTPException(status_code=404, detail="Not found")
    n.notif_type = data.notif_type
    n.title = data.title
    n.body = data.body
    db.add(n)
    return {"id": n.id, "notif_type": n.notif_type, "title": n.title, "body": n.body}


@router.delete("/notifications/{notif_id}")
async def delete_notification(
    notif_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(get_current_user),
):
    if current_user.role not in ("admin", "hr"):
        raise HTTPException(status_code=403, detail="Access denied")
    result = await db.execute(
        select(HRNotification).where(
            HRNotification.id == notif_id, HRNotification.company_id == company_id
        )
    )
    n = result.scalar_one_or_none()
    if not n:
        raise HTTPException(status_code=404, detail="Not found")
    n.is_active = False
    db.add(n)
    return {"message": "Deleted"}
