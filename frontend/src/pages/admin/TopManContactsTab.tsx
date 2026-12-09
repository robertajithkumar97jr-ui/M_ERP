import { useState, useEffect, useRef } from 'react'
import { BookUser, Plus, Pencil, Search, Upload, X, Archive, ArchiveRestore, Trash2, Globe, Phone, Mail, FileSpreadsheet, MapPin } from 'lucide-react'
import toast from 'react-hot-toast'
import { topmanContactsApi } from '../../api'

// Admin-only Contacts tab inside Top-Man. Same format as the Marketing
// "Contacts" module (frontend/src/pages/contacts/ContactsPage.tsx), plus a
// Remarks field and multi-value addresses / mobile numbers / websites.
// Every request this component makes is rejected server-side for anyone
// whose role isn't "admin" (see /topman/contacts* in topman.py) — the tab
// itself is also hidden from non-admins in TopManPage.tsx.

interface Category { id: number; name: string; is_custom: boolean }
interface Contact {
  id: number
  category_id: number | null
  category_name: string | null
  name: string
  designation: string | null
  company_name: string | null
  reference: string | null
  addresses: string[]
  country: string | null
  tel_no: string | null
  mobile_numbers: string[]
  emails: string[]
  websites: string[]
  remarks: string | null
  is_archived: boolean
  created_at: string
}

const SAMPLE_CSV =
  'data:text/csv;charset=utf-8,name,category,designation,company_name,reference,address,country,tel_no,mobile_no,email,website,remarks\n' +
  'Jane Doe,Board Member,Chairperson,Doe Enterprises Pvt Ltd,Board Member,"123 Main St, City",India,+91-44-12345678,"+91-9876543210, +91-9876543211",jane@example.com,https://example.com,Prefers email contact'

const CATEGORY_COLORS: Record<string, string> = {
  'Board Member':      'bg-blue-100 text-blue-700',
  'Government':        'bg-purple-100 text-purple-700',
  'Banker':            'bg-green-100 text-green-700',
  'Auditor / Legal':   'bg-yellow-100 text-yellow-700',
  'Investor':          'bg-red-100 text-red-700',
}
function catColor(name: string | null) {
  return name ? (CATEGORY_COLORS[name] || 'bg-gray-100 text-gray-600') : 'bg-gray-100 text-gray-500'
}

// ── List-field helpers (addresses / mobile numbers / emails / websites) ──

type ListField = 'addresses' | 'mobile_numbers' | 'emails' | 'websites'

interface FormState {
  category_id: string
  name: string
  designation: string
  company_name: string
  reference: string
  addresses: string[]
  country: string
  tel_no: string
  mobile_numbers: string[]
  emails: string[]
  websites: string[]
  remarks: string
}

const emptyForm = (): FormState => ({
  category_id: '',
  name: '',
  designation: '',
  company_name: '',
  reference: '',
  addresses: [''],
  country: '',
  tel_no: '',
  mobile_numbers: [''],
  emails: [''],
  websites: [''],
  remarks: '',
})

function ListFieldEditor({
  label, field, values, onChange, placeholder, type = 'text',
}: {
  label: string
  field: ListField
  values: string[]
  onChange: (field: ListField, values: string[]) => void
  placeholder: string
  type?: string
}) {
  const set = (i: number, v: string) => {
    const next = [...values]; next[i] = v; onChange(field, next)
  }
  const add = () => onChange(field, [...values, ''])
  const remove = (i: number) => onChange(field, values.filter((_, idx) => idx !== i))

  return (
    <div>
      <label className="block text-xs font-semibold text-gray-500 mb-1">{label}</label>
      <div className="space-y-2">
        {values.map((v, i) => (
          <div key={i} className="flex gap-2">
            <input
              type={type}
              value={v}
              onChange={e => set(i, e.target.value)}
              placeholder={placeholder}
              className="flex-1 border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {values.length > 1 && (
              <button type="button" onClick={() => remove(i)} className="text-red-400 hover:text-red-600"><X size={16} /></button>
            )}
          </div>
        ))}
        <button type="button" onClick={add} className="text-xs text-blue-600 hover:text-blue-800 font-medium">+ Add {label.replace(/s$/, '')}</button>
      </div>
    </div>
  )
}

// ── Contact Form ───────────────────────────────────────────────────

interface ContactModalProps {
  contact: Contact | null
  categories: Category[]
  onClose: () => void
  onSaved: () => void
}

