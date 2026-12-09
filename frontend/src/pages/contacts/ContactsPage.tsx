import { useState, useEffect, useRef } from 'react'
import { BookUser, Plus, Search, Upload, X, Archive, ArchiveRestore, Trash2, Globe, Phone, Mail, FileSpreadsheet } from 'lucide-react'
import toast from 'react-hot-toast'
import { contactsApi } from '../../api'
import { useAuthStore } from '../../store/authStore'

interface Category { id: number; name: string; is_custom: boolean }
interface Contact {
  id: number
  category_id: number | null
  category_name: string | null
  name: string
  reference: string | null
  address: string | null
  country: string | null
  tel_no: string | null
  mobile_no: string | null
  emails: string[]
  website: string | null
  is_archived: boolean
  created_at: string
}

const SAMPLE_CSV =
  'data:text/csv;charset=utf-8,name,category,reference,address,country,tel_no,mobile_no,email,website\n' +
  'John Doe,Customer,REF001,123 Main St,India,+91-44-12345678,+91-9876543210,john@example.com,https://example.com'

const CATEGORY_COLORS: Record<string, string> = {
  Staff:     'bg-blue-100 text-blue-700',
  Student:   'bg-purple-100 text-purple-700',
  Customer:  'bg-green-100 text-green-700',
  Associate: 'bg-yellow-100 text-yellow-700',
  Vendor:    'bg-red-100 text-red-700',
  Trainer:   'bg-orange-100 text-orange-700',
}
function catColor(name: string | null) {
  return name ? (CATEGORY_COLORS[name] || 'bg-gray-100 text-gray-600') : 'bg-gray-100 text-gray-500'
}

// ── Contact Form ───────────────────────────────────────────────────

interface FormState {
  category_id: string
  name: string
  reference: string
  address: string
  country: string
  tel_no: string
  mobile_no: string
  emails: string[]
  website: string
}

