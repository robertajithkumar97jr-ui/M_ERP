import secrets
from typing import List
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel

from app.core.database import get_db
from app.core.security import require_admin, get_current_company_id
from app.core.api_key_auth import hash_api_key
from app.models import User, ExternalAPIKey

router = APIRouter()

VALID_SCOPES = {"staff:read", "students:read"}


class KeyCreate(BaseModel):
    app_name: str
    scopes: List[str]


@router.post("/keys", summary="Issue a new gudBro API key (admin only)")
async def create_api_key(
    data: KeyCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin),
):
    invalid = set(data.scopes) - VALID_SCOPES
    if invalid:
        raise HTTPException(status_code=400, detail=f"Unknown scopes: {sorted(invalid)}. Valid: {sorted(VALID_SCOPES)}")

    raw_key = secrets.token_urlsafe(40)
    # A key belongs to exactly one tenant (the admin's own company) — this is
    # what lets staff.py/students.py later recover "which company is this
    # webhook/request for" purely from the key, with no other input needed.
    record = ExternalAPIKey(
        company_id=company_id,
        app_name=data.app_name.strip(),
        key_hash=hash_api_key(raw_key),
        scopes=data.scopes,
        created_by=current_user.id,
    )
    db.add(record)
    await db.flush()
    return {
        "id": record.id,
        "app_name": record.app_name,
        "scopes": record.scopes,
        "api_key": raw_key,
        "warning": "Save this key now — it will NOT be shown again.",
    }


@router.get("/keys", summary="List all issued API keys (admin only)")
async def list_api_keys(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
):
    result = await db.execute(
        select(ExternalAPIKey)
        .where(ExternalAPIKey.company_id == company_id)
        .order_by(ExternalAPIKey.created_at.desc())
    )
    return [
        {
            "id": k.id,
            "app_name": k.app_name,
            "scopes": k.scopes,
            "is_active": k.is_active,
            "last_used_at": k.last_used_at.isoformat() if k.last_used_at else None,
            "created_at": k.created_at.isoformat() if k.created_at else None,
        }
        for k in result.scalars()
    ]


@router.delete("/keys/{key_id}", summary="Revoke an API key (admin only)")
async def revoke_api_key(
    key_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
):
    result = await db.execute(
        select(ExternalAPIKey).where(
            ExternalAPIKey.id == key_id, ExternalAPIKey.company_id == company_id
        )
    )
    key = result.scalar_one_or_none()
    if not key:
        raise HTTPException(status_code=404, detail="API key not found")
    key.is_active = False
    db.add(key)
    return {"detail": f"API key for '{key.app_name}' has been revoked"}
