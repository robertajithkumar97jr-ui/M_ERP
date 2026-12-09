"""
Canonical registry for the Rights permission system: the list of gate-able
modules, the fixed role vocabulary, and the default permission matrix used
to seed each company's rights_matrix when it's activated.

Ported verbatim from the source app — this file itself needs no
tenant-awareness, it's just the static catalog definition. Tenant-scoping
happens in app/core/security.py (the rights cache is keyed by company_id)
and in the new ModuleCatalog/CompanyModuleGrant tables (app/models/tenancy.py),
which are seeded FROM this file's MODULES list — see app/seed/seed_plan_catalog.py.
"""
from dataclasses import dataclass


@dataclass(frozen=True)
class ModuleDef:
    key: str
    label: str
    group: str
    order: int


MODULES: list[ModuleDef] = [
    # Main
    ModuleDef("dashboard",     "Dashboard",           "Main", 1),
    ModuleDef("task_manager",  "Task Manager",        "Main", 2),
    ModuleDef("messenger",     "Messenger",           "Main", 3),
    ModuleDef("policies",      "Policies",            "Main", 4),
    ModuleDef("news_events",   "News & Events",       "Main", 5),
    ModuleDef("iso9001",       "ISO 9001",            "Main", 6),
    ModuleDef("org_chart",     "Org Chart",           "Main", 7),
    ModuleDef("agent",         "Ask gudBro",          "Main", 8),
    # My HRMS
    ModuleDef("attendance",    "Attendance",          "My HRMS", 1),
    ModuleDef("leave",         "Leave",               "My HRMS", 2),
    ModuleDef("permission",    "Permission",          "My HRMS", 3),
    # HR Management
    ModuleDef("recruitment",   "Recruitment",         "HR Management", 1),
    ModuleDef("manage_staff",  "Manage Staff",        "HR Management", 2),
    ModuleDef("payroll",       "Payroll",             "HR Management", 3),
    # Business
    ModuleDef("accounts",      "Sales & Accounts",    "Business", 1),
    ModuleDef("reports",       "Reports",             "Business", 2),
    ModuleDef("products_demo", "Products Demo",       "Business", 3),
    # Marketing
    ModuleDef("contacts",      "Contacts",            "Marketing", 1),
    # SkillMaP (single access-gate modules — see LMSPage.tsx / rights.py docs)
    ModuleDef("sm_dashboard",       "SM Dashboard",        "SkillMaP", 1),
    ModuleDef("sm_courses",         "SM Courses",          "SkillMaP", 2),
    ModuleDef("sm_course_master",   "SM Course Master",    "SkillMaP", 3),
    ModuleDef("sm_lms",             "SM Learning (LMS)",   "SkillMaP", 4),
    ModuleDef("sm_students",        "SM Student Master",   "SkillMaP", 5),
    ModuleDef("sm_fees",            "SM Fees Collection",  "SkillMaP", 6),
    ModuleDef("sm_attendance",      "SM Attendance",       "SkillMaP", 7),
    ModuleDef("sm_assessments",     "SM Assessments",      "SkillMaP", 8),
    ModuleDef("sm_certificates",    "SM Certificates",     "SkillMaP", 9),
    ModuleDef("sm_job_openings",    "SM Job Openings",     "SkillMaP", 10),
    ModuleDef("sm_placement",       "SM Placement",        "SkillMaP", 11),
    ModuleDef("sm_settings",        "SM Settings",         "SkillMaP", 12),
    ModuleDef("sm_manage_resource", "SM Manage Resource",  "SkillMaP", 13),
    # Admin
    ModuleDef("topman",             "Top-Man",             "Admin", 1),
    ModuleDef("projection",         "Projection",          "Admin", 2),
    ModuleDef("eroyal",             "eRoyal",              "Admin", 3),
    ModuleDef("notes_appointments", "Notes and Appointments", "Admin", 4),
    # Settings
    ModuleDef("rights",        "Rights",              "Settings", 1),
]

MODULE_KEYS: set[str] = {m.key for m in MODULES}
MODULES_BY_KEY: dict[str, ModuleDef] = {m.key: m for m in MODULES}


