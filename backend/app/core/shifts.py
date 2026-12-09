"""
Attendance shift policy.

Standard 1 — Sales department: staff work a fixed 9-hour shift, chosen for
each of them by HR/Admin in Manage Staff (User.sales_shift_no). Option 3
(10:00-18:30, 8.5 hrs) is a standing exception meant for the GM Sales &
Marketing role only — enforced as an HR process, not a hard-coded identity
check, since the "who" behind that exception is a business call, not code's.

Standard 2 — every other department: staff pick one of the same-length
9-hour shifts themselves at sign-in.
"""
from datetime import datetime, timedelta

SALES_SHIFTS: dict[int, dict] = {
    1: {"start": "09:30", "end": "18:30", "hours": 9.0, "label": "9:30 AM - 6:30 PM (9 hrs)"},
    2: {"start": "10:00", "end": "19:00", "hours": 9.0, "label": "10:00 AM - 7:00 PM (9 hrs)"},
    3: {"start": "10:00", "end": "18:30", "hours": 8.5, "label": "10:00 AM - 6:30 PM (8.5 hrs) - GM Sales & Marketing exception"},
}

STANDARD_SHIFT_STARTS: list[str] = ["09:30", "10:00", "10:30"]

SALES_DEPARTMENT = "Sales"


def standard_shift_end(start: str) -> str:
    """Every Standard-2 option (and Sales options 1 & 2) is a fixed 9-hour span."""
    h, m = map(int, start.split(":"))
    end = datetime(2000, 1, 1, h, m) + timedelta(hours=9)
    return end.strftime("%H:%M")


def is_sales_department(department: str) -> bool:
    return (department or "").strip().lower() == SALES_DEPARTMENT.lower()
