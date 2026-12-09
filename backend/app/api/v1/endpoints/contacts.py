"""
Contacts: manage staff/customer/associate/vendor/trainer contact records.
"""
from __future__ import annotations
import io
from typing import Optional, List

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File
from pydantic import BaseModel
from sqlalchemy import select, func, or_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
import openpyxl

from app.core.database import get_db
from app.core.security import require_module_access, get_current_company_id
from app.models import User, ContactCategory, Contact

router = APIRouter()


# ── Schemas ────────────────────────────────────────────────────────

class CategoryCreate(BaseModel):
    name: str


class ContactCreate(BaseModel):
    category_id: Optional[int] = None
    name: str
    reference: Optional[str] = None
    address: Optional[str] = None
    country: Optional[str] = None
    tel_no: Optional[str] = None
    mobile_no: Optional[str] = None
    emails: Optional[List[str]] = None
    website: Optional[str] = None


class ContactUpdate(ContactCreate):
    pass


class ArchiveBody(BaseModel):
    archived: bool


# ── Helpers ────────────────────────────────────────────────────────

def _serialize_category(cat: ContactCategory) -> dict:
    return {"id": cat.id, "name": cat.name, "is_custom": cat.is_custom}


def _serialize_contact(c: Contact) -> dict:
    return {
        "id": c.id,
        "category_id": c.category_id,
        "category_name": c.category.name if c.category else None,
        "name": c.name,
        "reference": c.reference,
        "address": c.address,
        "country": c.country,
        "tel_no": c.tel_no,
        "mobile_no": c.mobile_no,
        "emails": c.emails or [],
        "website": c.website,
        "is_archived": c.is_archived,
        "created_by": c.created_by,
        "created_at": c.created_at.isoformat() if c.created_at else None,
        "updated_at": c.updated_at.isoformat() if c.updated_at else None,
    }


# ── Category endpoints ─────────────────────────────────────────────

