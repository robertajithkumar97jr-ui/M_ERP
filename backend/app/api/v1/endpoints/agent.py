import re
from collections import defaultdict
from datetime import datetime, timezone, timedelta, date as dt_date
from typing import List, Optional, Tuple

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import Numeric, and_, case, cast, extract, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import require_module_access, get_current_company_id
from app.models import Attendance, LeaveBalance, Revenue, Expense, User, Meeting, MeetingLog

router = APIRouter()

IST = timezone(timedelta(hours=5, minutes=30))

_FINANCE_ROLES = {'admin', 'director', 'accounts', 'manager', 'dm'}
_HR_ROLES      = {'admin', 'hr', 'director'}

# Known programs — (full name as stored in rev_head, abbreviation)
_PROGRAMS: List[Tuple[str, str]] = [
    ('Operational Excellence', 'OE'),
    ('College Internship',     'CI'),
    ('Interview Support',      'IS'),
    ('Job Support',            'JS'),
    ('Placement Support',      'PS'),
    ('Software Testing',       'ST'),
    ('Software Development',   'SD'),
    ('Internship Development', 'ID'),
    ('Training',               'TRN'),
]


def _now():
    return datetime.now(IST)


def _match(text: str, *keywords) -> bool:
    t = text.lower()
    return any(k in t for k in keywords)


_MONTHS = {
    'jan': 1, 'feb': 2, 'mar': 3, 'apr': 4, 'may': 5, 'jun': 6,
    'jul': 7, 'aug': 8, 'sep': 9, 'oct': 10, 'nov': 11, 'dec': 12,
    'january': 1, 'february': 2, 'march': 3, 'april': 4, 'june': 6,
    'july': 7, 'august': 8, 'september': 9, 'october': 10, 'november': 11, 'december': 12,
}

def _extract_revenue_period(text: str, today: dt_date, year: int, month: int):
    """Return (from_date, to_date, label) for revenue queries, or (None, None, 'all-time')."""
    t = text.lower()

    # "last N days / last week"
    days = _extract_days(t, default=0)
    if days > 0:
        return today - timedelta(days=days), today, f"last {days} days"

    # "this month" / "current month"
    if _match(t, 'this month', 'current month'):
        return today.replace(day=1), today, dt_date(year, month, 1).strftime('%B %Y')

    # "last month"
    if _match(t, 'last month', 'previous month'):
        first_this = today.replace(day=1)
        last_m_end = first_this - timedelta(days=1)
        last_m_start = last_m_end.replace(day=1)
        return last_m_start, last_m_end, last_m_end.strftime('%B %Y')

    # Specific month name — "May", "in May", "May month", "May 2025"
    for name, num in _MONTHS.items():
        if re.search(rf'\b{name}\b', t):
            # Check for explicit year like "May 2025"
            ym = re.search(rf'\b{name}\b.*?(\d{{4}})', t)
            y = int(ym.group(1)) if ym else year
            try:
                import calendar
                last_day = calendar.monthrange(y, num)[1]
                fd = dt_date(y, num, 1)
                td = dt_date(y, num, last_day)
                return fd, td, fd.strftime('%B %Y')
            except ValueError:
                pass

    return None, None, 'all-time'


def _extract_date(text: str, today: dt_date) -> Optional[dt_date]:
    """Parse a date from natural language. Returns a date or None."""
    t = text.lower()
    if 'today' in t:
        return today
    if 'tomorrow' in t:
        return today + timedelta(days=1)
    if 'yesterday' in t:
        return today - timedelta(days=1)
    # "24th July", "24 July", "July 24", "24/7", "24-07"
    m = re.search(r'(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)', t)
    if m:
        day = int(m.group(1))
        month_str = m.group(2)[:3]
        month = _MONTHS.get(month_str)
        if month:
            try:
                return dt_date(today.year, month, day)
            except ValueError:
                pass
    m = re.search(r'([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?', t)
    if m:
        month_str = m.group(1)[:3]
        day = int(m.group(2))
        month = _MONTHS.get(month_str)
        if month:
            try:
                return dt_date(today.year, month, day)
            except ValueError:
                pass
    # "24th" alone — assume current month
    m = re.search(r'\b(\d{1,2})(?:st|nd|rd|th)\b', t)
    if m:
        day = int(m.group(1))
        try:
            return dt_date(today.year, today.month, day)
        except ValueError:
            pass
    return None


