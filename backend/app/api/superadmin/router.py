"""
Super Admin surface: a portal-wide, hardcoded account (see app/seed/seed_super_admin.py)
that oversees every tenant's signup/approval lifecycle but never touches tenant
business data directly. Fully separate auth path from tenant Users — see
app/core/security.py's get_current_super_admin.
"""
import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import verify_password, create_access_token, hash_password, get_current_super_admin
from app.core.email import get_email_service
from app.models import (
    SuperAdmin, Company, CompanySubscription, Plan, CompanyModuleGrant,
    ModuleCatalog, User, SuperAdminAuditLog,
)
from app.seed.seed_company_defaults import run as seed_company_defaults

router = APIRouter()


class SuperAdminToken(BaseModel):
    access_token: str
    token_type: str
    admin: dict


@router.post("/login", response_model=SuperAdminToken)
async def superadmin_login(
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(SuperAdmin).where(SuperAdmin.username == form_data.username))
    admin = result.scalar_one_or_none()
    if not admin or not admin.is_active or not verify_password(form_data.password, admin.password_hash):
        raise HTTPException(status_code=401, detail="Incorrect username or password")

    token = create_access_token(data={"sub": str(admin.id), "sa": True})
    return {
        "access_token": token,
        "token_type": "bearer",
        "admin": {"id": admin.id, "username": admin.username, "full_name": admin.full_name},
    }


async def _registration_row(db: AsyncSession, company: Company) -> dict:
    sub_result = await db.execute(
        select(CompanySubscription, Plan)
        .join(Plan, Plan.id == CompanySubscription.plan_id)
        .where(CompanySubscription.company_id == company.id)
    )
    row = sub_result.first()
    sub, plan = (row[0], row[1]) if row else (None, None)

    licenses_used_result = await db.execute(
        select(func.count()).select_from(User).where(
            User.company_id == company.id, User.is_archived == False,  # noqa: E712
        )
    )
    licenses_used = licenses_used_result.scalar() or 0

    base_modules_result = await db.execute(select(ModuleCatalog.key).where(ModuleCatalog.category == "base"))
    base_modules = [r[0] for r in base_modules_result.all()]

    addon_result = await db.execute(
        select(ModuleCatalog.key)
        .join(CompanyModuleGrant, CompanyModuleGrant.module_key == ModuleCatalog.key)
        .where(
            CompanyModuleGrant.company_id == company.id,
            CompanyModuleGrant.source == "addon_purchase",
            ModuleCatalog.excluded_from_addon_tracking == False,  # noqa: E712
        )
    )
    addon_modules_added = [r[0] for r in addon_result.all()]

    return {
        "company_id": company.id,
        "company_slug": company.slug,
        "company_name": company.display_name,
        "industry": company.industry,
        "admin_contact_name": company.contact_name,
        "admin_email": company.contact_email,
        "admin_phone": company.contact_phone,
        "plan_code": plan.code if plan else None,
        "plan_name": plan.name if plan else None,
        "billing_period": sub.billing_period if sub else None,
        "licenses_purchased": sub.licenses_purchased if sub else 0,
        "licenses_used": licenses_used,
        "amount_claimed_inr": float(sub.amount_claimed_inr) if sub and sub.amount_claimed_inr is not None else None,
        "payment_status": sub.payment_status if sub else None,
        "payment_date": str(sub.payment_date) if sub and sub.payment_date else None,
        "payment_reference": sub.payment_reference if sub else None,
        "base_modules": base_modules,
        "addon_modules_added": addon_modules_added,
        "status": company.status,
        "submitted_at": company.created_at.isoformat() if company.created_at else None,
        "activated_at": company.activated_at.isoformat() if company.activated_at else None,
    }


@router.get("/registrations")
async def list_registrations(
    status: str = Query("all", pattern="^(pending|active|rejected|suspended|all)$"),
    _: SuperAdmin = Depends(get_current_super_admin),
    db: AsyncSession = Depends(get_db),
):
    q = select(Company).where(Company.is_internal == False)  # noqa: E712
    if status != "all":
        q = q.where(Company.status == status)
    q = q.order_by(Company.created_at.desc())
    result = await db.execute(q)
    companies = result.scalars().all()
    return [await _registration_row(db, c) for c in companies]


