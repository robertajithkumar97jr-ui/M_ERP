from fastapi import APIRouter, Depends, Query
from typing import Optional
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, or_

from app.core.database import get_db
from app.core.api_key_auth import require_scope
from app.models import User

router = APIRouter()


@router.get("/staff", summary="Active staff — name and designation")
async def list_staff(
    search: Optional[str] = Query(None, description="Filter by name or department"),
    department: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    key=Depends(require_scope("staff:read")),
):
    # `key` (the ExternalAPIKey record from require_scope/verify_api_key)
    # carries its own company_id — that IS the tenant this request is scoped
    # to. Never trust a caller-supplied company_id for this; the key itself
    # is the sole source of truth for which tenant's data may be returned.
    q = (
        select(
            User.id, User.emp_id, User.full_name, User.designation, User.department,
            User.photo_url, User.role, User.email, User.phone,
        )
        .where(
            User.company_id == key.company_id,
            User.is_active == True,
            User.is_archived == False,
        )
    )
    if department:
        q = q.where(User.department.ilike(f"%{department}%"))
    if search:
        q = q.where(
            or_(
                User.full_name.ilike(f"%{search}%"),
                User.department.ilike(f"%{search}%"),
            )
        )
    q = q.order_by(User.full_name)
    result = await db.execute(q)
    return [
        {
            "id": r.id,
            "emp_id": r.emp_id,
            "full_name": r.full_name,
            "designation": r.designation,
            "department": r.department,
            "photo_url": r.photo_url,
            "role": r.role,
            "email": r.email,
            "phone": r.phone,
        }
        for r in result
    ]
