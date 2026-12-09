# iso9001.py — full ISO 9001 QMS suite (audits, objectives, risks, context,
# interested parties, scope, processes, quality policy, roles, change log,
# competence, documents, customer reviews, suppliers, NCO, CSAT, management
# review, continual improvement).
#
# Ported 1:1 from intranet_iattechnologies_com, made tenant-aware: every
# query/insert across every sub-area is scoped to the current user's
# company_id (see app.core.security.get_current_company_id). Every
# sequential-numbering scheme (AUD-/R-/O-/CHG-/CRR-/NCO-/MR-/CI-) counts
# only the current company's rows, since the matching model columns
# (audit_no, ref_no, change_no, review_no, nco_no, ci_no) are now unique
# per-company, not globally (see app/models/__init__.py).
from typing import Optional, List
from datetime import date as dt_date
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload
from pydantic import BaseModel

from app.core.database import get_db
from app.core.security import require_module_access, get_current_company_id
from app.models import (
    User, NCR,
    InternalAudit, AuditFinding,
    QualityObjective, ObjectiveMeasurement,
    RiskOpportunity,
    ISOContextIssue,
    ISOInterestedParty,
    ISOQMSScope,
    ISOProcess,
    ISOQualityPolicy,
    ISORoleResponsibility,
    ISOChangeLog,
    ISOCompetence,
    ISODocument,
    ISOCustomerReview,
    ISOSupplier,
    ISONonconformingOutput,
    ISOCustomerSatisfaction,
    ISOMgmtReview, ISOMgmtReviewAction,
    ISOContinualImprovement,
)

router = APIRouter()


def _require_manager(user: User):
    if user.role not in ("admin", "manager"):
        raise HTTPException(status_code=403, detail="Manager or Admin only")


def _require_admin(user: User):
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin only")


def _d(v) -> Optional[str]:
    """Serialize a date or None to str."""
    return str(v) if v else None


# ── Summary ──────────────────────────────────────────────────────────

@router.get("/summary")
async def get_summary(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_module_access("iso9001", "read")),
):
    async def count(model, *extra_where):
        q = select(func.count()).select_from(model).where(model.company_id == company_id)
        for w in extra_where:
            q = q.where(w)
        return (await db.execute(q)).scalar() or 0

    ncr_total = await count(NCR)
    ncr_open  = await count(NCR, NCR.is_closed == False)

    audit_total     = await count(InternalAudit, InternalAudit.is_archived == False)
    audit_planned   = await count(InternalAudit, InternalAudit.status == "planned",   InternalAudit.is_archived == False)
    audit_completed = await count(InternalAudit, InternalAudit.status == "completed", InternalAudit.is_archived == False)

    obj_total    = await count(QualityObjective, QualityObjective.is_archived == False)
    obj_achieved = await count(QualityObjective, QualityObjective.status == "achieved", QualityObjective.is_archived == False)

    risk_total = await count(RiskOpportunity, RiskOpportunity.entry_type == "risk",        RiskOpportunity.is_archived == False)
    risk_high  = await count(RiskOpportunity, RiskOpportunity.entry_type == "risk",        RiskOpportunity.risk_score >= 15, RiskOpportunity.is_archived == False)
    opp_total  = await count(RiskOpportunity, RiskOpportunity.entry_type == "opportunity", RiskOpportunity.is_archived == False)

    ctx_total  = await count(ISOContextIssue,       ISOContextIssue.is_archived == False)
    ip_total   = await count(ISOInterestedParty,    ISOInterestedParty.is_archived == False)
    proc_total = await count(ISOProcess,            ISOProcess.is_archived == False)

    doc_total    = await count(ISODocument, ISODocument.is_archived == False)
    doc_approved = await count(ISODocument, ISODocument.status == "approved", ISODocument.is_archived == False)

    sup_total    = await count(ISOSupplier, ISOSupplier.is_archived == False)
    sup_approved = await count(ISOSupplier, ISOSupplier.overall_rating == "approved", ISOSupplier.is_archived == False)

    nco_total = await count(ISONonconformingOutput, ISONonconformingOutput.is_archived == False)
    nco_open  = await count(ISONonconformingOutput, ISONonconformingOutput.status == "open", ISONonconformingOutput.is_archived == False)

    csat_total = await count(ISOCustomerSatisfaction, ISOCustomerSatisfaction.is_archived == False)

    mr_total     = await count(ISOMgmtReview, ISOMgmtReview.is_archived == False)
    mr_completed = await count(ISOMgmtReview, ISOMgmtReview.status == "completed", ISOMgmtReview.is_archived == False)

    ci_total       = await count(ISOContinualImprovement, ISOContinualImprovement.is_archived == False)
    ci_in_progress = await count(ISOContinualImprovement, ISOContinualImprovement.status == "in_progress", ISOContinualImprovement.is_archived == False)

    return {
        "ncr":               {"total": ncr_total,   "open": ncr_open,      "closed": ncr_total - ncr_open},
        "audits":            {"total": audit_total,  "planned": audit_planned, "completed": audit_completed},
        "objectives":        {"total": obj_total,    "achieved": obj_achieved, "active": obj_total - obj_achieved},
        "risks":             {"total": risk_total,   "high": risk_high,     "opportunities": opp_total},
        "context":           {"total": ctx_total},
        "interested_parties":{"total": ip_total},
        "processes":         {"total": proc_total},
        "documents":         {"total": doc_total,    "approved": doc_approved},
        "suppliers":         {"total": sup_total,    "approved": sup_approved},
        "nco":               {"total": nco_total,    "open": nco_open},
        "csat":              {"total": csat_total},
        "mgmt_reviews":      {"total": mr_total,     "completed": mr_completed},
        "improvements":      {"total": ci_total,     "in_progress": ci_in_progress},
    }


# ── Internal Audits ───────────────────────────────────────────────────

def _ser_audit(a: InternalAudit) -> dict:
    return {
        "id": a.id,
        "audit_no": a.audit_no,
        "audit_date": _d(a.audit_date),
        "area_process": a.area_process,
        "auditor_id": a.auditor_id,
        "auditor_name": a.auditor.full_name if a.auditor else None,
        "auditee_department": a.auditee_department,
        "scope": a.scope,
        "status": a.status,
        "summary": a.summary,
        "created_at": a.created_at.isoformat() if a.created_at else None,
        "findings": [
            {
                "id": f.id,
                "finding_type": f.finding_type,
                "clause_ref": f.clause_ref,
                "description": f.description,
                "ncr_id": f.ncr_id,
                "status": f.status,
            }
            for f in (a.findings or [])
        ],
    }


@router.get("/audits")
async def list_audits(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(InternalAudit)
        .options(selectinload(InternalAudit.auditor), selectinload(InternalAudit.findings))
        .where(InternalAudit.company_id == company_id, InternalAudit.is_archived == False)
        .order_by(InternalAudit.audit_date.desc())
    )
    return [_ser_audit(a) for a in result.scalars()]


class AuditCreate(BaseModel):
    audit_date: str
    area_process: str
    auditor_id: int
    auditee_department: str
    scope: Optional[str] = None


