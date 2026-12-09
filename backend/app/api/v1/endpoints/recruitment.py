# recruitment.py
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from typing import Optional
from pydantic import BaseModel
from datetime import date, datetime

from app.core.database import get_db
from app.core.security import require_admin_hr_manager, require_module_access, get_current_company_id
from app.models import User, ManpowerRequisition, Candidate, BGVRecord, CandidateOnboarding

router = APIRouter()


class MRQCreate(BaseModel):
    department: str
    role: str
    positions: int = 1
    emp_type: str = "full-time"
    experience: Optional[str] = None
    priority: str = "medium"
    required_by: Optional[date] = None
    budget: Optional[str] = None
    jd: Optional[str] = None


class MRQUpdate(BaseModel):
    department: Optional[str] = None
    role: Optional[str] = None
    positions: Optional[int] = None
    emp_type: Optional[str] = None
    experience: Optional[str] = None
    priority: Optional[str] = None
    required_by: Optional[date] = None
    budget: Optional[str] = None
    jd: Optional[str] = None
    status: Optional[str] = None


class CandidateCreate(BaseModel):
    name: str
    position: str
    department: Optional[str] = None
    source: Optional[str] = None
    experience: Optional[str] = None
    applied_on: Optional[date] = None
    mrq_id: Optional[int] = None


class CandidateUpdate(BaseModel):
    name: Optional[str] = None
    position: Optional[str] = None
    department: Optional[str] = None
    source: Optional[str] = None
    experience: Optional[str] = None
    applied_on: Optional[date] = None
    resume_status: Optional[str] = None
    stage: Optional[str] = None
    outcome: Optional[str] = None
    interview_round: Optional[str] = None
    interviewer: Optional[str] = None
    interview_date: Optional[datetime] = None
    interview_mode: Optional[str] = None
    offered_ctc: Optional[str] = None
    negotiated_ctc: Optional[str] = None
    offer_issued_date: Optional[date] = None
    offer_deadline: Optional[date] = None
    offer_response: Optional[str] = None
    remarks: Optional[str] = None
    mrq_id: Optional[int] = None


class BGVUpdate(BaseModel):
    id_proof: Optional[str] = None
    education: Optional[str] = None
    employment: Optional[str] = None
    address: Optional[str] = None
    criminal: Optional[str] = None
    reference: Optional[str] = None
    clearance: Optional[str] = None


class OnboardingUpdate(BaseModel):
    doj: Optional[date] = None
    offer_letter_signed: Optional[bool] = None
    id_document_collected: Optional[bool] = None
    system_email_access: Optional[bool] = None
    employee_id_card: Optional[bool] = None
    induction_scheduled: Optional[bool] = None
    reporting_manager_assigned: Optional[bool] = None
    payroll_enrolled: Optional[bool] = None
    policies_signed: Optional[bool] = None
    training_plan_shared: Optional[bool] = None
    first_week_review: Optional[bool] = None


def mrq_to_dict(m: ManpowerRequisition) -> dict:
    return {
        "id": m.id, "req_id": m.req_id, "department": m.department,
        "role": m.role, "positions": m.positions, "emp_type": m.emp_type,
        "experience": m.experience, "priority": m.priority, "status": m.status,
        "is_archived": m.is_archived,
        "required_by": str(m.required_by) if m.required_by else None,
        "budget": m.budget, "jd": m.jd,
        "created_at": m.created_at.isoformat() if m.created_at else None,
    }


def cand_to_dict(c: Candidate) -> dict:
    return {
        "id": c.id, "cand_id": c.cand_id, "name": c.name,
        "position": c.position, "department": c.department,
        "source": c.source, "experience": c.experience,
        "stage": c.stage, "outcome": c.outcome,
        "resume_status": c.resume_status,
        "interview_round": c.interview_round, "interviewer": c.interviewer,
        "interview_mode": c.interview_mode,
        "interview_date": c.interview_date.isoformat() if c.interview_date else None,
        "offered_ctc": c.offered_ctc, "negotiated_ctc": c.negotiated_ctc,
        "offer_issued_date": str(c.offer_issued_date) if c.offer_issued_date else None,
        "offer_deadline": str(c.offer_deadline) if c.offer_deadline else None,
        "offer_response": c.offer_response,
        "remarks": c.remarks, "mrq_id": c.mrq_id,
        "is_archived": c.is_archived,
        "applied_on": str(c.applied_on) if c.applied_on else None,
    }