async def _get_pending_company(db: AsyncSession, company_id: int) -> Company:
    result = await db.execute(select(Company).where(Company.id == company_id))
    company = result.scalar_one_or_none()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    return company


@router.post("/registrations/{company_id}/approve")
async def approve_registration(
    company_id: int,
    admin: SuperAdmin = Depends(get_current_super_admin),
    db: AsyncSession = Depends(get_db),
):
    company = await _get_pending_company(db, company_id)
    if company.status != "pending":
        raise HTTPException(status_code=400, detail=f"Company is '{company.status}', not pending")

    sub_result = await db.execute(
        select(CompanySubscription).where(CompanySubscription.company_id == company.id)
    )
    sub = sub_result.scalar_one_or_none()
    if not sub:
        raise HTTPException(status_code=400, detail="Company has no subscription record")

    now = datetime.now(timezone.utc)
    company.status = "active"
    company.activated_at = now
    company.approved_by_super_admin_id = admin.id
    db.add(company)

    sub.status = "active"
    sub.payment_status = "confirmed"
    sub.started_at = now
    db.add(sub)

    # The pending admin User was created (is_active=False) at signup time —
    # activate it now with a freshly generated real password.
    user_result = await db.execute(
        select(User).where(User.company_id == company.id, User.role == "admin").order_by(User.id).limit(1)
    )
    admin_user = user_result.scalar_one_or_none()
    if not admin_user:
        raise HTTPException(status_code=400, detail="Company has no pending admin user")

    new_password = secrets.token_urlsafe(9)
    admin_user.password_hash = hash_password(new_password)
    admin_user.is_active = True
    db.add(admin_user)

    # Seeds default shifts/expense-heads/revenue-heads/contact-categories AND
    # this company's rights_matrix (from default_level(), scoped to whatever
    # modules it was actually granted at signup) — same function IAT's own
    # seed uses, so a newly-approved public company starts from the same
    # baseline IAT does.
    await seed_company_defaults(db, company.id)

    await get_email_service().send(
        db,
        to=admin_user.email,
        subject="Your gudBro mERP account is ready",
        body=(
            f"Hi {company.contact_name},\n\n"
            f"Your gudBro mERP subscription for {company.display_name} has been approved.\n\n"
            f"Login at: http://localhost:18090/login\n"
            f"Company: {company.slug}\n"
            f"Username: {admin_user.username}\n"
            f"Password: {new_password}\n\n"
            "Please sign in and change your password from Settings once you're in.\n\n"
            "— gudBro mERP"
        ),
        company_id=company.id,
        meta={"username": admin_user.username, "password": new_password, "company_slug": company.slug},
    )

    db.add(SuperAdminAuditLog(
        super_admin_id=admin.id,
        action="approve_company",
        company_id=company.id,
        details_json={"licenses": sub.licenses_purchased, "plan_id": sub.plan_id},
    ))

    await db.commit()
    return await _registration_row(db, company)


@router.post("/registrations/{company_id}/reject")
async def reject_registration(
    company_id: int,
    admin: SuperAdmin = Depends(get_current_super_admin),
    db: AsyncSession = Depends(get_db),
):
    company = await _get_pending_company(db, company_id)
    if company.status != "pending":
        raise HTTPException(status_code=400, detail=f"Company is '{company.status}', not pending")

    company.status = "rejected"
    db.add(company)

    sub_result = await db.execute(
        select(CompanySubscription).where(CompanySubscription.company_id == company.id)
    )
    sub = sub_result.scalar_one_or_none()
    if sub:
        sub.status = "cancelled"
        db.add(sub)

    db.add(SuperAdminAuditLog(
        super_admin_id=admin.id, action="reject_company", company_id=company.id, details_json=None,
    ))

    await get_email_service().send(
        db,
        to=company.contact_email,
        subject="Your gudBro mERP registration",
        body=(
            f"Hi {company.contact_name},\n\nWe're unable to activate your gudBro mERP registration "
            f"for {company.display_name} at this time. Please contact us for details.\n\n— gudBro mERP"
        ),
        company_id=company.id,
    )

    await db.commit()
    return await _registration_row(db, company)