def _extract_days(text: str, default: int = 10) -> int:
    """Extract 'last N days/weeks' from text. Returns number of days."""
    m = re.search(r'last\s+(\d+)\s+day', text, re.IGNORECASE)
    if m:
        return min(int(m.group(1)), 90)
    if re.search(r'last\s+week|past\s+week', text, re.IGNORECASE):
        return 7
    if re.search(r'last\s+month|past\s+month|this\s+month', text, re.IGNORECASE):
        return 30
    return default


def _detect_program(text: str) -> Optional[str]:
    """Return the rev_head search term if a program name/abbreviation is found.
    Full names are matched case-insensitively; abbreviations must be UPPERCASE
    to avoid matching common English words like 'is', 'id', 'ps'."""
    t = text.lower()
    for full_name, abbr in _PROGRAMS:
        if full_name.lower() in t:
            return full_name
        # Only match abbreviation if it appears in uppercase in the original text
        if re.search(rf'\b{re.escape(abbr)}\b', text):
            return full_name
    return None


# ── Request / Response models ──────────────────────────────────────
# Note: `history` is accepted from the client for future multi-turn context
# but is never persisted server-side and never touches the database — this
# endpoint is a stateless rule-based intent resolver (no LLM call, no stored
# conversation table), so there is no per-conversation record to scope by
# company_id here. Every *data* query it runs below (User/Attendance/
# LeaveBalance/Revenue/Expense/Meeting/MeetingLog) is scoped instead.
class ChatMessage(BaseModel):
    role: str
    content: str

class ChatRequest(BaseModel):
    message: str
    history: List[ChatMessage] = []

class ChatResponse(BaseModel):
    reply: str


# ── Main endpoint ──────────────────────────────────────────────────

@router.post("/chat", response_model=ChatResponse)
async def agent_chat(
    body: ChatRequest,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_module_access("agent", "write")),
):
    now   = _now()
    role  = (current_user.role or 'staff').lower()
    name  = current_user.full_name.split()[0]
    year  = now.year
    month = now.month
    today = now.date()

    reply = await _resolve(body.message.strip(), role, name, current_user, db, company_id, year, month, today, now)
    return ChatResponse(reply=reply)


# ── Intent resolver ────────────────────────────────────────────────

