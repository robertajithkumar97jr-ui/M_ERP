"""
All database models for gudBro mERP (merp.gudbro.ai).

Ported 1:1 from IATT Intranet Portal (intranet_iattechnologies_com), converted
to multi-tenant SaaS: every ported business table carries a `company_id` FK to
`companies.id` (see app/models/tenancy.py) so one customer's data can never be
returned by a query scoped to another company — enforced at the application
layer (see app/core/security.py's get_current_company_id) and backed up by
Postgres Row-Level Security policies added in a later migration.

Business logic, column names, defaults and relationships are preserved
verbatim from the source app except where noted inline (the `company_id`
addition itself, and previously-global unique constraints on business keys
like emp_id/username/code fields that must become unique-per-company since
two different tenants may reuse the same short codes).

SQLAlchemy will auto-create these tables via Alembic's initial revision.
"""
from datetime import datetime, timezone
from typing import Optional, List
from sqlalchemy import (
    String, Integer, Boolean, Date, DateTime, Numeric, Text,
    ForeignKey, Time, JSON, UniqueConstraint
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.core.database import Base
from app.models.tenancy import (  # noqa: F401
    Company, SuperAdmin, Plan, ModuleCatalog, CompanySubscription,
    CompanyModuleGrant, EmailLog, SuperAdminAuditLog,
)


def utcnow():
    return datetime.now(timezone.utc)


# ── Users ─────────────────────────────────────────────────────────
class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        UniqueConstraint("company_id", "emp_id", name="uq_users_company_emp_id"),
        UniqueConstraint("company_id", "username", name="uq_users_company_username"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    emp_id: Mapped[str] = mapped_column(String(20), nullable=False)
    branch: Mapped[str] = mapped_column(String(20), nullable=False, default="Guindy01|Chennai")
    username: Mapped[str] = mapped_column(String(50), nullable=False)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    full_name: Mapped[str] = mapped_column(String(100), nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False)  # admin|hr|accounts|manager|staff|fl|student
    department: Mapped[str] = mapped_column(String(50), nullable=False)
    designation: Mapped[Optional[str]] = mapped_column(String(100))
    category: Mapped[Optional[str]] = mapped_column(String(100))
    dob: Mapped[Optional[datetime]] = mapped_column(Date)
    doj: Mapped[datetime] = mapped_column(Date, nullable=False)
    last_working_day: Mapped[Optional[datetime]] = mapped_column(Date, nullable=True)
    reporting_manager_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    shift_id: Mapped[Optional[int]] = mapped_column(ForeignKey("shifts.id"))
    # Fixed shift option (1/2/3, see app.core.shifts.SALES_SHIFTS) assigned by
    # HR/Admin in Manage Staff. Only meaningful for the Sales department —
    # Standard 1 requires Sales staff to work a fixed shift instead of
    # choosing one at sign-in like everyone else (Standard 2).
    sales_shift_no: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    email: Mapped[Optional[str]] = mapped_column(String(150))
    phone: Mapped[Optional[str]] = mapped_column(String(20))
    photo_url: Mapped[Optional[str]] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    # Payroll: skip attendance/leave-based LOP entirely and pay full salary
    # (same treatment as admin role gets in run_payroll_summary), for staff
    # who aren't admins but are still exempted from leave-based deductions.
    payroll_lop_exempt: Mapped[bool] = mapped_column(Boolean, default=False)

    # Single-session enforcement (see auth.py /login, /logout). Set on
    # successful login, cleared on logout. A session older than the token
    # lifetime is treated as stale (crashed browser, etc.) and reclaimable.
    # Admin is exempt from the one-device rule.
    active_session_started_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_seen_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    # Random value minted at login and embedded in the JWT as "sid". Every
    # authenticated request compares the token's sid against this column —
    # a mismatch means a later login (elsewhere) superseded this token, so
    # the older device is rejected even though its token hasn't expired yet.
    session_token: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    company = relationship("Company")
    shift = relationship("Shift", back_populates="users", foreign_keys=[shift_id])
    manager = relationship("User", remote_side="User.id", foreign_keys=[reporting_manager_id])
    attendance_records = relationship("Attendance", back_populates="user", foreign_keys="Attendance.user_id")
    leave_requests = relationship("LeaveRequest", back_populates="user", foreign_keys="LeaveRequest.user_id")
    permission_requests = relationship("PermissionRequest", back_populates="user", foreign_keys="PermissionRequest.user_id")
    leave_balances = relationship("LeaveBalance", back_populates="user")
    payroll_records = relationship("PayrollRecord", back_populates="user")
    salary_master = relationship("SalaryMaster", back_populates="user", uselist=False, foreign_keys="SalaryMaster.user_id")


# ── Shifts ────────────────────────────────────────────────────────
class Shift(Base):
    __tablename__ = "shifts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(50), nullable=False)
    start_time: Mapped[datetime] = mapped_column(Time, nullable=False)
    end_time: Mapped[datetime] = mapped_column(Time, nullable=False)
    working_hours: Mapped[float] = mapped_column(Numeric(4, 1), default=9.0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)

    company = relationship("Company")
    users = relationship("User", back_populates="shift", foreign_keys="User.shift_id")
    attendance_records = relationship("Attendance", back_populates="shift")


# ── Attendance ────────────────────────────────────────────────────
class Attendance(Base):
    __tablename__ = "attendance"
    __table_args__ = (UniqueConstraint("user_id", "date", name="uq_attendance_user_date"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    date: Mapped[datetime] = mapped_column(Date, nullable=False)
    sign_in: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    sign_out: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    hours_worked: Mapped[Optional[float]] = mapped_column(Numeric(4, 1))
    status: Mapped[str] = mapped_column(String(20), default="absent")
    shift_id: Mapped[Optional[int]] = mapped_column(ForeignKey("shifts.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    custom_shift_start: Mapped[Optional[str]] = mapped_column(String(5))  # "HH:MM"
    custom_shift_end: Mapped[Optional[str]] = mapped_column(String(5))  # "HH:MM"
    late_minutes: Mapped[int] = mapped_column(Integer, default=0)
    work_mode: Mapped[str] = mapped_column(String(10), default='office')  # office | wfh

    company = relationship("Company")
    user = relationship("User", back_populates="attendance_records", foreign_keys=[user_id])
    shift = relationship("Shift", back_populates="attendance_records")


# ── Attendance Breaks ─────────────────────────────────────────────
class AttendanceBreak(Base):
    __tablename__ = "attendance_breaks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    attendance_id: Mapped[int] = mapped_column(ForeignKey("attendance.id"), nullable=False)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    date: Mapped[datetime] = mapped_column(Date, nullable=False)
    checkout_time: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    checkin_time: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    company = relationship("Company")


# ── Leave Credit Log ─────────────────────────────────────────────
class LeaveCreditLog(Base):
    __tablename__ = "leave_credit_logs"
    __table_args__ = (UniqueConstraint("user_id", "credit_year", "credit_month", "leave_type", name="uq_leave_credit"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    credit_year: Mapped[int] = mapped_column(Integer, nullable=False)
    credit_month: Mapped[int] = mapped_column(Integer, nullable=False)   # 0 = PL carry-forward
    leave_type: Mapped[str] = mapped_column(String(10), nullable=False)  # CL|SL|PL|PL_CF
    days: Mapped[float] = mapped_column(Numeric(5, 1), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")


# ── Leave Balances ────────────────────────────────────────────────
class LeaveBalance(Base):
    __tablename__ = "leave_balances"
    __table_args__ = (UniqueConstraint("user_id", "year", name="uq_leave_balance_user_year"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    cl_entitled: Mapped[float] = mapped_column(Numeric(5, 1), default=0)
    cl_used: Mapped[float] = mapped_column(Numeric(5, 1), default=0)
    sl_entitled: Mapped[float] = mapped_column(Numeric(5, 1), default=0)
    sl_used: Mapped[float] = mapped_column(Numeric(5, 1), default=0)
    pl_entitled: Mapped[float] = mapped_column(Numeric(5, 1), default=0)
    pl_used: Mapped[float] = mapped_column(Numeric(5, 1), default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    user = relationship("User", back_populates="leave_balances")


# ── Leave Requests ────────────────────────────────────────────────
class LeaveRequest(Base):
    __tablename__ = "leave_requests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    leave_type: Mapped[str] = mapped_column(String(10), nullable=False)  # CL|SL|PL
    leave_session: Mapped[Optional[str]] = mapped_column(String(20), default="full")  # full|first_half|second_half
    from_date: Mapped[datetime] = mapped_column(Date, nullable=False)
    to_date: Mapped[datetime] = mapped_column(Date, nullable=False)
    days: Mapped[float] = mapped_column(Numeric(4, 1), nullable=False)
    reason: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="pending")
    approved_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    remark: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    user = relationship("User", back_populates="leave_requests", foreign_keys=[user_id])
    approver = relationship("User", foreign_keys=[approved_by])


# ── Festival Holidays ─────────────────────────────────────────────
class FestivalHoliday(Base):
    __tablename__ = "festival_holidays"
    __table_args__ = (UniqueConstraint("company_id", "holiday_date", name="uq_festival_holiday_date"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    holiday_date: Mapped[datetime] = mapped_column(Date, nullable=False)
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── Permission Requests ───────────────────────────────────────────
class PermissionRequest(Base):
    __tablename__ = "permission_requests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    date: Mapped[datetime] = mapped_column(Date, nullable=False)
    start_time: Mapped[datetime] = mapped_column(Time, nullable=False)
    end_time: Mapped[datetime] = mapped_column(Time, nullable=False)
    duration_mins: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[Optional[str]] = mapped_column(Text)
    perm_type: Mapped[str] = mapped_column(String(20), default="personal")
    od_type: Mapped[Optional[str]] = mapped_column(String(20))       # od | deployment (official only)
    official_details: Mapped[Optional[str]] = mapped_column(Text)    # details field for official type
    status: Mapped[str] = mapped_column(String(20), default="pending")
    approved_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    remark: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    user = relationship("User", back_populates="permission_requests", foreign_keys=[user_id])
    approver = relationship("User", foreign_keys=[approved_by])


# ── Payroll Components Master ─────────────────────────────────────
class PayrollComponent(Base):
    __tablename__ = "payroll_components"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    component_type: Mapped[str] = mapped_column(String(20), nullable=False)  # earning|deduction
    is_percentage: Mapped[bool] = mapped_column(Boolean, default=False)
    value: Mapped[float] = mapped_column(Numeric(10, 2), default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    applies_to: Mapped[str] = mapped_column(String(20), default="all")

    company = relationship("Company")


# ── Payroll Records ───────────────────────────────────────────────
class PayrollRecord(Base):
    __tablename__ = "payroll_records"
    __table_args__ = (UniqueConstraint("user_id", "month", "year", name="uq_payroll_user_period"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    month: Mapped[int] = mapped_column(Integer, nullable=False)
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    basic: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    hra: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    allowances: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    gross: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    pf_employee: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    tds: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    total_deductions: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    net: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    days_worked: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="pending")
    slip_url: Mapped[Optional[str]] = mapped_column(Text)
    custom_components: Mapped[Optional[dict]] = mapped_column(JSON)
    processed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    company = relationship("Company")
    user = relationship("User", back_populates="payroll_records")


# ── Policies ──────────────────────────────────────────────────────
class Policy(Base):
    __tablename__ = "policies"
    __table_args__ = (UniqueConstraint("company_id", "code", name="uq_policies_company_code"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    code: Mapped[str] = mapped_column(String(20), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    content: Mapped[Optional[str]] = mapped_column(Text)
    file_url: Mapped[Optional[str]] = mapped_column(Text)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── News & Events ─────────────────────────────────────────────────
class NewsEvent(Base):
    __tablename__ = "news_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(20), nullable=False)  # event|news|birthday
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    event_date: Mapped[Optional[datetime]] = mapped_column(Date)
    photo_urls: Mapped[Optional[list]] = mapped_column(JSON)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── HR Notifications ──────────────────────────────────────────────
class HRNotification(Base):
    __tablename__ = "hr_notifications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    notif_type: Mapped[str] = mapped_column(String(20), default="notification")
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── Expense Heads (master list) ───────────────────────────────────
class ExpenseHead(Base):
    __tablename__ = "expense_heads"
    __table_args__ = (UniqueConstraint("company_id", "code", name="uq_expense_heads_company_code"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    code: Mapped[str] = mapped_column(String(20), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    parent_id: Mapped[Optional[int]] = mapped_column(ForeignKey("expense_heads.id"), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    parent: Mapped[Optional["ExpenseHead"]] = relationship(
        "ExpenseHead", remote_side="ExpenseHead.id",
        foreign_keys="[ExpenseHead.parent_id]", back_populates="children"
    )
    children: Mapped[List["ExpenseHead"]] = relationship(
        "ExpenseHead", foreign_keys="[ExpenseHead.parent_id]", back_populates="parent"
    )


# ── Expenses ──────────────────────────────────────────────────────
class Expense(Base):
    __tablename__ = "expenses"
    __table_args__ = (UniqueConstraint("company_id", "code", name="uq_expenses_company_code"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    code: Mapped[str] = mapped_column(String(20), nullable=False)
    exp_head: Mapped[str] = mapped_column(String(100), nullable=False)
    details: Mapped[Optional[str]] = mapped_column(Text)
    exp_date: Mapped[datetime] = mapped_column(Date, nullable=False)
    amount: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False)
    gst_applicable: Mapped[bool] = mapped_column(Boolean, default=False)
    gst_percent: Mapped[Optional[float]] = mapped_column(Numeric(5, 2))
    amount_with_gst: Mapped[Optional[float]] = mapped_column(Numeric(14, 2))
    amount_without_gst: Mapped[Optional[float]] = mapped_column(Numeric(14, 2))
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── Revenue Heads (master list) ───────────────────────────────────
class RevenueHead(Base):
    __tablename__ = "revenue_heads"
    __table_args__ = (UniqueConstraint("company_id", "prefix", name="uq_revenue_heads_company_prefix"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    prefix: Mapped[str] = mapped_column(String(10), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")


# ── Revenue ───────────────────────────────────────────────────────
class Revenue(Base):
    __tablename__ = "revenue"
    __table_args__ = (UniqueConstraint("company_id", "code", name="uq_revenue_company_code"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    code: Mapped[str] = mapped_column(String(20), nullable=False)
    rev_head: Mapped[str] = mapped_column(String(100), nullable=False)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    detail: Mapped[Optional[str]] = mapped_column(Text)
    doj: Mapped[Optional[datetime]] = mapped_column(Date)
    amt_committed: Mapped[float] = mapped_column(Numeric(14, 2), default=0)
    bid_amount: Mapped[Optional[float]] = mapped_column(Numeric(14, 2))
    inst1: Mapped[Optional[float]] = mapped_column(Numeric(14, 2))
    inst1_date: Mapped[Optional[datetime]] = mapped_column(Date)
    inst2: Mapped[Optional[float]] = mapped_column(Numeric(14, 2))
    inst2_date: Mapped[Optional[datetime]] = mapped_column(Date)
    inst3: Mapped[Optional[float]] = mapped_column(Numeric(14, 2))
    inst3_date: Mapped[Optional[datetime]] = mapped_column(Date)
    inst4: Mapped[Optional[float]] = mapped_column(Numeric(14, 2))
    inst4_date: Mapped[Optional[datetime]] = mapped_column(Date)
    bid_inst1: Mapped[Optional[float]] = mapped_column(Numeric(14, 2))
    bid_inst1_date: Mapped[Optional[datetime]] = mapped_column(Date)
    bid_inst2: Mapped[Optional[float]] = mapped_column(Numeric(14, 2))
    bid_inst2_date: Mapped[Optional[datetime]] = mapped_column(Date)
    bid_inst3: Mapped[Optional[float]] = mapped_column(Numeric(14, 2))
    bid_inst3_date: Mapped[Optional[datetime]] = mapped_column(Date)
    bid_inst4: Mapped[Optional[float]] = mapped_column(Numeric(14, 2))
    bid_inst4_date: Mapped[Optional[datetime]] = mapped_column(Date)
    total_received: Mapped[float] = mapped_column(Numeric(14, 2), default=0)
    last_recv_date: Mapped[Optional[datetime]] = mapped_column(Date)
    ytr: Mapped[float] = mapped_column(Numeric(14, 2), default=0)
    tcor: Mapped[float] = mapped_column(Numeric(14, 2), default=0)
    email: Mapped[Optional[str]] = mapped_column(String(150))
    mobile: Mapped[Optional[str]] = mapped_column(String(20))
    lead_owner_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    student_user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"), nullable=True)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])
    lead_owner = relationship("User", foreign_keys=[lead_owner_id])
    student_user = relationship("User", foreign_keys=[student_user_id])


# ── Manpower Requisitions ─────────────────────────────────────────
class ManpowerRequisition(Base):
    __tablename__ = "manpower_requisitions"
    __table_args__ = (UniqueConstraint("company_id", "req_id", name="uq_manpower_req_company_reqid"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    req_id: Mapped[str] = mapped_column(String(20), nullable=False)
    department: Mapped[str] = mapped_column(String(50), nullable=False)
    role: Mapped[str] = mapped_column(String(100), nullable=False)
    positions: Mapped[int] = mapped_column(Integer, default=1)
    emp_type: Mapped[str] = mapped_column(String(30), default="full-time")
    experience: Mapped[Optional[str]] = mapped_column(String(30))
    priority: Mapped[str] = mapped_column(String(20), default="medium")
    required_by: Mapped[Optional[datetime]] = mapped_column(Date)
    budget: Mapped[Optional[str]] = mapped_column(String(100))
    jd: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(30), default="open")
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])
    candidates = relationship("Candidate", back_populates="requisition")


# ── Candidates ────────────────────────────────────────────────────
class Candidate(Base):
    __tablename__ = "candidates"
    __table_args__ = (UniqueConstraint("company_id", "cand_id", name="uq_candidates_company_candid"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    cand_id: Mapped[str] = mapped_column(String(20), nullable=False)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    position: Mapped[str] = mapped_column(String(100), nullable=False)
    department: Mapped[str] = mapped_column(String(50))
    source: Mapped[str] = mapped_column(String(50))
    experience: Mapped[Optional[str]] = mapped_column(String(30))
    applied_on: Mapped[Optional[datetime]] = mapped_column(Date)
    resume_status: Mapped[str] = mapped_column(String(30), default="pending")
    stage: Mapped[str] = mapped_column(String(50), default="applied")
    interview_round: Mapped[Optional[str]] = mapped_column(String(50))
    interviewer: Mapped[Optional[str]] = mapped_column(String(100))
    interview_date: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    interview_mode: Mapped[Optional[str]] = mapped_column(String(30))
    outcome: Mapped[str] = mapped_column(String(30), default="pending")
    offered_ctc: Mapped[Optional[str]] = mapped_column(String(50))
    negotiated_ctc: Mapped[Optional[str]] = mapped_column(String(50))
    offer_issued_date: Mapped[Optional[datetime]] = mapped_column(Date)
    offer_deadline: Mapped[Optional[datetime]] = mapped_column(Date)
    offer_response: Mapped[Optional[str]] = mapped_column(String(30))
    remarks: Mapped[Optional[str]] = mapped_column(Text)
    mrq_id: Mapped[Optional[int]] = mapped_column(ForeignKey("manpower_requisitions.id"))
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    requisition = relationship("ManpowerRequisition", back_populates="candidates")
    bgv = relationship("BGVRecord", back_populates="candidate", uselist=False)
    candidate_onboarding = relationship("CandidateOnboarding", back_populates="candidate", uselist=False)


# ── BGV Records ───────────────────────────────────────────────────
class BGVRecord(Base):
    __tablename__ = "bgv_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    candidate_id: Mapped[int] = mapped_column(ForeignKey("candidates.id"), unique=True, nullable=False)
    id_proof: Mapped[str] = mapped_column(String(20), default="pending")
    education: Mapped[str] = mapped_column(String(20), default="pending")
    employment: Mapped[str] = mapped_column(String(20), default="pending")
    address: Mapped[str] = mapped_column(String(20), default="pending")
    criminal: Mapped[str] = mapped_column(String(20), default="pending")
    reference: Mapped[str] = mapped_column(String(20), default="pending")
    clearance: Mapped[str] = mapped_column(String(20), default="pending")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    candidate = relationship("Candidate", back_populates="bgv")


# ── Candidate Onboarding ──────────────────────────────────────────
class CandidateOnboarding(Base):
    __tablename__ = "candidate_onboarding"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    candidate_id: Mapped[int] = mapped_column(ForeignKey("candidates.id"), unique=True, nullable=False)
    doj: Mapped[Optional[datetime]] = mapped_column(Date)
    offer_letter_signed: Mapped[bool] = mapped_column(Boolean, default=False)
    id_document_collected: Mapped[bool] = mapped_column(Boolean, default=False)
    system_email_access: Mapped[bool] = mapped_column(Boolean, default=False)
    employee_id_card: Mapped[bool] = mapped_column(Boolean, default=False)
    induction_scheduled: Mapped[bool] = mapped_column(Boolean, default=False)
    reporting_manager_assigned: Mapped[bool] = mapped_column(Boolean, default=False)
    payroll_enrolled: Mapped[bool] = mapped_column(Boolean, default=False)
    policies_signed: Mapped[bool] = mapped_column(Boolean, default=False)
    training_plan_shared: Mapped[bool] = mapped_column(Boolean, default=False)
    first_week_review: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    candidate = relationship("Candidate", back_populates="candidate_onboarding")


# ── Onboarding ────────────────────────────────────────────────────
class Onboarding(Base):
    __tablename__ = "onboarding"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, nullable=False)
    offer_signed: Mapped[bool] = mapped_column(Boolean, default=False)
    docs_collected: Mapped[bool] = mapped_column(Boolean, default=False)
    email_access: Mapped[bool] = mapped_column(Boolean, default=False)
    id_card: Mapped[bool] = mapped_column(Boolean, default=False)
    induction: Mapped[bool] = mapped_column(Boolean, default=False)
    manager_assigned: Mapped[bool] = mapped_column(Boolean, default=False)
    payroll_enrolled: Mapped[bool] = mapped_column(Boolean, default=False)
    policies_signed: Mapped[bool] = mapped_column(Boolean, default=False)
    training_plan: Mapped[bool] = mapped_column(Boolean, default=False)
    first_week_review: Mapped[bool] = mapped_column(Boolean, default=False)
    pct_complete: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    user = relationship("User", foreign_keys=[user_id])


# ── Salary Master ────────────────────────────────────────────────
class SalaryMaster(Base):
    __tablename__ = "salary_master"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, nullable=False)
    gross_salary: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    bank_account: Mapped[Optional[str]] = mapped_column(String(30))
    pf_number: Mapped[Optional[str]] = mapped_column(String(30))
    other_components: Mapped[Optional[list]] = mapped_column(JSON)
    gross_exclusives: Mapped[Optional[list]] = mapped_column(JSON)  # [{description, amount}] — CTC items outside gross
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))

    company = relationship("Company")
    user = relationship("User", back_populates="salary_master", foreign_keys=[user_id])
    updater = relationship("User", foreign_keys=[updated_by])


# ── Payroll Master Items ──────────────────────────────────────────
class PayrollMasterItem(Base):
    __tablename__ = "payroll_master_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    item_type: Mapped[str] = mapped_column(String(20), nullable=False)    # benefit | deduction
    scope: Mapped[str] = mapped_column(String(20), default="individual")  # all | individual
    calc_type: Mapped[str] = mapped_column(String(20), default="bulk")    # bulk | percentage
    value: Mapped[Optional[float]] = mapped_column(Numeric(12, 2))        # bulk amount
    percentage: Mapped[Optional[float]] = mapped_column(Numeric(8, 4))    # percentage value
    frequency: Mapped[str] = mapped_column(String(20), default="monthly") # monthly | annually | 2x_annually
    basis: Mapped[Optional[str]] = mapped_column(String(20))              # full_month | attendance_based
    add_to: Mapped[str] = mapped_column(String(20), default="gross")      # gross | gross_exclusive
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── Receipts ──────────────────────────────────────────────────────
class Receipt(Base):
    __tablename__ = "receipts"
    __table_args__ = (
        UniqueConstraint("revenue_id", "inst_no", name="uq_receipt_rev_inst"),
        UniqueConstraint("company_id", "receipt_no", name="uq_receipts_company_receiptno"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    receipt_no: Mapped[str] = mapped_column(String(20), nullable=False)
    revenue_id: Mapped[int] = mapped_column(ForeignKey("revenue.id"), nullable=False)
    inst_no: Mapped[int] = mapped_column(Integer, nullable=False)
    amount: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False)
    receipt_date: Mapped[Optional[datetime]] = mapped_column(Date)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    revenue = relationship("Revenue", foreign_keys=[revenue_id])
    creator = relationship("User", foreign_keys=[created_by])


# ── Cashflow ──────────────────────────────────────────────────────
class CashflowItem(Base):
    __tablename__ = "cashflow_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    date: Mapped[datetime] = mapped_column(Date, nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    remarks: Mapped[Optional[str]] = mapped_column(Text)
    amount: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False)
    due_date: Mapped[datetime] = mapped_column(Date, nullable=False)
    status: Mapped[str] = mapped_column(String(10), default="Due")  # Due|Paid
    flow_type: Mapped[str] = mapped_column(String(10), nullable=False, default="Outflow")  # Outflow|Inflow
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── Loans ─────────────────────────────────────────────────────────
class LoanRecord(Base):
    __tablename__ = "loan_records"
    __table_args__ = (UniqueConstraint("company_id", "code", name="uq_loan_records_company_code"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    code: Mapped[str] = mapped_column(String(20), nullable=False)
    loan_type: Mapped[str] = mapped_column(String(20), nullable=False)  # Long Term|Short Term
    details: Mapped[Optional[str]] = mapped_column(Text)
    in_date: Mapped[datetime] = mapped_column(Date, nullable=False)
    # Principal amount received when the loan was taken (In Date) — the "Loan Inflow"
    # counterpart to the repayment installments below. Added after the table's initial
    # creation in the source app (backfilled via ALTER TABLE there); created straight
    # into the schema here since this is a fresh database.
    loan_amount: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False, default=0)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])
    installments: Mapped[List["LoanInstallment"]] = relationship(
        "LoanInstallment", back_populates="loan", order_by="LoanInstallment.returned_date",
        cascade="all, delete-orphan",
    )


class LoanInstallment(Base):
    __tablename__ = "loan_installments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    loan_id: Mapped[int] = mapped_column(ForeignKey("loan_records.id"), nullable=False)
    returned_date: Mapped[datetime] = mapped_column(Date, nullable=False)
    returned_amount: Mapped[float] = mapped_column(Numeric(14, 2), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    loan = relationship("LoanRecord", back_populates="installments")


# ── Projects ──────────────────────────────────────────────────────
class Project(Base):
    __tablename__ = "projects"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    start_date: Mapped[Optional[datetime]] = mapped_column(Date)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    developed_for: Mapped[Optional[str]] = mapped_column(String(200))
    lead_owner_type: Mapped[Optional[str]] = mapped_column(String(20))
    lead_owner_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"), nullable=True)
    lead_owner_external: Mapped[Optional[str]] = mapped_column(String(200))
    project_lead_type: Mapped[Optional[str]] = mapped_column(String(20))
    project_lead_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"), nullable=True)
    project_lead_external: Mapped[Optional[str]] = mapped_column(String(200))
    # Free text so users can store an Excel-style formula (e.g. "(300000/26/8)*20+(50000/26/8)*2");
    # the numeric result is computed client-side for display/sums, the formula itself is preserved verbatim.
    project_value: Mapped[Optional[str]] = mapped_column(Text)
    projected_cost: Mapped[Optional[str]] = mapped_column(Text)
    remarks: Mapped[Optional[str]] = mapped_column(Text)
    due_date: Mapped[Optional[datetime]] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(30), default="active")
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])
    lead_owner_user = relationship("User", foreign_keys=[lead_owner_id])
    project_lead_user = relationship("User", foreign_keys=[project_lead_id])


# ── Meetings ──────────────────────────────────────────────────────
class Meeting(Base):
    __tablename__ = "meetings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    meeting_with: Mapped[str] = mapped_column(String(200), nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="active")
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])
    logs = relationship("MeetingLog", back_populates="meeting", order_by="MeetingLog.date_time")
    participants = relationship("MeetingParticipant", back_populates="meeting", order_by="MeetingParticipant.created_at")


class MeetingLog(Base):
    __tablename__ = "meeting_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    meeting_id: Mapped[int] = mapped_column(ForeignKey("meetings.id"), nullable=False)
    date_time: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    details: Mapped[Optional[str]] = mapped_column(Text)
    ppt_url: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    meeting = relationship("Meeting", back_populates="logs")


class MeetingParticipant(Base):
    __tablename__ = "meeting_participants"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    meeting_id: Mapped[int] = mapped_column(ForeignKey("meetings.id"), nullable=False)
    participant_type: Mapped[str] = mapped_column(String(20), nullable=False)  # staff | external
    user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"), nullable=True)
    name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    meeting = relationship("Meeting", back_populates="participants")
    user = relationship("User", foreign_keys=[user_id])


# ── Board Meetings ────────────────────────────────────────────────
class BoardMeeting(Base):
    __tablename__ = "board_meetings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    date: Mapped[datetime] = mapped_column(Date, nullable=False)
    points_discussed: Mapped[Optional[str]] = mapped_column(Text)
    ppt_url: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])
    participants = relationship(
        "BoardMeetingParticipant", back_populates="board_meeting",
        order_by="BoardMeetingParticipant.created_at", cascade="all, delete-orphan",
    )


class BoardMeetingParticipant(Base):
    __tablename__ = "board_meeting_participants"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    board_meeting_id: Mapped[int] = mapped_column(ForeignKey("board_meetings.id"), nullable=False)
    participant_type: Mapped[str] = mapped_column(String(20), nullable=False)  # staff | external
    user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"), nullable=True)
    name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    board_meeting = relationship("BoardMeeting", back_populates="participants")
    user = relationship("User", foreign_keys=[user_id])


# ── eRoyal Meetings ───────────────────────────────────────────────
class ERoyalMeeting(Base):
    __tablename__ = "eroyal_meetings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    date: Mapped[datetime] = mapped_column(Date, nullable=False)
    time: Mapped[datetime] = mapped_column(Time, nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])
    entries = relationship("ERoyalMeetingEntry", back_populates="meeting", order_by="ERoyalMeetingEntry.date,ERoyalMeetingEntry.time")


# ── Bio-Metric Attendance ─────────────────────────────────────────
class BioMetricImportBatch(Base):
    __tablename__ = "biometric_import_batches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    record_count: Mapped[int] = mapped_column(Integer, default=0)
    matched_count: Mapped[int] = mapped_column(Integer, default=0)
    imported_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    imported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    importer = relationship("User", foreign_keys=[imported_by])


class BioMetricRecord(Base):
    __tablename__ = "biometric_records"
    __table_args__ = (UniqueConstraint("company_id", "emp_id_raw", "date", name="uq_biometric_emp_date"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    batch_id: Mapped[int] = mapped_column(ForeignKey("biometric_import_batches.id"), nullable=False)
    user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    emp_id_raw: Mapped[str] = mapped_column(String(50), nullable=False)
    date: Mapped[datetime] = mapped_column(Date, nullable=False)
    sign_in: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    sign_out: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    swipe_count: Mapped[int] = mapped_column(Integer, default=1)

    company = relationship("Company")
    batch = relationship("BioMetricImportBatch")
    user = relationship("User", foreign_keys=[user_id])


class ERoyalMeetingEntry(Base):
    __tablename__ = "eroyal_meeting_entries"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    meeting_id: Mapped[int] = mapped_column(ForeignKey("eroyal_meetings.id"), nullable=False)
    date: Mapped[datetime] = mapped_column(Date, nullable=False)
    time: Mapped[datetime] = mapped_column(Time, nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    meeting = relationship("ERoyalMeeting", back_populates="entries")


# ── NCR (Non-Conformance Report) ──────────────────────────────────
class NCR(Base):
    __tablename__ = "ncrs"
    __table_args__ = (UniqueConstraint("company_id", "ncr_number", name="uq_ncrs_company_ncrnumber"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    ncr_number: Mapped[str] = mapped_column(String(20), nullable=False)
    raised_date: Mapped[datetime] = mapped_column(Date, nullable=False)
    raised_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    responsible_person_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    problem_description: Mapped[str] = mapped_column(Text, nullable=False)
    rca_description: Mapped[Optional[str]] = mapped_column(Text)
    remedy_description: Mapped[Optional[str]] = mapped_column(Text)
    corrective_action: Mapped[Optional[str]] = mapped_column(Text)
    preventive_action: Mapped[Optional[str]] = mapped_column(Text)
    verification_notes: Mapped[Optional[str]] = mapped_column(Text)
    stage: Mapped[int] = mapped_column(Integer, default=1)          # 1-5
    is_closed: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), onupdate=utcnow)

    company = relationship("Company")
    raiser = relationship("User", foreign_keys=[raised_by])
    responsible_person = relationship("User", foreign_keys=[responsible_person_id])


# ── Notes and Appointments ────────────────────────────────────────
class NewRequirement(Base):
    __tablename__ = "new_requirements"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    category: Mapped[Optional[str]] = mapped_column(String(50))
    title: Mapped[Optional[str]] = mapped_column(String(500))
    requirement_details: Mapped[str] = mapped_column(Text, nullable=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), onupdate=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── Tasks ─────────────────────────────────────────────────────────
class Task(Base):
    __tablename__ = "tasks"
    __table_args__ = (UniqueConstraint("company_id", "code", name="uq_tasks_company_code"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    code: Mapped[str] = mapped_column(String(20), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    due_date: Mapped[Optional[datetime]] = mapped_column(Date)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])
    rounds: Mapped[List["TaskRound"]] = relationship(
        "TaskRound", back_populates="task", order_by="TaskRound.round_number"
    )


class TaskRound(Base):
    __tablename__ = "task_rounds"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id"), nullable=False)
    round_number: Mapped[int] = mapped_column(Integer, default=1)
    assigned_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    assigned_to: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    assigned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    due_date: Mapped[Optional[datetime]] = mapped_column(Date)
    completed_at: Mapped[Optional[datetime]] = mapped_column(Date)
    remarks: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="pending")  # pending | completed

    company = relationship("Company")
    task = relationship("Task", back_populates="rounds")
    assigner = relationship("User", foreign_keys=[assigned_by])
    assignee = relationship("User", foreign_keys=[assigned_to])


# ── Workflow Tasks (Process Tasks) ────────────────────────────────
class WorkflowTask(Base):
    __tablename__ = "workflow_tasks"
    __table_args__ = (UniqueConstraint("company_id", "code", name="uq_workflow_tasks_company_code"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    code: Mapped[str] = mapped_column(String(20), nullable=False)
    client_name: Mapped[str] = mapped_column(String(200), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    manager_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    current_stage_index: Mapped[int] = mapped_column(Integer, default=0)
    state: Mapped[str] = mapped_column(String(20), default="awaiting_manager")  # awaiting_manager | in_progress | awaiting_close | closed
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    closed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])
    manager = relationship("User", foreign_keys=[manager_id])
    stages: Mapped[List["WorkflowStageDef"]] = relationship(
        "WorkflowStageDef", back_populates="task", order_by="WorkflowStageDef.sequence",
        cascade="all, delete-orphan"
    )
    rounds: Mapped[List["WorkflowStageRound"]] = relationship(
        "WorkflowStageRound", back_populates="task", order_by="WorkflowStageRound.id",
        cascade="all, delete-orphan"
    )


class WorkflowStageDef(Base):
    __tablename__ = "workflow_stage_defs"
    __table_args__ = (UniqueConstraint("workflow_task_id", "sequence", name="uq_wf_stage_seq"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    workflow_task_id: Mapped[int] = mapped_column(ForeignKey("workflow_tasks.id"), nullable=False)
    sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    is_fixed: Mapped[bool] = mapped_column(Boolean, default=False)

    company = relationship("Company")
    task = relationship("WorkflowTask", back_populates="stages")
    rounds = relationship("WorkflowStageRound", back_populates="stage_def")


class WorkflowStageRound(Base):
    __tablename__ = "workflow_stage_rounds"
    __table_args__ = (UniqueConstraint("stage_def_id", name="uq_wf_round_stage"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    workflow_task_id: Mapped[int] = mapped_column(ForeignKey("workflow_tasks.id"), nullable=False)
    stage_def_id: Mapped[int] = mapped_column(ForeignKey("workflow_stage_defs.id"), nullable=False)
    assigned_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    assigned_to: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    assigned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    pause_log: Mapped[Optional[list]] = mapped_column(JSON, default=list)
    is_paused: Mapped[bool] = mapped_column(Boolean, default=False)
    processed_seconds: Mapped[Optional[int]] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), default="pending")  # pending | running | paused | completed

    company = relationship("Company")
    task = relationship("WorkflowTask", back_populates="rounds")
    stage_def = relationship("WorkflowStageDef", back_populates="rounds")
    assigner = relationship("User", foreign_keys=[assigned_by])
    assignee = relationship("User", foreign_keys=[assigned_to])


# ── Audit Log ─────────────────────────────────────────────────────
class AuditLog(Base):
    __tablename__ = "audit_log"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    action: Mapped[str] = mapped_column(String(50), nullable=False)
    table_name: Mapped[str] = mapped_column(String(50), nullable=False)
    record_id: Mapped[Optional[int]] = mapped_column(Integer)
    old_values: Mapped[Optional[dict]] = mapped_column(JSON)
    new_values: Mapped[Optional[dict]] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    user = relationship("User", foreign_keys=[user_id])


# ── Outsourcing Vendor Salary Master ───────────────────────────────
# Renamed from the source app's `OutsourceCompany` (table `outsource_companies`)
# to `OutsourcingVendor` (table `outsourcing_vendors`) purely to avoid name
# collision/confusion with the new SaaS tenant `Company` model added for this
# port — no behavior change. Its own pre-existing `company_id` FK (pointing at
# this vendor row) is likewise renamed to `vendor_id` on the four dependent
# tables below, since `company_id` now uniformly means "the SaaS tenant" on
# every table in this file.
class OutsourcingVendor(Base):
    __tablename__ = "outsourcing_vendors"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    short_code: Mapped[Optional[str]] = mapped_column(String(20))
    email: Mapped[Optional[str]] = mapped_column(String(150))
    basic_pct: Mapped[float] = mapped_column(Numeric(5, 2), default=45.0)
    hra_pct: Mapped[float] = mapped_column(Numeric(5, 2), default=35.0)
    spl_allowance_pct: Mapped[float] = mapped_column(Numeric(5, 2), default=15.0)
    conveyance_pct: Mapped[float] = mapped_column(Numeric(5, 2), default=5.0)
    pf_rate: Mapped[float] = mapped_column(Numeric(5, 2), default=12.0)
    pf_cap: Mapped[float] = mapped_column(Numeric(10, 2), default=1800.0)
    working_days_month: Mapped[int] = mapped_column(Integer, default=26)
    esi_threshold: Mapped[float] = mapped_column(Numeric(10, 2), default=21000.0)
    esi_rate: Mapped[float] = mapped_column(Numeric(5, 3), default=0.75)
    prof_tax: Mapped[float] = mapped_column(Numeric(8, 2), default=200.0)
    other_components: Mapped[Optional[list]] = mapped_column(JSON)   # [{type, description, calc_type, amount/percentage}]
    attendance_notes: Mapped[Optional[str]] = mapped_column(Text)
    leave_notes: Mapped[Optional[str]] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])
    staff = relationship("OutsourcedStaff", back_populates="vendor")


# ── Outsourced Staff Masterlist ────────────────────────────────────
class OutsourcedStaff(Base):
    __tablename__ = "outsourced_staff"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    vendor_id: Mapped[int] = mapped_column(ForeignKey("outsourcing_vendors.id"), nullable=False)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    emp_ref: Mapped[Optional[str]] = mapped_column(String(30))      # customer company emp ID
    designation: Mapped[Optional[str]] = mapped_column(String(100))
    department: Mapped[Optional[str]] = mapped_column(String(50))
    doj: Mapped[Optional[datetime]] = mapped_column(Date)
    gross_salary: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    bank_account: Mapped[Optional[str]] = mapped_column(String(30))
    pf_number: Mapped[Optional[str]] = mapped_column(String(30))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    vendor = relationship("OutsourcingVendor", back_populates="staff")
    attendance_records = relationship("OutsourcedAttendance", back_populates="staff_member")
    payroll_records = relationship("OutsourcedPayrollRecord", back_populates="staff_member")


# ── Outsourced Attendance (Excel import) ──────────────────────────
class OutsourcedAttendance(Base):
    __tablename__ = "outsourced_attendance"
    __table_args__ = (UniqueConstraint("staff_id", "month", "year", name="uq_out_att_staff_period"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    vendor_id: Mapped[int] = mapped_column(ForeignKey("outsourcing_vendors.id"), nullable=False)
    staff_id: Mapped[int] = mapped_column(ForeignKey("outsourced_staff.id"), nullable=False)
    month: Mapped[int] = mapped_column(Integer, nullable=False)
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    days_present: Mapped[float] = mapped_column(Numeric(4, 1), default=0)
    lop_days: Mapped[float] = mapped_column(Numeric(4, 1), default=0)
    imported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    imported_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)

    company = relationship("Company")
    vendor = relationship("OutsourcingVendor")
    staff_member = relationship("OutsourcedStaff", back_populates="attendance_records")
    importer = relationship("User", foreign_keys=[imported_by])


# ── Outsourced Payroll Records ─────────────────────────────────────
class OutsourcedPayrollRecord(Base):
    __tablename__ = "outsourced_payroll_records"
    __table_args__ = (UniqueConstraint("staff_id", "month", "year", name="uq_out_pay_staff_period"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    vendor_id: Mapped[int] = mapped_column(ForeignKey("outsourcing_vendors.id"), nullable=False)
    staff_id: Mapped[int] = mapped_column(ForeignKey("outsourced_staff.id"), nullable=False)
    month: Mapped[int] = mapped_column(Integer, nullable=False)
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    gross_salary: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    days_present: Mapped[float] = mapped_column(Numeric(4, 1), default=0)
    lop_days: Mapped[float] = mapped_column(Numeric(4, 1), default=0)
    earned: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    basic: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    hra: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    spl_allowance: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    conveyance: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    other_benefits: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    pf: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    esi: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    prof_tax: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    other_deductions: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    total_earnings: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    total_deductions: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    net: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    status: Mapped[str] = mapped_column(String(20), default="processed")
    processed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    processed_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)

    company = relationship("Company")
    vendor = relationship("OutsourcingVendor")
    staff_member = relationship("OutsourcedStaff", back_populates="payroll_records")
    processor = relationship("User", foreign_keys=[processed_by])


# ── Outsourcing Vendor Invoices ─────────────────────────────────────
class OutsourcedInvoice(Base):
    __tablename__ = "outsourced_invoices"
    __table_args__ = (UniqueConstraint("company_id", "invoice_no", name="uq_out_invoice_company_no"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    vendor_id: Mapped[int] = mapped_column(ForeignKey("outsourcing_vendors.id"), nullable=False)
    invoice_no: Mapped[str] = mapped_column(String(30), nullable=False)
    invoice_date: Mapped[datetime] = mapped_column(Date, nullable=False)
    month: Mapped[int] = mapped_column(Integer, nullable=False)
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    subtotal: Mapped[float] = mapped_column(Numeric(14, 2), default=0)
    commission_percent: Mapped[float] = mapped_column(Numeric(5, 2), default=0)
    commission_amount: Mapped[float] = mapped_column(Numeric(14, 2), default=0)
    sub_grand_total: Mapped[float] = mapped_column(Numeric(14, 2), default=0)
    tax_amount: Mapped[float] = mapped_column(Numeric(14, 2), default=0)
    grand_total: Mapped[float] = mapped_column(Numeric(14, 2), default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)

    company = relationship("Company")
    vendor = relationship("OutsourcingVendor")
    creator = relationship("User", foreign_keys=[created_by])
    items = relationship("OutsourcedInvoiceItem", back_populates="invoice", cascade="all, delete-orphan")
    taxes = relationship("OutsourcedInvoiceTax", back_populates="invoice", cascade="all, delete-orphan")


class OutsourcedInvoiceTax(Base):
    __tablename__ = "outsourced_invoice_taxes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    invoice_id: Mapped[int] = mapped_column(ForeignKey("outsourced_invoices.id"), nullable=False)
    description: Mapped[str] = mapped_column(String(50), nullable=False)
    percent: Mapped[float] = mapped_column(Numeric(5, 2), default=0)
    amount: Mapped[float] = mapped_column(Numeric(14, 2), default=0)

    company = relationship("Company")
    invoice = relationship("OutsourcedInvoice", back_populates="taxes")


class OutsourcedInvoiceItem(Base):
    __tablename__ = "outsourced_invoice_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    invoice_id: Mapped[int] = mapped_column(ForeignKey("outsourced_invoices.id"), nullable=False)
    designation: Mapped[str] = mapped_column(String(100), nullable=False)
    num_staff: Mapped[int] = mapped_column(Integer, default=0)
    amount: Mapped[float] = mapped_column(Numeric(14, 2), default=0)

    company = relationship("Company")
    invoice = relationship("OutsourcedInvoice", back_populates="items")


class OutsourcedInvoiceEmailLog(Base):
    __tablename__ = "outsourced_invoice_email_log"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    invoice_id: Mapped[int] = mapped_column(ForeignKey("outsourced_invoices.id"), nullable=False)
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    sent_to: Mapped[str] = mapped_column(String(255), nullable=False)
    sent_from: Mapped[Optional[str]] = mapped_column(String(255))
    sent_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    subject: Mapped[str] = mapped_column(String(255), nullable=False)
    body_html: Mapped[str] = mapped_column(Text, nullable=False)

    company = relationship("Company")
    invoice = relationship("OutsourcedInvoice", backref="email_log")
    sender = relationship("User", foreign_keys=[sent_by])


# ── gudBro External API Keys ──────────────────────────────────────
class ExternalAPIKey(Base):
    __tablename__ = "external_api_keys"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    app_name: Mapped[str] = mapped_column(String(100), nullable=False)
    key_hash: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    scopes: Mapped[Optional[list]] = mapped_column(JSON, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_used_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── Runtime app settings (DB-backed override for select env vars) ──
class AppSetting(Base):
    """Per-company runtime settings override. Composite primary key
    (company_id, key) since a setting like 'skillmap_webhook_url' may
    legitimately differ per tenant."""
    __tablename__ = "app_settings"

    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), primary_key=True)
    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    value: Mapped[Optional[str]] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    company = relationship("Company")


# ── MoU ──────────────────────────────────────────────────────────
class MoU(Base):
    __tablename__ = "mous"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    date: Mapped[datetime] = mapped_column(Date, nullable=False)
    title: Mapped[Optional[str]] = mapped_column(String(300))
    party_type: Mapped[str] = mapped_column(String(50), nullable=False)  # Client|Vendor|Associate|FL
    details: Mapped[Optional[str]] = mapped_column(Text)
    stage: Mapped[str] = mapped_column(String(20), default="Draft")  # Draft|Final|Signed
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── Management Events ─────────────────────────────────────────────
class ManagementEvent(Base):
    __tablename__ = "management_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    date_time: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    picture_available: Mapped[bool] = mapped_column(Boolean, default=False)
    picture_url: Mapped[Optional[str]] = mapped_column(Text)
    target_date_reqd: Mapped[bool] = mapped_column(Boolean, default=False)
    target_date: Mapped[Optional[datetime]] = mapped_column(Date)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── Renewals ──────────────────────────────────────────────────────
class Renewal(Base):
    __tablename__ = "renewals"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    remarks: Mapped[Optional[str]] = mapped_column(Text)
    effective_from: Mapped[Optional[datetime]] = mapped_column(Date)
    expires_on: Mapped[datetime] = mapped_column(Date, nullable=False)
    renewed_on: Mapped[Optional[datetime]] = mapped_column(Date)
    is_renewed: Mapped[bool] = mapped_column(Boolean, default=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── TopMan Projection ─────────────────────────────────────────────
class TopManProjection(Base):
    __tablename__ = "topman_projections"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False, default="Projection")
    data: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    ppt_url: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    created_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")


# ── Messenger ─────────────────────────────────────────────────────

class ChatConversation(Base):
    __tablename__ = "chat_conversations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    is_group: Mapped[bool] = mapped_column(Boolean, default=False)
    group_name: Mapped[Optional[str]] = mapped_column(String(150))
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    participants: Mapped[List["ChatParticipant"]] = relationship(
        "ChatParticipant", back_populates="conversation", cascade="all, delete-orphan"
    )
    messages: Mapped[List["ChatMessage"]] = relationship(
        "ChatMessage", back_populates="conversation", cascade="all, delete-orphan",
        order_by="ChatMessage.created_at"
    )
    creator = relationship("User", foreign_keys=[created_by])


class ChatParticipant(Base):
    __tablename__ = "chat_participants"
    __table_args__ = (UniqueConstraint("conversation_id", "user_id", name="uq_chat_participant"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    conversation_id: Mapped[int] = mapped_column(ForeignKey("chat_conversations.id", ondelete="CASCADE"), nullable=False)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_read_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    company = relationship("Company")
    conversation = relationship("ChatConversation", back_populates="participants")
    user = relationship("User", foreign_keys=[user_id])


class ChatMessage(Base):
    __tablename__ = "chat_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    conversation_id: Mapped[int] = mapped_column(ForeignKey("chat_conversations.id", ondelete="CASCADE"), nullable=False)
    sender_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    edited_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    company = relationship("Company")
    conversation = relationship("ChatConversation", back_populates="messages")
    sender = relationship("User", foreign_keys=[sender_id])
    reactions: Mapped[List["ChatReaction"]] = relationship(
        "ChatReaction", back_populates="message", cascade="all, delete-orphan"
    )


class ChatReaction(Base):
    __tablename__ = "chat_reactions"
    __table_args__ = (UniqueConstraint("message_id", "user_id", name="uq_chat_reaction_user"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("chat_messages.id", ondelete="CASCADE"), nullable=False)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    emoji: Mapped[str] = mapped_column(String(8), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    message = relationship("ChatMessage", back_populates="reactions")
    user = relationship("User", foreign_keys=[user_id])


# ── ISO 9001 — Internal Audits ────────────────────────────────────
class InternalAudit(Base):
    __tablename__ = "iso_internal_audits"
    __table_args__ = (UniqueConstraint("company_id", "audit_no", name="uq_iso_audits_company_auditno"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    audit_no: Mapped[str] = mapped_column(String(20), nullable=False)
    audit_date: Mapped[datetime] = mapped_column(Date, nullable=False)
    area_process: Mapped[str] = mapped_column(String(200), nullable=False)
    auditor_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    auditee_department: Mapped[str] = mapped_column(String(100), nullable=False)
    scope: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="planned")  # planned|in_progress|completed|closed
    summary: Mapped[Optional[str]] = mapped_column(Text)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    auditor = relationship("User", foreign_keys=[auditor_id])
    creator = relationship("User", foreign_keys=[created_by])
    findings: Mapped[List["AuditFinding"]] = relationship(
        "AuditFinding", back_populates="audit", cascade="all, delete-orphan"
    )


class AuditFinding(Base):
    __tablename__ = "iso_audit_findings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    audit_id: Mapped[int] = mapped_column(ForeignKey("iso_internal_audits.id"), nullable=False)
    finding_type: Mapped[str] = mapped_column(String(20), nullable=False)  # nc|observation|ofi
    clause_ref: Mapped[Optional[str]] = mapped_column(String(50))
    description: Mapped[str] = mapped_column(Text, nullable=False)
    ncr_id: Mapped[Optional[int]] = mapped_column(ForeignKey("ncrs.id"))
    status: Mapped[str] = mapped_column(String(20), default="open")  # open|closed
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    audit = relationship("InternalAudit", back_populates="findings")
    linked_ncr = relationship("NCR", foreign_keys=[ncr_id])


# ── ISO 9001 — Quality Objectives ────────────────────────────────
class QualityObjective(Base):
    __tablename__ = "iso_quality_objectives"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    clause_ref: Mapped[str] = mapped_column(String(20), default="6.2")
    department: Mapped[str] = mapped_column(String(100), nullable=False)
    objective: Mapped[str] = mapped_column(Text, nullable=False)
    kpi: Mapped[Optional[str]] = mapped_column(String(300))
    target: Mapped[Optional[str]] = mapped_column(String(100))
    frequency: Mapped[str] = mapped_column(String(30), default="monthly")  # monthly|quarterly|annually
    status: Mapped[str] = mapped_column(String(20), default="active")  # active|achieved|cancelled
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])
    measurements: Mapped[List["ObjectiveMeasurement"]] = relationship(
        "ObjectiveMeasurement", back_populates="objective", cascade="all, delete-orphan",
        order_by="ObjectiveMeasurement.recorded_at"
    )


class ObjectiveMeasurement(Base):
    __tablename__ = "iso_objective_measurements"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    objective_id: Mapped[int] = mapped_column(ForeignKey("iso_quality_objectives.id"), nullable=False)
    period: Mapped[str] = mapped_column(String(20), nullable=False)  # e.g. "2025-01", "Q1-2025"
    actual_value: Mapped[Optional[str]] = mapped_column(String(100))
    remarks: Mapped[Optional[str]] = mapped_column(Text)
    recorded_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    objective = relationship("QualityObjective", back_populates="measurements")
    recorder = relationship("User", foreign_keys=[recorded_by])


# ── ISO 9001 — Risk & Opportunity Register ────────────────────────
class RiskOpportunity(Base):
    __tablename__ = "iso_risks_opportunities"
    __table_args__ = (UniqueConstraint("company_id", "ref_no", name="uq_iso_risks_company_refno"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    ref_no: Mapped[str] = mapped_column(String(20), nullable=False)
    entry_type: Mapped[str] = mapped_column(String(20), nullable=False)  # risk|opportunity
    context: Mapped[str] = mapped_column(String(50), nullable=False)  # internal|external|interested_party
    clause_ref: Mapped[Optional[str]] = mapped_column(String(50))
    description: Mapped[str] = mapped_column(Text, nullable=False)
    likelihood: Mapped[int] = mapped_column(Integer, default=1)   # 1–5
    severity: Mapped[int] = mapped_column(Integer, default=1)     # 1–5
    risk_score: Mapped[int] = mapped_column(Integer, default=1)   # likelihood × severity
    treatment: Mapped[Optional[str]] = mapped_column(Text)
    owner_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    status: Mapped[str] = mapped_column(String(20), default="open")  # open|treated|accepted|closed
    residual_score: Mapped[Optional[int]] = mapped_column(Integer)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), onupdate=utcnow)

    company = relationship("Company")
    owner = relationship("User", foreign_keys=[owner_id])
    creator = relationship("User", foreign_keys=[created_by])


# ── ISO 9001 — §4.1 Context Issues ───────────────────────────────
class ISOContextIssue(Base):
    __tablename__ = "iso_context_issues"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    issue_type: Mapped[str] = mapped_column(String(20), nullable=False)  # internal|external
    category: Mapped[str] = mapped_column(String(100), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    impact: Mapped[str] = mapped_column(String(20), default="neutral")  # positive|negative|neutral
    status: Mapped[str] = mapped_column(String(20), default="open")  # open|monitored|closed
    review_date: Mapped[Optional[datetime]] = mapped_column(Date)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── ISO 9001 — §4.2 Interested Parties ───────────────────────────
class ISOInterestedParty(Base):
    __tablename__ = "iso_interested_parties"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    party_type: Mapped[str] = mapped_column(String(50), nullable=False)  # customer|supplier|regulator|employee|shareholder|community|other
    needs_expectations: Mapped[Optional[str]] = mapped_column(Text)
    relevant_requirements: Mapped[Optional[str]] = mapped_column(Text)
    monitoring_method: Mapped[Optional[str]] = mapped_column(String(200))
    review_frequency: Mapped[str] = mapped_column(String(30), default="annually")
    status: Mapped[str] = mapped_column(String(20), default="active")  # active|inactive
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── ISO 9001 — §4.3 QMS Scope ────────────────────────────────────
class ISOQMSScope(Base):
    __tablename__ = "iso_qms_scope"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    version: Mapped[str] = mapped_column(String(20), nullable=False)
    scope_statement: Mapped[str] = mapped_column(Text, nullable=False)
    inclusions: Mapped[Optional[str]] = mapped_column(Text)
    exclusions: Mapped[Optional[str]] = mapped_column(Text)
    clause_exclusions: Mapped[Optional[list]] = mapped_column(JSON)
    approved_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    approved_date: Mapped[Optional[datetime]] = mapped_column(Date)
    is_current: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])
    approver = relationship("User", foreign_keys=[approved_by_id])


# ── ISO 9001 — §4.4 Process Register ─────────────────────────────
class ISOProcess(Base):
    __tablename__ = "iso_processes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    process_name: Mapped[str] = mapped_column(String(200), nullable=False)
    process_owner_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    inputs: Mapped[Optional[str]] = mapped_column(Text)
    outputs: Mapped[Optional[str]] = mapped_column(Text)
    resources: Mapped[Optional[str]] = mapped_column(Text)
    kpis: Mapped[Optional[str]] = mapped_column(Text)
    linked_clause: Mapped[Optional[str]] = mapped_column(String(50))
    sequence_order: Mapped[int] = mapped_column(Integer, default=0)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    process_owner = relationship("User", foreign_keys=[process_owner_id])
    creator = relationship("User", foreign_keys=[created_by])


# ── ISO 9001 — §5.2 Quality Policy ───────────────────────────────
class ISOQualityPolicy(Base):
    __tablename__ = "iso_quality_policies"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    version: Mapped[str] = mapped_column(String(20), nullable=False)
    policy_text: Mapped[str] = mapped_column(Text, nullable=False)
    communication_method: Mapped[Optional[str]] = mapped_column(Text)
    review_date: Mapped[Optional[datetime]] = mapped_column(Date)
    approved_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    is_current: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    approver = relationship("User", foreign_keys=[approved_by_id])
    creator = relationship("User", foreign_keys=[created_by])


# ── ISO 9001 — §5.3 Roles & Responsibilities ─────────────────────
class ISORoleResponsibility(Base):
    __tablename__ = "iso_roles_responsibilities"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    role_title: Mapped[str] = mapped_column(String(200), nullable=False)
    user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    qms_responsibilities: Mapped[Optional[list]] = mapped_column(JSON)
    authority_level: Mapped[Optional[str]] = mapped_column(Text)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    assigned_user = relationship("User", foreign_keys=[user_id])
    creator = relationship("User", foreign_keys=[created_by])


# ── ISO 9001 — §6.3 Change Log ───────────────────────────────────
class ISOChangeLog(Base):
    __tablename__ = "iso_change_log"
    __table_args__ = (UniqueConstraint("company_id", "change_no", name="uq_iso_changelog_company_no"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    change_no: Mapped[str] = mapped_column(String(20), nullable=False)
    change_type: Mapped[str] = mapped_column(String(50), nullable=False)  # process|document|system|organizational
    description: Mapped[str] = mapped_column(Text, nullable=False)
    reason: Mapped[Optional[str]] = mapped_column(Text)
    impact_assessment: Mapped[Optional[str]] = mapped_column(Text)
    approved_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    planned_date: Mapped[Optional[datetime]] = mapped_column(Date)
    implemented_date: Mapped[Optional[datetime]] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(20), default="proposed")  # proposed|approved|implemented|cancelled
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    approver = relationship("User", foreign_keys=[approved_by_id])
    creator = relationship("User", foreign_keys=[created_by])


# ── ISO 9001 — §7.2 Competence Register ──────────────────────────
class ISOCompetence(Base):
    __tablename__ = "iso_competence_register"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    competence_type: Mapped[str] = mapped_column(String(30), nullable=False)  # education|training|experience|skill
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    evidence_ref: Mapped[Optional[str]] = mapped_column(String(300))
    valid_from: Mapped[datetime] = mapped_column(Date, nullable=False)
    valid_to: Mapped[Optional[datetime]] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(20), default="current")  # current|expired
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    staff_member = relationship("User", foreign_keys=[user_id])
    creator = relationship("User", foreign_keys=[created_by])


# ── ISO 9001 — §7.5 Document Control Register ────────────────────
class ISODocument(Base):
    __tablename__ = "iso_documents"
    __table_args__ = (UniqueConstraint("company_id", "doc_no", name="uq_iso_documents_company_docno"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    doc_no: Mapped[str] = mapped_column(String(30), nullable=False)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    doc_type: Mapped[str] = mapped_column(String(30), nullable=False)  # procedure|work_instruction|form|policy|record|external
    revision: Mapped[str] = mapped_column(String(20), nullable=False, default="A")
    status: Mapped[str] = mapped_column(String(20), default="draft")  # draft|review|approved|obsolete
    owner_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    approved_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    approval_date: Mapped[Optional[datetime]] = mapped_column(Date)
    review_due: Mapped[Optional[datetime]] = mapped_column(Date)
    storage_location: Mapped[Optional[str]] = mapped_column(String(300))
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    doc_owner = relationship("User", foreign_keys=[owner_id])
    approver = relationship("User", foreign_keys=[approved_by_id])
    creator = relationship("User", foreign_keys=[created_by])


# ── ISO 9001 — §8.2 Customer Requirements Review ─────────────────
class ISOCustomerReview(Base):
    __tablename__ = "iso_customer_reviews"
    __table_args__ = (UniqueConstraint("company_id", "review_no", name="uq_iso_custreview_company_no"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    review_no: Mapped[str] = mapped_column(String(20), nullable=False)
    customer_name: Mapped[str] = mapped_column(String(200), nullable=False)
    requirements_summary: Mapped[str] = mapped_column(Text, nullable=False)
    review_date: Mapped[datetime] = mapped_column(Date, nullable=False)
    reviewer_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    outcome: Mapped[str] = mapped_column(String(30), default="accepted")  # accepted|conditionally_accepted|rejected
    conditions: Mapped[Optional[str]] = mapped_column(Text)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    reviewer = relationship("User", foreign_keys=[reviewer_id])
    creator = relationship("User", foreign_keys=[created_by])


# ── ISO 9001 — §8.4 Supplier Evaluation ──────────────────────────
class ISOSupplier(Base):
    __tablename__ = "iso_suppliers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    supplier_name: Mapped[str] = mapped_column(String(200), nullable=False)
    category: Mapped[str] = mapped_column(String(30), nullable=False)  # product|service|both
    criticality: Mapped[str] = mapped_column(String(20), default="minor")  # critical|major|minor
    evaluation_method: Mapped[Optional[str]] = mapped_column(Text)
    last_eval_date: Mapped[Optional[datetime]] = mapped_column(Date)
    next_eval_date: Mapped[Optional[datetime]] = mapped_column(Date)
    overall_rating: Mapped[str] = mapped_column(String(20), default="approved")  # approved|conditional|suspended|disqualified
    notes: Mapped[Optional[str]] = mapped_column(Text)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), onupdate=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── ISO 9001 — §8.7 Nonconforming Output Register ────────────────
class ISONonconformingOutput(Base):
    __tablename__ = "iso_nonconforming_outputs"
    __table_args__ = (UniqueConstraint("company_id", "nco_no", name="uq_iso_nco_company_no"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    nco_no: Mapped[str] = mapped_column(String(20), nullable=False)
    detected_date: Mapped[datetime] = mapped_column(Date, nullable=False)
    product_service: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    disposition: Mapped[str] = mapped_column(String(30), nullable=False)  # rework|repair|scrap|return|use_as_is|concession
    disposition_details: Mapped[Optional[str]] = mapped_column(Text)
    ncr_id: Mapped[Optional[int]] = mapped_column(ForeignKey("ncrs.id"))
    detected_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    reviewed_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    status: Mapped[str] = mapped_column(String(20), default="open")  # open|disposed|verified
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    linked_ncr = relationship("NCR", foreign_keys=[ncr_id])
    detected_by = relationship("User", foreign_keys=[detected_by_id])
    reviewed_by = relationship("User", foreign_keys=[reviewed_by_id])
    creator = relationship("User", foreign_keys=[created_by])


# ── ISO 9001 — §9.1.2 Customer Satisfaction ──────────────────────
class ISOCustomerSatisfaction(Base):
    __tablename__ = "iso_customer_satisfaction"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    period: Mapped[str] = mapped_column(String(30), nullable=False)
    customer_name: Mapped[Optional[str]] = mapped_column(String(200))
    method: Mapped[str] = mapped_column(String(30), nullable=False)  # survey|complaint|feedback|meeting|review
    score: Mapped[Optional[float]] = mapped_column(Numeric(4, 1))
    comments: Mapped[Optional[str]] = mapped_column(Text)
    action_required: Mapped[Optional[str]] = mapped_column(Text)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])


# ── ISO 9001 — §9.3 Management Review ────────────────────────────
class ISOMgmtReview(Base):
    __tablename__ = "iso_mgmt_reviews"
    __table_args__ = (UniqueConstraint("company_id", "review_no", name="uq_iso_mgmtreview_company_no"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    review_no: Mapped[str] = mapped_column(String(20), nullable=False)
    review_date: Mapped[datetime] = mapped_column(Date, nullable=False)
    attendees: Mapped[Optional[list]] = mapped_column(JSON)
    agenda_items: Mapped[Optional[list]] = mapped_column(JSON)
    inputs_summary: Mapped[Optional[str]] = mapped_column(Text)
    outputs_summary: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="planned")  # planned|completed
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    creator = relationship("User", foreign_keys=[created_by])
    actions: Mapped[List["ISOMgmtReviewAction"]] = relationship(
        "ISOMgmtReviewAction", back_populates="review", cascade="all, delete-orphan"
    )


class ISOMgmtReviewAction(Base):
    __tablename__ = "iso_mgmt_review_actions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    review_id: Mapped[int] = mapped_column(ForeignKey("iso_mgmt_reviews.id"), nullable=False)
    action_description: Mapped[str] = mapped_column(Text, nullable=False)
    owner_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    due_date: Mapped[Optional[datetime]] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(20), default="open")  # open|completed|overdue
    completed_date: Mapped[Optional[datetime]] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    review = relationship("ISOMgmtReview", back_populates="actions")
    owner = relationship("User", foreign_keys=[owner_id])


# ── ISO 9001 — §10.3 Continual Improvement ───────────────────────
class ISOContinualImprovement(Base):
    __tablename__ = "iso_continual_improvements"
    __table_args__ = (UniqueConstraint("company_id", "ci_no", name="uq_iso_ci_company_no"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    ci_no: Mapped[str] = mapped_column(String(20), nullable=False)
    source: Mapped[str] = mapped_column(String(50), nullable=False)  # customer|audit|process|objective|data_analysis|suggestion|other
    description: Mapped[str] = mapped_column(Text, nullable=False)
    expected_benefit: Mapped[Optional[str]] = mapped_column(Text)
    priority: Mapped[str] = mapped_column(String(20), default="medium")  # high|medium|low
    owner_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"))
    target_date: Mapped[Optional[datetime]] = mapped_column(Date)
    actual_date: Mapped[Optional[datetime]] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(20), default="proposed")  # proposed|approved|in_progress|completed|cancelled
    outcome: Mapped[Optional[str]] = mapped_column(Text)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    owner = relationship("User", foreign_keys=[owner_id])
    creator = relationship("User", foreign_keys=[created_by])


# ── Contacts ──────────────────────────────────────────────────────

class ContactCategory(Base):
    __tablename__ = "contact_categories"
    __table_args__ = (UniqueConstraint("company_id", "name", name="uq_contact_categories_company_name"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    is_custom: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    contacts: Mapped[List["Contact"]] = relationship("Contact", back_populates="category")


class Contact(Base):
    __tablename__ = "contacts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    category_id: Mapped[Optional[int]] = mapped_column(ForeignKey("contact_categories.id"), nullable=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    reference: Mapped[Optional[str]] = mapped_column(String(200))
    address: Mapped[Optional[str]] = mapped_column(Text)
    country: Mapped[Optional[str]] = mapped_column(String(100))
    tel_no: Mapped[Optional[str]] = mapped_column(String(50))
    mobile_no: Mapped[Optional[str]] = mapped_column(String(50))
    emails: Mapped[Optional[list]] = mapped_column(JSON, default=list)
    website: Mapped[Optional[str]] = mapped_column(String(300))
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    company: Mapped["Company"] = relationship("Company")
    category: Mapped[Optional["ContactCategory"]] = relationship("ContactCategory", back_populates="contacts")
    creator: Mapped["User"] = relationship("User", foreign_keys=[created_by])


# ── Top Management Contacts (Admin-only, exclusive to the Top-Man module) ──

class TopManContactCategory(Base):
    __tablename__ = "topman_contact_categories"
    __table_args__ = (UniqueConstraint("company_id", "name", name="uq_topman_categories_company_name"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    is_custom: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    company = relationship("Company")
    contacts: Mapped[List["TopManContact"]] = relationship("TopManContact", back_populates="category")


class TopManContact(Base):
    __tablename__ = "topman_contacts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    category_id: Mapped[Optional[int]] = mapped_column(ForeignKey("topman_contact_categories.id"), nullable=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    designation: Mapped[Optional[str]] = mapped_column(String(150))
    company_name: Mapped[Optional[str]] = mapped_column(String(200))
    reference: Mapped[Optional[str]] = mapped_column(String(200))
    addresses: Mapped[Optional[list]] = mapped_column(JSON, default=list)
    country: Mapped[Optional[str]] = mapped_column(String(100))
    tel_no: Mapped[Optional[str]] = mapped_column(String(50))
    mobile_numbers: Mapped[Optional[list]] = mapped_column(JSON, default=list)
    emails: Mapped[Optional[list]] = mapped_column(JSON, default=list)
    websites: Mapped[Optional[list]] = mapped_column(JSON, default=list)
    remarks: Mapped[Optional[str]] = mapped_column(Text)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    company: Mapped["Company"] = relationship("Company")
    category: Mapped[Optional["TopManContactCategory"]] = relationship("TopManContactCategory", back_populates="contacts")
    creator: Mapped["User"] = relationship("User", foreign_keys=[created_by])


# ── Top-Man "My Tasks" — private per-user calendar/task list, Admin-only ──
# Distinct from the org-wide Task/TaskRound assignment workflow: this is a
# personal planner each admin uses for themselves, never shared or assigned.
class TopManMyTask(Base):
    __tablename__ = "topman_my_tasks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    # Null = a standing reminder with no specific day; it stays visible in
    # every calendar view until the user assigns a date or deletes it.
    task_date: Mapped[Optional[datetime]] = mapped_column(Date, nullable=True)
    start_time: Mapped[Optional[datetime]] = mapped_column(Time)
    end_time: Mapped[Optional[datetime]] = mapped_column(Time)
    status: Mapped[str] = mapped_column(String(20), default="pending")  # pending | completed
    # Links every occurrence materialised from one "Repeat" create together, so the
    # edit form can show/edit the series afterward instead of only a single row.
    repeat_group_id: Mapped[Optional[str]] = mapped_column(String(36))
    repeat_freq: Mapped[Optional[str]] = mapped_column(String(20))  # daily | weekly | monthly
    repeat_until: Mapped[Optional[datetime]] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    company: Mapped["Company"] = relationship("Company")
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])


# ── Rights (Permission Matrix) ───────────────────────────────────

class RightsMatrixEntry(Base):
    __tablename__ = "rights_matrix"
    __table_args__ = (UniqueConstraint("company_id", "role", "module_key", name="uq_rights_company_role_module"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    module_key: Mapped[str] = mapped_column(String(50), nullable=False)
    level: Mapped[str] = mapped_column(String(10), nullable=False, default="none")  # write|read|none
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)
    updated_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"), nullable=True)

    company: Mapped["Company"] = relationship("Company")
    updater: Mapped[Optional["User"]] = relationship("User", foreign_keys=[updated_by])
