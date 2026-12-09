"""
Second-Saturday holiday policy.

Every second Saturday of the month is a declared holiday, except any date
listed in WORKING_SECOND_SATURDAYS — a comp-off swap where that particular
second Saturday is worked instead of a day already taken off earlier in the
same month.
"""
from datetime import date

WORKING_SECOND_SATURDAYS: set[date] = {
    date(2026, 9, 12),  # worked instead — office was closed for a power cut two weeks earlier in Sep 2026
}


def is_second_saturday_holiday(d: date) -> bool:
    if d.weekday() != 5 or not (8 <= d.day <= 14):
        return False
    return d not in WORKING_SECOND_SATURDAYS