def register_module(key: str, label: str, group: str = "SkillMaP") -> bool:
    """
    Appends a module discovered at runtime (see main.py's SkillMap module sync)
    that isn't already known. Mutates MODULES/MODULE_KEYS/MODULES_BY_KEY in place
    so every module already holding a reference to them (e.g. security.py) sees
    the addition. Returns True if it was newly added.
    """
    if key in MODULE_KEYS:
        return False
    order = 1 + max((m.order for m in MODULES if m.group == group), default=0)
    m = ModuleDef(key, label, group, order)
    MODULES.append(m)
    MODULE_KEYS.add(key)
    MODULES_BY_KEY[key] = m
    return True


ROLES: list[str] = ["admin", "director", "manager", "hr", "accounts", "staff", "dm", "fl"]

LEVEL_RANK = {"none": 0, "read": 1, "write": 2}


def level_satisfies(stored: str, required: str) -> bool:
    return LEVEL_RANK.get(stored, 0) >= LEVEL_RANK.get(required, 0)


# ── Default matrix, mirrors the old frontend-only defaultPerm() logic ──

DIRECTOR_READ = {
    "dashboard", "task_manager", "news_events", "iso9001", "org_chart", "topman", "projection",
}
MANAGER_READ = {
    "dashboard", "task_manager", "policies", "news_events", "iso9001", "org_chart",
    "attendance", "leave", "permission", "recruitment", "payroll", "accounts", "reports",
}
HR_WRITE = {"recruitment", "manage_staff", "payroll", "attendance", "leave", "permission"}
HR_READ = {"dashboard", "task_manager", "policies", "news_events", "iso9001", "org_chart"}
ACCOUNTS_WRITE = {"accounts", "reports"}
ACCOUNTS_READ = {
    "dashboard", "task_manager", "news_events", "iso9001", "org_chart",
    "attendance", "leave", "permission",
}
STAFF_READ = {
    "dashboard", "task_manager", "news_events", "iso9001", "org_chart",
    "attendance", "leave", "permission",
}

SM_MANAGER_WRITE = {
    "sm_dashboard", "sm_courses", "sm_course_master", "sm_lms", "sm_students", "sm_fees", "sm_attendance",
    "sm_assessments", "sm_certificates", "sm_job_openings", "sm_placement", "sm_manage_resource",
}
SM_HR_WRITE = {"sm_students", "sm_attendance", "sm_job_openings", "sm_placement"}
SM_HR_READ = {"sm_dashboard", "sm_lms", "sm_assessments", "sm_certificates"}
SM_ACCOUNTS_WRITE = {"sm_fees"}
SM_ACCOUNTS_READ = {"sm_dashboard"}
SM_DIRECTOR_READ = {"sm_dashboard"}


def default_level(module_key: str, role: str) -> str:
    if role == "admin":
        return "write"

    if module_key == "messenger":
        return "write"

    if module_key == "contacts":
        return "read" if role == "director" else "write"

    if module_key.startswith("sm_"):
        if role == "director":
            return "read" if module_key in SM_DIRECTOR_READ else "none"
        if role == "manager":
            return "write" if module_key in SM_MANAGER_WRITE else "none"
        if role == "hr":
            if module_key in SM_HR_WRITE:
                return "write"
            return "read" if module_key in SM_HR_READ else "none"
        if role == "accounts":
            if module_key in SM_ACCOUNTS_WRITE:
                return "write"
            return "read" if module_key in SM_ACCOUNTS_READ else "none"
        return "none"  # staff, dm, fl — no SkillMaP defaults

    if role == "director":
        return "read" if module_key in DIRECTOR_READ else "none"
    if role == "manager":
        return "read" if module_key in MANAGER_READ else "none"
    if role == "hr":
        if module_key in HR_WRITE:
            return "write"
        return "read" if module_key in HR_READ else "none"
    if role == "accounts":
        if module_key in ACCOUNTS_WRITE:
            return "write"
        return "read" if module_key in ACCOUNTS_READ else "none"
    if role in ("staff", "dm", "fl"):
        # dm/fl had no defaults in the old JS mockup — treat them like Staff.
        return "read" if module_key in STAFF_READ else "none"

    return "none"
