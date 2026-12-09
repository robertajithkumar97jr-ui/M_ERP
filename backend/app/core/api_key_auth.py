import hashlib
from datetime import datetime, timezone
from fastapi import Depends, HTTPException, Security
from fastapi.security import APIKeyHeader
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.core.database import get_db

api_key_header = APIKeyHeader(name="X-API-Key", auto_error=True)


def hash_api_key(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


async def verify_api_key(
    raw_key: str = Security(api_key_header),
    db: AsyncSession = Depends(get_db),
):
    from app.models import ExternalAPIKey

    key_hash = hash_api_key(raw_key)
    result = await db.execute(
        select(ExternalAPIKey).where(
            ExternalAPIKey.key_hash == key_hash,
            ExternalAPIKey.is_active == True,
        )
    )
    record = result.scalar_one_or_none()
    if not record:
        raise HTTPException(status_code=401, detail="Invalid or inactive API key")
    record.last_used_at = datetime.now(timezone.utc)
    db.add(record)
    return record


def require_scope(scope: str):
    async def check(key=Depends(verify_api_key)):
        if scope not in (key.scopes or []):
            raise HTTPException(status_code=403, detail=f"Scope '{scope}' not granted to this key")
        return key
    return check
