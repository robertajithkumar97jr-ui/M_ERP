#!/usr/bin/env python3
"""
migrate_iat_data.py — one-time import of IAT Technologies' real business data
(staff, attendance/leave history, payroll records, accounts, ISO 9001
records, etc.) from the original single-tenant `intranet_iattechnologies_com`
Postgres database into this new multi-tenant `merp_gudbro_ai` database,
stamping every row with IAT's `company_id` in the new schema.

██████████████████████████████████████████████████████████████████████████
█  DO NOT RUN THIS AGAINST THE LIVE / SEEDED gudBro mERP DATABASE UNTIL    █
█  ACCEPTANCE TESTING ON THE NEW PLATFORM HAS FULLY PASSED. The plan       █
█  (see C:\\Users\\hp\\.claude\\plans\\optimized-roaming-hejlsberg.md) is   █
█  explicit: IAT keeps running on the source app for a few days of        █
█  testing on the new platform first. This script is written now and      █
█  reviewed later — it is NOT invoked by docker-compose, CI, or any        █
█  application code path.                                                  █
██████████████████████████████████████████████████████████████████████████

Usage:
    python migrate_iat_data.py --source-dsn <postgresql-url> --target-dsn <postgresql-url> [--dry-run]

Requires: sqlalchemy, psycopg2-binary (sync driver — this is a one-off batch
job, not part of the async FastAPI app, so it deliberately does not reuse
app.core.database's async engine).

What it does:
1. Looks up (or refuses to proceed without) the already-seeded IAT
   Technologies `Company` row in the TARGET database (created by
   `app.seed.seed_iat_tenant` on first app startup — run the app at least
   once against the target DB before this script).
2. Walks every table in the new schema's `Base.metadata`, in FK-dependency
   order (via `sorted_tables`, so parents always insert before children),
   skipping the platform-only tenancy tables that have no equivalent in the
   source app (companies, super_admins, plans, module_catalog,
   company_subscriptions, company_module_grants, email_logs,
   super_admin_audit_logs, alembic_version).
3. For every remaining table, reads every row from the SOURCE database's
   identically-named table (source table names are unchanged from this
   port — only `outsource_companies` → `outsourcing_vendors` was renamed,
   and its dependents' old `company_id` column is now `vendor_id`; see the
   COLUMN_RENAMES map below), stamps `company_id = <IAT's id>` onto each
   row, and inserts it into the TARGET table — preserving the original
   primary key value (so foreign keys between tables stay correct) via
   `INSERT ... OVERRIDING SYSTEM VALUE` semantics (plain INSERT with the id
   column supplied works for a normal serial/identity column in Postgres;
   the sequence is reset afterwards with `setval`).
4. Skips the one row that already exists post-seed: the IAT admin `User`
   (matched by `emp_id = 'EMP-ADMIN-IAT'` OR `username = 'nallathambi'`)
   — the seed already created a usable admin login; importing the source
   admin row over it would either duplicate or conflict. All of that
   admin's real historical records (attendance, leave, payroll, etc.) in
   OTHER tables still import normally, keyed by whatever the admin's
   original source `user_id` was.
5. `--dry-run` prints per-table row counts from the source without writing
   anything to the target — use this first to sanity-check before
   committing.

This is intentionally a straightforward, readable batch script rather than
a bulletproof zero-downtime migration tool — it's meant to be reviewed
line-by-line before the one real run it will ever need to do.
"""
import argparse
import sys

from sqlalchemy import create_engine, text, MetaData, Table, select, insert
from sqlalchemy.engine import Engine

# Tables that exist only in the new SaaS platform — never present in the
# source app, never migrated.
PLATFORM_ONLY_TABLES = {
    "companies", "super_admins", "plans", "module_catalog",
    "company_subscriptions", "company_module_grants", "email_logs",
    "super_admin_audit_logs", "alembic_version",
}

# The one table renamed during the port (to avoid colliding with the new
# tenant `Company` model) — source table name -> target table name.
TABLE_RENAMES = {
    "outsource_companies": "outsourcing_vendors",
}

# Columns renamed on the outsourcing-vendor dependent tables: the source's
# `company_id` (meaning "which vendor") became `vendor_id`, since the new
# tenant `company_id` column needed that name for its actual meaning
# ("which tenant"). Source table name -> {old_column: new_column}.
COLUMN_RENAMES = {
    "outsourced_staff": {"company_id": "vendor_id"},
    "outsourced_attendance": {"company_id": "vendor_id"},
    "outsourced_payroll_records": {"company_id": "vendor_id"},
    "outsourced_invoices": {"company_id": "vendor_id"},
}

IAT_SLUG = "iat-technologies"


def get_target_iat_company_id(target_engine: Engine) -> int:
    with target_engine.connect() as conn:
        row = conn.execute(
            text("SELECT id FROM companies WHERE slug = :slug"),
            {"slug": IAT_SLUG},
        ).fetchone()
    if not row:
        print(
            f"ERROR: no Company row with slug='{IAT_SLUG}' found in the target database.\n"
            "Start the gudBro mERP backend at least once against this target DB first "
            "(app.seed.seed_iat_tenant creates this row on startup).",
            file=sys.stderr,
        )
        sys.exit(1)
    return row[0]


