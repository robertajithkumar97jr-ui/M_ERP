"""
Aggregates every /api/v1 endpoint router. Registration is resilient by
design: each module is imported inside a try/except so the app can boot with
only whichever batches of the module port have landed so far (see the
approved plan's batch order) — a not-yet-ported module is skipped with a
warning instead of crashing the whole app. No edits needed to this file as
later batches land; each new endpoints/<name>.py is picked up automatically.
"""
import logging
from fastapi import APIRouter

logger = logging.getLogger(__name__)
api_router = APIRouter()

_ROUTERS = [
    ("auth", "/auth", "Auth"),
    ("users", "/users", "Users"),
    ("attendance", "/attendance", "Attendance"),
    ("leave", "/leave", "Leave"),
    ("permission", "/permission", "Permission"),
    ("payroll", "/payroll", "Payroll"),
    ("intranet", "/intranet", "Intranet"),
    ("accounts", "/accounts", "Accounts"),
    ("recruitment", "/recruitment", "Recruitment"),
    ("reports", "/reports", "Reports"),
    ("topman", "/topman", "TopMan"),
    ("eroyal", "/eroyal", "eRoyal"),
    ("ncr", "/ncr", "NCR"),
    ("iso9001", "/iso9001", "ISO 9001"),
    ("requirements", "/requirements", "Requirements"),
    ("outsource", "/outsource", "Outsource"),
    ("tasks", "/tasks", "Tasks"),
    ("workflow_tasks", "/workflow-tasks", "Workflow Tasks"),
    ("agent", "/agent", "Agent"),
    ("messenger", "/messenger", "Messenger"),
    ("contacts", "/contacts", "Contacts"),
    ("rights", "/rights", "Rights"),
]

for _module_name, _prefix, _tag in _ROUTERS:
    try:
        _mod = __import__(f"app.api.v1.endpoints.{_module_name}", fromlist=["router"])
        api_router.include_router(_mod.router, prefix=_prefix, tags=[_tag])
    except ModuleNotFoundError as exc:
        logger.warning("Skipping router '%s' (not yet ported): %s", _module_name, exc)
