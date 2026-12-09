"""
Seeds the single hardcoded, portal-wide Super Admin account. Not a `users`
row, not tied to any company — see app/models/tenancy.py's SuperAdmin and
app/core/security.py's get_current_super_admin. Idempotent.
"""
from sqlalchemy import select

from app.core.config import settings
from app.core.security import hash_password
from app.models import SuperAdmin


async def run(db) -> None:
    result = await db.execute(select(SuperAdmin).where(SuperAdmin.username == settings.SUPER_ADMIN_USERNAME))
    if result.scalar_one_or_none():
        return

    db.add(SuperAdmin(
        username=settings.SUPER_ADMIN_USERNAME,
        password_hash=hash_password(settings.SUPER_ADMIN_PASSWORD),
        full_name="Super Admin",
        is_active=True,
    ))
    await db.flush()
    print("=" * 50)
    print("  SUPER ADMIN SEEDED")
    print(f"  Username: {settings.SUPER_ADMIN_USERNAME}")
    print("  Password: (see SUPER_ADMIN_PASSWORD in .env)")
    print("=" * 50)