@router.post("/audits")
async def create_audit(data: AuditCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    count = (await db.execute(select(func.count()).select_from(InternalAudit).where(InternalAudit.company_id == company_id))).scalar() or 0
    a = InternalAudit(
        company_id=company_id,
        audit_no=f"AUD-{count + 1:04d}",
        audit_date=dt_date.fromisoformat(data.audit_date),
        area_process=data.area_process,
        auditor_id=data.auditor_id,
        auditee_department=data.auditee_department,
        scope=data.scope,
        status="planned",
        created_by=current_user.id,
    )
    db.add(a)
    await db.flush()
    return {"id": a.id, "audit_no": a.audit_no}


class AuditUpdate(BaseModel):
    audit_date: Optional[str] = None
    area_process: Optional[str] = None
    auditor_id: Optional[int] = None
    auditee_department: Optional[str] = None
    scope: Optional[str] = None
    status: Optional[str] = None
    summary: Optional[str] = None


@router.put("/audits/{audit_id}")
async def update_audit(audit_id: int, data: AuditUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    result = await db.execute(
        select(InternalAudit).options(selectinload(InternalAudit.auditor), selectinload(InternalAudit.findings)).where(InternalAudit.id == audit_id, InternalAudit.company_id == company_id)
    )
    a = result.scalar_one_or_none()
    if not a:
        raise HTTPException(status_code=404, detail="Audit not found")
    if data.audit_date is not None: a.audit_date = dt_date.fromisoformat(data.audit_date)
    if data.area_process is not None: a.area_process = data.area_process
    if data.auditor_id is not None: a.auditor_id = data.auditor_id
    if data.auditee_department is not None: a.auditee_department = data.auditee_department
    if data.scope is not None: a.scope = data.scope
    if data.status is not None: a.status = data.status
    if data.summary is not None: a.summary = data.summary
    db.add(a)
    return _ser_audit(a)


@router.delete("/audits/{audit_id}")
async def archive_audit(audit_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    a = (await db.execute(select(InternalAudit).where(InternalAudit.id == audit_id, InternalAudit.company_id == company_id))).scalar_one_or_none()
    if not a: raise HTTPException(status_code=404, detail="Audit not found")
    a.is_archived = True
    db.add(a)
    return {"ok": True}


class FindingCreate(BaseModel):
    finding_type: str
    clause_ref: Optional[str] = None
    description: str
    ncr_id: Optional[int] = None


@router.post("/audits/{audit_id}/findings")
async def add_finding(audit_id: int, data: FindingCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    if not (await db.execute(select(InternalAudit.id).where(InternalAudit.id == audit_id, InternalAudit.company_id == company_id))).scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Audit not found")
    f = AuditFinding(company_id=company_id, audit_id=audit_id, finding_type=data.finding_type, clause_ref=data.clause_ref, description=data.description, ncr_id=data.ncr_id, status="open")
    db.add(f)
    await db.flush()
    return {"id": f.id}


class FindingUpdate(BaseModel):
    finding_type: Optional[str] = None
    clause_ref: Optional[str] = None
    description: Optional[str] = None
    ncr_id: Optional[int] = None
    status: Optional[str] = None


@router.put("/audits/{audit_id}/findings/{finding_id}")
async def update_finding(audit_id: int, finding_id: int, data: FindingUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    f = (await db.execute(select(AuditFinding).where(AuditFinding.id == finding_id, AuditFinding.audit_id == audit_id, AuditFinding.company_id == company_id))).scalar_one_or_none()
    if not f: raise HTTPException(status_code=404, detail="Finding not found")
    for field in ["finding_type", "clause_ref", "description", "ncr_id", "status"]:
        val = getattr(data, field)
        if val is not None: setattr(f, field, val)
    db.add(f)
    return {"id": f.id, "status": f.status}


@router.delete("/audits/{audit_id}/findings/{finding_id}")
async def delete_finding(audit_id: int, finding_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    f = (await db.execute(select(AuditFinding).where(AuditFinding.id == finding_id, AuditFinding.audit_id == audit_id, AuditFinding.company_id == company_id))).scalar_one_or_none()
    if not f: raise HTTPException(status_code=404, detail="Finding not found")
    await db.delete(f)
    return {"ok": True}


# ── Quality Objectives ─────────────────────────────────────────────────

def _ser_obj(o: QualityObjective) -> dict:
    return {
        "id": o.id, "clause_ref": o.clause_ref, "department": o.department,
        "objective": o.objective, "kpi": o.kpi, "target": o.target,
        "frequency": o.frequency, "status": o.status, "year": o.year,
        "created_at": o.created_at.isoformat() if o.created_at else None,
        "measurements": [
            {"id": m.id, "period": m.period, "actual_value": m.actual_value,
             "remarks": m.remarks, "recorded_at": m.recorded_at.isoformat() if m.recorded_at else None}
            for m in (o.measurements or [])
        ],
    }


@router.get("/objectives")
async def list_objectives(year: Optional[int] = None, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    q = select(QualityObjective).options(selectinload(QualityObjective.measurements)).where(QualityObjective.company_id == company_id, QualityObjective.is_archived == False)
    if year: q = q.where(QualityObjective.year == year)
    return [_ser_obj(o) for o in (await db.execute(q.order_by(QualityObjective.department, QualityObjective.id))).scalars()]


class ObjectiveCreate(BaseModel):
    clause_ref: str = "6.2"
    department: str
    objective: str
    kpi: Optional[str] = None
    target: Optional[str] = None
    frequency: str = "monthly"
    year: int


@router.post("/objectives")
async def create_objective(data: ObjectiveCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    o = QualityObjective(company_id=company_id, clause_ref=data.clause_ref, department=data.department, objective=data.objective,
                         kpi=data.kpi, target=data.target, frequency=data.frequency, year=data.year,
                         status="active", created_by=current_user.id)
    db.add(o)
    await db.flush()
    return {"id": o.id}


class ObjectiveUpdate(BaseModel):
    clause_ref: Optional[str] = None
    department: Optional[str] = None
    objective: Optional[str] = None
    kpi: Optional[str] = None
    target: Optional[str] = None
    frequency: Optional[str] = None
    status: Optional[str] = None
    year: Optional[int] = None


@router.put("/objectives/{obj_id}")
async def update_objective(obj_id: int, data: ObjectiveUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    o = (await db.execute(select(QualityObjective).options(selectinload(QualityObjective.measurements)).where(QualityObjective.id == obj_id, QualityObjective.company_id == company_id))).scalar_one_or_none()
    if not o: raise HTTPException(status_code=404, detail="Objective not found")
    for field in ["clause_ref", "department", "objective", "kpi", "target", "frequency", "status"]:
        val = getattr(data, field)
        if val is not None: setattr(o, field, val)
    if data.year is not None: o.year = data.year
    db.add(o)
    return _ser_obj(o)


@router.delete("/objectives/{obj_id}")
async def archive_objective(obj_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    o = (await db.execute(select(QualityObjective).where(QualityObjective.id == obj_id, QualityObjective.company_id == company_id))).scalar_one_or_none()
    if not o: raise HTTPException(status_code=404, detail="Objective not found")
    o.is_archived = True
    db.add(o)
    return {"ok": True}


class MeasurementCreate(BaseModel):
    period: str
    actual_value: Optional[str] = None
    remarks: Optional[str] = None


@router.post("/objectives/{obj_id}/measurements")
async def add_measurement(obj_id: int, data: MeasurementCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    if not (await db.execute(select(QualityObjective.id).where(QualityObjective.id == obj_id, QualityObjective.company_id == company_id))).scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Objective not found")
    m = ObjectiveMeasurement(company_id=company_id, objective_id=obj_id, period=data.period, actual_value=data.actual_value, remarks=data.remarks, recorded_by=current_user.id)
    db.add(m)
    await db.flush()
    return {"id": m.id}


# ── Risk & Opportunity Register ──────────────────────────────────────

def _ser_risk(r: RiskOpportunity) -> dict:
    return {
        "id": r.id, "ref_no": r.ref_no, "entry_type": r.entry_type, "context": r.context,
        "clause_ref": r.clause_ref, "description": r.description,
        "likelihood": r.likelihood, "severity": r.severity, "risk_score": r.risk_score,
        "treatment": r.treatment, "owner_id": r.owner_id,
        "owner_name": r.owner.full_name if r.owner else None,
        "status": r.status, "residual_score": r.residual_score,
        "created_at": r.created_at.isoformat() if r.created_at else None,
        "updated_at": r.updated_at.isoformat() if r.updated_at else None,
    }


@router.get("/risks")
async def list_risks(entry_type: Optional[str] = None, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    q = select(RiskOpportunity).options(selectinload(RiskOpportunity.owner)).where(RiskOpportunity.company_id == company_id, RiskOpportunity.is_archived == False)
    if entry_type: q = q.where(RiskOpportunity.entry_type == entry_type)
    return [_ser_risk(r) for r in (await db.execute(q.order_by(RiskOpportunity.risk_score.desc(), RiskOpportunity.id.desc()))).scalars()]


class RiskCreate(BaseModel):
    entry_type: str
    context: str
    clause_ref: Optional[str] = None
    description: str
    likelihood: int = 1
    severity: int = 1
    treatment: Optional[str] = None
    owner_id: Optional[int] = None


@router.post("/risks")
async def create_risk(data: RiskCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    count = (await db.execute(select(func.count()).select_from(RiskOpportunity).where(RiskOpportunity.company_id == company_id))).scalar() or 0
    prefix = "R" if data.entry_type == "risk" else "O"
    r = RiskOpportunity(company_id=company_id, ref_no=f"{prefix}-{count + 1:04d}", entry_type=data.entry_type, context=data.context,
                        clause_ref=data.clause_ref, description=data.description,
                        likelihood=data.likelihood, severity=data.severity,
                        risk_score=data.likelihood * data.severity,
                        treatment=data.treatment, owner_id=data.owner_id, status="open", created_by=current_user.id)
    db.add(r)
    await db.flush()
    return {"id": r.id, "ref_no": r.ref_no}


class RiskUpdate(BaseModel):
    entry_type: Optional[str] = None
    context: Optional[str] = None
    clause_ref: Optional[str] = None
    description: Optional[str] = None
    likelihood: Optional[int] = None
    severity: Optional[int] = None
    treatment: Optional[str] = None
    owner_id: Optional[int] = None
    status: Optional[str] = None
    residual_score: Optional[int] = None


@router.put("/risks/{risk_id}")
async def update_risk(risk_id: int, data: RiskUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    r = (await db.execute(select(RiskOpportunity).options(selectinload(RiskOpportunity.owner)).where(RiskOpportunity.id == risk_id, RiskOpportunity.company_id == company_id))).scalar_one_or_none()
    if not r: raise HTTPException(status_code=404, detail="Entry not found")
    for field in ["entry_type", "context", "clause_ref", "description", "treatment", "owner_id", "status", "residual_score"]:
        val = getattr(data, field)
        if val is not None: setattr(r, field, val)
    if data.likelihood is not None: r.likelihood = data.likelihood
    if data.severity is not None: r.severity = data.severity
    r.risk_score = r.likelihood * r.severity
    db.add(r)
    return _ser_risk(r)


@router.delete("/risks/{risk_id}")
async def archive_risk(risk_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    r = (await db.execute(select(RiskOpportunity).where(RiskOpportunity.id == risk_id, RiskOpportunity.company_id == company_id))).scalar_one_or_none()
    if not r: raise HTTPException(status_code=404, detail="Entry not found")
    r.is_archived = True
    db.add(r)
    return {"ok": True}


# ── §4.1 Context Issues ──────────────────────────────────────────────

def _ser_ctx(c: ISOContextIssue) -> dict:
    return {
        "id": c.id, "issue_type": c.issue_type, "category": c.category,
        "description": c.description, "impact": c.impact, "status": c.status,
        "review_date": _d(c.review_date),
        "created_at": c.created_at.isoformat() if c.created_at else None,
    }


@router.get("/context-issues")
async def list_context_issues(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISOContextIssue).where(ISOContextIssue.company_id == company_id, ISOContextIssue.is_archived == False).order_by(ISOContextIssue.created_at.desc())
    )
    return [_ser_ctx(c) for c in result.scalars()]


class ContextIssueCreate(BaseModel):
    issue_type: str
    category: str
    description: str
    impact: str = "neutral"
    status: str = "open"
    review_date: Optional[str] = None


@router.post("/context-issues")
async def create_context_issue(data: ContextIssueCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    c = ISOContextIssue(
        company_id=company_id,
        issue_type=data.issue_type, category=data.category, description=data.description,
        impact=data.impact, status=data.status,
        review_date=dt_date.fromisoformat(data.review_date) if data.review_date else None,
        created_by=current_user.id,
    )
    db.add(c)
    await db.flush()
    return {"id": c.id}


class ContextIssueUpdate(BaseModel):
    issue_type: Optional[str] = None
    category: Optional[str] = None
    description: Optional[str] = None
    impact: Optional[str] = None
    status: Optional[str] = None
    review_date: Optional[str] = None


@router.put("/context-issues/{item_id}")
async def update_context_issue(item_id: int, data: ContextIssueUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    c = (await db.execute(select(ISOContextIssue).where(ISOContextIssue.id == item_id, ISOContextIssue.company_id == company_id))).scalar_one_or_none()
    if not c: raise HTTPException(status_code=404, detail="Not found")
    for field in ["issue_type", "category", "description", "impact", "status"]:
        val = getattr(data, field)
        if val is not None: setattr(c, field, val)
    if data.review_date is not None:
        c.review_date = dt_date.fromisoformat(data.review_date) if data.review_date else None
    db.add(c)
    return _ser_ctx(c)


@router.delete("/context-issues/{item_id}")
async def archive_context_issue(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    c = (await db.execute(select(ISOContextIssue).where(ISOContextIssue.id == item_id, ISOContextIssue.company_id == company_id))).scalar_one_or_none()
    if not c: raise HTTPException(status_code=404, detail="Not found")
    c.is_archived = True
    db.add(c)
    return {"ok": True}


# ── §4.2 Interested Parties ──────────────────────────────────────────

def _ser_ip(p: ISOInterestedParty) -> dict:
    return {
        "id": p.id, "name": p.name, "party_type": p.party_type,
        "needs_expectations": p.needs_expectations, "relevant_requirements": p.relevant_requirements,
        "monitoring_method": p.monitoring_method, "review_frequency": p.review_frequency,
        "status": p.status, "created_at": p.created_at.isoformat() if p.created_at else None,
    }


@router.get("/interested-parties")
async def list_interested_parties(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISOInterestedParty).where(ISOInterestedParty.company_id == company_id, ISOInterestedParty.is_archived == False).order_by(ISOInterestedParty.party_type, ISOInterestedParty.name)
    )
    return [_ser_ip(p) for p in result.scalars()]


class InterestedPartyCreate(BaseModel):
    name: str
    party_type: str
    needs_expectations: Optional[str] = None
    relevant_requirements: Optional[str] = None
    monitoring_method: Optional[str] = None
    review_frequency: str = "annually"
    status: str = "active"


@router.post("/interested-parties")
async def create_interested_party(data: InterestedPartyCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    p = ISOInterestedParty(
        company_id=company_id,
        name=data.name, party_type=data.party_type, needs_expectations=data.needs_expectations,
        relevant_requirements=data.relevant_requirements, monitoring_method=data.monitoring_method,
        review_frequency=data.review_frequency, status=data.status, created_by=current_user.id,
    )
    db.add(p)
    await db.flush()
    return {"id": p.id}


class InterestedPartyUpdate(BaseModel):
    name: Optional[str] = None
    party_type: Optional[str] = None
    needs_expectations: Optional[str] = None
    relevant_requirements: Optional[str] = None
    monitoring_method: Optional[str] = None
    review_frequency: Optional[str] = None
    status: Optional[str] = None


@router.put("/interested-parties/{item_id}")
async def update_interested_party(item_id: int, data: InterestedPartyUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    p = (await db.execute(select(ISOInterestedParty).where(ISOInterestedParty.id == item_id, ISOInterestedParty.company_id == company_id))).scalar_one_or_none()
    if not p: raise HTTPException(status_code=404, detail="Not found")
    for field in ["name", "party_type", "needs_expectations", "relevant_requirements", "monitoring_method", "review_frequency", "status"]:
        val = getattr(data, field)
        if val is not None: setattr(p, field, val)
    db.add(p)
    return _ser_ip(p)


@router.delete("/interested-parties/{item_id}")
async def archive_interested_party(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    p = (await db.execute(select(ISOInterestedParty).where(ISOInterestedParty.id == item_id, ISOInterestedParty.company_id == company_id))).scalar_one_or_none()
    if not p: raise HTTPException(status_code=404, detail="Not found")
    p.is_archived = True
    db.add(p)
    return {"ok": True}


# ── §4.3 QMS Scope ──────────────────────────────────────────────────

def _ser_scope(s: ISOQMSScope) -> dict:
    return {
        "id": s.id, "version": s.version, "scope_statement": s.scope_statement,
        "inclusions": s.inclusions, "exclusions": s.exclusions, "clause_exclusions": s.clause_exclusions,
        "approved_by_id": s.approved_by_id,
        "approver_name": s.approver.full_name if s.approver else None,
        "approved_date": _d(s.approved_date), "is_current": s.is_current,
        "created_at": s.created_at.isoformat() if s.created_at else None,
    }


@router.get("/scope")
async def list_scope(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISOQMSScope).options(selectinload(ISOQMSScope.approver)).where(ISOQMSScope.company_id == company_id).order_by(ISOQMSScope.id.desc())
    )
    return [_ser_scope(s) for s in result.scalars()]


@router.get("/scope/current")
async def get_current_scope(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    s = (await db.execute(
        select(ISOQMSScope).options(selectinload(ISOQMSScope.approver)).where(ISOQMSScope.company_id == company_id, ISOQMSScope.is_current == True)
    )).scalar_one_or_none()
    return _ser_scope(s) if s else None


class ScopeCreate(BaseModel):
    version: str
    scope_statement: str
    inclusions: Optional[str] = None
    exclusions: Optional[str] = None
    clause_exclusions: Optional[List[str]] = None


@router.post("/scope")
async def create_scope(data: ScopeCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    s = ISOQMSScope(
        company_id=company_id,
        version=data.version, scope_statement=data.scope_statement,
        inclusions=data.inclusions, exclusions=data.exclusions,
        clause_exclusions=data.clause_exclusions, is_current=False, created_by=current_user.id,
    )
    db.add(s)
    await db.flush()
    return {"id": s.id}


@router.put("/scope/{item_id}/approve")
async def approve_scope(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    s = (await db.execute(select(ISOQMSScope).options(selectinload(ISOQMSScope.approver)).where(ISOQMSScope.id == item_id, ISOQMSScope.company_id == company_id))).scalar_one_or_none()
    if not s: raise HTTPException(status_code=404, detail="Not found")
    # unset current on all others (this company only)
    others = (await db.execute(select(ISOQMSScope).where(ISOQMSScope.id != item_id, ISOQMSScope.company_id == company_id, ISOQMSScope.is_current == True))).scalars().all()
    for o in others:
        o.is_current = False
        db.add(o)
    s.is_current = True
    s.approved_by_id = current_user.id
    s.approved_date = dt_date.today()
    db.add(s)
    return _ser_scope(s)


# ── §4.4 Process Register ────────────────────────────────────────────

def _ser_proc(p: ISOProcess) -> dict:
    return {
        "id": p.id, "process_name": p.process_name,
        "process_owner_id": p.process_owner_id,
        "process_owner_name": p.process_owner.full_name if p.process_owner else None,
        "inputs": p.inputs, "outputs": p.outputs, "resources": p.resources,
        "kpis": p.kpis, "linked_clause": p.linked_clause, "sequence_order": p.sequence_order,
        "created_at": p.created_at.isoformat() if p.created_at else None,
    }


@router.get("/processes")
async def list_processes(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISOProcess).options(selectinload(ISOProcess.process_owner)).where(ISOProcess.company_id == company_id, ISOProcess.is_archived == False).order_by(ISOProcess.sequence_order, ISOProcess.id)
    )
    return [_ser_proc(p) for p in result.scalars()]


class ProcessCreate(BaseModel):
    process_name: str
    process_owner_id: Optional[int] = None
    inputs: Optional[str] = None
    outputs: Optional[str] = None
    resources: Optional[str] = None
    kpis: Optional[str] = None
    linked_clause: Optional[str] = None
    sequence_order: int = 0


@router.post("/processes")
async def create_process(data: ProcessCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    p = ISOProcess(
        company_id=company_id,
        process_name=data.process_name, process_owner_id=data.process_owner_id,
        inputs=data.inputs, outputs=data.outputs, resources=data.resources,
        kpis=data.kpis, linked_clause=data.linked_clause, sequence_order=data.sequence_order,
        created_by=current_user.id,
    )
    db.add(p)
    await db.flush()
    return {"id": p.id}


class ProcessUpdate(BaseModel):
    process_name: Optional[str] = None
    process_owner_id: Optional[int] = None
    inputs: Optional[str] = None
    outputs: Optional[str] = None
    resources: Optional[str] = None
    kpis: Optional[str] = None
    linked_clause: Optional[str] = None
    sequence_order: Optional[int] = None


@router.put("/processes/{item_id}")
async def update_process(item_id: int, data: ProcessUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    p = (await db.execute(select(ISOProcess).options(selectinload(ISOProcess.process_owner)).where(ISOProcess.id == item_id, ISOProcess.company_id == company_id))).scalar_one_or_none()
    if not p: raise HTTPException(status_code=404, detail="Not found")
    for field in ["process_name", "process_owner_id", "inputs", "outputs", "resources", "kpis", "linked_clause", "sequence_order"]:
        val = getattr(data, field)
        if val is not None: setattr(p, field, val)
    db.add(p)
    return _ser_proc(p)


@router.delete("/processes/{item_id}")
async def archive_process(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    p = (await db.execute(select(ISOProcess).where(ISOProcess.id == item_id, ISOProcess.company_id == company_id))).scalar_one_or_none()
    if not p: raise HTTPException(status_code=404, detail="Not found")
    p.is_archived = True
    db.add(p)
    return {"ok": True}


# ── §5.2 Quality Policy ──────────────────────────────────────────────

def _ser_policy(p: ISOQualityPolicy) -> dict:
    return {
        "id": p.id, "version": p.version, "policy_text": p.policy_text,
        "communication_method": p.communication_method, "review_date": _d(p.review_date),
        "approved_by_id": p.approved_by_id,
        "approver_name": p.approver.full_name if p.approver else None,
        "is_current": p.is_current,
        "created_at": p.created_at.isoformat() if p.created_at else None,
    }


@router.get("/quality-policy")
async def list_quality_policy(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISOQualityPolicy).options(selectinload(ISOQualityPolicy.approver)).where(ISOQualityPolicy.company_id == company_id).order_by(ISOQualityPolicy.id.desc())
    )
    return [_ser_policy(p) for p in result.scalars()]


class QualityPolicyCreate(BaseModel):
    version: str
    policy_text: str
    communication_method: Optional[str] = None
    review_date: Optional[str] = None


@router.post("/quality-policy")
async def create_quality_policy(data: QualityPolicyCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    p = ISOQualityPolicy(
        company_id=company_id,
        version=data.version, policy_text=data.policy_text,
        communication_method=data.communication_method,
        review_date=dt_date.fromisoformat(data.review_date) if data.review_date else None,
        is_current=False, created_by=current_user.id,
    )
    db.add(p)
    await db.flush()
    return {"id": p.id}


@router.put("/quality-policy/{item_id}/approve")
async def approve_quality_policy(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    p = (await db.execute(select(ISOQualityPolicy).options(selectinload(ISOQualityPolicy.approver)).where(ISOQualityPolicy.id == item_id, ISOQualityPolicy.company_id == company_id))).scalar_one_or_none()
    if not p: raise HTTPException(status_code=404, detail="Not found")
    others = (await db.execute(select(ISOQualityPolicy).where(ISOQualityPolicy.id != item_id, ISOQualityPolicy.company_id == company_id, ISOQualityPolicy.is_current == True))).scalars().all()
    for o in others:
        o.is_current = False
        db.add(o)
    p.is_current = True
    p.approved_by_id = current_user.id
    db.add(p)
    return _ser_policy(p)


# ── §5.3 Roles & Responsibilities ───────────────────────────────────

def _ser_role(r: ISORoleResponsibility) -> dict:
    return {
        "id": r.id, "role_title": r.role_title, "user_id": r.user_id,
        "assigned_user_name": r.assigned_user.full_name if r.assigned_user else None,
        "qms_responsibilities": r.qms_responsibilities or [],
        "authority_level": r.authority_level,
        "created_at": r.created_at.isoformat() if r.created_at else None,
    }


@router.get("/roles")
async def list_roles(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISORoleResponsibility).options(selectinload(ISORoleResponsibility.assigned_user)).where(ISORoleResponsibility.company_id == company_id, ISORoleResponsibility.is_archived == False).order_by(ISORoleResponsibility.role_title)
    )
    return [_ser_role(r) for r in result.scalars()]


class RoleCreate(BaseModel):
    role_title: str
    user_id: Optional[int] = None
    qms_responsibilities: Optional[List[str]] = None
    authority_level: Optional[str] = None


@router.post("/roles")
async def create_role(data: RoleCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    r = ISORoleResponsibility(
        company_id=company_id,
        role_title=data.role_title, user_id=data.user_id,
        qms_responsibilities=data.qms_responsibilities or [],
        authority_level=data.authority_level, created_by=current_user.id,
    )
    db.add(r)
    await db.flush()
    return {"id": r.id}


class RoleUpdate(BaseModel):
    role_title: Optional[str] = None
    user_id: Optional[int] = None
    qms_responsibilities: Optional[List[str]] = None
    authority_level: Optional[str] = None


@router.put("/roles/{item_id}")
async def update_role(item_id: int, data: RoleUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    r = (await db.execute(select(ISORoleResponsibility).options(selectinload(ISORoleResponsibility.assigned_user)).where(ISORoleResponsibility.id == item_id, ISORoleResponsibility.company_id == company_id))).scalar_one_or_none()
    if not r: raise HTTPException(status_code=404, detail="Not found")
    if data.role_title is not None: r.role_title = data.role_title
    if data.user_id is not None: r.user_id = data.user_id
    if data.qms_responsibilities is not None: r.qms_responsibilities = data.qms_responsibilities
    if data.authority_level is not None: r.authority_level = data.authority_level
    db.add(r)
    return _ser_role(r)


@router.delete("/roles/{item_id}")
async def archive_role(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    r = (await db.execute(select(ISORoleResponsibility).where(ISORoleResponsibility.id == item_id, ISORoleResponsibility.company_id == company_id))).scalar_one_or_none()
    if not r: raise HTTPException(status_code=404, detail="Not found")
    r.is_archived = True
    db.add(r)
    return {"ok": True}


# ── §6.3 Change Log ──────────────────────────────────────────────────

def _ser_change(c: ISOChangeLog) -> dict:
    return {
        "id": c.id, "change_no": c.change_no, "change_type": c.change_type,
        "description": c.description, "reason": c.reason, "impact_assessment": c.impact_assessment,
        "approved_by_id": c.approved_by_id,
        "approver_name": c.approver.full_name if c.approver else None,
        "planned_date": _d(c.planned_date), "implemented_date": _d(c.implemented_date),
        "status": c.status, "created_at": c.created_at.isoformat() if c.created_at else None,
    }


@router.get("/changes")
async def list_changes(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISOChangeLog).options(selectinload(ISOChangeLog.approver)).where(ISOChangeLog.company_id == company_id, ISOChangeLog.is_archived == False).order_by(ISOChangeLog.created_at.desc())
    )
    return [_ser_change(c) for c in result.scalars()]


class ChangeCreate(BaseModel):
    change_type: str
    description: str
    reason: Optional[str] = None
    impact_assessment: Optional[str] = None
    planned_date: Optional[str] = None
    status: str = "proposed"


@router.post("/changes")
async def create_change(data: ChangeCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    count = (await db.execute(select(func.count()).select_from(ISOChangeLog).where(ISOChangeLog.company_id == company_id))).scalar() or 0
    c = ISOChangeLog(
        company_id=company_id,
        change_no=f"CHG-{count + 1:04d}", change_type=data.change_type, description=data.description,
        reason=data.reason, impact_assessment=data.impact_assessment,
        planned_date=dt_date.fromisoformat(data.planned_date) if data.planned_date else None,
        status=data.status, created_by=current_user.id,
    )
    db.add(c)
    await db.flush()
    return {"id": c.id, "change_no": c.change_no}


class ChangeUpdate(BaseModel):
    change_type: Optional[str] = None
    description: Optional[str] = None
    reason: Optional[str] = None
    impact_assessment: Optional[str] = None
    planned_date: Optional[str] = None
    implemented_date: Optional[str] = None
    status: Optional[str] = None


@router.put("/changes/{item_id}")
async def update_change(item_id: int, data: ChangeUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    c = (await db.execute(select(ISOChangeLog).options(selectinload(ISOChangeLog.approver)).where(ISOChangeLog.id == item_id, ISOChangeLog.company_id == company_id))).scalar_one_or_none()
    if not c: raise HTTPException(status_code=404, detail="Not found")
    for field in ["change_type", "description", "reason", "impact_assessment", "status"]:
        val = getattr(data, field)
        if val is not None: setattr(c, field, val)
    if data.planned_date is not None:
        c.planned_date = dt_date.fromisoformat(data.planned_date) if data.planned_date else None
    if data.implemented_date is not None:
        c.implemented_date = dt_date.fromisoformat(data.implemented_date) if data.implemented_date else None
    if data.status == "approved":
        c.approved_by_id = current_user.id
    db.add(c)
    return _ser_change(c)


@router.delete("/changes/{item_id}")
async def archive_change(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    c = (await db.execute(select(ISOChangeLog).where(ISOChangeLog.id == item_id, ISOChangeLog.company_id == company_id))).scalar_one_or_none()
    if not c: raise HTTPException(status_code=404, detail="Not found")
    c.is_archived = True
    db.add(c)
    return {"ok": True}


# ── §7.2 Competence Register ─────────────────────────────────────────

def _ser_comp(c: ISOCompetence) -> dict:
    return {
        "id": c.id, "user_id": c.user_id,
        "staff_name": c.staff_member.full_name if c.staff_member else None,
        "competence_type": c.competence_type, "title": c.title, "description": c.description,
        "evidence_ref": c.evidence_ref, "valid_from": _d(c.valid_from), "valid_to": _d(c.valid_to),
        "status": c.status, "created_at": c.created_at.isoformat() if c.created_at else None,
    }


@router.get("/competence")
async def list_competence(user_id: Optional[int] = None, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    q = select(ISOCompetence).options(selectinload(ISOCompetence.staff_member)).where(ISOCompetence.company_id == company_id).order_by(ISOCompetence.user_id, ISOCompetence.valid_from.desc())
    if user_id: q = q.where(ISOCompetence.user_id == user_id)
    return [_ser_comp(c) for c in (await db.execute(q)).scalars()]


class CompetenceCreate(BaseModel):
    user_id: int
    competence_type: str
    title: str
    description: Optional[str] = None
    evidence_ref: Optional[str] = None
    valid_from: str
    valid_to: Optional[str] = None


@router.post("/competence")
async def create_competence(data: CompetenceCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    c = ISOCompetence(
        company_id=company_id,
        user_id=data.user_id, competence_type=data.competence_type, title=data.title,
        description=data.description, evidence_ref=data.evidence_ref,
        valid_from=dt_date.fromisoformat(data.valid_from),
        valid_to=dt_date.fromisoformat(data.valid_to) if data.valid_to else None,
        status="current", created_by=current_user.id,
    )
    db.add(c)
    await db.flush()
    return {"id": c.id}


class CompetenceUpdate(BaseModel):
    competence_type: Optional[str] = None
    title: Optional[str] = None
    description: Optional[str] = None
    evidence_ref: Optional[str] = None
    valid_from: Optional[str] = None
    valid_to: Optional[str] = None
    status: Optional[str] = None


@router.put("/competence/{item_id}")
async def update_competence(item_id: int, data: CompetenceUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    c = (await db.execute(select(ISOCompetence).options(selectinload(ISOCompetence.staff_member)).where(ISOCompetence.id == item_id, ISOCompetence.company_id == company_id))).scalar_one_or_none()
    if not c: raise HTTPException(status_code=404, detail="Not found")
    for field in ["competence_type", "title", "description", "evidence_ref", "status"]:
        val = getattr(data, field)
        if val is not None: setattr(c, field, val)
    if data.valid_from is not None: c.valid_from = dt_date.fromisoformat(data.valid_from)
    if data.valid_to is not None: c.valid_to = dt_date.fromisoformat(data.valid_to) if data.valid_to else None
    db.add(c)
    return _ser_comp(c)


@router.delete("/competence/{item_id}")
async def delete_competence(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    c = (await db.execute(select(ISOCompetence).where(ISOCompetence.id == item_id, ISOCompetence.company_id == company_id))).scalar_one_or_none()
    if not c: raise HTTPException(status_code=404, detail="Not found")
    await db.delete(c)
    return {"ok": True}


# ── §7.5 Document Control ────────────────────────────────────────────

def _ser_doc(d: ISODocument) -> dict:
    return {
        "id": d.id, "doc_no": d.doc_no, "title": d.title, "doc_type": d.doc_type,
        "revision": d.revision, "status": d.status,
        "owner_id": d.owner_id, "owner_name": d.doc_owner.full_name if d.doc_owner else None,
        "approved_by_id": d.approved_by_id, "approver_name": d.approver.full_name if d.approver else None,
        "approval_date": _d(d.approval_date), "review_due": _d(d.review_due),
        "storage_location": d.storage_location,
        "created_at": d.created_at.isoformat() if d.created_at else None,
    }


@router.get("/documents")
async def list_documents(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISODocument).options(selectinload(ISODocument.doc_owner), selectinload(ISODocument.approver)).where(ISODocument.company_id == company_id, ISODocument.is_archived == False).order_by(ISODocument.doc_no)
    )
    return [_ser_doc(d) for d in result.scalars()]


class DocumentCreate(BaseModel):
    doc_no: str
    title: str
    doc_type: str
    revision: str = "A"
    status: str = "draft"
    owner_id: Optional[int] = None
    review_due: Optional[str] = None
    storage_location: Optional[str] = None


@router.post("/documents")
async def create_document(data: DocumentCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    d = ISODocument(
        company_id=company_id,
        doc_no=data.doc_no, title=data.title, doc_type=data.doc_type,
        revision=data.revision, status=data.status, owner_id=data.owner_id,
        review_due=dt_date.fromisoformat(data.review_due) if data.review_due else None,
        storage_location=data.storage_location, created_by=current_user.id,
    )
    db.add(d)
    await db.flush()
    return {"id": d.id}


class DocumentUpdate(BaseModel):
    doc_no: Optional[str] = None
    title: Optional[str] = None
    doc_type: Optional[str] = None
    revision: Optional[str] = None
    status: Optional[str] = None
    owner_id: Optional[int] = None
    review_due: Optional[str] = None
    storage_location: Optional[str] = None


@router.put("/documents/{item_id}")
async def update_document(item_id: int, data: DocumentUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    d = (await db.execute(select(ISODocument).options(selectinload(ISODocument.doc_owner), selectinload(ISODocument.approver)).where(ISODocument.id == item_id, ISODocument.company_id == company_id))).scalar_one_or_none()
    if not d: raise HTTPException(status_code=404, detail="Not found")
    for field in ["doc_no", "title", "doc_type", "revision", "status", "owner_id", "storage_location"]:
        val = getattr(data, field)
        if val is not None: setattr(d, field, val)
    if data.review_due is not None:
        d.review_due = dt_date.fromisoformat(data.review_due) if data.review_due else None
    if data.status == "approved":
        d.approved_by_id = current_user.id
        d.approval_date = dt_date.today()
    db.add(d)
    return _ser_doc(d)


@router.delete("/documents/{item_id}")
async def archive_document(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    d = (await db.execute(select(ISODocument).where(ISODocument.id == item_id, ISODocument.company_id == company_id))).scalar_one_or_none()
    if not d: raise HTTPException(status_code=404, detail="Not found")
    d.is_archived = True
    db.add(d)
    return {"ok": True}


# ── §8.2 Customer Requirements Review ───────────────────────────────

def _ser_crr(r: ISOCustomerReview) -> dict:
    return {
        "id": r.id, "review_no": r.review_no, "customer_name": r.customer_name,
        "requirements_summary": r.requirements_summary, "review_date": _d(r.review_date),
        "reviewer_id": r.reviewer_id,
        "reviewer_name": r.reviewer.full_name if r.reviewer else None,
        "outcome": r.outcome, "conditions": r.conditions,
        "created_at": r.created_at.isoformat() if r.created_at else None,
    }


@router.get("/customer-reviews")
async def list_customer_reviews(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISOCustomerReview).options(selectinload(ISOCustomerReview.reviewer)).where(ISOCustomerReview.company_id == company_id, ISOCustomerReview.is_archived == False).order_by(ISOCustomerReview.review_date.desc())
    )
    return [_ser_crr(r) for r in result.scalars()]


class CustomerReviewCreate(BaseModel):
    customer_name: str
    requirements_summary: str
    review_date: str
    reviewer_id: Optional[int] = None
    outcome: str = "accepted"
    conditions: Optional[str] = None


@router.post("/customer-reviews")
async def create_customer_review(data: CustomerReviewCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    count = (await db.execute(select(func.count()).select_from(ISOCustomerReview).where(ISOCustomerReview.company_id == company_id))).scalar() or 0
    r = ISOCustomerReview(
        company_id=company_id,
        review_no=f"CRR-{count + 1:04d}", customer_name=data.customer_name,
        requirements_summary=data.requirements_summary,
        review_date=dt_date.fromisoformat(data.review_date),
        reviewer_id=data.reviewer_id or current_user.id,
        outcome=data.outcome, conditions=data.conditions, created_by=current_user.id,
    )
    db.add(r)
    await db.flush()
    return {"id": r.id, "review_no": r.review_no}


class CustomerReviewUpdate(BaseModel):
    customer_name: Optional[str] = None
    requirements_summary: Optional[str] = None
    review_date: Optional[str] = None
    reviewer_id: Optional[int] = None
    outcome: Optional[str] = None
    conditions: Optional[str] = None


@router.put("/customer-reviews/{item_id}")
async def update_customer_review(item_id: int, data: CustomerReviewUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    r = (await db.execute(select(ISOCustomerReview).options(selectinload(ISOCustomerReview.reviewer)).where(ISOCustomerReview.id == item_id, ISOCustomerReview.company_id == company_id))).scalar_one_or_none()
    if not r: raise HTTPException(status_code=404, detail="Not found")
    for field in ["customer_name", "requirements_summary", "reviewer_id", "outcome", "conditions"]:
        val = getattr(data, field)
        if val is not None: setattr(r, field, val)
    if data.review_date is not None: r.review_date = dt_date.fromisoformat(data.review_date)
    db.add(r)
    return _ser_crr(r)


@router.delete("/customer-reviews/{item_id}")
async def archive_customer_review(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    r = (await db.execute(select(ISOCustomerReview).where(ISOCustomerReview.id == item_id, ISOCustomerReview.company_id == company_id))).scalar_one_or_none()
    if not r: raise HTTPException(status_code=404, detail="Not found")
    r.is_archived = True
    db.add(r)
    return {"ok": True}


# ── §8.4 Supplier Evaluation ─────────────────────────────────────────

def _ser_sup(s: ISOSupplier) -> dict:
    return {
        "id": s.id, "supplier_name": s.supplier_name, "category": s.category,
        "criticality": s.criticality, "evaluation_method": s.evaluation_method,
        "last_eval_date": _d(s.last_eval_date), "next_eval_date": _d(s.next_eval_date),
        "overall_rating": s.overall_rating, "notes": s.notes,
        "created_at": s.created_at.isoformat() if s.created_at else None,
        "updated_at": s.updated_at.isoformat() if s.updated_at else None,
    }


@router.get("/suppliers")
async def list_suppliers(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISOSupplier).where(ISOSupplier.company_id == company_id, ISOSupplier.is_archived == False).order_by(ISOSupplier.supplier_name)
    )
    return [_ser_sup(s) for s in result.scalars()]


class SupplierCreate(BaseModel):
    supplier_name: str
    category: str
    criticality: str = "minor"
    evaluation_method: Optional[str] = None
    last_eval_date: Optional[str] = None
    next_eval_date: Optional[str] = None
    overall_rating: str = "approved"
    notes: Optional[str] = None


@router.post("/suppliers")
async def create_supplier(data: SupplierCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    s = ISOSupplier(
        company_id=company_id,
        supplier_name=data.supplier_name, category=data.category, criticality=data.criticality,
        evaluation_method=data.evaluation_method,
        last_eval_date=dt_date.fromisoformat(data.last_eval_date) if data.last_eval_date else None,
        next_eval_date=dt_date.fromisoformat(data.next_eval_date) if data.next_eval_date else None,
        overall_rating=data.overall_rating, notes=data.notes, created_by=current_user.id,
    )
    db.add(s)
    await db.flush()
    return {"id": s.id}


class SupplierUpdate(BaseModel):
    supplier_name: Optional[str] = None
    category: Optional[str] = None
    criticality: Optional[str] = None
    evaluation_method: Optional[str] = None
    last_eval_date: Optional[str] = None
    next_eval_date: Optional[str] = None
    overall_rating: Optional[str] = None
    notes: Optional[str] = None


@router.put("/suppliers/{item_id}")
async def update_supplier(item_id: int, data: SupplierUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    s = (await db.execute(select(ISOSupplier).where(ISOSupplier.id == item_id, ISOSupplier.company_id == company_id))).scalar_one_or_none()
    if not s: raise HTTPException(status_code=404, detail="Not found")
    for field in ["supplier_name", "category", "criticality", "evaluation_method", "overall_rating", "notes"]:
        val = getattr(data, field)
        if val is not None: setattr(s, field, val)
    if data.last_eval_date is not None:
        s.last_eval_date = dt_date.fromisoformat(data.last_eval_date) if data.last_eval_date else None
    if data.next_eval_date is not None:
        s.next_eval_date = dt_date.fromisoformat(data.next_eval_date) if data.next_eval_date else None
    db.add(s)
    return _ser_sup(s)


@router.delete("/suppliers/{item_id}")
async def archive_supplier(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    s = (await db.execute(select(ISOSupplier).where(ISOSupplier.id == item_id, ISOSupplier.company_id == company_id))).scalar_one_or_none()
    if not s: raise HTTPException(status_code=404, detail="Not found")
    s.is_archived = True
    db.add(s)
    return {"ok": True}


# ── §8.7 Nonconforming Output Register ──────────────────────────────

def _ser_nco(n: ISONonconformingOutput) -> dict:
    return {
        "id": n.id, "nco_no": n.nco_no, "detected_date": _d(n.detected_date),
        "product_service": n.product_service, "description": n.description,
        "disposition": n.disposition, "disposition_details": n.disposition_details,
        "ncr_id": n.ncr_id,
        "detected_by_id": n.detected_by_id,
        "detected_by_name": n.detected_by.full_name if n.detected_by else None,
        "reviewed_by_id": n.reviewed_by_id,
        "reviewed_by_name": n.reviewed_by.full_name if n.reviewed_by else None,
        "status": n.status, "created_at": n.created_at.isoformat() if n.created_at else None,
    }


@router.get("/nco")
async def list_nco(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISONonconformingOutput)
        .options(selectinload(ISONonconformingOutput.detected_by), selectinload(ISONonconformingOutput.reviewed_by))
        .where(ISONonconformingOutput.company_id == company_id, ISONonconformingOutput.is_archived == False)
        .order_by(ISONonconformingOutput.id.desc())
    )
    return [_ser_nco(n) for n in result.scalars()]


class NCOCreate(BaseModel):
    product_service: str
    description: str
    disposition: str
    disposition_details: Optional[str] = None
    ncr_id: Optional[int] = None


@router.post("/nco")
async def create_nco(data: NCOCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    count = (await db.execute(select(func.count()).select_from(ISONonconformingOutput).where(ISONonconformingOutput.company_id == company_id))).scalar() or 0
    n = ISONonconformingOutput(
        company_id=company_id,
        nco_no=f"NCO-{count + 1:04d}", detected_date=dt_date.today(),
        product_service=data.product_service, description=data.description,
        disposition=data.disposition, disposition_details=data.disposition_details,
        ncr_id=data.ncr_id, detected_by_id=current_user.id, status="open", created_by=current_user.id,
    )
    db.add(n)
    await db.flush()
    return {"id": n.id, "nco_no": n.nco_no}


class NCOUpdate(BaseModel):
    disposition: Optional[str] = None
    disposition_details: Optional[str] = None
    status: Optional[str] = None


@router.put("/nco/{item_id}")
async def update_nco(item_id: int, data: NCOUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    n = (await db.execute(
        select(ISONonconformingOutput)
        .options(selectinload(ISONonconformingOutput.detected_by), selectinload(ISONonconformingOutput.reviewed_by))
        .where(ISONonconformingOutput.id == item_id, ISONonconformingOutput.company_id == company_id)
    )).scalar_one_or_none()
    if not n: raise HTTPException(status_code=404, detail="Not found")
    if data.disposition is not None: n.disposition = data.disposition
    if data.disposition_details is not None: n.disposition_details = data.disposition_details
    if data.status is not None: n.status = data.status
    n.reviewed_by_id = current_user.id
    db.add(n)
    return _ser_nco(n)


@router.delete("/nco/{item_id}")
async def archive_nco(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    n = (await db.execute(select(ISONonconformingOutput).where(ISONonconformingOutput.id == item_id, ISONonconformingOutput.company_id == company_id))).scalar_one_or_none()
    if not n: raise HTTPException(status_code=404, detail="Not found")
    n.is_archived = True
    db.add(n)
    return {"ok": True}


# ── §9.1.2 Customer Satisfaction ────────────────────────────────────

def _ser_csat(c: ISOCustomerSatisfaction) -> dict:
    return {
        "id": c.id, "period": c.period, "customer_name": c.customer_name,
        "method": c.method, "score": float(c.score) if c.score is not None else None,
        "comments": c.comments, "action_required": c.action_required,
        "created_at": c.created_at.isoformat() if c.created_at else None,
    }


@router.get("/csat")
async def list_csat(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISOCustomerSatisfaction).where(ISOCustomerSatisfaction.company_id == company_id, ISOCustomerSatisfaction.is_archived == False).order_by(ISOCustomerSatisfaction.created_at.desc())
    )
    return [_ser_csat(c) for c in result.scalars()]


class CSATCreate(BaseModel):
    period: str
    customer_name: Optional[str] = None
    method: str
    score: Optional[float] = None
    comments: Optional[str] = None
    action_required: Optional[str] = None


@router.post("/csat")
async def create_csat(data: CSATCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    c = ISOCustomerSatisfaction(
        company_id=company_id,
        period=data.period, customer_name=data.customer_name, method=data.method,
        score=data.score, comments=data.comments, action_required=data.action_required,
        created_by=current_user.id,
    )
    db.add(c)
    await db.flush()
    return {"id": c.id}


class CSATUpdate(BaseModel):
    period: Optional[str] = None
    customer_name: Optional[str] = None
    method: Optional[str] = None
    score: Optional[float] = None
    comments: Optional[str] = None
    action_required: Optional[str] = None


@router.put("/csat/{item_id}")
async def update_csat(item_id: int, data: CSATUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    c = (await db.execute(select(ISOCustomerSatisfaction).where(ISOCustomerSatisfaction.id == item_id, ISOCustomerSatisfaction.company_id == company_id))).scalar_one_or_none()
    if not c: raise HTTPException(status_code=404, detail="Not found")
    for field in ["period", "customer_name", "method", "score", "comments", "action_required"]:
        val = getattr(data, field)
        if val is not None: setattr(c, field, val)
    db.add(c)
    return _ser_csat(c)


@router.delete("/csat/{item_id}")
async def archive_csat(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    c = (await db.execute(select(ISOCustomerSatisfaction).where(ISOCustomerSatisfaction.id == item_id, ISOCustomerSatisfaction.company_id == company_id))).scalar_one_or_none()
    if not c: raise HTTPException(status_code=404, detail="Not found")
    c.is_archived = True
    db.add(c)
    return {"ok": True}


# ── §9.3 Management Review ───────────────────────────────────────────

def _ser_mr(r: ISOMgmtReview) -> dict:
    return {
        "id": r.id, "review_no": r.review_no, "review_date": _d(r.review_date),
        "attendees": r.attendees or [], "agenda_items": r.agenda_items or [],
        "inputs_summary": r.inputs_summary, "outputs_summary": r.outputs_summary,
        "status": r.status, "created_at": r.created_at.isoformat() if r.created_at else None,
        "actions": [
            {
                "id": a.id, "action_description": a.action_description, "owner_id": a.owner_id,
                "owner_name": a.owner.full_name if a.owner else None,
                "due_date": _d(a.due_date), "status": a.status,
                "completed_date": _d(a.completed_date),
            }
            for a in (r.actions or [])
        ],
    }


@router.get("/mgmt-reviews")
async def list_mgmt_reviews(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISOMgmtReview)
        .options(selectinload(ISOMgmtReview.actions).selectinload(ISOMgmtReviewAction.owner))
        .where(ISOMgmtReview.company_id == company_id, ISOMgmtReview.is_archived == False)
        .order_by(ISOMgmtReview.review_date.desc())
    )
    return [_ser_mr(r) for r in result.scalars()]


class MgmtReviewCreate(BaseModel):
    review_date: str
    attendees: Optional[List[str]] = None
    agenda_items: Optional[List[str]] = None
    inputs_summary: Optional[str] = None
    outputs_summary: Optional[str] = None
    status: str = "planned"


@router.post("/mgmt-reviews")
async def create_mgmt_review(data: MgmtReviewCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    count = (await db.execute(select(func.count()).select_from(ISOMgmtReview).where(ISOMgmtReview.company_id == company_id))).scalar() or 0
    r = ISOMgmtReview(
        company_id=company_id,
        review_no=f"MR-{count + 1:04d}",
        review_date=dt_date.fromisoformat(data.review_date),
        attendees=data.attendees or [], agenda_items=data.agenda_items or [],
        inputs_summary=data.inputs_summary, outputs_summary=data.outputs_summary,
        status=data.status, created_by=current_user.id,
    )
    db.add(r)
    await db.flush()
    return {"id": r.id, "review_no": r.review_no}


class MgmtReviewUpdate(BaseModel):
    review_date: Optional[str] = None
    attendees: Optional[List[str]] = None
    agenda_items: Optional[List[str]] = None
    inputs_summary: Optional[str] = None
    outputs_summary: Optional[str] = None
    status: Optional[str] = None


@router.put("/mgmt-reviews/{item_id}")
async def update_mgmt_review(item_id: int, data: MgmtReviewUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    r = (await db.execute(
        select(ISOMgmtReview)
        .options(selectinload(ISOMgmtReview.actions).selectinload(ISOMgmtReviewAction.owner))
        .where(ISOMgmtReview.id == item_id, ISOMgmtReview.company_id == company_id)
    )).scalar_one_or_none()
    if not r: raise HTTPException(status_code=404, detail="Not found")
    if data.review_date is not None: r.review_date = dt_date.fromisoformat(data.review_date)
    if data.attendees is not None: r.attendees = data.attendees
    if data.agenda_items is not None: r.agenda_items = data.agenda_items
    if data.inputs_summary is not None: r.inputs_summary = data.inputs_summary
    if data.outputs_summary is not None: r.outputs_summary = data.outputs_summary
    if data.status is not None: r.status = data.status
    db.add(r)
    return _ser_mr(r)


@router.delete("/mgmt-reviews/{item_id}")
async def archive_mgmt_review(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    r = (await db.execute(select(ISOMgmtReview).where(ISOMgmtReview.id == item_id, ISOMgmtReview.company_id == company_id))).scalar_one_or_none()
    if not r: raise HTTPException(status_code=404, detail="Not found")
    r.is_archived = True
    db.add(r)
    return {"ok": True}


class MgmtReviewActionCreate(BaseModel):
    action_description: str
    owner_id: Optional[int] = None
    due_date: Optional[str] = None


@router.post("/mgmt-reviews/{item_id}/actions")
async def add_mgmt_review_action(item_id: int, data: MgmtReviewActionCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    if not (await db.execute(select(ISOMgmtReview.id).where(ISOMgmtReview.id == item_id, ISOMgmtReview.company_id == company_id))).scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Review not found")
    a = ISOMgmtReviewAction(
        company_id=company_id,
        review_id=item_id, action_description=data.action_description,
        owner_id=data.owner_id,
        due_date=dt_date.fromisoformat(data.due_date) if data.due_date else None,
        status="open",
    )
    db.add(a)
    await db.flush()
    return {"id": a.id}


class MgmtReviewActionUpdate(BaseModel):
    status: Optional[str] = None
    completed_date: Optional[str] = None


@router.put("/mgmt-reviews/{item_id}/actions/{action_id}")
async def update_mgmt_review_action(item_id: int, action_id: int, data: MgmtReviewActionUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    a = (await db.execute(
        select(ISOMgmtReviewAction).options(selectinload(ISOMgmtReviewAction.owner)).where(ISOMgmtReviewAction.id == action_id, ISOMgmtReviewAction.review_id == item_id, ISOMgmtReviewAction.company_id == company_id)
    )).scalar_one_or_none()
    if not a: raise HTTPException(status_code=404, detail="Action not found")
    if data.status is not None: a.status = data.status
    if data.completed_date is not None:
        a.completed_date = dt_date.fromisoformat(data.completed_date) if data.completed_date else None
    db.add(a)
    return {"id": a.id, "status": a.status}


# ── §10.3 Continual Improvement ──────────────────────────────────────

def _ser_ci(c: ISOContinualImprovement) -> dict:
    return {
        "id": c.id, "ci_no": c.ci_no, "source": c.source, "description": c.description,
        "expected_benefit": c.expected_benefit, "priority": c.priority,
        "owner_id": c.owner_id, "owner_name": c.owner.full_name if c.owner else None,
        "target_date": _d(c.target_date), "actual_date": _d(c.actual_date),
        "status": c.status, "outcome": c.outcome,
        "created_at": c.created_at.isoformat() if c.created_at else None,
    }


@router.get("/improvements")
async def list_improvements(db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), _: User = Depends(require_module_access("iso9001", "read"))):
    result = await db.execute(
        select(ISOContinualImprovement).options(selectinload(ISOContinualImprovement.owner)).where(ISOContinualImprovement.company_id == company_id, ISOContinualImprovement.is_archived == False).order_by(ISOContinualImprovement.created_at.desc())
    )
    return [_ser_ci(c) for c in result.scalars()]


class ImprovementCreate(BaseModel):
    source: str
    description: str
    expected_benefit: Optional[str] = None
    priority: str = "medium"
    owner_id: Optional[int] = None
    target_date: Optional[str] = None


@router.post("/improvements")
async def create_improvement(data: ImprovementCreate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    count = (await db.execute(select(func.count()).select_from(ISOContinualImprovement).where(ISOContinualImprovement.company_id == company_id))).scalar() or 0
    c = ISOContinualImprovement(
        company_id=company_id,
        ci_no=f"CI-{count + 1:04d}", source=data.source, description=data.description,
        expected_benefit=data.expected_benefit, priority=data.priority,
        owner_id=data.owner_id,
        target_date=dt_date.fromisoformat(data.target_date) if data.target_date else None,
        status="proposed", created_by=current_user.id,
    )
    db.add(c)
    await db.flush()
    return {"id": c.id, "ci_no": c.ci_no}


class ImprovementUpdate(BaseModel):
    source: Optional[str] = None
    description: Optional[str] = None
    expected_benefit: Optional[str] = None
    priority: Optional[str] = None
    owner_id: Optional[int] = None
    target_date: Optional[str] = None
    actual_date: Optional[str] = None
    status: Optional[str] = None
    outcome: Optional[str] = None


@router.put("/improvements/{item_id}")
async def update_improvement(item_id: int, data: ImprovementUpdate, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_manager(current_user)
    c = (await db.execute(select(ISOContinualImprovement).options(selectinload(ISOContinualImprovement.owner)).where(ISOContinualImprovement.id == item_id, ISOContinualImprovement.company_id == company_id))).scalar_one_or_none()
    if not c: raise HTTPException(status_code=404, detail="Not found")
    for field in ["source", "description", "expected_benefit", "priority", "owner_id", "status", "outcome"]:
        val = getattr(data, field)
        if val is not None: setattr(c, field, val)
    if data.target_date is not None:
        c.target_date = dt_date.fromisoformat(data.target_date) if data.target_date else None
    if data.actual_date is not None:
        c.actual_date = dt_date.fromisoformat(data.actual_date) if data.actual_date else None
    db.add(c)
    return _ser_ci(c)


@router.delete("/improvements/{item_id}")
async def archive_improvement(item_id: int, db: AsyncSession = Depends(get_db), company_id: int = Depends(get_current_company_id), current_user: User = Depends(require_module_access("iso9001", "write"))):
    _require_admin(current_user)
    c = (await db.execute(select(ISOContinualImprovement).where(ISOContinualImprovement.id == item_id, ISOContinualImprovement.company_id == company_id))).scalar_one_or_none()
    if not c: raise HTTPException(status_code=404, detail="Not found")
    c.is_archived = True
    db.add(c)
    return {"ok": True}
