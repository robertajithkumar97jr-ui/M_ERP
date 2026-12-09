"""
DB-backed runtime settings, used as a fallback when a value isn't set in .env.
Lets a company admin configure secrets (e.g. SKILLMAP_API_KEY) from the app
itself when there's no way to edit the server's .env file directly.

Per-company: AppSetting's primary key is (company_id, key) since a setting
like 'SKILLMAP_WEBHOOK_URL' may legitimately differ per tenant (in practice,
only IAT Technologies configures this for now — see skillmap_webhook.py).
"""
from typing import Optional

from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.models import AppSetting

ALLOWED_KEYS = {"SKILLMAP_API_KEY", "SKILLMAP_WEBHOOK_URL"}


async def get_app_setting(company_id: int, key: str) -> Optional[str]:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            select(AppSetting).where(AppSetting.company_id == company_id, AppSetting.key == key)
        )
        row = result.scalar_one_or_none()
        return row.value if row else None


async def set_app_setting(company_id: int, key: str, value: str) -> None:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            select(AppSetting).where(AppSetting.company_id == company_id, AppSetting.key == key)
        )
        row = result.scalar_one_or_none()
        if row:
            row.value = value
        else:
            session.add(AppSetting(company_id=company_id, key=key, value=value))
        await session.commit()
