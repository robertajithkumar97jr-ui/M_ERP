from pydantic_settings import BaseSettings
from typing import List


class Settings(BaseSettings):
    APP_NAME: str = "gudBro mERP"
    ENVIRONMENT: str = "development"

    DATABASE_URL: str
    REDIS_URL: str

    SECRET_KEY: str
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480

    # Single-device login lock: a session is only treated as "still active on
    # another device" while that device has made a request within this many
    # minutes. Keeps a crashed app/dead network from locking a user out for
    # the full ACCESS_TOKEN_EXPIRE_MINUTES.
    SESSION_IDLE_TIMEOUT_MINUTES: int = 10

    ALLOWED_ORIGINS: List[str] = ["http://localhost", "http://127.0.0.1"]

    MEDIA_DIR: str = "/app/media"
    MAX_FILE_SIZE_MB: int = 10

    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    EMAIL_FROM: str = ""

    ANTHROPIC_API_KEY: str = ""

    # SkillMap real-time webhook (fires when a student or staff is created).
    # Ported as-is from the source app — the integration stays IAT-only for
    # MVP (see plan §12); other tenants simply never configure these, so the
    # webhook call in skillmap_webhook.py becomes an inert no-op for them.
    SKILLMAP_WEBHOOK_URL: str = "https://www.skillmap.iattechnologies.com/api/v1/intranet"
    SKILLMAP_API_KEY: str = ""

    # Shared SSO secret — must match SKILLMAP SSO_SECRET in skillmap .env
    SSO_SECRET: str = ""

    # ── Super Admin (hardcoded, portal-wide account — see seed_super_admin.py).
    # Never a `users` row, never has a company_id — see app/core/security.py's
    # get_current_super_admin for why that separation matters. ──
    SUPER_ADMIN_USERNAME: str = "admin"
    SUPER_ADMIN_PASSWORD: str = "Kaviya@10"

    # ── IAT Technologies seed tenant admin (see seed_iat_tenant.py) ────
    IAT_ADMIN_EMAIL: str = "nallathambi@iattechnologies.com"
    IAT_ADMIN_PASSWORD: str = "Kaviya@011099"

    # 'stub' logs the email (recipient/subject/body) to the email_logs table
    # and the console instead of sending anything — see app/core/email.py.
    # 'smtp' is not implemented yet; switching to it raises NotImplementedError.
    EMAIL_BACKEND: str = "stub"

    class Config:
        env_file = ".env"
        extra = "ignore"


settings = Settings()