def ordered_target_tables(target_engine: Engine) -> list[Table]:
    """Reflect the target schema and return its tables in FK-dependency
    order (parents first), excluding platform-only tables."""
    meta = MetaData()
    meta.reflect(bind=target_engine)
    tables = [t for t in meta.sorted_tables if t.name not in PLATFORM_ONLY_TABLES]
    return tables


def source_table_name(target_table_name: str) -> str:
    reverse_renames = {v: k for k, v in TABLE_RENAMES.items()}
    return reverse_renames.get(target_table_name, target_table_name)


def migrate_table(
    source_engine: Engine,
    target_engine: Engine,
    target_table: Table,
    iat_company_id: int,
    dry_run: bool,
) -> int:
    src_name = source_table_name(target_table.name)
    col_renames = COLUMN_RENAMES.get(src_name, {})

    with source_engine.connect() as src_conn:
        try:
            src_rows = src_conn.execute(text(f'SELECT * FROM "{src_name}"')).mappings().all()
        except Exception as exc:
            print(f"  [skip] {target_table.name}: source table '{src_name}' not readable ({exc})")
            return 0

    if dry_run:
        print(f"  {target_table.name:<40} <- {src_name:<30} {len(src_rows):>6} rows (dry-run, not written)")
        return len(src_rows)

    if not src_rows:
        return 0

    target_columns = {c.name for c in target_table.columns}
    rows_to_insert = []
    skipped_admin = 0

    for row in src_rows:
        data = dict(row)

        # Rename any columns that shifted meaning (outsourcing vendor tables).
        for old_col, new_col in col_renames.items():
            if old_col in data:
                data[new_col] = data.pop(old_col)

        # Stamp the new tenant column onto every row.
        if "company_id" in target_columns:
            data["company_id"] = iat_company_id

        # Skip the source admin User row — the seed already created a
        # working IAT admin login; don't duplicate/conflict with it.
        if target_table.name == "users" and (
            data.get("emp_id") == "EMP-ADMIN-IAT" or data.get("username") == "nallathambi"
        ):
            skipped_admin += 1
            continue

        # Drop any source columns that no longer exist on the target table
        # (shouldn't normally happen since this is a 1:1 port, but keep the
        # script robust to minor drift instead of hard-failing).
        data = {k: v for k, v in data.items() if k in target_columns}
        rows_to_insert.append(data)

    if skipped_admin:
        print(f"  {target_table.name}: skipped {skipped_admin} pre-seeded admin row(s)")

    if not rows_to_insert:
        return 0

    with target_engine.begin() as tgt_conn:
        tgt_conn.execute(insert(target_table), rows_to_insert)

        # Reset the sequence for the primary key column (if it's a simple
        # single-column integer PK with a sequence) so future INSERTs
        # without an explicit id don't collide with the imported rows.
        pk_cols = list(target_table.primary_key.columns)
        if len(pk_cols) == 1:
            pk_name = pk_cols[0].name
            seq_name = f"{target_table.name}_{pk_name}_seq"
            tgt_conn.execute(text(
                f"SELECT setval('{seq_name}', "
                f"COALESCE((SELECT MAX({pk_name}) FROM \"{target_table.name}\"), 1), true)"
            ))

    print(f"  {target_table.name:<40} <- {src_name:<30} {len(rows_to_insert):>6} rows imported")
    return len(rows_to_insert)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source-dsn", required=True, help="Source (intranet_iattechnologies_com) Postgres URL, e.g. postgresql://user:pass@host/iatt_portal")
    parser.add_argument("--target-dsn", required=True, help="Target (merp_gudbro_ai) Postgres URL, e.g. postgresql://user:pass@host/merp_gudbro")
    parser.add_argument("--dry-run", action="store_true", help="Report row counts per table without writing anything")
    args = parser.parse_args()

    print("=" * 70)
    print("gudBro mERP — IAT Technologies data migration")
    print("=" * 70)
    if not args.dry_run:
        confirm = input(
            "This will WRITE IAT's historical data into the target database.\n"
            "Have you completed acceptance testing per the build plan? [type 'yes' to continue] "
        )
        if confirm.strip().lower() != "yes":
            print("Aborted.")
            sys.exit(1)

    source_engine = create_engine(args.source_dsn)
    target_engine = create_engine(args.target_dsn)

    iat_company_id = get_target_iat_company_id(target_engine)
    print(f"Target IAT Technologies company_id = {iat_company_id}\n")

    tables = ordered_target_tables(target_engine)
    print(f"Migrating {len(tables)} tables (FK-dependency order)...\n")

    total = 0
    for table in tables:
        total += migrate_table(source_engine, target_engine, table, iat_company_id, args.dry_run)

    print(f"\n{'Would import' if args.dry_run else 'Imported'} {total} total rows.")


if __name__ == "__main__":
    main()
