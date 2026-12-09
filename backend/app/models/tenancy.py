"""
SaaS tenancy, subscription, licensing and platform-admin tables for
gudBro mERP (merp.gudbro.ai). These are new concepts that do not exist in the
single-tenant source app (intranet_iattechnologies_com) — every other model
in app/models/__init__.py is a 1:1 port of that app's schema, scoped to one
of these Company rows via a `company_id` FK.
"""
from datetime import datetime, timezone
from typing import Optional
from sqlalchemy import (
    String, Integer, Boolean, Date, DateTime, Numeric, Text, ForeignKey, JSON, UniqueConstraint
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.core.database import Base


def utcnow():
    return datetime.now(timezone.utc)


# ── Company (tenant) ──────────────────────────────────────────────
class Company(Base):
    __tablename__ = "companies"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    slug: Mapped[str] = mapped_column(String(100), unique=True, nullable=False, index=True)
    legal_name: Mapped[str] = mapped_column(String(200), nullable=False)
    display_name: Mapped[str] = mapped_column(String(200), nullable=False)
    industry: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")  # pending|active|suspended|rejected
    is_internal: Mapped[bool] = mapped_column(Boolean, default=False)
    contact_name: Mapped[str] = mapped_column(String(150), nullable=False)
    contact_email: Mapped[str] = mapped_column(String(150), nullable=False)
    contact_phone: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    billing_address: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    activated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_by_super_admin_id: Mapped[Optional[int]] = mapped_column(ForeignKey("super_admins.id"), nullable=True)

    approved_by = relationship("SuperAdmin", foreign_keys=[approved_by_super_admin_id])
    subscription = relationship("CompanySubscription", back_populates="company", uselist=False)
    module_grants = relationship("CompanyModuleGrant", back_populates="company")


# ── Super Admin (portal-wide, hardcoded seed — never a `users` row) ──
class SuperAdmin(Base):
    __tablename__ = "super_admins"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(50), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    full_name: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


# ── Plan catalog ──────────────────────────────────────────────────
class Plan(Base):
    __tablename__ = "plans"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(30), unique=True, nullable=False)  # core|growth|enterprise
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    price_monthly_inr: Mapped[Optional[float]] = mapped_column(Numeric(12, 2), nullable=True)
    price_annual_inr: Mapped[Optional[float]] = mapped_column(Numeric(12, 2), nullable=True)
    included_user_licenses: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)  # null = unlimited
    included_addon_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)     # null = unlimited
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


# ── Module catalog (base ERP + industry add-ons) ──────────────────
class ModuleCatalog(Base):
    __tablename__ = "module_catalog"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    key: Mapped[str] = mapped_column(String(50), unique=True, nullable=False)
    label: Mapped[str] = mapped_column(String(150), nullable=False)
    category: Mapped[str] = mapped_column(String(20), nullable=False)  # base|addon
    industry_group: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    price_monthly_inr: Mapped[Optional[float]] = mapped_column(Numeric(12, 2), nullable=True)
    is_purchasable: Mapped[bool] = mapped_column(Boolean, default=True)
    # SkillMaP is purchasable but must not appear in the Super Admin log's
    # "modules added with the base module" column — see rights.py MODULES.
    excluded_from_addon_tracking: Mapped[bool] = mapped_column(Boolean, default=False)


# ── Company subscription (plan + licenses + manual payment tracking) ──
class CompanySubscription(Base):
    __tablename__ = "company_subscriptions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), unique=True, nullable=False)
    plan_id: Mapped[int] = mapped_column(ForeignKey("plans.id"), nullable=False)
    billing_period: Mapped[str] = mapped_column(String(10), nullable=False, default="monthly")  # monthly|annual
    licenses_purchased: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    licenses_used: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    amount_claimed_inr: Mapped[Optional[float]] = mapped_column(Numeric(12, 2), nullable=True)
    payment_reference: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    payment_status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")  # pending|confirmed
    payment_date: Mapped[Optional[datetime]] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")  # pending|active|suspended|cancelled
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    current_period_end: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    company = relationship("Company", back_populates="subscription")
    plan = relationship("Plan")


# ── Per-company module grants (base + addon) ──────────────────────
class CompanyModuleGrant(Base):
    __tablename__ = "company_module_grants"
    __table_args__ = (UniqueConstraint("company_id", "module_key", name="uq_company_module_grant"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False)
    module_key: Mapped[str] = mapped_column(String(50), nullable=False)
    granted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    source: Mapped[str] = mapped_column(String(20), nullable=False, default="base")  # base|plan_included|addon_purchase

    company = relationship("Company", back_populates="module_grants")


# ── Stub email service log (see app/core/email.py) ────────────────
class EmailLog(Base):
    __tablename__ = "email_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    company_id: Mapped[Optional[int]] = mapped_column(ForeignKey("companies.id", ondelete="SET NULL"), nullable=True)
    to_email: Mapped[str] = mapped_column(String(150), nullable=False)
    subject: Mapped[str] = mapped_column(String(300), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    meta_json: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="logged")


# ── Super admin audit trail ────────────────────────────────────────
class SuperAdminAuditLog(Base):
    __tablename__ = "super_admin_audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    super_admin_id: Mapped[int] = mapped_column(ForeignKey("super_admins.id"), nullable=False)
    action: Mapped[str] = mapped_column(String(50), nullable=False)
    company_id: Mapped[Optional[int]] = mapped_column(ForeignKey("companies.id", ondelete="SET NULL"), nullable=True)
    details_json: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    super_admin = relationship("SuperAdmin", foreign_keys=[super_admin_id])
