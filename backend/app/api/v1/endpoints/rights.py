"""
Rights: admin-configurable module permission matrix (role x module -> level),
scoped per-company — each tenant configures its own matrix independently
(RightsMatrixEntry is unique on (company_id, role, module_key)).
"""
from __future__ import annotations
from typing import Dict

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user, require_admin, invalidate_rights_cache, get_current_company_id
from app.core.rights import MODULES, MODULE_KEYS, ROLES
from app.models import User, RightsMatrixEntry, CompanyModuleGrant

router = APIRouter()


# ── Schemas ────────────────────────────────────────────────────────

class MatrixUpdate(BaseModel):
    rights: Dict[str, Dict[str, str]]  # { module_key: { role: level } }


# ── Routes ─────────────────────────────────────────────────────────

@router.get("/modules")
async def list_modules(
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """Only returns modules this company has actually been granted (base +
    any purchased add-ons) — a company that never bought SkillMaP never even
    sees it as a configurable row on its own Rights page."""
    granted_result = await db.execute(
        select(CompanyModuleGrant.module_key).where(CompanyModuleGrant.company_id == company_id)
    )
    granted = {row[0] for row in granted_result.all()}
    return [
        {"key": m.key, "label": m.label, "group": m.group, "order": m.order}
        for m in MODULES
        if m.key in granted
    ]


@router.get("/my-permissions")
async def my_permissions(
    current_user: User = Depends(get_current_user),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    if current_user.role.lower() == "admin":
        return {m.key: "write" for m in MODULES}

    result = await db.execute(
        select(RightsMatrixEntry).where(
            RightsMatrixEntry.company_id == company_id,
            RightsMatrixEntry.role == current_user.role.lower(),
        )
    )
    rows = {r.module_key: r.level for r in result.scalars().all()}
    return {m.key: rows.get(m.key, "none") for m in MODULES}


@router.get("/matrix")
async def get_matrix(
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(RightsMatrixEntry).where(RightsMatrixEntry.company_id == company_id)
    )
    rows = result.scalars().all()
    rights: Dict[str, Dict[str, str]] = {m.key: {} for m in MODULES}
    for r in rows:
        if r.module_key in rights:
            rights[r.module_key][r.role] = r.level

    return {
        "modules": [
            {"key": m.key, "label": m.label, "group": m.group, "order": m.order}
            for m in MODULES
        ],
        "roles": ROLES,
        "rights": rights,
    }


@router.put("/matrix")
async def update_matrix(
    payload: MatrixUpdate,
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    valid_levels = {"write", "read", "none"}

    for module_key, role_levels in payload.rights.items():
        if module_key not in MODULE_KEYS:
            raise HTTPException(status_code=400, detail=f"Unknown module_key: {module_key}")
        for role, level in role_levels.items():
            if role not in ROLES:
                raise HTTPException(status_code=400, detail=f"Unknown role: {role}")
            if level not in valid_levels:
                raise HTTPException(status_code=400, detail=f"Invalid level: {level}")

    existing_result = await db.execute(
        select(RightsMatrixEntry).where(RightsMatrixEntry.company_id == company_id)
    )
    existing = {(r.role, r.module_key): r for r in existing_result.scalars().all()}

    for module_key, role_levels in payload.rights.items():
        for role, level in role_levels.items():
            entry = existing.get((role, module_key))
            if entry:
                entry.level = level
                entry.updated_by = current_user.id
            else:
                db.add(RightsMatrixEntry(
                    company_id=company_id, role=role, module_key=module_key,
                    level=level, updated_by=current_user.id,
                ))

    await db.commit()
    invalidate_rights_cache(company_id)
    return {"ok": True}
