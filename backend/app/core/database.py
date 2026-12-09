from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase
from app.core.config import settings


class Base(DeclarativeBase):
    pass


engine = create_async_engine(
    settings.DATABASE_URL,
    echo=False,
    pool_size=10,
    max_overflow=20,
    pool_pre_ping=True,
)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


async def get_db():
    """Plain session dependency — no tenant context set. Used by super-admin
    routes (which legitimately need cross-tenant visibility) and by anything
    that runs before a company_id is known (login, signup). Tenant-scoped
    routes use `get_tenant_db` in app/core/security.py instead, which wraps
    this same session and additionally sets the Postgres RLS session
    variable for the current request's company_id."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()
