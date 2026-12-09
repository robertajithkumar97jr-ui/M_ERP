"""
gudBro mERP - Multi-tenant FastAPI Backend

Schema is managed entirely by Alembic now (see alembic/versions/) — unlike
the source app, this process does NOT create or ALTER tables at runtime.
Run `alembic upgrade head` before starting the app (see docker-compose.yml's
backend entrypoint / README.md).
"""
import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.core.config import settings
from app.core.database import engine, AsyncSessionLocal
from app.core.checkout_lock import checkout_lock_middleware
from app.api.v1.router import api_router
from app.api.public.router import router as public_router
from app.api.superadmin.router import router as superadmin_router

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


async def _run_leave_accrual_for_all_companies(db) -> None:
    """Leave accrual is per-company (each tenant's leave calendar is
    independent) — this loops every active company and runs the source
    app's accrual logic for each.

    CONTRACT for whoever ports leave.py next (see the plan's Batch 1):
    `run_leave_accrual` must become `async def run_leave_accrual(db, company_id=None)`,
    scoping every query it makes (LeaveBalance, LeaveCreditLog, User, etc.)
    to that company_id — this function assumes that signature exists.
    """
    from sqlalchemy import select
    from app.models import Company

    company_ids = (
        await db.execute(select(Company.id).where(Company.status == "active"))
    ).scalars().all()

    from app.api.v1.endpoints.leave import run_leave_accrual  # noqa: E402  (deferred: batch 1)

    for company_id in company_ids:
        try:
            result = await run_leave_accrual(db, company_id)
            await db.commit()
            logger.info("Leave accrual (company %s): %s", company_id, result.get("message"))
        except Exception as e:
            await db.rollback()
            logger.warning("Leave accrual skipped for company %s: %s", company_id, e)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting %s backend...", settings.APP_NAME)

    async with AsyncSessionLocal() as db:
        from app.seed import seed_super_admin, seed_plan_catalog, seed_iat_tenant
        await seed_super_admin.run(db)
        await seed_plan_catalog.run(db)
        await seed_iat_tenant.run(db)
        await db.commit()
    logger.info("Seed check complete.")

    # Leave accrual is added in a later batch (Batch 1 — HR core). Guarded so
    # this app boots fine before leave.py exists yet; picks itself up
    # automatically once that module lands, same pattern as api/v1/router.py.
    try:
        async with AsyncSessionLocal() as db:
            await _run_leave_accrual_for_all_companies(db)
    except ModuleNotFoundError:
        logger.info("Leave module not yet ported — skipping accrual.")

    accrual_task = None

    async def _leave_accrual_loop():
        while True:
            await asyncio.sleep(6 * 60 * 60)  # every 6 hours
            try:
                async with AsyncSessionLocal() as loop_db:
                    await _run_leave_accrual_for_all_companies(loop_db)
            except ModuleNotFoundError:
                pass
            except Exception as e:
                logger.warning("Scheduled leave accrual failed: %s", e)

    try:
        from app.api.v1.endpoints import leave  # noqa: F401  (existence check only)
        accrual_task = asyncio.create_task(_leave_accrual_loop())
    except ModuleNotFoundError:
        pass

    # SkillMap module auto-discovery (register_module sync) is deferred to
    # the SkillMaP integration batch (see plan's Batch 12) — omitted here
    # rather than stubbed, since it has no effect until that batch's external
    # router and per-company webhook config exist.

    yield

    if accrual_task:
        accrual_task.cancel()
    logger.info("Shutting down...")
    await engine.dispose()


app = FastAPI(
    title=settings.APP_NAME,
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.middleware("http")(checkout_lock_middleware)

app.include_router(api_router, prefix="/api/v1")
app.include_router(public_router, prefix="/api/public")
app.include_router(superadmin_router, prefix="/api/superadmin")

try:
    from app.api.external.v1.router import gudbro_router
    app.include_router(gudbro_router, prefix="/gudbro/v1")
except ModuleNotFoundError:
    logger.info("gudbro external (SkillMaP) router not yet ported — skipping.")

app.mount("/media", StaticFiles(directory=settings.MEDIA_DIR), name="media")


@app.get("/api/health")
async def health():
    return {"status": "ok", "app": settings.APP_NAME}
