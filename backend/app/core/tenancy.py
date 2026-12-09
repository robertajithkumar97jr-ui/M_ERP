"""
Tenant-isolation helpers.

Every ported ERP table carries a `company_id` column, and every endpoint that
touches one is expected to filter by `get_current_company_id()` explicitly
(app/core/security.py). That per-endpoint discipline is the primary control
but it's a manual convention, not something the compiler enforces — so as a
defense-in-depth backstop we also turn on Postgres Row-Level Security (RLS)
on every tenant table: even a query that forgets its `WHERE company_id=`
clause still can't return another company's rows, because Postgres itself
refuses at the row level.

RLS reads its filter value from a per-connection session variable
(`app.current_company_id`), set once per request via `set_tenant_context`.
"""
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

# Portal-global tables — never gated by RLS, since they have no company_id
# column and by design must be visible without any tenant context (the
# signup flow needs to read `plans`/`module_catalog` before a Company even
# exists yet; `companies` and `super_admins` are inherently cross-tenant).
NON_TENANT_TABLES: set[str] = {
    "companies",
    "super_admins",
    "plans",
    "module_catalog",
    "email_logs",  # nullable company_id (see models/tenancy.py) — read only via the super-admin path
    "super_admin_audit_logs",
}


async def set_tenant_context(db: AsyncSession, company_id: int) -> None:
    """Sets the Postgres session variable RLS policies key off, scoped to the
    current transaction (SET LOCAL — automatically reverts at COMMIT/ROLLBACK,
    so it can never leak onto a pooled connection's next, unrelated request).

    asyncpg's parameter binding doesn't support bind parameters inside
    `SET LOCAL ...` (it's not a regular DML statement), so this builds the
    literal directly. That's safe here specifically because `company_id`
    is never raw user input — it's always `current_user.company_id`, an int
    already loaded from a JWT-authenticated row in this same request — never
    a value taken directly off the wire and interpolated.
    """
    await db.execute(text(f"SET LOCAL app.current_company_id = {int(company_id)}"))


def rls_statements_for_table(table_name: str) -> list[str]:
    """Returns the ENABLE ROW LEVEL SECURITY + CREATE POLICY statements for one
    tenant table. Meant to be looped over every ported ERP table name by a
    dedicated Alembic migration once the full table set is final — not run by
    this module itself and not yet wired into alembic/versions/.

    `current_setting(..., true)` (missing_ok=true) returns NULL instead of
    raising when the session variable is unset, which matters for
    migration-time / superuser connections that never call
    set_tenant_context — those should simply see no rows via this policy
    rather than error, since they use a separate BYPASSRLS-privileged role
    for legitimate cross-tenant admin work instead of relying on this policy
    passing.
    """
    return [
        f'ALTER TABLE "{table_name}" ENABLE ROW LEVEL SECURITY;',
        (
            f'CREATE POLICY tenant_isolation ON "{table_name}" '
            f"USING (company_id = current_setting('app.current_company_id', true)::int);"
        ),
    ]
