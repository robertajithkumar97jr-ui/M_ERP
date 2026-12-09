"""
Seeds the Plan catalog (Core/Growth/Enterprise) and the ModuleCatalog (base
ERP modules included in every plan, plus paid industry add-ons) from the
approved plan's pricing — see C:\\Users\\hp\\.claude\\plans\\optimized-roaming-hejlsberg.md
and the mERP sales-plan.html this was sourced from. Idempotent.

Base-vs-addon mapping (per the plan's decision #6): the full ~22-module real
ERP surface from app.core.rights.MODULES is included in EVERY plan (this is
what "Core" already meant functionally in the source app) — only the named
industry verticals (SkillMaP + the 6 modules with no source code yet) are
paid add-ons, priced per the sales plan's rate card. `products_demo` gets no
catalog row at all (it's a page, not a sellable module, per instruction).
"""
from sqlalchemy import select, func

from app.models import Plan, ModuleCatalog
from app.core.rights import MODULES

# The 8 modules the marketing site headlines as "Core" — still just the base
# ERP surface functionally, not a narrower feature set; kept as `category='base'`
# alongside the rest of MODULES per the plan's decision.
_MARKETING_CORE_KEYS = {"dashboard", "manage_staff", "payroll", "iso9001", "accounts", "reports", "topman", "rights"}

_EXCLUDED_FROM_CATALOG = {"products_demo"}
# The 13 sm_* Rights sub-permissions collapse into ONE purchasable catalog
# row — the sales plan prices "LMS-SkillMaP" as a single add-on, not per
# SkillMaP sub-page. Wiring the one grant to the many sm_* rights keys is a
# detail for the later SkillMaP integration batch.
_SKILLMAP_PREFIX = "sm_"

# Industry modules the sales plan prices that have NO source code yet (get a
# catalog row for pricing/gating purposes; a "Coming soon" page ships in a
# later batch — see the plan's decision #7).
_NEW_INDUSTRY_MODULES = [
    # key,              label,                        industry_group,  price
    ("crm",              "CRM",                        "logistics",     3499),
    ("inventory",        "Inventory Management",       "manufacturing", 3999),
    ("production_tracker", "Production Tracker",       "logistics",     3999),
    ("content_mgmt",     "Content Management",         "publishing",    4499),
    ("production_mgmt",  "Production Management",      "manufacturing", 4999),
    ("medcore",          "Medcore",                     "healthcare",    6999),
    ("hospital_mgmt",    "Hospital Management",        "healthcare",    7999),
]


async def run(db) -> None:
    plan_count = (await db.execute(select(func.count()).select_from(Plan))).scalar() or 0
    if plan_count == 0:
        db.add(Plan(
            code="core", name="Core",
            price_monthly_inr=11999, price_annual_inr=9999,
            included_user_licenses=25, included_addon_count=0,
        ))
        db.add(Plan(
            code="growth", name="Growth",
            price_monthly_inr=23999, price_annual_inr=19999,
            included_user_licenses=100, included_addon_count=2,
        ))
        db.add(Plan(
            code="enterprise", name="Enterprise",
            price_monthly_inr=None, price_annual_inr=None,  # "from ₹49,999 — scoped, contact us"
            included_user_licenses=None, included_addon_count=None,  # unlimited
        ))
        await db.flush()

    module_count = (await db.execute(select(func.count()).select_from(ModuleCatalog))).scalar() or 0
    if module_count == 0:
        for m in MODULES:
            if m.key in _EXCLUDED_FROM_CATALOG or m.key.startswith(_SKILLMAP_PREFIX):
                continue
            db.add(ModuleCatalog(
                key=m.key, label=m.label, category="base",
                industry_group=None, price_monthly_inr=None, is_purchasable=True,
                excluded_from_addon_tracking=False,
            ))

        db.add(ModuleCatalog(
            key="skillmap", label="LMS – SkillMaP", category="addon",
            industry_group="education", price_monthly_inr=5999, is_purchasable=True,
            excluded_from_addon_tracking=True,
        ))

        for key, label, industry_group, price in _NEW_INDUSTRY_MODULES:
            db.add(ModuleCatalog(
                key=key, label=label, category="addon",
                industry_group=industry_group, price_monthly_inr=price, is_purchasable=True,
                excluded_from_addon_tracking=False,
            ))

        await db.flush()
