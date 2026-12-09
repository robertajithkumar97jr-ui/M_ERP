"""
Pluggable email delivery. `EMAIL_BACKEND=stub` (default — see config.py) never
sends anything for real: it writes an EmailLog row and logs the content, so
signup-approval credentials are inspectable during local development/testing
without any SMTP setup. Swap to a real SmtpEmailService once credentials are
available — no call site needs to change, they all go through
get_email_service().
"""
import logging
from abc import ABC, abstractmethod
from typing import Optional

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models import EmailLog

logger = logging.getLogger(__name__)


class EmailService(ABC):
    @abstractmethod
    async def send(
        self,
        db: AsyncSession,
        to: str,
        subject: str,
        body: str,
        company_id: Optional[int] = None,
        meta: Optional[dict] = None,
    ) -> None:
        ...


class StubEmailService(EmailService):
    async def send(
        self,
        db: AsyncSession,
        to: str,
        subject: str,
        body: str,
        company_id: Optional[int] = None,
        meta: Optional[dict] = None,
    ) -> None:
        db.add(EmailLog(
            company_id=company_id,
            to_email=to,
            subject=subject,
            body=body,
            meta_json=meta,
            status="logged",
        ))
        logger.info(
            "[StubEmailService] Would send to %s | subject=%r | body=%s | meta=%s",
            to, subject, body, meta,
        )


class SmtpEmailService(EmailService):
    async def send(
        self,
        db: AsyncSession,
        to: str,
        subject: str,
        body: str,
        company_id: Optional[int] = None,
        meta: Optional[dict] = None,
    ) -> None:
        raise NotImplementedError(
            "SMTP email backend not wired up yet — set EMAIL_BACKEND=stub in .env until "
            "SMTP_HOST/SMTP_USER/SMTP_PASSWORD are configured for real sending."
        )


def get_email_service() -> EmailService:
    if settings.EMAIL_BACKEND == "stub":
        return StubEmailService()
    return SmtpEmailService()
