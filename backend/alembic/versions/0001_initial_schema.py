"""initial schema — full multi-tenant model set

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-09-13

Since this is a brand-new, empty database (not an existing production DB with
years of incremental ALTER TABLE drift like the source intranet app), this
revision creates the entire schema in one shot straight from the SQLAlchemy
metadata (Base.metadata.create_all) rather than hand-writing ~100
op.create_table() calls across ~92 ERP tables + 8 tenancy tables — that
transcription would be large, error-prone (foreign key ordering, column
types, constraint names), and add no real value over the ORM definitions,
which are the actual source of truth in app/models/.

From this revision forward, every schema change should be a real, reviewed
per-table Alembic revision (add_column/create_table/etc.) — this pragmatic
shortcut is only for the from-scratch initial schema.
"""
from typing import Sequence, Union

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0001_initial_schema"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    from app.core.database import Base
    import app.models  # noqa: F401 — populates Base.metadata

    bind = op.get_bind()
    Base.metadata.create_all(bind, checkfirst=True)


def downgrade() -> None:
    from app.core.database import Base
    import app.models  # noqa: F401

    bind = op.get_bind()
    Base.metadata.drop_all(bind, checkfirst=True)