function ContactModal({ contact, categories, onClose, onSaved }: ContactModalProps) {
  const [form, setForm] = useState<FormState>(
    contact
      ? {
          category_id: contact.category_id?.toString() ?? '',
          name: contact.name,
          designation: contact.designation ?? '',
          company_name: contact.company_name ?? '',
          reference: contact.reference ?? '',
          addresses: contact.addresses.length ? contact.addresses : [''],
          country: contact.country ?? '',
          tel_no: contact.tel_no ?? '',
          mobile_numbers: contact.mobile_numbers.length ? contact.mobile_numbers : [''],
          emails: contact.emails.length ? contact.emails : [''],
          websites: contact.websites.length ? contact.websites : [''],
          remarks: contact.remarks ?? '',
        }
      : emptyForm()
  )
  const [saving, setSaving] = useState(false)
  const [newCatMode, setNewCatMode] = useState(false)
  const [newCatName, setNewCatName] = useState('')
  const [allCats, setAllCats] = useState<Category[]>(categories)

  const set = (k: keyof FormState, v: string) => setForm(f => ({ ...f, [k]: v }))
  const setList = (field: ListField, values: string[]) => setForm(f => ({ ...f, [field]: values }))

  const handleCategoryChange = async (val: string) => {
    if (val === '__add__') {
      setNewCatMode(true)
      return
    }
    set('category_id', val)
  }

  const handleAddCategory = async () => {
    const name = newCatName.trim()
    if (!name) return
    try {
      const res = await topmanContactsApi.addCategory(name)
      const cat: Category = res.data
      setAllCats(prev => [...prev, cat])
      set('category_id', cat.id.toString())
      setNewCatMode(false)
      setNewCatName('')
      toast.success(`Category "${name}" added`)
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } }
      toast.error(err?.response?.data?.detail || 'Failed to add category')
    }
  }

  const handleSave = async () => {
    if (!form.name.trim()) { toast.error('Name is required'); return }
    setSaving(true)
    try {
      const payload = {
        category_id: form.category_id ? parseInt(form.category_id) : null,
        name: form.name.trim(),
        designation: form.designation || null,
        company_name: form.company_name || null,
        reference: form.reference || null,
        addresses: form.addresses.map(a => a.trim()).filter(Boolean),
        country: form.country || null,
        tel_no: form.tel_no || null,
        mobile_numbers: form.mobile_numbers.map(m => m.trim()).filter(Boolean),
        emails: form.emails.map(e => e.trim()).filter(Boolean),
        websites: form.websites.map(w => w.trim()).filter(Boolean),
        remarks: form.remarks || null,
      }
      if (contact) {
        await topmanContactsApi.update(contact.id, payload)
        toast.success('Contact updated')
      } else {
        await topmanContactsApi.create(payload)
        toast.success('Contact added')
      }
      onSaved()
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } }
      toast.error(err?.response?.data?.detail || 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 flex-shrink-0">
          <h2 className="text-lg font-bold text-gray-800">{contact ? 'Edit Contact' : 'Add Contact'}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={20} /></button>
        </div>

        <div className="overflow-y-auto flex-1 px-6 py-4 space-y-4">
          {/* Category */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Category</label>
            {newCatMode ? (
              <div className="flex gap-2">
                <input
                  autoFocus
                  value={newCatName}
                  onChange={e => setNewCatName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleAddCategory(); if (e.key === 'Escape') { setNewCatMode(false); setNewCatName('') } }}
                  placeholder="New category name…"
                  className="flex-1 border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button onClick={handleAddCategory} className="px-3 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700">Add</button>
                <button onClick={() => { setNewCatMode(false); setNewCatName('') }} className="px-3 py-2 text-sm text-gray-500 hover:text-gray-700">Cancel</button>
              </div>
            ) : (
              <select
                value={form.category_id}
                onChange={e => handleCategoryChange(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">— None —</option>
                {allCats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                <option value="__add__">+ Add category…</option>
              </select>
            )}
          </div>

          {/* Name */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Name <span className="text-red-500">*</span></label>
            <input value={form.name} onChange={e => set('name', e.target.value)} placeholder="Full name or organisation name"
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>

          {/* Designation / Company Name */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">Designation</label>
              <input value={form.designation} onChange={e => set('designation', e.target.value)} placeholder="e.g. Chairperson"
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">Company Name</label>
              <input value={form.company_name} onChange={e => set('company_name', e.target.value)} placeholder="e.g. Doe Enterprises Pvt Ltd"
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          </div>

          {/* Reference */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Reference</label>
            <input value={form.reference} onChange={e => set('reference', e.target.value)} placeholder="e.g. ID or source"
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>

          {/* Addresses (multiple) */}
          <ListFieldEditor label="Addresses" field="addresses" values={form.addresses} onChange={setList} placeholder="Street address" />

          {/* Country */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Country</label>
            <input value={form.country} onChange={e => set('country', e.target.value)} placeholder="Country"
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>

          {/* Tel */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Tel No</label>
            <input value={form.tel_no} onChange={e => set('tel_no', e.target.value)} placeholder="+91-44-…"
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>

          {/* Mobile Numbers (multiple) */}
          <ListFieldEditor label="Mobile Numbers" field="mobile_numbers" values={form.mobile_numbers} onChange={setList} placeholder="+91-98…" />

          {/* Emails (multiple) */}
          <ListFieldEditor label="Email IDs" field="emails" values={form.emails} onChange={setList} placeholder="email@example.com" type="email" />

          {/* Websites (multiple) */}
          <ListFieldEditor label="Websites" field="websites" values={form.websites} onChange={setList} placeholder="https://…" />

          {/* Remarks */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Remarks</label>
            <textarea value={form.remarks} onChange={e => set('remarks', e.target.value)} rows={3} placeholder="Any additional notes…"
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none" />
          </div>
        </div>

        <div className="px-6 py-4 border-t border-gray-200 flex justify-end gap-2 flex-shrink-0">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-5 py-2 text-sm text-white rounded-lg font-semibold disabled:opacity-50"
            style={{ background: 'var(--brand-orange)' }}
          >
            {saving ? 'Saving…' : contact ? 'Save Changes' : 'Add Contact'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Import Modal ───────────────────────────────────────────────────

interface ImportModalProps {
  onClose: () => void
  onDone: () => void
}

function ImportModal({ onClose, onDone }: ImportModalProps) {
  const [file, setFile] = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<{ imported: number; skipped: number; errors: string[] } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const handleImport = async () => {
    if (!file) { toast.error('Select a file first'); return }
    setLoading(true)
    try {
      const res = await topmanContactsApi.importExcel(file)
      setResult(res.data)
      onDone()
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } }
      toast.error(err?.response?.data?.detail || 'Import failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
            <FileSpreadsheet size={20} className="text-green-600" /> Import from Excel
          </h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={20} /></button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <div>
            <a href={SAMPLE_CSV} download="topman-contacts-template.csv"
              className="text-sm text-blue-600 hover:underline font-medium">
              ↓ Download sample template
            </a>
            <p className="text-xs text-gray-400 mt-1">
              Expected columns: name, category, designation, company_name, reference, address, country, tel_no, mobile_no, email, website, remarks
              — for address / mobile_no / email / website, separate multiple values with commas.
            </p>
          </div>

          <div
            onClick={() => fileRef.current?.click()}
            className="border-2 border-dashed border-gray-300 rounded-xl p-6 text-center cursor-pointer hover:border-blue-400 transition-colors"
          >
            <Upload size={28} className="mx-auto text-gray-400 mb-2" />
            {file ? (
              <p className="text-sm font-medium text-gray-700">{file.name}</p>
            ) : (
              <p className="text-sm text-gray-500">Click to select .xlsx / .xls file</p>
            )}
            <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden"
              onChange={e => setFile(e.target.files?.[0] ?? null)} />
          </div>

          {result && (
            <div className="bg-green-50 border border-green-200 rounded-xl p-4 text-sm">
              <p className="font-semibold text-green-800">Import complete</p>
              <p className="text-green-700">{result.imported} imported · {result.skipped} skipped</p>
              {result.errors.length > 0 && (
                <ul className="mt-2 text-red-600 text-xs space-y-0.5">
                  {result.errors.slice(0, 5).map((e, i) => <li key={i}>{e}</li>)}
                  {result.errors.length > 5 && <li>…and {result.errors.length - 5} more</li>}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-gray-200 flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">
            {result ? 'Close' : 'Cancel'}
          </button>
          {!result && (
            <button
              onClick={handleImport}
              disabled={!file || loading}
              className="px-5 py-2 text-sm text-white rounded-lg font-semibold disabled:opacity-50"
              style={{ background: 'var(--brand-orange)' }}
            >
              {loading ? 'Importing…' : 'Import'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Contact View (read-only) ────────────────────────────────────────

interface ContactViewModalProps {
  contact: Contact
  onClose: () => void
  onEdit: (c: Contact) => void
  onArchive: (c: Contact) => void
  onDelete: (c: Contact) => void
}

function ContactViewModal({ contact, onClose, onEdit, onArchive, onDelete }: ContactViewModalProps) {
  const websiteHref = (w: string) => (/^https?:\/\//i.test(w) ? w : `https://${w}`)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 flex-shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-white flex-shrink-0"
              style={{ background: 'var(--brand-orange)' }}
            >
              {contact.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-gray-800 truncate">{contact.name}</h2>
              {(contact.designation || contact.company_name) && (
                <div className="text-xs text-gray-500 truncate">
                  {[contact.designation, contact.company_name].filter(Boolean).join(' · ')}
                </div>
              )}
              {contact.category_name && (
                <span className={`inline-block mt-1 text-xs font-medium px-2 py-0.5 rounded-full ${catColor(contact.category_name)}`}>
                  {contact.category_name}
                </span>
              )}
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 flex-shrink-0"><X size={20} /></button>
        </div>

        <div className="overflow-y-auto flex-1 px-6 py-4 space-y-3 text-sm">
          {contact.is_archived && (
            <span className="inline-block text-xs bg-gray-200 text-gray-500 px-2 py-0.5 rounded-full font-medium">Archived</span>
          )}
          {contact.reference && (
            <div>
              <div className="text-xs font-semibold text-gray-500 mb-0.5">Reference</div>
              <div className="text-gray-700">{contact.reference}</div>
            </div>
          )}
          {contact.addresses.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-gray-500 mb-0.5">Address{contact.addresses.length > 1 ? 'es' : ''}</div>
              <div className="space-y-1">
                {contact.addresses.map((a, i) => (
                  <div key={i} className="text-gray-700 flex items-start gap-1.5 whitespace-pre-line"><MapPin size={13} className="mt-0.5 flex-shrink-0" />{a}</div>
                ))}
              </div>
            </div>
          )}
          {contact.country && (
            <div>
              <div className="text-xs font-semibold text-gray-500 mb-0.5">Country</div>
              <div className="text-gray-700">{contact.country}</div>
            </div>
          )}
          {contact.tel_no && (
            <div>
              <div className="text-xs font-semibold text-gray-500 mb-0.5">Telephone</div>
              <div className="text-gray-700 flex items-center gap-1.5"><Phone size={13} />{contact.tel_no}</div>
            </div>
          )}
          {contact.mobile_numbers.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-gray-500 mb-0.5">Mobile{contact.mobile_numbers.length > 1 ? ' Numbers' : ''}</div>
              <div className="space-y-0.5">
                {contact.mobile_numbers.map((m, i) => (
                  <div key={i} className="text-gray-700 flex items-center gap-1.5"><Phone size={13} />{m}</div>
                ))}
              </div>
            </div>
          )}
          {contact.emails.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-gray-500 mb-0.5">Email{contact.emails.length > 1 ? 's' : ''}</div>
              <div className="space-y-0.5">
                {contact.emails.map((e, i) => (
                  <div key={i} className="text-gray-700 flex items-center gap-1.5"><Mail size={13} />{e}</div>
                ))}
              </div>
            </div>
          )}
          {contact.websites.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-gray-500 mb-0.5">Website{contact.websites.length > 1 ? 's' : ''}</div>
              <div className="space-y-0.5">
                {contact.websites.map((w, i) => (
                  <a key={i} href={websiteHref(w)} target="_blank" rel="noreferrer"
                    className="text-blue-600 hover:underline flex items-center gap-1.5">
                    <Globe size={13} />{w}
                  </a>
                ))}
              </div>
            </div>
          )}
          {contact.remarks && (
            <div>
              <div className="text-xs font-semibold text-gray-500 mb-0.5">Remarks</div>
              <div className="text-gray-700 whitespace-pre-line">{contact.remarks}</div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-gray-200 flex justify-between items-center flex-shrink-0">
          <div className="flex gap-2">
            {!contact.is_archived && (
              <button
                onClick={() => onEdit(contact)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 text-gray-600"
              >
                <Pencil size={14} /> Edit
              </button>
            )}
            {!contact.is_archived && (
              <button
                onClick={() => onArchive(contact)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 text-gray-600"
              >
                <Archive size={14} /> Archive
              </button>
            )}
            {contact.is_archived && (
              <button
                onClick={() => onArchive(contact)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 text-gray-600"
              >
                <ArchiveRestore size={14} /> Restore
              </button>
            )}
            {contact.is_archived && (
              <button
                onClick={() => onDelete(contact)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-red-300 rounded-lg hover:bg-red-50 text-red-600"
              >
                <Trash2 size={14} /> Delete
              </button>
            )}
          </div>
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Close</button>
        </div>
      </div>
    </div>
  )
}

// ── Main Tab ───────────────────────────────────────────────────────

export default function TopManContactsTab() {
  const [contacts, setContacts] = useState<Contact[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filterCat, setFilterCat] = useState<string>('')
  const [showArchived, setShowArchived] = useState(false)
  const [modalContact, setModalContact] = useState<Contact | null>(null)
  const [showModal, setShowModal] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [viewContact, setViewContact] = useState<Contact | null>(null)

  const fetchCategories = async () => {
    try {
      const res = await topmanContactsApi.categories()
      setCategories(res.data)
    } catch { /* silent */ }
  }

  const fetchContacts = async () => {
    setLoading(true)
    try {
      const params: Record<string, unknown> = { archived: showArchived }
      if (filterCat) params.category_id = parseInt(filterCat)
      if (search.trim()) params.q = search.trim()
      const res = await topmanContactsApi.list(params as { category_id?: number; archived?: boolean; q?: string })
      setContacts(res.data)
    } catch {
      toast.error('Failed to load contacts')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { fetchCategories() }, [])
  useEffect(() => { fetchContacts() }, [showArchived, filterCat])

  const handleSearch = (e: React.FormEvent) => { e.preventDefault(); fetchContacts() }

  const openAdd = () => { setModalContact(null); setShowModal(true) }
  const openEdit = (c: Contact) => { setModalContact(c); setShowModal(true) }
  const closeModal = () => setShowModal(false)
  const onSaved = () => { closeModal(); fetchContacts() }

  const handleArchive = async (c: Contact) => {
    try {
      await topmanContactsApi.archive(c.id, !c.is_archived)
      toast.success(c.is_archived ? 'Contact restored' : 'Contact archived')
      fetchContacts()
      setViewContact(v => (v && v.id === c.id ? null : v))
    } catch {
      toast.error('Action failed')
    }
  }

  const handleDelete = async (c: Contact) => {
    if (!confirm(`Delete "${c.name}"? This cannot be undone.`)) return
    try {
      await topmanContactsApi.remove(c.id)
      toast.success('Contact deleted')
      fetchContacts()
      setViewContact(v => (v && v.id === c.id ? null : v))
    } catch {
      toast.error('Delete failed')
    }
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <BookUser size={22} className="text-blue-600" />
          <h2 className="text-xl font-bold text-gray-800">Contacts</h2>
          <span className="ml-1 bg-gray-100 text-gray-500 text-xs font-semibold px-2 py-0.5 rounded-full">
            {contacts.length}
          </span>
          <span className="ml-2 text-xs text-gray-400">Admin only</span>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setShowImport(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 text-gray-600"
          >
            <Upload size={14} /> Import Excel
          </button>
          <button
            onClick={openAdd}
            className="flex items-center gap-1.5 px-4 py-1.5 text-sm text-white rounded-lg font-semibold"
            style={{ background: 'var(--brand-orange)' }}
          >
            <Plus size={14} /> Add Contact
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2 items-center">
        <form onSubmit={handleSearch} className="flex gap-1.5">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search name, designation, company…"
              className="pl-8 pr-3 py-1.5 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 w-52"
            />
          </div>
          <button type="submit" className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700">Search</button>
          {search && <button type="button" onClick={() => { setSearch(''); setTimeout(fetchContacts, 50) }} className="px-2 py-1.5 text-sm text-gray-400 hover:text-gray-600"><X size={14} /></button>}
        </form>

        <select
          value={filterCat}
          onChange={e => setFilterCat(e.target.value)}
          className="border rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="">All Categories</option>
          {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>

        <label className="flex items-center gap-1.5 text-sm text-gray-600 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={e => setShowArchived(e.target.checked)}
            className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          />
          Show Archived
        </label>
      </div>

      {/* Cards */}
      {loading ? (
        <div className="text-center py-16 text-gray-400 text-sm">Loading…</div>
      ) : contacts.length === 0 ? (
        <div className="text-center py-16 text-gray-400 text-sm">
          No contacts found.{' '}
          <button onClick={openAdd} className="text-blue-600 hover:underline">Add one?</button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {contacts.map(c => (
            <div
              key={c.id}
              onClick={() => setViewContact(c)}
              className={`bg-white rounded-xl border border-gray-200 p-4 cursor-pointer hover:shadow-md transition-shadow relative ${c.is_archived ? 'opacity-60' : ''}`}
            >
              {c.is_archived && (
                <span className="absolute top-3 right-3 text-xs bg-gray-200 text-gray-500 px-2 py-0.5 rounded-full font-medium">Archived</span>
              )}
              <div className="flex items-start gap-3 mb-3">
                <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-white flex-shrink-0"
                  style={{ background: 'var(--brand-orange)' }}>
                  {c.name.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-gray-800 text-sm truncate">{c.name}</div>
                  {(c.designation || c.company_name) ? (
                    <div className="text-xs text-gray-400 truncate">
                      {[c.designation, c.company_name].filter(Boolean).join(' · ')}
                    </div>
                  ) : c.reference && (
                    <div className="text-xs text-gray-400 truncate">{c.reference}</div>
                  )}
                  {c.category_name && (
                    <span className={`inline-block mt-1 text-xs font-medium px-2 py-0.5 rounded-full ${catColor(c.category_name)}`}>
                      {c.category_name}
                    </span>
                  )}
                </div>
              </div>

              <div className="space-y-1 text-xs text-gray-500">
                {c.mobile_numbers[0] && (
                  <div className="flex items-center gap-1.5 truncate">
                    <Phone size={11} className="flex-shrink-0" />
                    <span className="truncate">{c.mobile_numbers[0]}</span>
                    {c.mobile_numbers.length > 1 && <span className="text-gray-400 ml-auto flex-shrink-0">+{c.mobile_numbers.length - 1}</span>}
                  </div>
                )}
                {c.emails[0] && (
                  <div className="flex items-center gap-1.5 truncate">
                    <Mail size={11} className="flex-shrink-0" />
                    <span className="truncate">{c.emails[0]}</span>
                    {c.emails.length > 1 && <span className="text-gray-400 ml-auto flex-shrink-0">+{c.emails.length - 1}</span>}
                  </div>
                )}
                {c.websites[0] && (
                  <div className="flex items-center gap-1.5 truncate">
                    <Globe size={11} className="flex-shrink-0" />
                    <span className="truncate">{c.websites[0].replace(/^https?:\/\//, '')}</span>
                    {c.websites.length > 1 && <span className="text-gray-400 ml-auto flex-shrink-0">+{c.websites.length - 1}</span>}
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="mt-3 pt-3 border-t border-gray-100 flex gap-2" onClick={e => e.stopPropagation()}>
                {!c.is_archived && (
                  <button
                    onClick={() => openEdit(c)}
                    title="Edit"
                    className="p-1.5 text-gray-400 hover:text-blue-600 rounded"
                  >
                    <Pencil size={13} />
                  </button>
                )}
                {!c.is_archived && (
                  <button
                    onClick={() => handleArchive(c)}
                    title="Archive"
                    className="p-1.5 text-gray-400 hover:text-yellow-600 rounded"
                  >
                    <Archive size={13} />
                  </button>
                )}
                {c.is_archived && (
                  <button
                    onClick={() => handleArchive(c)}
                    title="Restore"
                    className="p-1.5 text-gray-400 hover:text-yellow-600 rounded"
                  >
                    <ArchiveRestore size={13} />
                  </button>
                )}
                {c.is_archived && (
                  <button
                    onClick={() => handleDelete(c)}
                    title="Delete"
                    className="p-1.5 text-gray-400 hover:text-red-600 rounded ml-auto"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {showModal && (
        <ContactModal
          contact={modalContact}
          categories={categories}
          onClose={closeModal}
          onSaved={onSaved}
        />
      )}

      {showImport && (
        <ImportModal
          onClose={() => setShowImport(false)}
          onDone={() => { fetchContacts() }}
        />
      )}

      {viewContact && (
        <ContactViewModal
          contact={viewContact}
          onClose={() => setViewContact(null)}
          onEdit={c => { setViewContact(null); openEdit(c) }}
          onArchive={handleArchive}
          onDelete={handleDelete}
        />
      )}
    </div>
  )
}