def bgv_to_dict(b: BGVRecord, cand_name: str = "", cand_position: str = "") -> dict:
    checks = ["id_proof", "education", "employment", "address", "criminal", "reference", "clearance"]
    verified = sum(1 for f in checks if getattr(b, f) == "verified")
    pct = round(verified / len(checks) * 100)
    return {
        "id": b.id, "candidate_id": b.candidate_id,
        "candidate_name": cand_name, "candidate_position": cand_position,
        "id_proof": b.id_proof, "education": b.education, "employment": b.employment,
        "address": b.address, "criminal": b.criminal, "reference": b.reference,
        "clearance": b.clearance, "overall_pct": pct,
        "created_at": b.created_at.isoformat() if b.created_at else None,
    }


def onboarding_to_dict(o: CandidateOnboarding, cand_name: str = "", cand_position: str = "") -> dict:
    checks = ["offer_letter_signed", "id_document_collected", "system_email_access",
              "employee_id_card", "induction_scheduled", "reporting_manager_assigned",
              "payroll_enrolled", "policies_signed", "training_plan_shared", "first_week_review"]
    completed = sum(1 for f in checks if getattr(o, f))
    pct = round(completed / len(checks) * 100)
    return {
        "id": o.id, "candidate_id": o.candidate_id,
        "candidate_name": cand_name, "candidate_position": cand_position,
        "doj": str(o.doj) if o.doj else None,
        "offer_letter_signed": o.offer_letter_signed,
        "id_document_collected": o.id_document_collected,
        "system_email_access": o.system_email_access,
        "employee_id_card": o.employee_id_card,
        "induction_scheduled": o.induction_scheduled,
        "reporting_manager_assigned": o.reporting_manager_assigned,
        "payroll_enrolled": o.payroll_enrolled,
        "policies_signed": o.policies_signed,
        "training_plan_shared": o.training_plan_shared,
        "first_week_review": o.first_week_review,
        "pct_complete": pct,
        "created_at": o.created_at.isoformat() if o.created_at else None,
    }


@router.get("/requisitions")
async def list_mrq(
    status: Optional[str] = None,
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "read")),
):
    q = (
        select(ManpowerRequisition)
        .where(ManpowerRequisition.company_id == company_id)
        .order_by(ManpowerRequisition.created_at.desc())
    )
    if not include_archived:
        q = q.where(ManpowerRequisition.is_archived == False)
    if status:
        q = q.where(ManpowerRequisition.status == status)
    result = await db.execute(q)
    return [mrq_to_dict(m) for m in result.scalars()]


