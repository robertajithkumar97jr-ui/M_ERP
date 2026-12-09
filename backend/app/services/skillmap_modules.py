"""
Fetches SkillMap's own page registry (key/label/route) over the same shared-secret
channel used for the student/staff webhooks, so the intranet's SkillMaP sidebar and
iframe routes stay in sync with SkillMap automatically — a new page added on the
SkillMap side (e.g. Course Master) shows up here without an intranet code change.

Cached in-process **per company** (SkillMaP is IAT-only for MVP, but the cache key
still carries company_id so a per-company override in AppSetting is never blended
across tenants) with a short TTL. Falls back to the last-known-good list for that
company, or a bundled static default if SkillMap has never been reachable, so an
outage on the SkillMap side never breaks the intranet's own sidebar.
"""
import logging
import time

import httpx

from app.core.config import settings
from app.services.app_settings import get_app_setting

logger = logging.getLogger(__name__)

_TIMEOUT = httpx.Timeout(5.0)
_CACHE_TTL_SECONDS = 300

# Mirrors SkillMaP's MODULES as of this deploy — used only until the first
# successful fetch (or forever, if SkillMap is unreachable).
_STATIC_FALLBACK = [
    {"key": "dashboard", "label": "Dashboard", "route": "/dashboard"},
    {"key": "task_manager", "label": "Task Manager", "route": "/tasks"},
    {"key": "messenger", "label": "Messenger", "route": "/messenger"},
    {"key": "courses", "label": "Courses", "route": "/courses"},
    {"key": "course_master", "label": "Course Master", "route": "/course-master"},
    {"key": "lms", "label": "Learning (LMS)", "route": "/lms"},
    {"key": "students", "label": "Student Master", "route": "/students"},
    {"key": "fees", "label": "Fees Collection", "route": "/fees"},
    {"key": "attendance", "label": "Attendance", "route": "/attendance"},
    {"key": "assessments", "label": "Assessments", "route": "/assessments"},
    {"key": "certificates", "label": "Certificates", "route": "/certificates"},
    {"key": "job_openings", "label": "Job Openings", "route": "/job-openings"},
    {"key": "placement", "label": "Placement", "route": "/placement"},
    {"key": "settings", "label": "Settings", "route": "/settings"},
    {"key": "manage_resource", "label": "Manage Resource", "route": "/manage-resource"},
]

# Cache is keyed by company_id — each tenant's SkillMap module list (and its
# "last known good" fallback) is independent.
_cache: dict[int, list[dict[str, str]]] = {}
_cache_at: dict[int, float] = {}


async def _resolve(company_id: int, env_value: str, db_key: str) -> str:
    if env_value:
        return env_value
    return await get_app_setting(company_id, db_key) or ""


async def get_skillmap_modules(company_id: int, force: bool = False) -> list[dict[str, str]]:
    """Returns the cached SkillMap module list for this company, refreshing it
    if the TTL has expired."""
    cached = _cache.get(company_id, _STATIC_FALLBACK)

    if not force and (time.monotonic() - _cache_at.get(company_id, 0.0)) < _CACHE_TTL_SECONDS:
        return cached

    api_key = await _resolve(company_id, settings.SKILLMAP_API_KEY, "SKILLMAP_API_KEY")
    webhook_url = await _resolve(company_id, settings.SKILLMAP_WEBHOOK_URL, "SKILLMAP_WEBHOOK_URL")
    if not api_key or not webhook_url:
        return cached

    url = f"{webhook_url.rstrip('/')}/modules"
    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
            resp = await client.get(url, headers={"X-API-Key": api_key})
        resp.raise_for_status()
        modules = resp.json().get("modules")
        if isinstance(modules, list) and modules:
            _cache[company_id] = modules
            _cache_at[company_id] = time.monotonic()
            cached = modules
    except Exception as exc:
        logger.warning("Could not refresh SkillMap module list from %s (company_id=%s): %s", url, company_id, exc)

    return cached
