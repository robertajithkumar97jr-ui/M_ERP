"""
Per-company license enforcement. A company's purchased plan bounds how many
staff `User` rows it may have active at once — see CompanySubscription in
app/models/tenancy.py. `is_internal` companies (IAT Technologies) bypass this
entirely, matching the plan's "enterprise-equivalent internal plan" seed.
"""
from fastapi import HTTPException
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Company, CompanySubscription, User


async def _active_user_count(db: AsyncSession, company_id: int) -> int:
    result = await db.execute(
        select(func.count()).select_from(User).where(
            User.company_id == company_id,
            User.is_archived == False,  # noqa: E712
        )
    )
    return result.scalar() or 0


async def assert_can_add_user(db: AsyncSession, company_id: int) -> None:
    company = (await db.execute(select(Company).where(Company.id == company_id))).scalar_one_or_none()
    if company is None:
        raise HTTPException(status_code=404, detail="Company not found")
    if company.is_internal:
        return

    sub = (
        await db.execute(select(CompanySubscription).where(CompanySubscription.company_id == company_id))
    ).scalar_one_or_none()
    licenses_purchased = sub.licenses_purchased if sub else 0

    current_count = await _active_user_count(db, company_id)
    if current_count >= licenses_purchased:
        raise HTTPException(
            status_code=402,
            detail="License limit reached — contact support to purchase more seats",
        )


async def recompute_licenses_used(db: AsyncSession, company_id: int) -> int:
    """Refreshes CompanySubscription.licenses_used to the current active-user
    count. Call after any user create/archive/restore/delete. No-op (returns
    the raw count) if the company has no subscription row yet — normal for a
    freshly-created `is_internal` seed before its subscription is inserted."""
    count = await _active_user_count(db, company_id)
    sub = (
        await db.execute(select(CompanySubscription).where(CompanySubscription.company_id == company_id))
    ).scalar_one_or_none()
    if sub is not None:
        sub.licenses_used = count
        db.add(sub)
    return count
