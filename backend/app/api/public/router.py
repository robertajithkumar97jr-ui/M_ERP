"""
Public, unauthenticated endpoints for merp.gudbro.ai's marketing site:
the pricing/plan catalog and the self-serve signup form. A signup creates a
*pending* Company + pending admin User — nothing here can log in until a
Super Admin approves it (see app/api/superadmin/router.py).
"""
import re
import secrets
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import hash_password
from app.models import Company, CompanySubscription, CompanyModuleGrant, ModuleCatalog, Plan, User

router = APIRouter()


# ── Plans ──────────────────────────────────────────────────────────

@router.get("/plans")
async def list_plans(db: AsyncSession = Depends(get_db)):
    plans_result = await db.execute(select(Plan).where(Plan.is_active == True).order_by(Plan.id))
    modules_result = await db.execute(
        select(ModuleCatalog).where(ModuleCatalog.is_purchasable == True).order_by(ModuleCatalog.id)
    )
    modules = modules_result.scalars().all()
    return {
        "plans": [
            {
                "code": p.code, "name": p.name,
                "price_monthly_inr": float(p.price_monthly_inr) if p.price_monthly_inr is not None else None,
                "price_annual_inr": float(p.price_annual_inr) if p.price_annual_inr is not None else None,
                "included_user_licenses": p.included_user_licenses,
                "included_addon_count": p.included_addon_count,
            }
            for p in plans_result.scalars().all()
        ],
        "base_modules": [
            {"key": m.key, "label": m.label} for m in modules if m.category == "base"
        ],
        "addon_modules": [
            {
                "key": m.key, "label": m.label, "industry_group": m.industry_group,
                "price_monthly_inr": float(m.price_monthly_inr) if m.price_monthly_inr is not None else None,
            }
            for m in modules if m.category == "addon"
        ],
    }


# ── Signup ─────────────────────────────────────────────────────────

class SignupRequest(BaseModel):
    company_legal_name: str
    company_display_name: str
    industry: Optional[str] = None
    contact_name: str
    contact_email: EmailStr
    contact_phone: Optional[str] = None
    billing_address: Optional[str] = None
    plan_code: str
    billing_period: str = Field(pattern="^(monthly|annual)$")
    licenses_requested: int = Field(gt=0)
    addon_module_keys: list[str] = []
    amount_claimed_inr: Optional[float] = None
    payment_reference: Optional[str] = None


def _slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    slug = re.sub(r"-{2,}", "-", slug)
    return slug or "company"


def _derive_username(email: str) -> str:
    local = email.split("@")[0].lower()
    return re.sub(r"[^a-z0-9]+", "_", local).strip("_") or "admin"


async def _unique_slug(db: AsyncSession, base_slug: str) -> str:
    slug = base_slug
    suffix = 2
    while True:
        existing = await db.execute(select(Company.id).where(Company.slug == slug))
        if existing.scalar_one_or_none() is None:
            return slug
        slug = f"{base_slug}-{suffix}"
        suffix += 1


@router.post("/signup")
async def signup(data: SignupRequest, db: AsyncSession = Depends(get_db)):
    plan_result = await db.execute(
        select(Plan).where(Plan.code == data.plan_code, Plan.is_active == True)
    )
    plan = plan_result.scalar_one_or_none()
    if not plan:
        raise HTTPException(status_code=404, detail=f"Unknown plan: {data.plan_code}")

    # Validate requested add-ons.
    addon_keys = list(dict.fromkeys(data.addon_module_keys))  # de-dupe, preserve order
    if addon_keys:
        catalog_result = await db.execute(
            select(ModuleCatalog).where(
                ModuleCatalog.key.in_(addon_keys),
                ModuleCatalog.category == "addon",
                ModuleCatalog.is_purchasable == True,
            )
        )
        found = {m.key for m in catalog_result.scalars().all()}
        invalid = [k for k in addon_keys if k not in found]
        if invalid:
            raise HTTPException(status_code=400, detail=f"Unknown/unpurchasable add-on module(s): {invalid}")

    if plan.included_addon_count is not None and len(addon_keys) > plan.included_addon_count:
        raise HTTPException(
            status_code=400,
            detail=(
                f"The {plan.name} plan includes at most {plan.included_addon_count} add-on "
                f"module(s) — choose fewer add-ons or upgrade to Enterprise for unlimited."
            ),
        )

    base_result = await db.execute(select(ModuleCatalog.key).where(ModuleCatalog.category == "base"))
    base_keys = [row[0] for row in base_result.all()]

    slug = await _unique_slug(db, _slugify(data.company_display_name))

    company = Company(
        slug=slug,
        legal_name=data.company_legal_name,
        display_name=data.company_display_name,
        industry=data.industry,
        status="pending",
        is_internal=False,
        contact_name=data.contact_name,
        contact_email=data.contact_email,
        contact_phone=data.contact_phone,
        billing_address=data.billing_address,
    )
    db.add(company)
    await db.flush()

    db.add(CompanySubscription(
        company_id=company.id,
        plan_id=plan.id,
        billing_period=data.billing_period,
        licenses_purchased=data.licenses_requested,
        licenses_used=0,
        amount_claimed_inr=data.amount_claimed_inr,
        payment_reference=data.payment_reference,
        payment_status="pending",
        payment_date=date.today(),
        status="pending",
    ))

    for key in base_keys:
        db.add(CompanyModuleGrant(company_id=company.id, module_key=key, source="base"))
    for key in addon_keys:
        db.add(CompanyModuleGrant(company_id=company.id, module_key=key, source="addon_purchase"))

    username = _derive_username(data.contact_email)
    # Unusable placeholder password — a real one is generated and emailed at
    # Super Admin approval time (see superadmin/router.py's /approve).
    placeholder_password = hash_password(secrets.token_urlsafe(16))
    admin_user = User(
        company_id=company.id,
        emp_id=f"{slug[:8].upper()}-ADMIN",
        branch="HQ",
        username=username,
        password_hash=placeholder_password,
        full_name=data.contact_name,
        role="admin",
        department="Management",
        doj=date.today(),
        email=data.contact_email,
        phone=data.contact_phone,
        is_active=False,  # blocks login until approved — reuses the existing login is_active filter
    )
    db.add(admin_user)

    return {
        "status": "pending",
        "company_slug": company.slug,
        "message": "Your registration has been submitted for review. You'll receive an email at "
                    f"{data.contact_email} with your login details once it's approved.",
    }