@router.post("/requisitions")
async def create_mrq(
    data: MRQCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    count = (
        await db.execute(
            select(func.count()).select_from(ManpowerRequisition)
            .where(ManpowerRequisition.company_id == company_id)
        )
    ).scalar() or 0
    req_id = f"MRQ-{count+1:04d}"
    m = ManpowerRequisition(
        company_id=company_id, req_id=req_id, created_by=current_user.id, **data.model_dump()
    )
    db.add(m)
    await db.commit()
    await db.refresh(m)
    return mrq_to_dict(m)


@router.put("/requisitions/{mrq_id}")
async def update_mrq(
    mrq_id: int,
    data: MRQUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    result = await db.execute(
        select(ManpowerRequisition).where(
            ManpowerRequisition.id == mrq_id, ManpowerRequisition.company_id == company_id
        )
    )
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(status_code=404, detail="Requisition not found")
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(m, k, v)
    await db.commit()
    await db.refresh(m)
    return mrq_to_dict(m)


@router.post("/requisitions/{mrq_id}/archive")
async def archive_mrq(
    mrq_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    result = await db.execute(
        select(ManpowerRequisition).where(
            ManpowerRequisition.id == mrq_id, ManpowerRequisition.company_id == company_id
        )
    )
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(status_code=404, detail="Requisition not found")
    m.is_archived = True
    await db.commit()
    return {"ok": True}


@router.post("/requisitions/{mrq_id}/restore")
async def restore_mrq(
    mrq_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    result = await db.execute(
        select(ManpowerRequisition).where(
            ManpowerRequisition.id == mrq_id, ManpowerRequisition.company_id == company_id
        )
    )
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(status_code=404, detail="Requisition not found")
    m.is_archived = False
    await db.commit()
    return {"ok": True}


@router.delete("/requisitions/{mrq_id}")
async def delete_mrq(
    mrq_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    result = await db.execute(
        select(ManpowerRequisition).where(
            ManpowerRequisition.id == mrq_id, ManpowerRequisition.company_id == company_id
        )
    )
    m = result.scalar_one_or_none()
    if not m:
        raise HTTPException(status_code=404, detail="Requisition not found")
    await db.delete(m)
    await db.commit()
    return {"ok": True}


@router.get("/candidates")
async def list_candidates(
    stage: Optional[str] = None,
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "read")),
):
    q = (
        select(Candidate)
        .where(Candidate.company_id == company_id)
        .order_by(Candidate.created_at.desc())
    )
    if not include_archived:
        q = q.where(Candidate.is_archived == False)
    if stage:
        q = q.where(Candidate.stage == stage)
    result = await db.execute(q)
    return [cand_to_dict(c) for c in result.scalars()]


@router.post("/candidates")
async def create_candidate(
    data: CandidateCreate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    current_user: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    # mrq_id, if supplied, must belong to this company — otherwise a
    # candidate could be linked to another tenant's requisition.
    if data.mrq_id is not None:
        mrq = (
            await db.execute(
                select(ManpowerRequisition.id).where(
                    ManpowerRequisition.id == data.mrq_id,
                    ManpowerRequisition.company_id == company_id,
                )
            )
        ).scalar_one_or_none()
        if not mrq:
            raise HTTPException(status_code=404, detail="Requisition not found")

    count = (
        await db.execute(
            select(func.count()).select_from(Candidate).where(Candidate.company_id == company_id)
        )
    ).scalar() or 0
    cand_id = f"CAND-{count+1:04d}"
    c = Candidate(company_id=company_id, cand_id=cand_id, **data.model_dump())
    db.add(c)
    await db.commit()
    await db.refresh(c)
    return cand_to_dict(c)


@router.put("/candidates/{cand_id}")
async def update_candidate(
    cand_id: int,
    data: CandidateUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    result = await db.execute(
        select(Candidate).where(Candidate.id == cand_id, Candidate.company_id == company_id)
    )
    c = result.scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=404, detail="Candidate not found")
    if data.mrq_id is not None:
        mrq = (
            await db.execute(
                select(ManpowerRequisition.id).where(
                    ManpowerRequisition.id == data.mrq_id,
                    ManpowerRequisition.company_id == company_id,
                )
            )
        ).scalar_one_or_none()
        if not mrq:
            raise HTTPException(status_code=404, detail="Requisition not found")
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(c, k, v)
    await db.commit()
    await db.refresh(c)
    return cand_to_dict(c)


@router.post("/candidates/{cand_id}/archive")
async def archive_candidate(
    cand_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    result = await db.execute(
        select(Candidate).where(Candidate.id == cand_id, Candidate.company_id == company_id)
    )
    c = result.scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=404, detail="Candidate not found")
    c.is_archived = True
    await db.commit()
    return {"ok": True}


@router.post("/candidates/{cand_id}/restore")
async def restore_candidate(
    cand_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    result = await db.execute(
        select(Candidate).where(Candidate.id == cand_id, Candidate.company_id == company_id)
    )
    c = result.scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=404, detail="Candidate not found")
    c.is_archived = False
    await db.commit()
    return {"ok": True}


@router.delete("/candidates/{cand_id}")
async def delete_candidate(
    cand_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    result = await db.execute(
        select(Candidate).where(Candidate.id == cand_id, Candidate.company_id == company_id)
    )
    c = result.scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=404, detail="Candidate not found")
    await db.delete(c)
    await db.commit()
    return {"ok": True}


@router.put("/candidates/{cand_id}/stage")
async def update_stage(
    cand_id: int,
    stage: str,
    outcome: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    result = await db.execute(
        select(Candidate).where(Candidate.id == cand_id, Candidate.company_id == company_id)
    )
    c = result.scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=404, detail="Candidate not found")
    c.stage = stage
    if outcome:
        c.outcome = outcome
    await db.commit()
    await db.refresh(c)
    return cand_to_dict(c)


# ── BGV Endpoints ──────────────────────────────────────────────────

@router.get("/bgv")
async def list_bgv(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "read")),
):
    result = await db.execute(
        select(BGVRecord, Candidate.name, Candidate.position)
        .join(Candidate, BGVRecord.candidate_id == Candidate.id)
        .where(BGVRecord.company_id == company_id, Candidate.company_id == company_id)
        .order_by(BGVRecord.created_at.desc())
    )
    return [bgv_to_dict(b, name, pos) for b, name, pos in result.all()]


@router.post("/bgv/{cand_id}")
async def initiate_bgv(
    cand_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    existing = (
        await db.execute(
            select(BGVRecord).where(BGVRecord.candidate_id == cand_id, BGVRecord.company_id == company_id)
        )
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=400, detail="BGV already initiated for this candidate")
    cand = (
        await db.execute(select(Candidate).where(Candidate.id == cand_id, Candidate.company_id == company_id))
    ).scalar_one_or_none()
    if not cand:
        raise HTTPException(status_code=404, detail="Candidate not found")
    b = BGVRecord(company_id=company_id, candidate_id=cand_id)
    db.add(b)
    await db.commit()
    await db.refresh(b)
    return bgv_to_dict(b, cand.name, cand.position)


@router.put("/bgv/{cand_id}")
async def update_bgv(
    cand_id: int,
    data: BGVUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    result = await db.execute(
        select(BGVRecord, Candidate.name, Candidate.position)
        .join(Candidate, BGVRecord.candidate_id == Candidate.id)
        .where(
            BGVRecord.candidate_id == cand_id,
            BGVRecord.company_id == company_id,
            Candidate.company_id == company_id,
        )
    )
    row = result.first()
    if not row:
        raise HTTPException(status_code=404, detail="BGV record not found")
    b, name, pos = row
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(b, k, v)
    await db.commit()
    await db.refresh(b)
    return bgv_to_dict(b, name, pos)


# ── Candidate Onboarding Endpoints ────────────────────────────────

@router.get("/candidate-onboarding")
async def list_candidate_onboarding(
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "read")),
):
    result = await db.execute(
        select(CandidateOnboarding, Candidate.name, Candidate.position)
        .join(Candidate, CandidateOnboarding.candidate_id == Candidate.id)
        .where(CandidateOnboarding.company_id == company_id, Candidate.company_id == company_id)
        .order_by(CandidateOnboarding.created_at.desc())
    )
    return [onboarding_to_dict(o, name, pos) for o, name, pos in result.all()]


@router.post("/candidate-onboarding/{cand_id}")
async def initiate_candidate_onboarding(
    cand_id: int,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    existing = (
        await db.execute(
            select(CandidateOnboarding).where(
                CandidateOnboarding.candidate_id == cand_id,
                CandidateOnboarding.company_id == company_id,
            )
        )
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=400, detail="Onboarding already initiated for this candidate")
    cand = (
        await db.execute(select(Candidate).where(Candidate.id == cand_id, Candidate.company_id == company_id))
    ).scalar_one_or_none()
    if not cand:
        raise HTTPException(status_code=404, detail="Candidate not found")
    o = CandidateOnboarding(company_id=company_id, candidate_id=cand_id)
    db.add(o)
    await db.commit()
    await db.refresh(o)
    return onboarding_to_dict(o, cand.name, cand.position)


@router.put("/candidate-onboarding/{cand_id}")
async def update_candidate_onboarding(
    cand_id: int,
    data: OnboardingUpdate,
    db: AsyncSession = Depends(get_db),
    company_id: int = Depends(get_current_company_id),
    _: User = Depends(require_admin_hr_manager),
    _rights: User = Depends(require_module_access("recruitment", "write")),
):
    result = await db.execute(
        select(CandidateOnboarding, Candidate.name, Candidate.position)
        .join(Candidate, CandidateOnboarding.candidate_id == Candidate.id)
        .where(
            CandidateOnboarding.candidate_id == cand_id,
            CandidateOnboarding.company_id == company_id,
            Candidate.company_id == company_id,
        )
    )
    row = result.first()
    if not row:
        raise HTTPException(status_code=404, detail="Onboarding record not found")
    o, name, pos = row
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(o, k, v)
    await db.commit()
    await db.refresh(o)
    return onboarding_to_dict(o, name, pos)
