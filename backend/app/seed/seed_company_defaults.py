"""
Per-company default data — factored out of the source app's old global-once
seeding (it used to run once for the whole single-tenant instance; here it
runs once per company, at IAT's initial seed and again whenever a public
signup is approved, so every tenant starts from the same baseline).

Idempotent: every section checks the company already has that data before
inserting, so calling this twice for the same company (or partially,
mid-crash) is always safe.
"""
from datetime import time

from sqlalchemy import select, func

from app.models import (
    Shift, ExpenseHead, RevenueHead, ContactCategory, TopManContactCategory,
    RightsMatrixEntry, CompanyModuleGrant,
)
from app.core.rights import MODULES, ROLES, default_level

DEFAULT_SHIFTS = [
    {"name": "General Shift",   "start_time": time(9, 0),  "end_time": time(18, 0), "working_hours": 9.0},
    {"name": "Morning Shift",   "start_time": time(6, 0),  "end_time": time(15, 0), "working_hours": 9.0},
    {"name": "Afternoon Shift", "start_time": time(12, 0), "end_time": time(21, 0), "working_hours": 9.0},
    {"name": "Evening Shift",   "start_time": time(14, 0), "end_time": time(23, 0), "working_hours": 9.0},
    {"name": "Night Shift",     "start_time": time(22, 0), "end_time": time(7, 0),  "working_hours": 9.0},
]

DEFAULT_EXPENSE_HEADS = [
    ("Business Promotion", []),
    ("Digital Marketing", []),
    ("Payments", ["ESI", "PF", "Freelancer", "Statutory"]),
    ("Rent", []),
    ("Professional Fee", []),
    ("Purchase", ["Accessories", "Hardware", "Stationary"]),
    ("Staff Welfare", []),
    ("Travel Expenses", []),
]

DEFAULT_REVENUE_HEADS = [
    ("CI",  "College Internship"),
    ("IS",  "Interview Support"),
    ("JS",  "Job Support"),
    ("OE",  "Operational Excellence"),
    ("PS",  "Placement Support"),
    ("TRN", "Training"),
    ("ID",  "Internship Development"),
    ("ST",  "Software Testing"),
]

DEFAULT_CONTACT_CATEGORIES = ["Staff", "Student", "Customer", "Associate", "Vendor", "Trainer"]
DEFAULT_TOPMAN_CATEGORIES = ["Board Member", "Government", "Banker", "Auditor / Legal", "Investor"]


async def run(db, company_id: int) -> None:
    # Shifts
    shift_count = (await db.execute(
        select(func.count()).select_from(Shift).where(Shift.company_id == company_id)
    )).scalar() or 0
    if shift_count == 0:
        for s in DEFAULT_SHIFTS:
            db.add(Shift(company_id=company_id, **s))

    # Expense heads (with sub-heads)
    eh_count = (await db.execute(
        select(func.count()).select_from(ExpenseHead).where(ExpenseHead.company_id == company_id)
    )).scalar() or 0
    if eh_count == 0:
        n = 1
        for parent_name, children in DEFAULT_EXPENSE_HEADS:
            parent = ExpenseHead(company_id=company_id, code=f"EH{n:03d}", name=parent_name)
            db.add(parent)
            await db.flush()
            n += 1
            for child_name in children:
                db.add(ExpenseHead(company_id=company_id, code=f"EH{n:03d}", name=child_name, parent_id=parent.id))
                n += 1

    # Revenue heads
    rh_count = (await db.execute(
        select(func.count()).select_from(RevenueHead).where(RevenueHead.company_id == company_id)
    )).scalar() or 0
    if rh_count == 0:
        for prefix, name in DEFAULT_REVENUE_HEADS:
            db.add(RevenueHead(company_id=company_id, prefix=prefix, name=name))

    # Contact categories
    cat_count = (await db.execute(
        select(func.count()).select_from(ContactCategory).where(ContactCategory.company_id == company_id)
    )).scalar() or 0
    if cat_count == 0:
        for cat_name in DEFAULT_CONTACT_CATEGORIES:
            db.add(ContactCategory(company_id=company_id, name=cat_name, is_custom=False))

    # Top-Man contact categories
    tm_cat_count = (await db.execute(
        select(func.count()).select_from(TopManContactCategory).where(TopManContactCategory.company_id == company_id)
    )).scalar() or 0
    if tm_cat_count == 0:
        for cat_name in DEFAULT_TOPMAN_CATEGORIES:
            db.add(TopManContactCategory(company_id=company_id, name=cat_name, is_custom=False))

    # Rights matrix — only for modules this company was actually granted
    # (CompanyModuleGrant), backfilling any (role, module_key) pairs missing
    # since a prior partial run without touching rows already customized.
    granted_result = await db.execute(
        select(CompanyModuleGrant.module_key).where(CompanyModuleGrant.company_id == company_id)
    )
    granted_keys = {row[0] for row in granted_result.all()}

    existing_result = await db.execute(
        select(RightsMatrixEntry.role, RightsMatrixEntry.module_key)
        .where(RightsMatrixEntry.company_id == company_id)
    )
    existing = {(role, module_key) for role, module_key in existing_result.all()}

    for m in MODULES:
        if m.key not in granted_keys:
            continue
        for role in ROLES:
            if (role, m.key) not in existing:
                db.add(RightsMatrixEntry(
                    company_id=company_id, role=role, module_key=m.key,
                    level=default_level(m.key, role),
                ))

    await db.flush()
