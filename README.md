# gudBro mERP (merp.gudbro.ai)

Multi-tenant SaaS ERP platform, ported from the single-tenant production app
`intranet_iattechnologies_com` (IAT Technologies' internal intranet, live for
2 months) into a subscription product sold publicly while continuing to serve
IAT Technologies itself, with strict data isolation between every tenant.

Full architecture, data model, auth/RBAC design, module-porting plan, and
verification checklist: see the build plan at
`C:\Users\hp\.claude\plans\optimized-roaming-hejlsberg.md`.

## Running locally

This project runs via docker-compose only (no production deployment yet):

```bash
cp .env.example .env   # fill in SECRET_KEY, POSTGRES_PASSWORD, REDIS_PASSWORD
docker-compose up -d
```

The stack is served at `http://127.0.0.1:18090` (distinct from the source
app's `18080` so both can run side by side during testing). The backend
container runs `alembic upgrade head` automatically on every start (see
`backend/entrypoint.sh`) before seeding the Super Admin / IAT tenant / plan
catalog and starting the API — no manual migration step needed.

### Seeded accounts

- **Super Admin** (portal-wide, not tied to any company) — `admin` /
  `Kaviya@10` — signs in at the separate Super Admin login route, sees the
  registrations/approval log, never appears in any tenant's data.
- **IAT Technologies admin** — Company ID `iat-technologies`, username
  `nallathambi` (or email `nallathambi@iattechnologies.com`), password
  `Kaviya@011099` — admin of the IAT Technologies tenant, which is seeded as
  an already-active, unlimited-license company (it does not go through the
  public signup/approval flow like every other tenant does).

Both are seeded automatically on first backend startup — see
`backend/app/seed/`.

### Note: sign-in now asks for a "Company ID"

Because usernames are unique *per company* rather than globally (two
different customers may both want a staff member named `admin`), the tenant
login form has one field beyond the source app: **Company ID** — the `slug`
each company gets at signup (shown to them on the confirmation screen and
in their welcome email). This is the one deliberate deviation from a literal
1:1 port of the login page; everything else about sign-in (single-device
session lock, forgot-to-log-out recovery, etc.) is unchanged.

## Data migration (do NOT run yet)

`scripts/migrate_iat_data.py` will copy IAT Technologies' real business data
(staff, attendance/payroll history, etc.) from the source app's database into
this one, tagged with IAT's tenant `company_id`. **Do not run it until
acceptance testing on this new platform has fully passed** — the user will
run it manually after a few days of testing, per the original request.
