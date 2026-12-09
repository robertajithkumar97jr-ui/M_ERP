"""
Seeds IAT Technologies as an already-active, `is_internal=True` tenant (it
does NOT go through the public signup/approval flow — it's the origin
company this whole platform was ported from). Granted every module in the
catalog and put on an effectively-unlimited internal "Enterprise" plan.
Idempotent.
"""
from datetime import datetime, timezone, date

from sqlalchemy import select

from app.core.config import settings
from app.core.security import hash_password
from app.models import Company, CompanySubscription, Plan, ModuleCatalog, CompanyModuleGrant, User
from app.seed.seed_company_defaults import run as seed_company_defaults

IAT_SLUG = "iat-technologies"


async def run(db) -> None:
    result = await db.execute(select(Company).where(Company.slug == IAT_SLUG))
    existing = result.scalar_one_or_none()
    if existing:
        return

    now = datetime.now(timezone.utc)
    iat = Company(
        slug=IAT_SLUG,
        legal_name="IAT Technologies Pvt. Ltd.",
        display_name="IAT Technologies",
        industry=None,
        status="active",
        is_internal=True,
        contact_name="Nallathambi",
        contact_email=settings.IAT_ADMIN_EMAIL,
        contact_phone=None,
        activated_at=now,
    )
    db.add(iat)
    await db.flush()

    enterprise_result = await db.execute(select(Plan).where(Plan.code == "enterprise"))
    enterprise = enterprise_result.scalar_one_or_none()
    # seed_plan_catalog runs before this in main.py's lifespan, but guard
    # anyway in case ordering ever changes.
    if enterprise is None:
        raise RuntimeError("seed_iat_tenant requires the plan catalog to be seeded first")

    db.add(CompanySubscription(
        company_id=iat.id,
        plan_id=enterprise.id,
        billing_period="annual",
        licenses_purchased=999999,
        licenses_used=0,
        amount_claimed_inr=None,
        payment_reference="internal — origin tenant",
        payment_status="confirmed",
        payment_date=date.today(),
        status="active",
        started_at=now,
    ))

    all_modules_result = await db.execute(select(ModuleCatalog.key))
    for (key,) in all_modules_result.all():
        db.add(CompanyModuleGrant(company_id=iat.id, module_key=key, source="plan_included"))

    db.add(User(
        company_id=iat.id,
        emp_id="EMP-ADMIN-IAT",
        branch="Guindy01|Chennai",
        username="nallathambi",
        password_hash=hash_password(settings.IAT_ADMIN_PASSWORD),
        full_name="Nallathambi",
        role="admin",
        department="Management",
        designation="Administrator",
        doj=date.today(),
        email=settings.IAT_ADMIN_EMAIL,
        is_active=True,
    ))
    await db.flush()

    await seed_company_defaults(db, iat.id)

    print("=" * 50)
    print("  IAT TECHNOLOGIES TENANT SEEDED")
    print(f"  Company slug: {IAT_SLUG}")
    print(f"  Admin login: {settings.IAT_ADMIN_EMAIL} (username: nallathambi)")
    print("=" * 50)