async def _resolve(msg, role, name, user, db, company_id, year, month, today, now):
    t = msg.lower()

    # ── Help ────────────────────────────────────────────────────────
    if not t or _match(t, 'help', 'what can you', 'what do you', 'commands', 'options'):
        lines = [
            f"Hi {name}! I'm your gudBro. Here's what you can ask me:\n",
            "• My leave balance",
            "• My attendance today",
            "• My attendance this month",
            "• My recent attendance",
        ]
        if role in _HR_ROLES:
            lines += [
                "• Who is present today",
                "• Who is on leave today",
                "• Who comes early in the last 10 days",
                "• Who comes late in the last 10 days",
                "• Who is last to sign out in the last month",
                "• Who signs out earliest in the last 10 days",
                "• Who works the most hours in the last 10 days",
                "• Who is absent most in the last 10 days",
                "• How many staff",
            ]
        if role in {'admin', 'director'}:
            lines += [
                "• How many meetings on 24th July",
                "• Meetings today / tomorrow",
                "• Upcoming meetings",
            ]
        if role in _FINANCE_ROLES:
            lines += [
                "• Who brought maximum revenue this month",
                "• Revenue this month",
                "• Total revenue (all-time)",
                "• Expenses this month",
            ]
        return "\n".join(lines)

    # ── FINANCE CHECKS FIRST (before any "month" / attendance checks) ──

    # ── Revenue by staff / top earner ────────────────────────────────
    if _match(t, 'who brought', 'maximum revenue', 'most revenue', 'top revenue',
               'highest revenue', 'revenue earner', 'who generated', 'best in sales',
               'top sales', 'which staff revenue', 'staff revenue', 'revenue by staff',
               'who sold', 'who closed'):
        if role not in _FINANCE_ROLES:
            return "This is outside your access scope. Please contact your Manager or Accounts team."

        program                         = _detect_program(msg)
        from_date, to_date, time_label  = _extract_revenue_period(t, today, year, month)

        filters = [Revenue.company_id == company_id, Revenue.is_archived == False, Revenue.lead_owner_id.isnot(None)]
        if from_date:
            filters += [Revenue.doj >= from_date, Revenue.doj <= to_date]
        if program:
            filters.append(Revenue.rev_head.ilike(f'%{program}%'))

        res = await db.execute(
            select(
                User.full_name,
                func.coalesce(func.sum(cast(Revenue.amt_committed, Numeric)), 0).label('committed'),
                func.count(Revenue.id).label('enrollments'),
            )
            .join(User, and_(User.id == Revenue.lead_owner_id, User.company_id == company_id))
            .where(*filters)
            .group_by(User.full_name)
            .order_by(func.sum(cast(Revenue.amt_committed, Numeric)).desc())
            .limit(10)
        )
        rows = res.all()

        label = ' · '.join(([program] if program else []) + [time_label])

        if not rows:
            return f"No revenue records found ({label})."

        lines = [f"Revenue by staff ({label}):\n"]
        for i, r in enumerate(rows, 1):
            lines.append(
                f"{i}. {r.full_name}  —  Rs {float(r.committed):,.0f}  ({r.enrollments} enrollment{'s' if r.enrollments != 1 else ''})"
            )
        return "\n".join(lines)

    # Revenue
    if _match(t, 'revenue', 'sales', 'committed', 'collection', 'yet to receive', 'outstanding amount', 'enrollment'):
        if role not in _FINANCE_ROLES:
            return "This is outside your access scope. Please contact your Manager or Accounts team."

        program                     = _detect_program(msg)
        from_date, to_date, time_label = _extract_revenue_period(t, today, year, month)

        base_filter = [Revenue.company_id == company_id, Revenue.is_archived == False]
        if program:
            base_filter.append(Revenue.rev_head.ilike(f'%{program}%'))

        label = ' · '.join(([program] if program else []) + [time_label])

        if from_date:
            # Committed: enrollments whose doj falls in the period
            comm_res = await db.execute(
                select(
                    func.coalesce(func.sum(cast(Revenue.amt_committed, Numeric)), 0).label('committed'),
                    func.count(Revenue.id).label('clients'),
                ).where(*base_filter, Revenue.doj >= from_date, Revenue.doj <= to_date)
            )
            comm = comm_res.one()

            # Received in period: sum installments whose payment date falls in the period
            def _inst_case(amt_col, date_col):
                return func.coalesce(func.sum(case(
                    (and_(date_col >= from_date, date_col <= to_date), cast(amt_col, Numeric)),
                    else_=0
                )), 0)

            recv_res = await db.execute(
                select(
                    (_inst_case(Revenue.inst1, Revenue.inst1_date) +
                     _inst_case(Revenue.inst2, Revenue.inst2_date) +
                     _inst_case(Revenue.inst3, Revenue.inst3_date) +
                     _inst_case(Revenue.inst4, Revenue.inst4_date)).label('received')
                ).where(*base_filter)
            )
            received = float(recv_res.scalar() or 0)
            committed = float(comm.committed)
            ytr = committed - received

            return (
                f"Revenue summary ({label}):\n\n"
                f"• New enrollments:   {comm.clients}\n"
                f"• Committed:         Rs {committed:,.0f}\n"
                f"• Received:          Rs {received:,.0f}\n"
                f"• Yet to receive:    Rs {ytr:,.0f}"
            )
        else:
            # All-time: use stored totals
            res = await db.execute(
                select(
                    func.coalesce(func.sum(cast(Revenue.amt_committed,  Numeric)), 0).label('committed'),
                    func.coalesce(func.sum(cast(Revenue.total_received, Numeric)), 0).label('received'),
                    func.coalesce(func.sum(cast(Revenue.ytr,            Numeric)), 0).label('ytr'),
                    func.count(Revenue.id).label('clients'),
                ).where(*base_filter)
            )
            rv = res.one()
            return (
                f"Revenue summary ({label}):\n\n"
                f"• Total enrollments: {rv.clients}\n"
                f"• Committed:         Rs {float(rv.committed):,.0f}\n"
                f"• Received:          Rs {float(rv.received):,.0f}\n"
                f"• Yet to receive:    Rs {float(rv.ytr):,.0f}"
            )

    # Expenses
    if _match(t, 'expense', 'expenses', 'spend', 'spent'):
        if role not in _FINANCE_ROLES:
            return "This is outside your access scope. Please contact the Accounts team."

        this_month = _match(t, 'this month', 'current month', 'month')

        if this_month:
            res = await db.execute(
                select(func.coalesce(func.sum(cast(Expense.amount, Numeric)), 0))
                .where(
                    Expense.company_id == company_id,
                    extract('year',  Expense.exp_date) == year,
                    extract('month', Expense.exp_date) == month,
                    Expense.is_archived == False,
                )
            )
            label = now.strftime('%B %Y')
        else:
            res = await db.execute(
                select(func.coalesce(func.sum(cast(Expense.amount, Numeric)), 0))
                .where(Expense.company_id == company_id, Expense.is_archived == False)
            )
            label = "all-time"

        total = float(res.scalar() or 0)
        return f"Total expenses ({label}): Rs {total:,.0f}"

    # ── Staff count (HR/Admin) — check before attendance "how many" ──
    if _match(t, 'how many staff', 'total staff', 'staff count', 'headcount', 'active staff', 'number of staff'):
        if role not in _HR_ROLES:
            return "This is outside your access scope. Please contact HR or Admin."
        res = await db.execute(
            select(func.count(User.id))
            .where(User.company_id == company_id, User.is_active == True, User.is_archived == False)
        )
        count = res.scalar()
        return f"There are currently {count} active staff members in the organisation."

    # ── Who is present today (HR/Admin) ─────────────────────────────
    if _match(t, 'who is present', 'present today', 'staff present', 'in office', 'who came'):
        if role not in _HR_ROLES:
            return "This is outside your access scope. Please contact HR or Admin."
        res = await db.execute(
            select(User.full_name, Attendance.sign_in)
            .join(Attendance, and_(Attendance.user_id == User.id, Attendance.company_id == company_id))
            .where(User.company_id == company_id, Attendance.date == today, Attendance.status == 'present')
            .order_by(User.full_name)
        )
        rows = res.all()
        if not rows:
            return f"No staff marked present today ({today.strftime('%d %b %Y')})."
        lines = [f"Staff present today ({today.strftime('%d %b %Y')}) — {len(rows)} people:\n"]
        for r in rows:
            si = r.sign_in.astimezone(IST).strftime('%H:%M') if r.sign_in else '—'
            lines.append(f"• {r.full_name}  (in at {si})")
        return "\n".join(lines)

    # ── Who is on leave today (HR/Admin) ────────────────────────────
    if _match(t, 'who is on leave', 'on leave today', 'leave today', 'staff on leave', 'absent today'):
        if role not in _HR_ROLES:
            return "This is outside your access scope. Please contact HR or Admin."
        res = await db.execute(
            select(User.full_name, Attendance.status)
            .join(Attendance, and_(Attendance.user_id == User.id, Attendance.company_id == company_id))
            .where(User.company_id == company_id, Attendance.date == today, Attendance.status.in_(['absent', 'half_day']))
            .order_by(User.full_name)
        )
        rows = res.all()
        if not rows:
            return f"No staff absent or on leave today ({today.strftime('%d %b %Y')})."
        lines = [f"Staff absent / on leave today ({today.strftime('%d %b %Y')}):\n"]
        for r in rows:
            lines.append(f"• {r.full_name}  — {r.status.replace('_', ' ').title()}")
        return "\n".join(lines)

    # ── Meetings (Admin/Director) ────────────────────────────────────
    if _match(t, 'meeting', 'meetings', 'booked meeting', 'scheduled meeting',
               'how many meeting', 'meeting booked', 'meeting scheduled', 'meeting on',
               'meeting for', 'meeting today', 'meeting tomorrow', 'upcoming meeting'):
        if role not in {'admin', 'director'}:
            return "This is outside your access scope. Please contact Admin."

        ask_date = _extract_date(msg, today)

        if ask_date:
            # Count and list meetings scheduled on a specific date
            res = await db.execute(
                select(Meeting.meeting_with, Meeting.status, MeetingLog.date_time, MeetingLog.details)
                .join(MeetingLog, and_(MeetingLog.meeting_id == Meeting.id, MeetingLog.company_id == company_id))
                .where(
                    Meeting.company_id == company_id,
                    func.date(MeetingLog.date_time.op('AT TIME ZONE')('UTC').op('AT TIME ZONE')('Asia/Kolkata')) == ask_date,
                    Meeting.is_archived == False,
                )
                .order_by(MeetingLog.date_time)
            )
            rows = res.all()
            date_label = ask_date.strftime('%d %b %Y')
            if not rows:
                return f"No meetings scheduled for {date_label}."
            lines = [f"{len(rows)} meeting{'s' if len(rows) != 1 else ''} on {date_label}:\n"]
            for r in rows:
                time_ist = r.date_time.astimezone(IST).strftime('%H:%M') if r.date_time else '—'
                details  = f"  ↳ {r.details}" if r.details else ''
                lines.append(f"• {time_ist}  —  {r.meeting_with}  [{r.status}]{details}")
            return "\n".join(lines)
        else:
            # List upcoming meetings (next 7 days)
            res = await db.execute(
                select(Meeting.meeting_with, Meeting.status, MeetingLog.date_time, MeetingLog.details)
                .join(MeetingLog, and_(MeetingLog.meeting_id == Meeting.id, MeetingLog.company_id == company_id))
                .where(
                    Meeting.company_id == company_id,
                    MeetingLog.date_time >= datetime.now(IST),
                    MeetingLog.date_time <= datetime.now(IST) + timedelta(days=7),
                    Meeting.is_archived == False,
                )
                .order_by(MeetingLog.date_time)
            )
            rows = res.all()
            if not rows:
                return "No upcoming meetings in the next 7 days."
            lines = [f"Upcoming meetings (next 7 days) — {len(rows)} total:\n"]
            for r in rows:
                dt_ist = r.date_time.astimezone(IST)
                lines.append(
                    f"• {dt_ist.strftime('%d %b, %H:%M')}  —  {r.meeting_with}  [{r.status}]"
                )
            return "\n".join(lines)

    # ── Leave balance ────────────────────────────────────────────────
    if _match(t, 'leave balance', 'cl balance', 'sl balance', 'pl balance',
               'casual leave', 'sick leave', 'privilege leave',
               'how many leave', 'leaves left', 'leaves remaining',
               'leave remaining', 'leave left', 'my leave'):
        res = await db.execute(
            select(LeaveBalance).where(
                LeaveBalance.company_id == company_id,
                LeaveBalance.user_id == user.id,
                LeaveBalance.year == year,
            )
        )
        lb = res.scalar_one_or_none()
        if not lb:
            return f"No leave balance record found for {year}. Please contact HR."
        cl_rem = float(lb.cl_entitled) - float(lb.cl_used)
        sl_rem = float(lb.sl_entitled) - float(lb.sl_used)
        pl_rem = float(lb.pl_entitled) - float(lb.pl_used)
        return (
            f"Your leave balance for {year}, {name}:\n\n"
            f"• Casual Leave (CL):    {cl_rem:.1f} remaining  (used {float(lb.cl_used):.1f} / {float(lb.cl_entitled):.1f})\n"
            f"• Sick Leave (SL):      {sl_rem:.1f} remaining  (used {float(lb.sl_used):.1f} / {float(lb.sl_entitled):.1f})\n"
            f"• Privilege Leave (PL): {pl_rem:.1f} remaining  (used {float(lb.pl_used):.1f} / {float(lb.pl_entitled):.1f})"
        )

    # ── Today's own attendance ───────────────────────────────────────
    if _match(t, 'today', 'sign in', 'sign out', 'signed in', 'did i'):
        res = await db.execute(
            select(Attendance).where(
                Attendance.company_id == company_id,
                Attendance.user_id == user.id,
                Attendance.date == today,
            )
        )
        att = res.scalar_one_or_none()
        if not att:
            return (
                f"No attendance record found for you today "
                f"({today.strftime('%d %b %Y')}), {name}. "
                "You may not have signed in yet."
            )
        si   = att.sign_in.astimezone(IST).strftime('%H:%M') if att.sign_in else '—'
        so   = att.sign_out.astimezone(IST).strftime('%H:%M') if att.sign_out else 'Not yet'
        hw   = f"{att.hours_worked}h" if att.hours_worked else '—'
        late = f", {att.late_minutes} min late" if att.late_minutes else ''
        return (
            f"Your attendance today ({today.strftime('%d %b %Y')}), {name}:\n\n"
            f"• Sign-in:      {si}\n"
            f"• Sign-out:     {so}\n"
            f"• Hours worked: {hw}\n"
            f"• Status:       {att.status}{late}"
        )

    # ── Monthly attendance summary ───────────────────────────────────
    if _match(t, 'this month', 'attendance', 'present', 'absent', 'late', 'hours worked', 'month', 'monthly'):
        res = await db.execute(
            select(Attendance)
            .where(
                Attendance.company_id == company_id,
                Attendance.user_id == user.id,
                extract('year',  Attendance.date) == year,
                extract('month', Attendance.date) == month,
            )
            .order_by(Attendance.date.desc())
        )
        atts = res.scalars().all()
        if not atts:
            return f"No attendance records found for {now.strftime('%B %Y')}, {name}."
        present    = sum(1 for a in atts if a.status == 'present')
        half       = sum(1 for a in atts if a.status == 'half_day')
        absent     = sum(1 for a in atts if a.status == 'absent')
        late_days  = sum(1 for a in atts if (a.late_minutes or 0) > 0)
        late_mins  = sum(a.late_minutes or 0 for a in atts)
        total_hrs  = sum(float(a.hours_worked or 0) for a in atts)
        lines = [
            f"Your attendance for {now.strftime('%B %Y')}, {name}:\n",
            f"• Present:       {present} days",
            f"• Half-day:      {half} days",
            f"• Absent:        {absent} days",
            f"• Late:          {late_days} days  ({late_mins} min total)",
            f"• Hours worked:  {total_hrs:.1f}h",
            f"\nLast 5 records:",
        ]
        for a in atts[:5]:
            si = a.sign_in.astimezone(IST).strftime('%H:%M') if a.sign_in else '—'
            so = a.sign_out.astimezone(IST).strftime('%H:%M') if a.sign_out else '—'
            lines.append(f"  {a.date.strftime('%d %b')}: in {si}  out {so}  {a.status}")
        return "\n".join(lines)

    # ── Recent attendance ────────────────────────────────────────────
    if _match(t, 'recent', 'last 5', 'last five', 'history'):
        res = await db.execute(
            select(Attendance)
            .where(Attendance.company_id == company_id, Attendance.user_id == user.id)
            .order_by(Attendance.date.desc())
            .limit(5)
        )
        atts = res.scalars().all()
        if not atts:
            return f"No attendance records found, {name}."
        lines = [f"Your last {len(atts)} attendance records, {name}:\n"]
        for a in atts:
            si = a.sign_in.astimezone(IST).strftime('%H:%M') if a.sign_in else '—'
            so = a.sign_out.astimezone(IST).strftime('%H:%M') if a.sign_out else '—'
            lines.append(f"• {a.date.strftime('%d %b %Y')}: in {si}  out {so}  {a.status}")
        return "\n".join(lines)

    # ── Who signs out last / latest (HR/Admin) ──────────────────────
    if _match(t, 'sign out last', 'sign-out last', 'last to sign', 'latest sign out',
               'latest sign-out', 'leaves last', 'leaves office last', 'last one to sign',
               'who stay late', 'stays latest', 'last to leave', 'who leave last'):
        if role not in _HR_ROLES:
            return "This is outside your access scope. Please contact HR or Admin."
        days      = _extract_days(t)
        from_date = today - timedelta(days=days)
        res = await db.execute(
            select(User.full_name, Attendance.date, Attendance.sign_out)
            .join(Attendance, and_(Attendance.user_id == User.id, Attendance.company_id == company_id))
            .where(
                User.company_id == company_id,
                Attendance.date >= from_date,
                Attendance.date <= today,
                Attendance.sign_out.isnot(None),
            )
            .order_by(Attendance.date)
        )
        rows = res.all()
        if not rows:
            return f"No sign-out records found for the last {days} days."
        totals: dict = defaultdict(lambda: {'mins': 0, 'count': 0})
        for r in rows:
            so_ist = r.sign_out.astimezone(IST)
            mins   = so_ist.hour * 60 + so_ist.minute
            totals[r.full_name]['mins']  += mins
            totals[r.full_name]['count'] += 1
        ranked = sorted(
            totals.items(),
            key=lambda x: x[1]['mins'] / x[1]['count'],
            reverse=True
        )[:10]
        lines = [f"Latest sign-outs — last {days} days:\n"]
        for i, (uname, v) in enumerate(ranked, 1):
            avg_mins = int(v['mins'] / v['count'])
            avg_time = f"{avg_mins // 60:02d}:{avg_mins % 60:02d}"
            lines.append(f"{i}. {uname}  —  avg sign-out {avg_time}  ({v['count']} days)")
        return "\n".join(lines)

    # ── Who signs out earliest (HR/Admin) ────────────────────────────
    if _match(t, 'sign out early', 'sign-out early', 'leaves early', 'earliest sign out',
               'earliest sign-out', 'first to leave', 'who leave early', 'leaves office early'):
        if role not in _HR_ROLES:
            return "This is outside your access scope. Please contact HR or Admin."
        days      = _extract_days(t)
        from_date = today - timedelta(days=days)
        res = await db.execute(
            select(User.full_name, Attendance.date, Attendance.sign_out)
            .join(Attendance, and_(Attendance.user_id == User.id, Attendance.company_id == company_id))
            .where(
                User.company_id == company_id,
                Attendance.date >= from_date,
                Attendance.date <= today,
                Attendance.sign_out.isnot(None),
            )
            .order_by(Attendance.date)
        )
        rows = res.all()
        if not rows:
            return f"No sign-out records found for the last {days} days."
        totals: dict = defaultdict(lambda: {'mins': 0, 'count': 0})
        for r in rows:
            so_ist = r.sign_out.astimezone(IST)
            mins   = so_ist.hour * 60 + so_ist.minute
            totals[r.full_name]['mins']  += mins
            totals[r.full_name]['count'] += 1
        ranked = sorted(
            totals.items(),
            key=lambda x: x[1]['mins'] / x[1]['count']
        )[:10]
        lines = [f"Earliest sign-outs — last {days} days:\n"]
        for i, (uname, v) in enumerate(ranked, 1):
            avg_mins = int(v['mins'] / v['count'])
            avg_time = f"{avg_mins // 60:02d}:{avg_mins % 60:02d}"
            lines.append(f"{i}. {uname}  —  avg sign-out {avg_time}  ({v['count']} days)")
        return "\n".join(lines)

    # ── Who comes early (HR/Admin) ───────────────────────────────────
    if _match(t, 'early', 'comes first', 'first to arrive', 'earliest', 'who arrive'):
        if role not in _HR_ROLES:
            return "This is outside your access scope. Please contact HR or Admin."
        days     = _extract_days(t)
        from_date = today - timedelta(days=days)
        res = await db.execute(
            select(User.full_name, Attendance.date, Attendance.sign_in)
            .join(Attendance, and_(Attendance.user_id == User.id, Attendance.company_id == company_id))
            .where(
                User.company_id == company_id,
                Attendance.date >= from_date,
                Attendance.date <= today,
                Attendance.sign_in.isnot(None),
                Attendance.status == 'present',
            )
            .order_by(Attendance.date)
        )
        rows = res.all()
        if not rows:
            return f"No attendance records found for the last {days} days."
        # Group by user — compute average sign-in minutes from midnight
        totals: dict = defaultdict(lambda: {'mins': 0, 'count': 0})
        for r in rows:
            si_ist = r.sign_in.astimezone(IST)
            mins   = si_ist.hour * 60 + si_ist.minute
            totals[r.full_name]['mins']  += mins
            totals[r.full_name]['count'] += 1
        ranked = sorted(
            totals.items(),
            key=lambda x: x[1]['mins'] / x[1]['count']
        )[:10]
        lines = [f"Earliest arrivals — last {days} days:\n"]
        for i, (uname, v) in enumerate(ranked, 1):
            avg_mins = int(v['mins'] / v['count'])
            avg_time = f"{avg_mins // 60:02d}:{avg_mins % 60:02d}"
            lines.append(f"{i}. {uname}  —  avg sign-in {avg_time}  ({v['count']} days)")
        return "\n".join(lines)

    # ── Who comes late / late comers (HR/Admin) ──────────────────────
    if _match(t, 'late comer', 'who is late', 'who comes late', 'late regularly',
               'late arrival', 'frequently late', 'always late', 'most late', 'who late'):
        if role not in _HR_ROLES:
            return "This is outside your access scope. Please contact HR or Admin."
        days      = _extract_days(t)
        from_date = today - timedelta(days=days)
        res = await db.execute(
            select(User.full_name, Attendance.late_minutes, Attendance.date)
            .join(Attendance, and_(Attendance.user_id == User.id, Attendance.company_id == company_id))
            .where(
                User.company_id == company_id,
                Attendance.date >= from_date,
                Attendance.date <= today,
                Attendance.late_minutes > 0,
            )
            .order_by(Attendance.date)
        )
        rows = res.all()
        if not rows:
            return f"No late arrivals found in the last {days} days. Great discipline!"
        totals: dict = defaultdict(lambda: {'days': 0, 'mins': 0})
        for r in rows:
            totals[r.full_name]['days'] += 1
            totals[r.full_name]['mins'] += r.late_minutes or 0
        ranked = sorted(totals.items(), key=lambda x: x[1]['days'], reverse=True)[:10]
        lines = [f"Late arrivals — last {days} days:\n"]
        for i, (uname, v) in enumerate(ranked, 1):
            lines.append(f"{i}. {uname}  —  {v['days']} late day(s),  {v['mins']} min total")
        return "\n".join(lines)

    # ── Who works the most hours (HR/Admin) ──────────────────────────
    if _match(t, 'most hours', 'works most', 'highest hours', 'who worked most',
               'overtime', 'top performer', 'hardworking', 'works hard'):
        if role not in _HR_ROLES:
            return "This is outside your access scope. Please contact HR or Admin."
        days      = _extract_days(t)
        from_date = today - timedelta(days=days)
        res = await db.execute(
            select(User.full_name, func.sum(cast(Attendance.hours_worked, Numeric)).label('total_h'))
            .join(Attendance, and_(Attendance.user_id == User.id, Attendance.company_id == company_id))
            .where(
                User.company_id == company_id,
                Attendance.date >= from_date,
                Attendance.date <= today,
                Attendance.hours_worked.isnot(None),
            )
            .group_by(User.full_name)
            .order_by(func.sum(cast(Attendance.hours_worked, Numeric)).desc())
            .limit(10)
        )
        rows = res.all()
        if not rows:
            return f"No hours data found for the last {days} days."
        lines = [f"Top by hours worked — last {days} days:\n"]
        for i, r in enumerate(rows, 1):
            lines.append(f"{i}. {r.full_name}  —  {float(r.total_h):.1f}h")
        return "\n".join(lines)

    # ── Staff absent count / who is absent most (HR/Admin) ───────────
    if _match(t, 'who is absent most', 'absent most', 'most absent', 'most leaves',
               'who takes most leave', 'frequent absent', 'absenteeism'):
        if role not in _HR_ROLES:
            return "This is outside your access scope. Please contact HR or Admin."
        days      = _extract_days(t)
        from_date = today - timedelta(days=days)
        res = await db.execute(
            select(User.full_name, func.count(Attendance.id).label('absent_days'))
            .join(Attendance, and_(Attendance.user_id == User.id, Attendance.company_id == company_id))
            .where(
                User.company_id == company_id,
                Attendance.date >= from_date,
                Attendance.date <= today,
                Attendance.status.in_(['absent', 'half_day']),
            )
            .group_by(User.full_name)
            .order_by(func.count(Attendance.id).desc())
            .limit(10)
        )
        rows = res.all()
        if not rows:
            return f"No absences found in the last {days} days."
        lines = [f"Most absences — last {days} days:\n"]
        for i, r in enumerate(rows, 1):
            lines.append(f"{i}. {r.full_name}  —  {r.absent_days} day(s)")
        return "\n".join(lines)

    # ── Scope guards for out-of-scope keywords ───────────────────────
    if _match(t, 'revenue', 'sales', 'financial', 'profit'):
        return "This is outside your access scope. Please contact your Manager or Accounts team."

    if _match(t, 'who is present', 'staff present', 'staff on leave', 'headcount', 'how many staff'):
        return "This is outside your access scope. Please contact HR or Admin."

    # ── Fallback ─────────────────────────────────────────────────────
    extras = ""
    if role in _HR_ROLES:
        extras += (
            "• Who is present today\n"
            "• Who is on leave today\n"
            "• Who comes early in the last 10 days\n"
            "• Who comes late in the last 10 days\n"
            "• Who works the most hours\n"
            "• Who is absent most\n"
            "• How many staff\n"
        )
    if role in _FINANCE_ROLES:
        extras += "• Revenue this month\n• Total revenue\n• Expenses this month\n"
    return (
        f"Question not clear, {name}. Try asking:\n\n"
        "• My leave balance\n"
        "• My attendance today\n"
        "• My attendance this month\n"
        "• My recent attendance\n"
        + extras
    )
