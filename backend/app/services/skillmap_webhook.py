"""
Fire-and-forget webhooks to SkillMap when a student or staff record is created.
Runs in a background task so the intranet response is never delayed.

Per-company: SkillMap is a separate external product (skillmap.gudbro.ai) that
only IAT Technologies is integrated with today (see the approved plan's
IAT-only-for-MVP decision on the SkillMaP batch). Every other tenant simply
has no SKILLMAP_API_KEY/SKILLMAP_WEBHOOK_URL configured (env or per-company
AppSetting), so `_post` logs a warning and no-ops for them — safe by default,
no gating needed at the call site.
"""
import asyncio
import logging

import httpx

from app.core.config import settings
from app.services.app_settings import get_app_setting

logger = logging.getLogger(__name__)

_TIMEOUT = httpx.Timeout(10.0)
_MAX_ATTEMPTS = 3
_RETRY_DELAY_SECONDS = 5


async def _resolve(company_id: int, env_value: str, db_key: str) -> str:
    """.env wins if set; otherwise fall back to this company's DB-stored override."""
    if env_value:
        return env_value
    return await get_app_setting(company_id, db_key) or ""


async def _post(company_id: int, path: str, payload: dict) -> None:
    api_key = await _resolve(company_id, settings.SKILLMAP_API_KEY, "SKILLMAP_API_KEY")
    webhook_url = await _resolve(company_id, settings.SKILLMAP_WEBHOOK_URL, "SKILLMAP_WEBHOOK_URL")

    if not api_key or not webhook_url:
        logger.info(
            "SkillMap webhook %s not sent for company_id=%s — SKILLMAP_API_KEY/SKILLMAP_WEBHOOK_URL "
            "not configured (checked .env and per-company app_settings). Expected for every tenant "
            "except IAT Technologies until SkillMaP per-tenant provisioning is built.",
            path, company_id,
        )
        return

    headers = {"X-API-Key": api_key, "Content-Type": "application/json"}
    url = f"{webhook_url.rstrip('/')}/{path.lstrip('/')}"
    last_error = None
    for attempt in range(1, _MAX_ATTEMPTS + 1):
        try:
            async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
                resp = await client.post(url, json=payload, headers=headers)
            if resp.status_code in (200, 201):
                logger.info("SkillMap webhook %s OK (attempt %d)", path, attempt)
                return
            last_error = f"status {resp.status_code}: {resp.text[:200]}"
        except Exception as exc:
            last_error = str(exc)

        if attempt < _MAX_ATTEMPTS:
            await asyncio.sleep(_RETRY_DELAY_SECONDS)

    logger.error(
        "SkillMap webhook %s FAILED after %d attempts (company_id=%s, payload id=%s): %s",
        path, _MAX_ATTEMPTS, company_id, payload.get("id") or payload.get("email"), last_error,
    )


def fire_student(company_id: int, payload: dict) -> None:
    """Schedule a student webhook call without blocking the caller."""
    asyncio.create_task(_post(company_id, "webhook/student", payload))


def fire_staff(company_id: int, payload: dict) -> None:
    """Schedule a staff webhook call without blocking the caller."""
    asyncio.create_task(_post(company_id, "webhook/staff", payload))