@router.get("/categories")
async def list_categories(
    current_user: User = Depends(require_module_access("contacts", "read")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(ContactCategory)
        .where(ContactCategory.company_id == company_id)
        .order_by(ContactCategory.is_custom, ContactCategory.name)
    )
    return [_serialize_category(c) for c in res.scalars().all()]


@router.post("/categories")
async def create_category(
    body: CategoryCreate,
    current_user: User = Depends(require_module_access("contacts", "write")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Category name required")
    existing = await db.execute(select(ContactCategory).where(
        ContactCategory.company_id == company_id,
        func.lower(ContactCategory.name) == name.lower(),
    ))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Category already exists")
    cat = ContactCategory(name=name, is_custom=True, company_id=company_id)
    db.add(cat)
    await db.commit()
    await db.refresh(cat)
    return _serialize_category(cat)


@router.delete("/categories/{cat_id}")
async def delete_category(
    cat_id: int,
    current_user: User = Depends(require_module_access("contacts", "write")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    cat_res = await db.execute(
        select(ContactCategory).where(ContactCategory.id == cat_id, ContactCategory.company_id == company_id)
    )
    cat = cat_res.scalar_one_or_none()
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")
    if not cat.is_custom:
        raise HTTPException(status_code=400, detail="Cannot delete built-in categories")
    count_res = await db.execute(
        select(func.count()).select_from(Contact).where(
            Contact.category_id == cat_id, Contact.company_id == company_id
        )
    )
    if (count_res.scalar() or 0) > 0:
        raise HTTPException(status_code=400, detail="Category is in use by contacts")
    await db.delete(cat)
    await db.commit()
    return {"ok": True}


# ── Contact endpoints ──────────────────────────────────────────────

@router.get("")
async def list_contacts(
    category_id: Optional[int] = Query(None),
    archived: bool = Query(False),
    q: Optional[str] = Query(None),
    current_user: User = Depends(require_module_access("contacts", "read")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(Contact)
        .options(selectinload(Contact.category))
        .where(Contact.company_id == company_id, Contact.is_archived == archived)
    )
    if category_id is not None:
        stmt = stmt.where(Contact.category_id == category_id)
    if q:
        term = f"%{q}%"
        stmt = stmt.where(or_(
            Contact.name.ilike(term),
            Contact.reference.ilike(term),
        ))
    stmt = stmt.order_by(Contact.name)
    res = await db.execute(stmt)
    return [_serialize_contact(c) for c in res.scalars().all()]


@router.post("")
async def create_contact(
    body: ContactCreate,
    current_user: User = Depends(require_module_access("contacts", "write")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    if not body.name.strip():
        raise HTTPException(status_code=400, detail="Name is required")
    if body.category_id is not None:
        cat_check = await db.execute(
            select(ContactCategory.id).where(
                ContactCategory.id == body.category_id, ContactCategory.company_id == company_id
            )
        )
        if not cat_check.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="Invalid category")
    contact = Contact(
        category_id=body.category_id,
        name=body.name.strip(),
        reference=body.reference,
        address=body.address,
        country=body.country,
        tel_no=body.tel_no,
        mobile_no=body.mobile_no,
        emails=body.emails or [],
        website=body.website,
        created_by=current_user.id,
        company_id=company_id,
    )
    db.add(contact)
    await db.commit()
    await db.refresh(contact)
    res = await db.execute(
        select(Contact).options(selectinload(Contact.category)).where(
            Contact.id == contact.id, Contact.company_id == company_id
        )
    )
    return _serialize_contact(res.scalar_one())


@router.put("/{contact_id}")
async def update_contact(
    contact_id: int,
    body: ContactUpdate,
    current_user: User = Depends(require_module_access("contacts", "write")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(Contact).options(selectinload(Contact.category)).where(
            Contact.id == contact_id, Contact.company_id == company_id
        )
    )
    contact = res.scalar_one_or_none()
    if not contact:
        raise HTTPException(status_code=404, detail="Contact not found")
    if not body.name.strip():
        raise HTTPException(status_code=400, detail="Name is required")
    if body.category_id is not None:
        cat_check = await db.execute(
            select(ContactCategory.id).where(
                ContactCategory.id == body.category_id, ContactCategory.company_id == company_id
            )
        )
        if not cat_check.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="Invalid category")
    contact.category_id = body.category_id
    contact.name = body.name.strip()
    contact.reference = body.reference
    contact.address = body.address
    contact.country = body.country
    contact.tel_no = body.tel_no
    contact.mobile_no = body.mobile_no
    contact.emails = body.emails or []
    contact.website = body.website
    await db.commit()
    await db.refresh(contact)
    res2 = await db.execute(
        select(Contact).options(selectinload(Contact.category)).where(
            Contact.id == contact_id, Contact.company_id == company_id
        )
    )
    return _serialize_contact(res2.scalar_one())


@router.patch("/{contact_id}/archive")
async def archive_contact(
    contact_id: int,
    body: ArchiveBody,
    current_user: User = Depends(require_module_access("contacts", "read")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    # Archive and restore both work for any role that can view Contacts;
    # only Delete (below) is admin-only.
    res = await db.execute(
        select(Contact).where(Contact.id == contact_id, Contact.company_id == company_id)
    )
    contact = res.scalar_one_or_none()
    if not contact:
        raise HTTPException(status_code=404, detail="Contact not found")
    contact.is_archived = body.archived
    await db.commit()
    return {"ok": True, "is_archived": contact.is_archived}


@router.delete("/{contact_id}")
async def delete_contact(
    contact_id: int,
    current_user: User = Depends(require_module_access("contacts", "write")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    if current_user.role.lower() != "admin":
        raise HTTPException(status_code=403, detail="Only admins can delete contacts")
    res = await db.execute(
        select(Contact).where(Contact.id == contact_id, Contact.company_id == company_id)
    )
    contact = res.scalar_one_or_none()
    if not contact:
        raise HTTPException(status_code=404, detail="Contact not found")
    await db.delete(contact)
    await db.commit()
    return {"ok": True}


# ── Excel import ───────────────────────────────────────────────────

@router.post("/import")
async def import_contacts(
    file: UploadFile = File(...),
    current_user: User = Depends(require_module_access("contacts", "write")),
    company_id: int = Depends(get_current_company_id),
    db: AsyncSession = Depends(get_db),
):
    if not file.filename or not file.filename.lower().endswith((".xlsx", ".xls")):
        raise HTTPException(status_code=400, detail="Only .xlsx or .xls files are accepted")

    contents = await file.read()
    try:
        wb = openpyxl.load_workbook(io.BytesIO(contents), read_only=True, data_only=True)
        ws = wb.active
    except Exception:
        raise HTTPException(status_code=400, detail="Could not parse Excel file")

    # Fetch all categories for matching (this tenant only)
    cats_res = await db.execute(select(ContactCategory).where(ContactCategory.company_id == company_id))
    cats_by_name = {c.name.lower(): c for c in cats_res.scalars().all()}

    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        return {"imported": 0, "skipped": 0, "errors": []}

    # Map column headers (case-insensitive)
    raw_headers = [str(h).strip().lower() if h else "" for h in rows[0]]
    col_map = {h: i for i, h in enumerate(raw_headers)}

    def get_val(row, key):
        idx = col_map.get(key)
        if idx is None:
            return None
        v = row[idx]
        return str(v).strip() if v is not None else None

    imported = 0
    skipped = 0
    errors: list[str] = []

    for row_num, row in enumerate(rows[1:], start=2):
        name = get_val(row, "name")
        if not name:
            skipped += 1
            continue
        try:
            category_name = get_val(row, "category")
            cat_id = None
            if category_name:
                cat = cats_by_name.get(category_name.lower())
                if cat:
                    cat_id = cat.id

            raw_emails = get_val(row, "email") or ""
            email_list = [e.strip() for e in raw_emails.split(",") if e.strip()]

            contact = Contact(
                category_id=cat_id,
                name=name,
                reference=get_val(row, "reference"),
                address=get_val(row, "address"),
                country=get_val(row, "country"),
                tel_no=get_val(row, "tel_no"),
                mobile_no=get_val(row, "mobile_no"),
                emails=email_list,
                website=get_val(row, "website"),
                created_by=current_user.id,
                company_id=company_id,
            )
            db.add(contact)
            imported += 1
        except Exception as e:
            errors.append(f"Row {row_num}: {e}")
            skipped += 1

    await db.commit()
    return {"imported": imported, "skipped": skipped, "errors": errors}