const emptyForm = (): FormState => ({
  category_id: '',
  name: '',
  reference: '',
  address: '',
  country: '',
  tel_no: '',
  mobile_no: '',
  emails: [''],
  website: '',
})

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
          reference: contact.reference ?? '',
          address: contact.address ?? '',
          country: contact.country ?? '',
          tel_no: contact.tel_no ?? '',
          mobile_no: contact.mobile_no ?? '',
          emails: contact.emails.length ? contact.emails : [''],
          website: contact.website ?? '',
        }
      : emptyForm()
  )
  const [saving, setSaving] = useState(false)
  const [newCatMode, setNewCatMode] = useState(false)
  const [newCatName, setNewCatName] = useState('')
  const [allCats, setAllCats] = useState<Category[]>(categories)

  const set = (k: keyof FormState, v: string) => setForm(f => ({ ...f, [k]: v }))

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
      const res = await contactsApi.addCategory(name)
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

  const addEmail = () => setForm(f => ({ ...f, emails: [...f.emails, ''] }))
  const removeEmail = (i: number) => setForm(f => ({ ...f, emails: f.emails.filter((_, idx) => idx !== i) }))
  const setEmail = (i: number, v: string) =>
    setForm(f => { const emails = [...f.emails]; emails[i] = v; return { ...f, emails } })

  const handleSave = async () => {
    if (!form.name.trim()) { toast.error('Name is required'); return }
    setSaving(true)
    try {
      const payload = {
        category_id: form.category_id ? parseInt(form.category_id) : null,
        name: form.name.trim(),
        reference: form.reference || null,
        address: form.address || null,
        country: form.country || null,
        tel_no: form.tel_no || null,
        mobile_no: form.mobile_no || null,
        emails: form.emails.filter(e => e.trim()),
        website: form.website || null,
      }
      if (contact) {
        await contactsApi.update(contact.id, payload)
        toast.success('Contact updated')
      } else {
        await contactsApi.create(payload)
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
            <input value={form.name} onChange={e => set('name', e.target.value)} placeholder="Full name or company name"
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>

          {/* Reference */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Reference</label>
            <input value={form.reference} onChange={e => set('reference', e.target.value)} placeholder="e.g. Company, ID, or source"
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>

          {/* Address */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Address</label>
            <textarea value={form.address} onChange={e => set('address', e.target.value)} rows={2} placeholder="Street address"
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none" />
          </div>

          {/* Country */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Country</label>
            <input value={form.country} onChange={e => set('country', e.target.value)} placeholder="Country"
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>

          {/* Tel / Mobile */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">Tel No</label>
              <input value={form.tel_no} onChange={e => set('tel_no', e.target.value)} placeholder="+91-44-…"
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">Mobile No</label>
              <input value={form.mobile_no} onChange={e => set('mobile_no', e.target.value)} placeholder="+91-98…"
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          </div>

          {/* Emails */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Email IDs</label>
            <div className="space-y-2">
              {form.emails.map((email, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    type="email"
                    value={email}
                    onChange={e => setEmail(i, e.target.value)}
                    placeholder="email@example.com"
                    className="flex-1 border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  {form.emails.length > 1 && (
                    <button onClick={() => removeEmail(i)} className="text-red-400 hover:text-red-600"><X size={16} /></button>
                  )}
                </div>
              ))}
              <button onClick={addEmail} className="text-xs text-blue-600 hover:text-blue-800 font-medium">+ Add Email</button>
            </div>
          </div>

          {/* Website */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Website</label>
            <input value={form.website} onChange={e => set('website', e.target.value)} placeholder="https://…"
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
        </div>

        <div className="px-6 py-4 border-t border-gray-200 flex justify-end gap-2 flex-shrink-0">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-5 py-2 text-sm text-white rounded-lg font-semibold disabled:opacity-50"
            style={{ background: 'var(--brand-accent)' }}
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
      const res = await contactsApi.importExcel(file)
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
            <a href={SAMPLE_CSV} download="contacts-template.csv"
              className="text-sm text-blue-600 hover:underline font-medium">
              ↓ Download sample template
            </a>
            <p className="text-xs text-gray-400 mt-1">
              Expected columns: name, category, reference, address, country, tel_no, mobile_no, email, website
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
              style={{ background: 'var(--brand-accent)' }}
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
  isAdmin: boolean
  onClose: () => void
  onArchive: (c: Contact) => void
  onDelete: (c: Contact) => void
}

function ContactViewModal({ contact, isAdmin, onClose, onArchive, onDelete }: ContactViewModalProps) {
  const websiteHref = contact.website
    ? (/^https?:\/\//i.test(contact.website) ? contact.website : `https://${contact.website}`)
    : null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 flex-shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-white flex-shrink-0"
              style={{ background: 'var(--brand-accent)' }}
            >
              {contact.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-gray-800 truncate">{contact.name}</h2>
              {contact.category_name && (
                <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded-full ${catColor(contact.category_name)}`}>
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
          {contact.address && (
            <div>
              <div className="text-xs font-semibold text-gray-500 mb-0.5">Address</div>
              <div className="text-gray-700 whitespace-pre-line">{contact.address}</div>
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
          {contact.mobile_no && (
            <div>
              <div className="text-xs font-semibold text-gray-500 mb-0.5">Mobile</div>
              <div className="text-gray-700 flex items-center gap-1.5"><Phone size={13} />{contact.mobile_no}</div>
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
          {websiteHref && (
            <div>
              <div className="text-xs font-semibold text-gray-500 mb-0.5">Website</div>
              <a
                href={websiteHref}
                target="_blank"
                rel="noreferrer"
                className="text-blue-600 hover:underline flex items-center gap-1.5"
              >
                <Globe size={13} />{contact.website}
              </a>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-gray-200 flex justify-between items-center flex-shrink-0">
          <div className="flex gap-2">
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
            {contact.is_archived && isAdmin && (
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

// ── Main Page ──────────────────────────────────────────────────────

export default function ContactsPage() {
  const isAdmin = (useAuthStore(s => s.user?.role) || '').toLowerCase() === 'admin'
  const [contacts, setContacts] = useState<Contact[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filterCat, setFilterCat] = useState<string>('')
  const [showArchived, setShowArchived] = useState(false)
  const [modalContact, setModalContact] = useState<Contact | null | 'new'>('no' as unknown as null)
  const [showModal, setShowModal] = useState(false)
  const [showImport, setShowImport] = useState(false)

  const fetchCategories = async () => {
    try {
      const res = await contactsApi.categories()
      setCategories(res.data)
    } catch { /* silent */ }
  }

  const fetchContacts = async () => {
    setLoading(true)
    try {
      const params: Record<string, unknown> = { archived: showArchived }
      if (filterCat) params.category_id = parseInt(filterCat)
      if (search.trim()) params.q = search.trim()
      const res = await contactsApi.list(params as { category_id?: number; archived?: boolean; q?: string })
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

  const [viewContact, setViewContact] = useState<Contact | null>(null)

  const openAdd = () => { setModalContact(null); setShowModal(true) }
  const closeModal = () => setShowModal(false)
  const onSaved = () => { closeModal(); fetchContacts() }

  const handleArchive = async (c: Contact) => {
    try {
      await contactsApi.archive(c.id, !c.is_archived)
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
      await contactsApi.remove(c.id)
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
            style={{ background: 'var(--brand-accent)' }}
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
              placeholder="Search name or reference…"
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
                  style={{ background: 'var(--brand-accent)' }}>
                  {c.name.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-gray-800 text-sm truncate">{c.name}</div>
                  {c.reference && <div className="text-xs text-gray-400 truncate">{c.reference}</div>}
                  {c.category_name && (
                    <span className={`inline-block mt-1 text-xs font-medium px-2 py-0.5 rounded-full ${catColor(c.category_name)}`}>
                      {c.category_name}
                    </span>
                  )}
                </div>
              </div>

              <div className="space-y-1 text-xs text-gray-500">
                {c.mobile_no && (
                  <div className="flex items-center gap-1.5 truncate">
                    <Phone size={11} className="flex-shrink-0" />
                    <span className="truncate">{c.mobile_no}</span>
                  </div>
                )}
                {c.emails[0] && (
                  <div className="flex items-center gap-1.5 truncate">
                    <Mail size={11} className="flex-shrink-0" />
                    <span className="truncate">{c.emails[0]}</span>
                    {c.emails.length > 1 && <span className="text-gray-400 ml-auto flex-shrink-0">+{c.emails.length - 1}</span>}
                  </div>
                )}
                {c.website && (
                  <div className="flex items-center gap-1.5 truncate">
                    <Globe size={11} className="flex-shrink-0" />
                    <span className="truncate">{c.website.replace(/^https?:\/\//, '')}</span>
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="mt-3 pt-3 border-t border-gray-100 flex gap-2" onClick={e => e.stopPropagation()}>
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
                {c.is_archived && isAdmin && (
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
          contact={modalContact as Contact | null}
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
          isAdmin={isAdmin}
          onClose={() => setViewContact(null)}
          onArchive={handleArchive}
          onDelete={handleDelete}
        />
      )}
    </div>
  )
}
