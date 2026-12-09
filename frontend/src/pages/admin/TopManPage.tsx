import { useState, useEffect, useCallback, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { topmanApi, usersApi } from '../../api'
import toast from 'react-hot-toast'
import { Plus, Pencil, Archive, ChevronDown, ChevronUp, Trash2, RotateCcw, AlignLeft, Table2, Bold, Italic, Underline as UnderlineIcon, List, ListOrdered, Eye, Printer, Paperclip, ExternalLink } from 'lucide-react'
import { DraggableModal } from '../../components/ui/DraggableModal'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Underline from '@tiptap/extension-underline'
import DOMPurify from 'dompurify'
import DualScrollX from '../../components/DualScrollX'
import { evalFormula } from '../../utils/evalFormula'
import { useAuthStore } from '../../store/authStore'
import TopManContactsTab from './TopManContactsTab'
import TopManMyTasksTab from './TopManMyTasksTab'
import { SerpentineFlow, useFlowColumns } from '../../components/ui/SerpentineFlow'

// ── Types ─────────────────────────────────────────────────────────

type Project = {
  id: number
  title: string
  description?: string
  developed_for?: string
  lead_owner_type?: string
  lead_owner_id?: number
  lead_owner_external?: string
  lead_owner_name?: string
  project_lead_type?: string
  project_lead_id?: number
  project_lead_external?: string
  project_lead_name?: string
  project_value?: string
  projected_cost?: string
  remarks?: string
  start_date?: string
  due_date?: string
  status: string
  is_archived: boolean
  created_at: string
}

type MeetingParticipant = {
  id: number
  meeting_id: number
  participant_type: 'staff' | 'external'
  user_id?: number | null
  name?: string | null
}

type StaffMember = {
  id: number
  full_name?: string
  username: string
}

type Meeting = {
  id: number
  meeting_with: string
  status: string
  is_archived: boolean
  created_at: string
  latest_date_time?: string
  latest_details?: string
  participants?: MeetingParticipant[]
}

type MeetingLog = {
  id: number
  meeting_id: number
  date_time: string
  details?: string
  ppt_url?: string | null
  created_at: string
}

type BoardMeetingParticipant = {
  id: number
  board_meeting_id: number
  participant_type: 'staff' | 'external'
  user_id?: number | null
  name?: string | null
}

type BoardMeeting = {
  id: number
  date: string
  points_discussed?: string
  ppt_url?: string | null
  is_archived: boolean
  created_at: string
  participants?: BoardMeetingParticipant[]
}

type MoU = {
  id: number
  date: string
  title?: string
  party_type: string
  details?: string
  stage: string
  is_archived: boolean
  created_at: string
}

type ManagementEvent = {
  id: number
  date_time: string
  title: string
  description?: string
  picture_available: boolean
  picture_url?: string
  target_date_reqd: boolean
  target_date?: string
  is_archived: boolean
  created_at: string
}

type Renewal = {
  id: number
  description: string
  remarks?: string
  effective_from?: string
  expires_on: string
  renewed_on?: string
  is_renewed: boolean
  status: string
  days_left: number | null
  is_archived: boolean
  created_at: string
}

const RENEWAL_NOTICE_DAYS = 10

const PROJECT_STATUSES = ['active', 'in-progress', 'on-hold', 'completed']
const MEETING_STATUSES = ['active', 'completed']
const MOU_PARTY_TYPES = ['Client', 'Vendor', 'Associate', 'FL']
const MOU_STAGES = ['Draft', 'Final', 'Signed']

const fmtDate = (d?: string) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

const fmtINR = (n?: number | null) =>
  n === null || n === undefined ? '—' : 'Rs ' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n)

const fmtDateTime = (d?: string) => {
  if (!d) return '—'
  const dt = new Date(d)
  const datePart = dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  const dayPart = dt.toLocaleDateString('en-IN', { weekday: 'short' })
  const timePart = dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
  return `${datePart} (${dayPart}) ${timePart}`
}

const toDateTimeLocal = (iso?: string): string => {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// ── Table / Rich-text support ─────────────────────────────────────
type TableData = { __note_type: 'table'; columns: string[]; rows: string[][] }
type InputMode = 'text' | 'col-count' | 'table'

function parseTableData(content: string | null | undefined): TableData | null {
  if (!content) return null
  try {
    const p = JSON.parse(content)
    if (p.__note_type === 'table') return p as TableData
  } catch {}
  return null
}

function makeEmptyTable(colCount: number): TableData {
  const columns = Array.from({ length: colCount }, (_, i) => `Column ${i + 1}`)
  return { __note_type: 'table', columns, rows: [Array(colCount).fill('')] }
}

function TableEditor({ data, onChange }: { data: TableData; onChange: (d: TableData) => void }) {
  const tbodyRef = useRef<HTMLTableSectionElement>(null)

  const setCol = (ci: number, val: string) => {
    const columns = [...data.columns]; columns[ci] = val; onChange({ ...data, columns })
  }
  const setCell = (ri: number, ci: number, val: string) => {
    const rows = data.rows.map(r => [...r]); rows[ri][ci] = val; onChange({ ...data, rows })
  }
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, ri: number, ci: number) => {
    if (e.key === 'Tab' && !e.shiftKey && ri === data.rows.length - 1 && ci === data.columns.length - 1) {
      e.preventDefault()
      const newRows = [...data.rows, data.columns.map(() => '')]
      onChange({ ...data, rows: newRows })
      setTimeout(() => {
        const inputs = tbodyRef.current?.querySelectorAll('input')
        if (inputs) inputs[(newRows.length - 1) * data.columns.length]?.focus()
      }, 0)
    }
  }
  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>, ri: number, ci: number) => {
    const text = e.clipboardData.getData('text/plain')
    if (!text.includes('\t') && !text.includes('\n')) return
    e.preventDefault()
    const pastedRows = text.split(/\r?\n/)
    if (pastedRows[pastedRows.length - 1] === '') pastedRows.pop()
    const parsed = pastedRows.map(row => row.split('\t'))
    const newRows = data.rows.map(r => [...r])
    for (let pr = 0; pr < parsed.length; pr++) {
      const tr = ri + pr
      while (newRows.length <= tr) newRows.push(data.columns.map(() => ''))
      for (let pc = 0; pc < parsed[pr].length; pc++) {
        const tc = ci + pc
        if (tc < data.columns.length) newRows[tr][tc] = parsed[pr][pc]
      }
    }
    onChange({ ...data, rows: newRows })
  }

  return (
    <DualScrollX className="rounded border border-gray-200">
      <table className="w-full text-sm border-collapse">
        <thead className="bg-gray-50">
          <tr>
            {data.columns.map((col, ci) => (
              <th key={ci} className="border border-gray-200 p-0">
                <input className="w-full px-2 py-1.5 text-center font-semibold text-gray-700 bg-transparent focus:outline-none focus:bg-blue-50 min-w-[80px]"
                  value={col} onChange={e => setCol(ci, e.target.value)} placeholder={`Column ${ci + 1}`} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody ref={tbodyRef}>
          {data.rows.map((row, ri) => (
            <tr key={ri} className={ri % 2 === 1 ? 'bg-gray-50/60' : ''}>
              {row.map((cell, ci) => (
                <td key={ci} className="border border-gray-200 p-0">
                  <input className="w-full px-2 py-1.5 text-gray-800 bg-transparent focus:outline-none focus:bg-blue-50 min-w-[80px]"
                    value={cell} onChange={e => setCell(ri, ci, e.target.value)}
                    onKeyDown={e => handleKeyDown(e, ri, ci)} onPaste={e => handlePaste(e, ri, ci)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button"
        onClick={() => onChange({ ...data, rows: [...data.rows, data.columns.map(() => '')] })}
        className="w-full text-xs text-gray-400 hover:text-blue-600 py-1.5 border-t border-gray-200 hover:bg-blue-50 transition-colors">
        + Add Row
      </button>
    </DualScrollX>
  )
}

function RichDisplay({ content, compact }: { content: string | null | undefined; compact?: boolean }) {
  if (!content) return <span className="text-gray-300">—</span>
  const tableData = parseTableData(content)
  if (tableData) {
    return (
      <DualScrollX className="mt-1">
        <table className="text-xs border-collapse border border-gray-200">
          <thead className="bg-gray-50">
            <tr>
              {tableData.columns.map((col, ci) => (
                <th key={ci} className="border border-gray-200 px-2 py-1 text-left font-semibold text-gray-600 whitespace-nowrap">
                  {col || `Column ${ci + 1}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tableData.rows.map((row, ri) => (
              <tr key={ri} className={ri % 2 === 1 ? 'bg-gray-50' : ''}>
                {row.map((cell, ci) => (
                  <td key={ci} className="border border-gray-200 px-2 py-1 text-gray-700 whitespace-nowrap">{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </DualScrollX>
    )
  }
  if (content.trimStart().startsWith('<')) {
    const clean = DOMPurify.sanitize(content)
    return (
      <div
        className={`rich-content text-gray-700 text-sm ${compact ? 'line-clamp-3' : ''}`}
        dangerouslySetInnerHTML={{ __html: clean }}
      />
    )
  }
  return <span className={compact ? 'text-gray-500 line-clamp-2 whitespace-pre-wrap' : 'text-gray-500 whitespace-pre-wrap'}>{content}</span>
}

// ── Rich text editor (TipTap) ─────────────────────────────────────
function RichTextEditor({ content, onChange, placeholder }: {
  content: string
  onChange: (html: string) => void
  placeholder?: string
}) {
  const editor = useEditor({
    extensions: [
      StarterKit,
      Underline,
    ],
    content: content || '',
    editorProps: {
      attributes: { class: 'rich-content text-sm text-gray-800 px-3 py-2 min-h-[96px]' },
    },
    onUpdate: ({ editor }) => onChange(editor.getHTML()),
  })

  useEffect(() => {
    if (editor && !editor.isDestroyed && content !== editor.getHTML()) {
      editor.commands.setContent(content || '')
    }
  }, [content, editor])

  if (!editor) return null

  const btn = (active: boolean, onClick: () => void, icon: React.ReactNode, title: string) => (
    <button type="button" title={title} onClick={onClick}
      className={`p-1 rounded transition-colors ${active ? 'bg-blue-100 text-blue-700' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-700'}`}>
      {icon}
    </button>
  )

  return (
    <div className="border rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-blue-500">
      <div className="flex items-center gap-0.5 px-2 py-1 border-b bg-gray-50">
        {btn(editor.isActive('bold'),          () => editor.chain().focus().toggleBold().run(),         <Bold size={13} />,         'Bold')}
        {btn(editor.isActive('italic'),        () => editor.chain().focus().toggleItalic().run(),       <Italic size={13} />,       'Italic')}
        {btn(editor.isActive('underline'),     () => editor.chain().focus().toggleUnderline().run(),    <UnderlineIcon size={13} />, 'Underline')}
        <div className="w-px h-4 bg-gray-300 mx-1" />
        {btn(editor.isActive('bulletList'),    () => editor.chain().focus().toggleBulletList().run(),   <List size={13} />,         'Bullet list')}
        {btn(editor.isActive('orderedList'),   () => editor.chain().focus().toggleOrderedList().run(),  <ListOrdered size={13} />,  'Numbered list')}
      </div>
      <EditorContent editor={editor} placeholder={placeholder} />
    </div>
  )
}

function FieldModeBar({ mode, onText, onTable }: { mode: InputMode; onText: () => void; onTable: () => void }) {
  return (
    <div className="flex items-center gap-1">
      <button type="button" onClick={onText}
        className={`flex items-center gap-1 px-2 py-0.5 text-xs rounded transition-colors ${mode === 'text' ? 'bg-blue-100 text-blue-700 font-medium' : 'text-gray-400 hover:text-gray-600'}`}>
        <AlignLeft size={11} /> Text
      </button>
      <button type="button" onClick={onTable}
        className={`flex items-center gap-1 px-2 py-0.5 text-xs rounded transition-colors ${mode !== 'text' ? 'bg-green-100 text-green-700 font-medium' : 'text-gray-400 hover:text-gray-600'}`}>
        <Table2 size={11} /> Table
      </button>
    </div>
  )
}

// ── Status badge ──────────────────────────────────────────────────
function StatusBadge({ status }: { status: string }) {
  const colors: Record<string, string> = {
    active: 'bg-green-100 text-green-700',
    'in-progress': 'bg-blue-100 text-blue-700',
    'on-hold': 'bg-yellow-100 text-yellow-700',
    completed: 'bg-gray-100 text-gray-600',
    Draft: 'bg-yellow-100 text-yellow-700',
    Final: 'bg-blue-100 text-blue-700',
    Signed: 'bg-green-100 text-green-700',
  }
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${colors[status] ?? 'bg-gray-100 text-gray-500'}`}>
      {status}
    </span>
  )
}

// ── Meeting node (Meetings tab → Flow Diagram mode) ───────────────
// One card in the serpentine flow; the sequence reads chronologically the
// same way the table rows do, just laid out as a snake instead of a list.
function MeetingFlowCard({ meeting, step, highlight, past, onEdit, onArchive }: {
  meeting: Meeting
  step: number
  highlight?: boolean
  past?: boolean
  onEdit: (m: Meeting) => void
  onArchive: (m: Meeting) => void
}) {
  const participants = meeting.participants ?? []
  return (
    <div
      onClick={() => onEdit(meeting)}
      title={meeting.meeting_with}
      className={`group relative h-full min-h-[150px] flex flex-col rounded-xl border bg-white px-3 pt-3 pb-2 shadow-sm cursor-pointer transition hover:shadow-md ${
        highlight ? 'border-orange-300 ring-2 ring-orange-200' : 'border-gray-200 hover:border-blue-300'
      } ${past ? 'opacity-75' : ''}`}
    >
      <span
        className="absolute -top-2.5 -left-2.5 w-5 h-5 rounded-full text-[10px] font-bold text-white flex items-center justify-center shadow-sm"
        style={{ background: past ? '#9ca3af' : 'var(--brand-orange)' }}
      >
        {step}
      </span>
      <div className="text-[11px] font-semibold text-blue-700 truncate">{fmtDateTime(meeting.latest_date_time)}</div>
      <div className="mt-1 text-sm font-semibold text-gray-800 line-clamp-2">{meeting.meeting_with}</div>
      <div className="mt-1.5"><StatusBadge status={meeting.status} /></div>
      {participants.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {participants.slice(0, 3).map(pt => (
            <span
              key={pt.id}
              className={`text-[10px] px-1.5 py-0.5 rounded-full ${pt.participant_type === 'staff' ? 'bg-blue-50 text-blue-700' : 'bg-gray-100 text-gray-600'}`}
            >
              {pt.name}
            </span>
          ))}
          {participants.length > 3 && <span className="text-[10px] text-gray-400 self-center">+{participants.length - 3}</span>}
        </div>
      )}
      {meeting.latest_details && (
        <div className="mt-1.5 text-xs overflow-hidden"><RichDisplay content={meeting.latest_details} compact /></div>
      )}
      <div className="mt-auto pt-2 flex items-center gap-1.5">
        <button
          onClick={e => { e.stopPropagation(); onEdit(meeting) }}
          className="flex items-center gap-1 px-1.5 py-0.5 text-[10px] text-blue-600 border border-blue-200 rounded hover:bg-blue-50"
        >
          <Pencil size={10} /> Edit
        </button>
        <button
          onClick={e => { e.stopPropagation(); onArchive(meeting) }}
          className="flex items-center gap-1 px-1.5 py-0.5 text-[10px] text-orange-600 border border-orange-200 rounded hover:bg-orange-50"
        >
          <Archive size={10} /> Archive
        </button>
      </div>
    </div>
  )
}

function renewalStatusBadgeClasses(r: Renewal): string {
  if (r.is_renewed) return 'bg-green-100 text-green-700'
  if (r.days_left === null) return 'bg-gray-100 text-gray-500'
  if (r.days_left < 0) return 'bg-red-200 text-red-800'
  if (r.days_left <= 2) return 'bg-red-100 text-red-700'
  if (r.days_left <= RENEWAL_NOTICE_DAYS) return 'bg-amber-100 text-amber-700'
  return 'bg-gray-100 text-gray-600'
}

function renewalRowFlashClass(r: Renewal): string {
  if (r.is_renewed || r.days_left === null) return ''
  if (r.days_left <= 2) return 'renewal-flash-urgent'
  if (r.days_left <= RENEWAL_NOTICE_DAYS) return 'renewal-flash'
  return ''
}

// ── Sortable table header ──────────────────────────────────────────
type SortDir = 'asc' | 'desc'

function ThSort<K extends string>({
  label,
  sortKey,
  activeKey,
  dir,
  onClick,
  className,
}: {
  label: string
  sortKey: K
  activeKey: K | null
  dir: SortDir
  onClick: (key: K) => void
  className?: string
}) {
  const active = activeKey === sortKey
  return (
    <th className={`px-4 py-3 text-left ${className ?? ''}`}>
      <button
        type="button"
        onClick={() => onClick(sortKey)}
        className={`flex items-center gap-1 hover:text-blue-600 ${active ? 'text-blue-600' : ''}`}
      >
        {label}
        {active ? (dir === 'asc' ? <ChevronUp size={13} /> : <ChevronDown size={13} />) : <ChevronDown size={13} className="opacity-30" />}
      </button>
    </th>
  )
}

const strCmp = (a?: string | null, b?: string | null) => (a ?? '').localeCompare(b ?? '', undefined, { sensitivity: 'base' })
const dateCmp = (a?: string | null, b?: string | null) => (a ? new Date(a).getTime() : 0) - (b ? new Date(b).getTime() : 0)
// Rich-text fields store sanitized HTML — sort on the plain text a user actually reads, not the markup.
const stripHtml = (html?: string | null) => (html ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()

const Modal = DraggableModal

// ── Project Form Modal ────────────────────────────────────────────
type ProjectFormProps = {
  initial?: Partial<Project>
  onSave: (data: Partial<Project>) => Promise<void>
  onClose: () => void
}

function LeadField({
  label,
  typeKey,
  idKey,
  externalKey,
  form,
  setForm,
  staffList,
}: {
  label: string
  typeKey: 'lead_owner_type' | 'project_lead_type'
  idKey: 'lead_owner_id' | 'project_lead_id'
  externalKey: 'lead_owner_external' | 'project_lead_external'
  form: Record<string, string>
  setForm: React.Dispatch<React.SetStateAction<Record<string, string>>>
  staffList: StaffMember[]
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
      <div className="flex gap-3 mb-1.5">
        <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
          <input type="radio" name={typeKey} value="staff" checked={form[typeKey] === 'staff'}
            onChange={() => setForm(f => ({ ...f, [typeKey]: 'staff', [idKey]: '', [externalKey]: '' }))} />
          Staff
        </label>
        <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
          <input type="radio" name={typeKey} value="external" checked={form[typeKey] === 'external'}
            onChange={() => setForm(f => ({ ...f, [typeKey]: 'external', [idKey]: '', [externalKey]: '' }))} />
          External Source
        </label>
      </div>
      {form[typeKey] === 'staff' && (
        <select className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          value={form[idKey]} onChange={e => setForm(f => ({ ...f, [idKey]: e.target.value }))}>
          <option value="">Select staff…</option>
          {staffList.map(s => (
            <option key={s.id} value={String(s.id)}>{s.full_name || s.username}</option>
          ))}
        </select>
      )}
      {form[typeKey] === 'external' && (
        <input className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="Enter name"
          value={form[externalKey]} onChange={e => setForm(f => ({ ...f, [externalKey]: e.target.value }))} />
      )}
    </div>
  )
}

// A wide, monospace text field for entering either a plain number or an
// Excel-style formula (e.g. "(300000/26/8)*20+(50000/26/8)*2"); the raw text
// is what gets saved, with a live evaluated preview shown underneath.
function FormulaField({ label, value, onChange, placeholder }: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
}) {
  const evaluated = evalFormula(value)
  return (
    <div>
      <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
      <input
        className="w-full border rounded-lg px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
        placeholder={placeholder}
        value={value}
        onChange={e => onChange(e.target.value)}
      />
      {value.trim() && (
        <p className={`mt-1 text-xs ${evaluated !== null ? 'text-gray-500' : 'text-red-500'}`}>
          {evaluated !== null ? `= ${fmtINR(evaluated)}` : 'Invalid formula — only numbers, + − × / and ( ) are supported'}
        </p>
      )}
    </div>
  )
}

function ProjectFormModal({ initial, onSave, onClose }: ProjectFormProps) {
  const existingDescTable = parseTableData(initial?.description)
  const [form, setForm] = useState<Record<string, string>>({
    title: initial?.title ?? '',
    description: existingDescTable ? '' : (initial?.description ?? ''),
    developed_for: initial?.developed_for ?? '',
    lead_owner_type: initial?.lead_owner_type ?? '',
    lead_owner_id: initial?.lead_owner_id ? String(initial.lead_owner_id) : '',
    lead_owner_external: initial?.lead_owner_external ?? '',
    project_lead_type: initial?.project_lead_type ?? '',
    project_lead_id: initial?.project_lead_id ? String(initial.project_lead_id) : '',
    project_lead_external: initial?.project_lead_external ?? '',
    project_value: initial?.project_value ?? '',
    projected_cost: initial?.projected_cost ?? '',
    remarks: initial?.remarks ?? '',
    start_date: initial?.start_date ?? '',
    due_date: initial?.due_date ?? '',
    status: initial?.status ?? 'active',
  })
  const [descMode, setDescMode] = useState<InputMode>(existingDescTable ? 'table' : 'text')
  const [descColCount, setDescColCount] = useState(3)
  const [descTableData, setDescTableData] = useState<TableData>(existingDescTable ?? makeEmptyTable(3))
  const [staffList, setStaffList] = useState<StaffMember[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    usersApi.staffList().then(r => setStaffList(r.data)).catch(() => {})
  }, [])

  const handle = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.title.trim()) { toast.error('Title is required'); return }
    setSaving(true)
    try {
      const description = descMode === 'table'
        ? JSON.stringify(descTableData)
        : form.description || undefined
      const payload: Partial<Project> = {
        title: form.title.trim(),
        description,
        developed_for: form.developed_for || undefined,
        project_value: form.project_value.trim() || undefined,
        projected_cost: form.projected_cost.trim() || undefined,
        remarks: form.remarks.trim() || undefined,
        start_date: form.start_date || undefined,
        due_date: form.due_date || undefined,
        status: form.status,
      }
      if (form.lead_owner_type === 'staff') {
        payload.lead_owner_type = 'staff'
        payload.lead_owner_id = form.lead_owner_id ? Number(form.lead_owner_id) : undefined
      } else if (form.lead_owner_type === 'external') {
        payload.lead_owner_type = 'external'
        payload.lead_owner_external = form.lead_owner_external || undefined
      }
      if (form.project_lead_type === 'staff') {
        payload.project_lead_type = 'staff'
        payload.project_lead_id = form.project_lead_id ? Number(form.project_lead_id) : undefined
      } else if (form.project_lead_type === 'external') {
        payload.project_lead_type = 'external'
        payload.project_lead_external = form.project_lead_external || undefined
      }
      await onSave(payload)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={initial?.id ? 'Edit Project' : 'Add Project'} onClose={onClose}>
      <form onSubmit={handle} className="space-y-3">
        <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button type="submit" disabled={saving}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Title *</label>
          <input className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} />
        </div>
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="block text-xs font-medium text-gray-600">Description</label>
            <FieldModeBar mode={descMode} onText={() => setDescMode('text')}
              onTable={() => { if (descMode === 'text') setDescMode('col-count') }} />
          </div>
          {descMode === 'text' && (
            <textarea className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y" rows={4}
              value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
          )}
          {descMode === 'col-count' && (
            <div className="border rounded-lg p-3 bg-green-50 space-y-2">
              <p className="text-xs text-gray-600">How many columns?</p>
              <div className="flex items-center gap-2">
                <input type="number" min={1} max={10} value={descColCount} autoFocus
                  className="w-20 border rounded px-2 py-1 text-sm text-center focus:outline-none focus:ring-2 focus:ring-green-500"
                  onChange={e => setDescColCount(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setDescTableData(makeEmptyTable(descColCount)); setDescMode('table') } }} />
                <span className="text-xs text-gray-500">columns (max 10)</span>
                <button type="button" onClick={() => { setDescTableData(makeEmptyTable(descColCount)); setDescMode('table') }}
                  className="px-3 py-1 text-xs bg-green-600 text-white rounded hover:bg-green-700">
                  Create Table →
                </button>
              </div>
            </div>
          )}
          {descMode === 'table' && (
            <TableEditor data={descTableData} onChange={setDescTableData} />
          )}
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Client</label>
          <input className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={form.developed_for} onChange={e => setForm(f => ({ ...f, developed_for: e.target.value }))} />
        </div>
        <LeadField label="Lead Owner" typeKey="lead_owner_type" idKey="lead_owner_id"
          externalKey="lead_owner_external" form={form} setForm={setForm} staffList={staffList} />
        <LeadField label="Development" typeKey="project_lead_type" idKey="project_lead_id"
          externalKey="project_lead_external" form={form} setForm={setForm} staffList={staffList} />
        <FormulaField label="Project Value" placeholder="e.g. 500000 or (250000*2)"
          value={form.project_value} onChange={v => setForm(f => ({ ...f, project_value: v }))} />
        <FormulaField label="Projected Cost" placeholder="e.g. (300000/26/8)*20+(50000/26/8)*2"
          value={form.projected_cost} onChange={v => setForm(f => ({ ...f, projected_cost: v }))} />
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Profit</label>
          <div className="w-full border rounded-lg px-3 py-2 text-sm bg-gray-50 text-gray-600">
            {form.project_value.trim() || form.projected_cost.trim()
              ? fmtINR((evalFormula(form.project_value) ?? 0) - (evalFormula(form.projected_cost) ?? 0))
              : '—'}
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Start Date</label>
            <input type="date" className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={form.start_date} onChange={e => setForm(f => ({ ...f, start_date: e.target.value }))} />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Due Date</label>
            <input type="date" className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={form.due_date} onChange={e => setForm(f => ({ ...f, due_date: e.target.value }))} />
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Status</label>
          <select className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
            {PROJECT_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Remarks</label>
          <textarea className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y" rows={3}
            placeholder="Internal notes — not shown in the table"
            value={form.remarks} onChange={e => setForm(f => ({ ...f, remarks: e.target.value }))} />
        </div>
      </form>
    </Modal>
  )
}

// ── Participant Multi-Select Picker (shared) ────────────────────────
type ParticipantInput = { participant_type: 'staff' | 'external'; user_id?: number; name?: string }

function ParticipantMultiPicker({
  staffList,
  onAdd,
  submitLabel = 'Add',
}: {
  staffList: StaffMember[]
  onAdd: (items: ParticipantInput[]) => void | Promise<void>
  submitLabel?: string
}) {
  const [selectedStaffIds, setSelectedStaffIds] = useState<number[]>([])
  const [externalNames, setExternalNames] = useState<string[]>([])
  const [externalInput, setExternalInput] = useState('')
  const [saving, setSaving] = useState(false)

  const toggleStaff = (id: number) => {
    setSelectedStaffIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  const addExternalName = () => {
    const name = externalInput.trim()
    if (!name) return
    if (externalNames.includes(name)) { setExternalInput(''); return }
    setExternalNames(prev => [...prev, name])
    setExternalInput('')
  }

  const removeExternalName = (name: string) => {
    setExternalNames(prev => prev.filter(n => n !== name))
  }

  const handleSubmit = async () => {
    const items: ParticipantInput[] = [
      ...selectedStaffIds.map(id => ({ participant_type: 'staff' as const, user_id: id })),
      ...externalNames.map(name => ({ participant_type: 'external' as const, name })),
    ]
    if (items.length === 0) { toast.error('Select at least one participant'); return }
    setSaving(true)
    try {
      await onAdd(items)
      setSelectedStaffIds([])
      setExternalNames([])
      setExternalInput('')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="border rounded-lg p-3 bg-blue-50 space-y-3">
      <div>
        <label className="block text-xs font-medium text-gray-600 mb-1">Staff (select multiple)</label>
        <div className="max-h-32 overflow-y-auto border rounded-lg bg-white p-2 space-y-1">
          {staffList.length === 0 ? (
            <p className="text-xs text-gray-400 italic">No staff found.</p>
          ) : staffList.map(s => (
            <label key={s.id} className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
              <input type="checkbox" checked={selectedStaffIds.includes(s.id)} onChange={() => toggleStaff(s.id)} />
              {s.full_name || s.username}
            </label>
          ))}
        </div>
      </div>
      <div>
        <label className="block text-xs font-medium text-gray-600 mb-1">External Participants</label>
        <div className="flex gap-2">
          <input
            className="flex-1 border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            placeholder="Type a name and press Enter"
            value={externalInput}
            onChange={e => setExternalInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addExternalName() } }}
          />
          <button type="button" onClick={addExternalName}
            className="px-3 py-1.5 text-xs bg-gray-600 text-white rounded-lg hover:bg-gray-700">
            Add Name
          </button>
        </div>
        {externalNames.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-2">
            {externalNames.map(name => (
              <span key={name} className="flex items-center gap-1 text-xs px-2 py-0.5 bg-gray-100 text-gray-700 rounded-full">
                {name}
                <button type="button" onClick={() => removeExternalName(name)} className="text-gray-400 hover:text-red-500">×</button>
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="flex justify-end">
        <button type="button" onClick={handleSubmit} disabled={saving}
          className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-60">
          {saving ? 'Adding…' : submitLabel}
        </button>
      </div>
    </div>
  )
}

// ── Meeting Form Modal ────────────────────────────────────────────
type PendingParticipant = ParticipantInput & { key: string }

type MeetingFormProps = {
  initial?: Partial<Meeting>
  onSave: (data: Record<string, unknown>, participants?: ParticipantInput[]) => Promise<void>
  onClose: () => void
}

function MeetingFormModal({ initial, onSave, onClose }: MeetingFormProps) {
  const isEdit = !!initial?.id
  const [form, setForm] = useState({
    meeting_with: initial?.meeting_with ?? '',
    status: initial?.status ?? 'active',
    date_time: '',
    details: '',
  })
  const [detailsMode, setDetailsMode] = useState<InputMode>('text')
  const [detailsColCount, setDetailsColCount] = useState(3)
  const [detailsTableData, setDetailsTableData] = useState<TableData>(() => makeEmptyTable(3))
  const [saving, setSaving] = useState(false)

  const [staffList, setStaffList] = useState<StaffMember[]>([])
  const [pendingParticipants, setPendingParticipants] = useState<PendingParticipant[]>([])

  useEffect(() => {
    usersApi.staffList().then(r => setStaffList(r.data)).catch(() => {})
  }, [])

  const handleAddPending = (items: ParticipantInput[]) => {
    setPendingParticipants(prev => [
      ...prev,
      ...items.map(it => ({ ...it, key: `${Date.now()}-${Math.random()}` })),
    ])
  }

  const removePending = (key: string) => {
    setPendingParticipants(prev => prev.filter(p => p.key !== key))
  }

  const handle = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.meeting_with.trim()) { toast.error('Meeting with is required'); return }
    if (!isEdit && !form.date_time) { toast.error('Date & Time is required'); return }
    setSaving(true)
    try {
      const payload: Record<string, unknown> = {
        meeting_with: form.meeting_with,
        status: form.status,
      }
      if (!isEdit) {
        payload.date_time = new Date(form.date_time).toISOString()
        payload.details = detailsMode === 'table'
          ? JSON.stringify(detailsTableData)
          : form.details || undefined
      }
      await onSave(payload, !isEdit
        ? pendingParticipants.map(({ participant_type, user_id, name }) => ({ participant_type, user_id, name }))
        : undefined)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={isEdit ? 'Edit Meeting' : 'Add Meeting'} onClose={onClose}>
      <form onSubmit={handle} className="space-y-3">
        <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button type="submit" disabled={saving}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Meeting With *</label>
          <input className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={form.meeting_with} onChange={e => setForm(f => ({ ...f, meeting_with: e.target.value }))} />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Status</label>
          <select className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
            {MEETING_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        {!isEdit && (
          <>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Participants</label>
              <ParticipantMultiPicker staffList={staffList} onAdd={handleAddPending} />
              {pendingParticipants.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-2">
                  {pendingParticipants.map(p => (
                    <span key={p.key} className={`flex items-center gap-1 text-xs px-2 py-0.5 rounded-full ${p.participant_type === 'staff' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                      {p.participant_type === 'staff'
                        ? (staffList.find(s => s.id === p.user_id)?.full_name || staffList.find(s => s.id === p.user_id)?.username || 'Staff')
                        : p.name}
                      <button type="button" onClick={() => removePending(p.key)} className="text-gray-400 hover:text-red-500">×</button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Date &amp; Time *</label>
              <input type="datetime-local" className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={form.date_time} onChange={e => setForm(f => ({ ...f, date_time: e.target.value }))} />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-gray-600">Details</label>
                <FieldModeBar mode={detailsMode} onText={() => setDetailsMode('text')}
                  onTable={() => { if (detailsMode === 'text') setDetailsMode('col-count') }} />
              </div>
              {detailsMode === 'text' && (
                <RichTextEditor content={form.details} onChange={html => setForm(f => ({ ...f, details: html }))} placeholder="Meeting details..." />
              )}
              {detailsMode === 'col-count' && (
                <div className="border rounded-lg p-3 bg-green-50 space-y-2">
                  <p className="text-xs text-gray-600">How many columns?</p>
                  <div className="flex items-center gap-2">
                    <input type="number" min={1} max={10} value={detailsColCount} autoFocus
                      className="w-20 border rounded px-2 py-1 text-sm text-center focus:outline-none focus:ring-2 focus:ring-green-500"
                      onChange={e => setDetailsColCount(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setDetailsTableData(makeEmptyTable(detailsColCount)); setDetailsMode('table') } }} />
                    <span className="text-xs text-gray-500">columns (max 10)</span>
                    <button type="button" onClick={() => { setDetailsTableData(makeEmptyTable(detailsColCount)); setDetailsMode('table') }}
                      className="px-3 py-1 text-xs bg-green-600 text-white rounded hover:bg-green-700">
                      Create Table →
                    </button>
                  </div>
                </div>
              )}
              {detailsMode === 'table' && (
                <TableEditor data={detailsTableData} onChange={setDetailsTableData} />
              )}
            </div>
          </>
        )}
      </form>
    </Modal>
  )
}

// ── Meeting Detail Modal (view logs + add new log) ─────────────────
type MeetingDetailProps = {
  meeting: Meeting
  onClose: () => void
  onUpdated: () => void
}

function MeetingDetailModal({ meeting, onClose, onUpdated }: MeetingDetailProps) {
  const [logs, setLogs] = useState<MeetingLog[]>([])
  const [loading, setLoading] = useState(true)
  const [uploadingPptLogId, setUploadingPptLogId] = useState<number | null>(null)
  const pptTargetLogId = useRef<number | null>(null)
  const pptInputRef = useRef<HTMLInputElement>(null)
  const [showAdd, setShowAdd] = useState(false)
  const [newLog, setNewLog] = useState({ date_time: '', details: '', repeat: 'none' as 'none' | 'daily' | 'weekly' | 'monthly', repeat_until: '' })
  const [newLogDetailsMode, setNewLogDetailsMode] = useState<InputMode>('text')
  const [newLogDetailsColCount, setNewLogDetailsColCount] = useState(3)
  const [newLogDetailsTableData, setNewLogDetailsTableData] = useState<TableData>(() => makeEmptyTable(3))
  const [saving, setSaving] = useState(false)
  const [editLogId, setEditLogId] = useState<number | null>(null)
  const [editLogForm, setEditLogForm] = useState({ date_time: '', details: '' })
  const [editLogDetailsMode, setEditLogDetailsMode] = useState<InputMode>('text')
  const [editLogDetailsColCount, setEditLogDetailsColCount] = useState(3)
  const [editLogDetailsTableData, setEditLogDetailsTableData] = useState<TableData>(() => makeEmptyTable(3))
  const [editSaving, setEditSaving] = useState(false)

  // Editable meeting title
  const [meetingTitle, setMeetingTitle] = useState(meeting.meeting_with)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleInput, setTitleInput] = useState(meeting.meeting_with)
  const [titleSaving, setTitleSaving] = useState(false)

  const handleSaveTitle = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!titleInput.trim()) { toast.error('Title is required'); return }
    setTitleSaving(true)
    try {
      await topmanApi.updateMeeting(meeting.id, { meeting_with: titleInput.trim() })
      setMeetingTitle(titleInput.trim())
      setEditingTitle(false)
      toast.success('Meeting updated')
      onUpdated()
    } catch {
      toast.error('Failed to update meeting')
    } finally {
      setTitleSaving(false)
    }
  }

  // Participants state
  const [participants, setParticipants] = useState<MeetingParticipant[]>(meeting.participants ?? [])
  const [staffList, setStaffList] = useState<StaffMember[]>([])
  const [showAddParticipant, setShowAddParticipant] = useState(false)
  const [editPartId, setEditPartId] = useState<number | null>(null)
  const [editPartForm, setEditPartForm] = useState<{ type: 'staff' | 'external'; userId: string; name: string }>({ type: 'staff', userId: '', name: '' })
  const [editPartSaving, setEditPartSaving] = useState(false)

  const loadParticipants = useCallback(async () => {
    try {
      const res = await topmanApi.meetingParticipants(meeting.id)
      setParticipants(res.data)
    } catch {
      toast.error('Failed to load participants')
    }
  }, [meeting.id])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await topmanApi.meetingLogs(meeting.id)
      setLogs(res.data)
    } catch {
      toast.error('Failed to load meeting history')
    } finally {
      setLoading(false)
    }
  }, [meeting.id])

  useEffect(() => {
    load()
    loadParticipants()
    usersApi.staffList().then(r => setStaffList(r.data)).catch(() => {})
  }, [load, loadParticipants])

  const handleAddLog = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newLog.date_time) { toast.error('Date & Time is required'); return }
    setSaving(true)
    try {
      const details = newLogDetailsMode === 'table'
        ? JSON.stringify(newLogDetailsTableData)
        : newLog.details || undefined
      const res = await topmanApi.addMeetingLog(meeting.id, {
        date_time: new Date(newLog.date_time).toISOString(),
        details,
        repeat: newLog.repeat !== 'none' ? newLog.repeat : null,
        repeat_until: newLog.repeat !== 'none' ? (newLog.repeat_until || null) : null,
      })
      const count = res.data?.count
      toast.success(count > 1 ? `${count} meeting entries added` : 'Meeting entry added')
      setNewLog({ date_time: '', details: '', repeat: 'none', repeat_until: '' })
      setNewLogDetailsMode('text')
      setNewLogDetailsTableData(makeEmptyTable(3))
      setShowAdd(false)
      await load()
      onUpdated()
    } catch {
      toast.error('Failed to add entry')
    } finally {
      setSaving(false)
    }
  }

  const startEditLog = (log: MeetingLog) => {
    const dt = log.date_time ? new Date(log.date_time) : null
    const localDt = dt
      ? `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}T${String(dt.getHours()).padStart(2,'0')}:${String(dt.getMinutes()).padStart(2,'0')}`
      : ''
    const existingTable = parseTableData(log.details)
    setEditLogId(log.id)
    setEditLogForm({ date_time: localDt, details: existingTable ? '' : (log.details ?? '') })
    setEditLogDetailsMode(existingTable ? 'table' : 'text')
    setEditLogDetailsTableData(existingTable ?? makeEmptyTable(3))
    setEditLogDetailsColCount(3)
  }

  const handleDeleteLog = async (logId: number) => {
    if (!confirm('Delete this meeting entry?')) return
    try {
      await topmanApi.deleteMeetingLog(meeting.id, logId)
      toast.success('Entry deleted')
      await load()
      onUpdated()
    } catch {
      toast.error('Failed to delete entry')
    }
  }

  const openPptPicker = (logId: number) => {
    pptTargetLogId.current = logId
    pptInputRef.current?.click()
  }

  const handlePptFile = async (file: File) => {
    const logId = pptTargetLogId.current
    if (!logId) return
    const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
    if (ext !== '.ppt' && ext !== '.pptx') { toast.error('Only .ppt or .pptx files are allowed'); return }
    setUploadingPptLogId(logId)
    try {
      await topmanApi.uploadMeetingLogPpt(meeting.id, logId, file)
      toast.success('Presentation attached')
      await load()
    } catch {
      toast.error('Failed to upload presentation')
    } finally {
      setUploadingPptLogId(null)
      if (pptInputRef.current) pptInputRef.current.value = ''
    }
  }

  const removePpt = async (logId: number) => {
    if (!confirm('Remove the attached presentation?')) return
    try {
      await topmanApi.deleteMeetingLogPpt(meeting.id, logId)
      toast.success('Presentation removed')
      await load()
    } catch {
      toast.error('Failed to remove presentation')
    }
  }

  const handleEditLog = async (e: React.FormEvent, logId: number) => {
    e.preventDefault()
    if (!editLogForm.date_time) { toast.error('Date & Time is required'); return }
    setEditSaving(true)
    try {
      const details = editLogDetailsMode === 'table'
        ? JSON.stringify(editLogDetailsTableData)
        : editLogForm.details || undefined
      await topmanApi.updateMeetingLog(meeting.id, logId, {
        date_time: new Date(editLogForm.date_time).toISOString(),
        details,
      })
      toast.success('Entry updated')
      setEditLogId(null)
      await load()
      onUpdated()
    } catch {
      toast.error('Failed to update entry')
    } finally {
      setEditSaving(false)
    }
  }

  const handleAddParticipants = async (items: ParticipantInput[]) => {
    try {
      for (const item of items) {
        await topmanApi.addParticipant(meeting.id, item)
      }
      toast.success(items.length > 1 ? 'Participants added' : 'Participant added')
      setShowAddParticipant(false)
      await loadParticipants()
      onUpdated()
    } catch {
      toast.error('Failed to add participants')
    }
  }

  const startEditParticipant = (p: MeetingParticipant) => {
    setEditPartId(p.id)
    setEditPartForm({
      type: p.participant_type,
      userId: p.user_id ? String(p.user_id) : '',
      name: p.name ?? '',
    })
  }

  const handleEditParticipant = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editPartId) return
    if (editPartForm.type === 'staff' && !editPartForm.userId) { toast.error('Select a staff member'); return }
    if (editPartForm.type === 'external' && !editPartForm.name.trim()) { toast.error('Enter participant name'); return }
    setEditPartSaving(true)
    try {
      await topmanApi.updateParticipant(meeting.id, editPartId, {
        participant_type: editPartForm.type,
        user_id: editPartForm.type === 'staff' ? Number(editPartForm.userId) : undefined,
        name: editPartForm.type === 'external' ? editPartForm.name.trim() : undefined,
      })
      toast.success('Participant updated')
      setEditPartId(null)
      await loadParticipants()
      onUpdated()
    } catch {
      toast.error('Failed to update participant')
    } finally {
      setEditPartSaving(false)
    }
  }

  const handleDeleteParticipant = async (participantId: number) => {
    if (!confirm('Remove this participant?')) return
    try {
      await topmanApi.deleteParticipant(meeting.id, participantId)
      toast.success('Participant removed')
      await loadParticipants()
      onUpdated()
    } catch {
      toast.error('Failed to remove participant')
    }
  }

  return (
    <Modal title={`Meetings with: ${meetingTitle}`} onClose={onClose}>
      <input
        ref={pptInputRef}
        type="file"
        accept=".ppt,.pptx"
        className="hidden"
        onChange={e => { const f = e.target.files?.[0]; if (f) handlePptFile(f) }}
      />
      <div className="space-y-4">

        {/* Editable title */}
        <div className="flex items-center gap-2">
          {editingTitle ? (
            <form onSubmit={handleSaveTitle} className="flex items-center gap-2 flex-1">
              <input
                className="flex-1 border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                value={titleInput}
                onChange={e => setTitleInput(e.target.value)}
                autoFocus
              />
              <button type="submit" disabled={titleSaving}
                className="px-3 py-1.5 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
                {titleSaving ? 'Saving…' : 'Save'}
              </button>
              <button type="button"
                onClick={() => { setEditingTitle(false); setTitleInput(meetingTitle) }}
                className="px-3 py-1.5 text-xs text-gray-500 border rounded-lg hover:bg-gray-50">
                Cancel
              </button>
            </form>
          ) : (
            <>
              <span className="text-sm font-semibold text-gray-700 flex-1">{meetingTitle}</span>
              <button
                onClick={() => { setTitleInput(meetingTitle); setEditingTitle(true) }}
                className="flex items-center gap-1 px-2 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50 flex-shrink-0"
              >
                <Pencil size={10} /> Edit Title
              </button>
            </>
          )}
        </div>
        <hr className="border-gray-100" />

        {/* Participants section */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Participants</div>
            <button
              onClick={() => setShowAddParticipant(v => !v)}
              className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 font-medium"
            >
              <Plus size={12} /> Add
            </button>
          </div>

          {showAddParticipant && (
            <div className="mb-3 space-y-2">
              <ParticipantMultiPicker staffList={staffList} onAdd={handleAddParticipants} />
              <div className="flex justify-end">
                <button type="button" onClick={() => setShowAddParticipant(false)} className="text-xs text-gray-500 hover:text-gray-700 px-3 py-1">Close</button>
              </div>
            </div>
          )}

          {participants.length === 0 ? (
            <p className="text-xs text-gray-400 italic">No participants added.</p>
          ) : (
            <div className="space-y-1">
              {participants.map(p => (
                <div key={p.id} className="flex items-center gap-2">
                  {editPartId === p.id ? (
                    <form onSubmit={handleEditParticipant} className="flex-1 border rounded-lg p-2 bg-yellow-50 space-y-2">
                      <div className="flex gap-3">
                        <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                          <input type="radio" name={`part_type_edit_${p.id}`} value="staff" checked={editPartForm.type === 'staff'}
                            onChange={() => setEditPartForm(f => ({ ...f, type: 'staff', userId: '', name: '' }))} />
                          Staff
                        </label>
                        <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                          <input type="radio" name={`part_type_edit_${p.id}`} value="external" checked={editPartForm.type === 'external'}
                            onChange={() => setEditPartForm(f => ({ ...f, type: 'external', userId: '', name: '' }))} />
                          External
                        </label>
                      </div>
                      {editPartForm.type === 'staff' ? (
                        <select className="w-full border rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"
                          value={editPartForm.userId} onChange={e => setEditPartForm(f => ({ ...f, userId: e.target.value }))}>
                          <option value="">Select staff…</option>
                          {staffList.map(s => (
                            <option key={s.id} value={String(s.id)}>{s.full_name || s.username}</option>
                          ))}
                        </select>
                      ) : (
                        <input className="w-full border rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"
                          placeholder="Participant name"
                          value={editPartForm.name} onChange={e => setEditPartForm(f => ({ ...f, name: e.target.value }))} />
                      )}
                      <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => setEditPartId(null)} className="text-xs text-gray-500 px-2 py-0.5">Cancel</button>
                        <button type="submit" disabled={editPartSaving}
                          className="px-2 py-0.5 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-60">
                          {editPartSaving ? 'Saving…' : 'Save'}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <span className={`text-xs px-1.5 py-0.5 rounded font-medium ${p.participant_type === 'staff' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                        {p.participant_type === 'staff' ? 'Staff' : 'External'}
                      </span>
                      <span className="text-sm text-gray-700 flex-1">{p.name}</span>
                      <div className="flex items-center gap-1">
                        <button onClick={() => startEditParticipant(p)}
                          className="flex items-center gap-0.5 px-1.5 py-0.5 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50">
                          <Pencil size={10} /> Edit
                        </button>
                        <button onClick={() => handleDeleteParticipant(p.id)}
                          className="flex items-center gap-0.5 px-1.5 py-0.5 text-xs text-red-600 border border-red-200 rounded hover:bg-red-50">
                          <Trash2 size={10} /> Remove
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <hr className="border-gray-100" />

        {/* Add new log */}
        <div>
          <button
            onClick={() => setShowAdd(v => !v)}
            className="flex items-center gap-1.5 text-sm text-blue-600 hover:text-blue-800 font-medium"
          >
            <Plus size={14} />
            Add Meeting Entry
            {showAdd ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {showAdd && (
            <form onSubmit={handleAddLog} className="mt-3 border rounded-lg p-3 bg-blue-50 space-y-2">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Date &amp; Time *</label>
                <input type="datetime-local" className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  value={newLog.date_time} onChange={e => setNewLog(f => ({ ...f, date_time: e.target.value }))} />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Repeat</label>
                <div className="flex gap-1.5 flex-wrap">
                  {(['none', 'daily', 'weekly', 'monthly'] as const).map(freq => (
                    <button key={freq} type="button" onClick={() => setNewLog(f => ({ ...f, repeat: freq }))}
                      className={`px-2.5 py-1 text-xs rounded-lg border capitalize ${newLog.repeat === freq ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600 hover:bg-white'}`}>
                      {freq === 'none' ? 'Does not repeat' : freq}
                    </button>
                  ))}
                </div>
                {newLog.repeat !== 'none' && (
                  <div className="mt-1.5">
                    <label className="block text-[11px] text-gray-500 mb-1">Repeat until <span className="text-gray-400">(optional — defaults to a few months out)</span></label>
                    <input type="date" value={newLog.repeat_until} onChange={e => setNewLog(f => ({ ...f, repeat_until: e.target.value }))}
                      className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  </div>
                )}
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-gray-600">Details</label>
                  <FieldModeBar mode={newLogDetailsMode} onText={() => setNewLogDetailsMode('text')}
                    onTable={() => { if (newLogDetailsMode === 'text') setNewLogDetailsMode('col-count') }} />
                </div>
                {newLogDetailsMode === 'text' && (
                  <RichTextEditor content={newLog.details} onChange={html => setNewLog(f => ({ ...f, details: html }))} placeholder="Log details..." />
                )}
                {newLogDetailsMode === 'col-count' && (
                  <div className="border rounded-lg p-3 bg-green-50 space-y-2">
                    <p className="text-xs text-gray-600">How many columns?</p>
                    <div className="flex items-center gap-2">
                      <input type="number" min={1} max={10} value={newLogDetailsColCount} autoFocus
                        className="w-20 border rounded px-2 py-1 text-sm text-center focus:outline-none focus:ring-2 focus:ring-green-500"
                        onChange={e => setNewLogDetailsColCount(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setNewLogDetailsTableData(makeEmptyTable(newLogDetailsColCount)); setNewLogDetailsMode('table') } }} />
                      <span className="text-xs text-gray-500">columns (max 10)</span>
                      <button type="button" onClick={() => { setNewLogDetailsTableData(makeEmptyTable(newLogDetailsColCount)); setNewLogDetailsMode('table') }}
                        className="px-3 py-1 text-xs bg-green-600 text-white rounded hover:bg-green-700">
                        Create Table →
                      </button>
                    </div>
                  </div>
                )}
                {newLogDetailsMode === 'table' && (
                  <TableEditor data={newLogDetailsTableData} onChange={setNewLogDetailsTableData} />
                )}
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowAdd(false)} className="text-xs text-gray-500 hover:text-gray-700 px-3 py-1">Cancel</button>
                <button type="submit" disabled={saving}
                  className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-60">
                  {saving ? 'Saving…' : 'Add'}
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Log history */}
        <div>
          <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Meeting History</div>
          {loading ? (
            <p className="text-sm text-gray-400">Loading…</p>
          ) : logs.length === 0 ? (
            <p className="text-sm text-gray-400">No meeting entries yet.</p>
          ) : (
            <div className="space-y-2">
              {[...logs].sort((a, b) => new Date(a.date_time).getTime() - new Date(b.date_time).getTime()).map((log, i, arr) => (
                <div key={log.id} className={`border rounded-lg p-3 ${i === arr.length - 1 ? 'border-blue-200 bg-blue-50' : 'bg-gray-50'}`}>
                  {editLogId === log.id ? (
                    <form onSubmit={e => handleEditLog(e, log.id)} className="space-y-2">
                      <div>
                        <label className="block text-xs font-medium text-gray-600 mb-1">Date &amp; Time *</label>
                        <input type="datetime-local" className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                          value={editLogForm.date_time} onChange={e => setEditLogForm(f => ({ ...f, date_time: e.target.value }))} />
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-xs font-medium text-gray-600">Details</label>
                          <FieldModeBar mode={editLogDetailsMode} onText={() => setEditLogDetailsMode('text')}
                            onTable={() => { if (editLogDetailsMode === 'text') setEditLogDetailsMode('col-count') }} />
                        </div>
                        {editLogDetailsMode === 'text' && (
                          <RichTextEditor content={editLogForm.details} onChange={html => setEditLogForm(f => ({ ...f, details: html }))} placeholder="Log details..." />
                        )}
                        {editLogDetailsMode === 'col-count' && (
                          <div className="border rounded-lg p-3 bg-green-50 space-y-2">
                            <p className="text-xs text-gray-600">How many columns?</p>
                            <div className="flex items-center gap-2">
                              <input type="number" min={1} max={10} value={editLogDetailsColCount} autoFocus
                                className="w-20 border rounded px-2 py-1 text-sm text-center focus:outline-none focus:ring-2 focus:ring-green-500"
                                onChange={e => setEditLogDetailsColCount(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
                                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setEditLogDetailsTableData(makeEmptyTable(editLogDetailsColCount)); setEditLogDetailsMode('table') } }} />
                              <span className="text-xs text-gray-500">columns (max 10)</span>
                              <button type="button" onClick={() => { setEditLogDetailsTableData(makeEmptyTable(editLogDetailsColCount)); setEditLogDetailsMode('table') }}
                                className="px-3 py-1 text-xs bg-green-600 text-white rounded hover:bg-green-700">
                                Create Table →
                              </button>
                            </div>
                          </div>
                        )}
                        {editLogDetailsMode === 'table' && (
                          <TableEditor data={editLogDetailsTableData} onChange={setEditLogDetailsTableData} />
                        )}
                      </div>
                      <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => setEditLogId(null)} className="text-xs text-gray-500 hover:text-gray-700 px-3 py-1">Cancel</button>
                        <button type="submit" disabled={editSaving}
                          className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-60">
                          {editSaving ? 'Saving…' : 'Save'}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          {i === arr.length - 1 && <span className="text-xs text-blue-600 font-semibold">Latest</span>}
                          <div className="text-xs text-gray-500 mt-0.5">{fmtDateTime(log.date_time)}</div>
                          {log.details && <div className="text-sm text-gray-700 mt-1"><RichDisplay content={log.details} /></div>}
                          <div className="mt-1.5">
                            {log.ppt_url ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  onClick={() => window.open(log.ppt_url!, '_blank', 'noopener,noreferrer')}
                                  className="flex items-center gap-1 px-2 py-0.5 text-xs text-blue-700 border border-blue-200 rounded hover:bg-blue-50"
                                  title="Open the attached presentation in a new window"
                                >
                                  <ExternalLink size={10} /> View PPT
                                </button>
                                <button
                                  onClick={() => removePpt(log.id)}
                                  className="text-red-400 hover:text-red-600"
                                  title="Remove attached presentation"
                                >
                                  <Trash2 size={10} />
                                </button>
                              </div>
                            ) : (
                              <button
                                onClick={() => openPptPicker(log.id)}
                                disabled={uploadingPptLogId === log.id}
                                className="flex items-center gap-1 px-2 py-0.5 text-xs text-gray-500 border rounded hover:bg-gray-50 disabled:opacity-50"
                                title="Attach a PowerPoint file to this meeting entry"
                              >
                                <Paperclip size={10} /> {uploadingPptLogId === log.id ? 'Uploading…' : 'Attach PPT'}
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="flex-shrink-0 flex items-center gap-1.5">
                          <button
                            onClick={() => startEditLog(log)}
                            className="flex items-center gap-1 px-2 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50"
                          >
                            <Pencil size={11} /> Edit
                          </button>
                          <button
                            onClick={() => handleDeleteLog(log.id)}
                            className="flex items-center gap-1 px-2 py-1 text-xs text-red-600 border border-red-200 rounded hover:bg-red-50"
                          >
                            <Trash2 size={11} /> Delete
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}

// ── Board Meeting Form Modal (Add) ──────────────────────────────────
type BoardMeetingFormProps = {
  onSave: (data: Record<string, unknown>) => Promise<void>
  onClose: () => void
}

function BoardMeetingFormModal({ onSave, onClose }: BoardMeetingFormProps) {
  const [dateVal, setDateVal] = useState('')
  const [pointsDiscussed, setPointsDiscussed] = useState('')
  const [staffList, setStaffList] = useState<StaffMember[]>([])
  const [pendingParticipants, setPendingParticipants] = useState<PendingParticipant[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    usersApi.staffList().then(r => setStaffList(r.data)).catch(() => {})
  }, [])

  const handleAddPending = (items: ParticipantInput[]) => {
    setPendingParticipants(prev => [
      ...prev,
      ...items.map(it => ({ ...it, key: `${Date.now()}-${Math.random()}` })),
    ])
  }
  const removePending = (key: string) => {
    setPendingParticipants(prev => prev.filter(p => p.key !== key))
  }

  const handle = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!dateVal) { toast.error('Date is required'); return }
    setSaving(true)
    try {
      await onSave({
        date: dateVal,
        points_discussed: pointsDiscussed || undefined,
        participants: pendingParticipants.map(({ participant_type, user_id, name }) => ({ participant_type, user_id, name })),
      })
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title="Add Board Meeting" onClose={onClose}>
      <form onSubmit={handle} className="space-y-3">
        <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button type="submit" disabled={saving}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Date *</label>
          <input type="date" className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={dateVal} onChange={e => setDateVal(e.target.value)} />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Attended By</label>
          <ParticipantMultiPicker staffList={staffList} onAdd={handleAddPending} />
          {pendingParticipants.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-2">
              {pendingParticipants.map(p => (
                <span key={p.key} className={`flex items-center gap-1 text-xs px-2 py-0.5 rounded-full ${p.participant_type === 'staff' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                  {p.participant_type === 'staff'
                    ? (staffList.find(s => s.id === p.user_id)?.full_name || staffList.find(s => s.id === p.user_id)?.username || 'Staff')
                    : p.name}
                  <button type="button" onClick={() => removePending(p.key)} className="text-gray-400 hover:text-red-500">×</button>
                </span>
              ))}
            </div>
          )}
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Points Discussed</label>
          <RichTextEditor content={pointsDiscussed} onChange={setPointsDiscussed} placeholder="Points discussed..." />
        </div>
      </form>
    </Modal>
  )
}

// ── Board Meeting Edit Modal ────────────────────────────────────────
type BoardMeetingEditProps = {
  boardMeeting: BoardMeeting
  onClose: () => void
  onUpdated: () => void
}

function BoardMeetingEditModal({ boardMeeting, onClose, onUpdated }: BoardMeetingEditProps) {
  const [dateVal, setDateVal] = useState(boardMeeting.date?.slice(0, 10) ?? '')
  const [pointsDiscussed, setPointsDiscussed] = useState(boardMeeting.points_discussed ?? '')
  const [saving, setSaving] = useState(false)

  const [participants, setParticipants] = useState<BoardMeetingParticipant[]>(boardMeeting.participants ?? [])
  const [staffList, setStaffList] = useState<StaffMember[]>([])

  useEffect(() => {
    usersApi.staffList().then(r => setStaffList(r.data)).catch(() => {})
  }, [])

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!dateVal) { toast.error('Date is required'); return }
    setSaving(true)
    try {
      await topmanApi.updateBoardMeeting(boardMeeting.id, { date: dateVal, points_discussed: pointsDiscussed || undefined })
      toast.success('Board meeting updated')
      onUpdated()
    } catch {
      toast.error('Failed to update board meeting')
    } finally {
      setSaving(false)
    }
  }

  const handleAddParticipants = async (items: ParticipantInput[]) => {
    try {
      for (const item of items) {
        const res = await topmanApi.addBoardMeetingParticipant(boardMeeting.id, item)
        setParticipants(prev => [...prev, res.data])
      }
      toast.success(items.length > 1 ? 'Participants added' : 'Participant added')
      onUpdated()
    } catch {
      toast.error('Failed to add participants')
    }
  }

  const handleRemoveParticipant = async (participantId: number) => {
    if (!confirm('Remove this participant?')) return
    try {
      await topmanApi.deleteBoardMeetingParticipant(boardMeeting.id, participantId)
      setParticipants(prev => prev.filter(p => p.id !== participantId))
      toast.success('Participant removed')
      onUpdated()
    } catch {
      toast.error('Failed to remove participant')
    }
  }

  return (
    <Modal title="Edit Board Meeting" onClose={onClose}>
      <div className="space-y-4">
        <form onSubmit={handleSave} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Date *</label>
            <input type="date" className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={dateVal} onChange={e => setDateVal(e.target.value)} />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Points Discussed</label>
            <RichTextEditor content={pointsDiscussed} onChange={setPointsDiscussed} placeholder="Points discussed..." />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Close</button>
            <button type="submit" disabled={saving}
              className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>

        <div className="pt-3 border-t border-gray-100">
          <label className="block text-xs font-medium text-gray-600 mb-1">Attended By</label>
          {participants.length > 0 && (
            <div className="flex flex-wrap gap-1 mb-2">
              {participants.map(p => (
                <span key={p.id} className={`flex items-center gap-1 text-xs px-2 py-0.5 rounded-full ${p.participant_type === 'staff' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                  {p.name}
                  <button type="button" onClick={() => handleRemoveParticipant(p.id)} className="text-gray-400 hover:text-red-500">×</button>
                </span>
              ))}
            </div>
          )}
          <ParticipantMultiPicker staffList={staffList} onAdd={handleAddParticipants} submitLabel="Add" />
        </div>
      </div>
    </Modal>
  )
}

// ── Board Meeting View Modal ────────────────────────────────────────
function BoardMeetingViewModal({ boardMeeting, onClose }: { boardMeeting: BoardMeeting; onClose: () => void }) {
  return (
    <Modal title="Board Meeting" onClose={onClose}>
      <div className="space-y-4">
        <div>
          <div className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Date</div>
          <div className="text-sm text-gray-800 font-medium">{fmtDate(boardMeeting.date)}</div>
        </div>
        <div>
          <div className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Attended By</div>
          {(boardMeeting.participants ?? []).length === 0 ? (
            <span className="text-gray-300 text-sm">—</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {(boardMeeting.participants ?? []).map(p => (
                <span key={p.id} className={`text-xs px-2 py-0.5 rounded-full ${p.participant_type === 'staff' ? 'bg-blue-50 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                  {p.name}
                </span>
              ))}
            </div>
          )}
        </div>
        <div>
          <div className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Points Discussed</div>
          <RichDisplay content={boardMeeting.points_discussed} />
        </div>
        <div className="flex justify-end pt-2 border-t border-gray-100">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Close</button>
        </div>
      </div>
    </Modal>
  )
}

// ── MoU View / Print Modal ────────────────────────────────────────
function MoUViewModal({ mou, onClose }: { mou: MoU; onClose: () => void }) {
  // Multi-tenant: this letterhead must show the signed-in user's OWN
  // company, never a hardcoded name (each tenant prints their own MoUs).
  // `authStore` only carries `company_slug` client-side today, not a full
  // display name — good enough for a letterhead line without needing a new
  // backend endpoint just for this.
  const companySlug = useAuthStore(s => s.user?.company_slug)
  const handlePrint = () => {
    const w = window.open('', '_blank', 'width=860,height=700')
    if (!w) return
    w.document.write(`<!DOCTYPE html><html><head>
      <title>MoU — ${mou.title || mou.party_type} — ${fmtDate(mou.date)}</title>
      <style>
        body { font-family: Georgia, serif; margin: 48px; color: #111; line-height: 1.7; }
        h1 { font-size: 20px; font-weight: bold; text-align: center; margin-bottom: 4px; letter-spacing: 0.5px; }
        .subtitle { text-align: center; font-size: 12px; color: #666; margin-bottom: 24px; }
        .meta-table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
        .meta-table td { padding: 6px 12px; font-size: 13px; border: 1px solid #ddd; }
        .meta-table td:first-child { font-weight: bold; background: #f7f7f7; width: 120px; }
        .content { font-size: 14px; border: 1px solid #ddd; padding: 20px; border-radius: 4px; min-height: 120px; }
        .content p { margin: 0 0 8px; }
        @media print { body { margin: 24px; } }
      </style>
    </head><body>
      <h1>Memorandum of Understanding</h1>
      <p class="subtitle">${companySlug || 'gudBro mERP'}</p>
      <table class="meta-table">
        ${mou.title ? `<tr><td>Title</td><td>${mou.title}</td></tr>` : ''}
        <tr><td>Date</td><td>${fmtDate(mou.date)}</td></tr>
        <tr><td>Party II</td><td>${mou.party_type}</td></tr>
        <tr><td>Stage</td><td>${mou.stage}</td></tr>
      </table>
      <div class="content">${mou.details || '<em>No details provided.</em>'}</div>
      <script>setTimeout(function(){ window.print(); }, 300);</script>
    </body></html>`)
    w.document.close()
  }

  return (
    <Modal title={`MoU — ${mou.title || mou.party_type} (${fmtDate(mou.date)})`} onClose={onClose}>
      <div className="space-y-4 min-w-[700px] max-w-4xl">
        <div>
          <div className="text-xs text-gray-400 mb-1">Title</div>
          <div className="font-medium text-gray-700 text-sm">{mou.title || '—'}</div>
        </div>
        <div className="grid grid-cols-3 gap-3 text-sm">
          <div className="bg-gray-50 rounded-lg p-3">
            <div className="text-xs text-gray-400 mb-1">Date</div>
            <div className="font-medium text-gray-700">{fmtDate(mou.date)}</div>
          </div>
          <div className="bg-gray-50 rounded-lg p-3">
            <div className="text-xs text-gray-400 mb-1">Party II</div>
            <div className="font-medium text-gray-700">{mou.party_type}</div>
          </div>
          <div className="bg-gray-50 rounded-lg p-3">
            <div className="text-xs text-gray-400 mb-1">Stage</div>
            <StatusBadge status={mou.stage} />
          </div>
        </div>
        <div>
          <div className="text-xs text-gray-400 mb-1">MoU Details</div>
          <div className="border rounded-lg p-4 bg-white max-h-96 overflow-y-auto text-sm">
            <RichDisplay content={mou.details} />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            onClick={handlePrint}
            className="flex items-center gap-2 px-4 py-2 text-sm bg-gray-800 text-white rounded-lg hover:bg-gray-900"
          >
            <Printer size={14} /> Print / Export PDF
          </button>
        </div>
      </div>
    </Modal>
  )
}

// ── MoU Form Modal ────────────────────────────────────────────────
type MoUFormProps = {
  initial?: Partial<MoU>
  onSave: (data: Partial<MoU>) => Promise<void>
  onClose: () => void
}

function MoUFormModal({ initial, onSave, onClose }: MoUFormProps) {
  const [form, setForm] = useState({
    date: initial?.date ?? '',
    title: initial?.title ?? '',
    party_type: initial?.party_type ?? MOU_PARTY_TYPES[0],
    details: initial?.details ?? '',
    stage: initial?.stage ?? 'Draft',
  })
  const [saving, setSaving] = useState(false)

  const handle = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.date) { toast.error('Date is required'); return }
    if (!form.title.trim()) { toast.error('Title is required'); return }
    if (!form.party_type) { toast.error('Party II is required'); return }
    setSaving(true)
    try {
      await onSave({
        date: form.date,
        title: form.title.trim(),
        party_type: form.party_type,
        details: form.details || undefined,
        stage: form.stage,
      })
      onClose()
    } catch {
      // error toast already shown by handleSaveMou; just stay open
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={initial?.id ? 'Edit MoU' : 'New MoU'} onClose={onClose}>
      <form onSubmit={handle} className="space-y-3">
        <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button type="submit" disabled={saving}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Title *</label>
          <input className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Date *</label>
            <input type="date" className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Party II *</label>
            <select className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={form.party_type} onChange={e => setForm(f => ({ ...f, party_type: e.target.value }))}>
              {MOU_PARTY_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">MoU Details</label>
          <RichTextEditor content={form.details} onChange={html => setForm(f => ({ ...f, details: html }))} placeholder="Paste or type MoU content here…" />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Stage</label>
          <select className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={form.stage} onChange={e => setForm(f => ({ ...f, stage: e.target.value }))}>
            {MOU_STAGES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      </form>
    </Modal>
  )
}

// ── Management Event Form Modal ───────────────────────────────────
type MgmtEventFormProps = {
  initial?: Partial<ManagementEvent>
  onSave: (data: Partial<ManagementEvent>, picFile: File | null) => Promise<void>
  onClose: () => void
}

function ManagementEventFormModal({ initial, onSave, onClose }: MgmtEventFormProps) {
  const [form, setForm] = useState({
    date_time: toDateTimeLocal(initial?.date_time),
    title: initial?.title ?? '',
    description: initial?.description ?? '',
    picture_available: initial?.picture_available ?? false,
    target_date_reqd: initial?.target_date_reqd ?? false,
    target_date: initial?.target_date ?? '',
  })
  const [picFile, setPicFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const handle = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.date_time) { toast.error('Date & Time is required'); return }
    if (!form.title.trim()) { toast.error('Event Title is required'); return }
    setSaving(true)
    try {
      await onSave({
        date_time: new Date(form.date_time).toISOString(),
        title: form.title.trim(),
        description: form.description || undefined,
        picture_available: form.picture_available,
        target_date_reqd: form.target_date_reqd,
        target_date: form.target_date_reqd ? (form.target_date || undefined) : undefined,
      }, picFile)
      onClose()
    } catch {
      // error shown by handler
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={initial?.id ? 'Edit Management Event' : 'New Management Event'} onClose={onClose}>
      <form onSubmit={handle} className="space-y-3">
        <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button type="submit" disabled={saving}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>

        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Date &amp; Time *</label>
          <input type="datetime-local" className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={form.date_time} onChange={e => setForm(f => ({ ...f, date_time: e.target.value }))} />
        </div>

        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Event Title *</label>
          <input className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} />
        </div>

        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Event Description</label>
          <RichTextEditor content={form.description} onChange={html => setForm(f => ({ ...f, description: html }))} placeholder="Describe the event…" />
        </div>

        <div className="border rounded-lg p-3 space-y-2 bg-gray-50">
          <p className="text-xs font-medium text-gray-600">Picture Available?</p>
          <div className="flex gap-4">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="radio" name="pic_avail" checked={form.picture_available}
                onChange={() => setForm(f => ({ ...f, picture_available: true }))} />
              Yes
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="radio" name="pic_avail" checked={!form.picture_available}
                onChange={() => { setForm(f => ({ ...f, picture_available: false })); setPicFile(null) }} />
              No
            </label>
          </div>
          {form.picture_available && (
            <div className="space-y-1">
              {initial?.picture_url && !picFile && (
                <div className="flex items-center gap-2">
                  <img src={initial.picture_url} alt="Current" className="h-14 w-14 object-cover rounded border" />
                  <span className="text-xs text-gray-400">Current picture (upload new to replace)</span>
                </div>
              )}
              <button type="button" onClick={() => fileRef.current?.click()}
                className="px-3 py-1.5 text-xs bg-white border border-gray-300 rounded hover:bg-gray-50 text-gray-700">
                {picFile ? `✓ ${picFile.name}` : 'Choose Picture…'}
              </button>
              <input ref={fileRef} type="file" accept="image/*" className="hidden"
                onChange={e => setPicFile(e.target.files?.[0] ?? null)} />
            </div>
          )}
        </div>

        <div className="border rounded-lg p-3 space-y-2 bg-gray-50">
          <p className="text-xs font-medium text-gray-600">Target Date Required?</p>
          <div className="flex gap-4">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="radio" name="tgt_reqd" checked={form.target_date_reqd}
                onChange={() => setForm(f => ({ ...f, target_date_reqd: true }))} />
              Yes
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="radio" name="tgt_reqd" checked={!form.target_date_reqd}
                onChange={() => setForm(f => ({ ...f, target_date_reqd: false, target_date: '' }))} />
              No
            </label>
          </div>
          {form.target_date_reqd && (
            <input type="date" className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              value={form.target_date} onChange={e => setForm(f => ({ ...f, target_date: e.target.value }))} />
          )}
        </div>
      </form>
    </Modal>
  )
}

// ── Renewal Form Modal ─────────────────────────────────────────────
type RenewalFormProps = {
  initial?: Partial<Renewal>
  onSave: (data: Partial<Renewal>) => Promise<void>
  onClose: () => void
}

function RenewalFormModal({ initial, onSave, onClose }: RenewalFormProps) {
  const [form, setForm] = useState({
    description: initial?.description ?? '',
    remarks: initial?.remarks ?? '',
    effective_from: initial?.effective_from ?? '',
    expires_on: initial?.expires_on ?? '',
    is_renewed: initial?.is_renewed ?? false,
    renewed_on: initial?.renewed_on ?? new Date().toISOString().slice(0, 10),
  })
  const [saving, setSaving] = useState(false)

  const handle = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.description.trim()) { toast.error('Description is required'); return }
    if (!form.expires_on) { toast.error('Expires On is required'); return }
    setSaving(true)
    try {
      await onSave({
        description: form.description.trim(),
        remarks: form.remarks || undefined,
        effective_from: form.effective_from || undefined,
        expires_on: form.expires_on,
        is_renewed: form.is_renewed,
        renewed_on: form.is_renewed ? (form.renewed_on || undefined) : undefined,
      })
      onClose()
    } catch {
      // error toast already shown by handleSaveRenewal; just stay open
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={initial?.id ? 'Edit Renewal' : 'New Renewal'} onClose={onClose}>
      <form onSubmit={handle} className="space-y-3">
        <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button type="submit" disabled={saving}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>

        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Description *</label>
          <textarea className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            rows={3} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
            placeholder="What is being renewed — license, contract, certificate…" />
        </div>

        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Remarks</label>
          <textarea className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            rows={2} value={form.remarks} onChange={e => setForm(f => ({ ...f, remarks: e.target.value }))} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Effective From</label>
            <input type="date" className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={form.effective_from} onChange={e => setForm(f => ({ ...f, effective_from: e.target.value }))} />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Expires On *</label>
            <input type="date" className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={form.expires_on} onChange={e => setForm(f => ({ ...f, expires_on: e.target.value }))} />
          </div>
        </div>

        <div className="border rounded-lg p-3 space-y-2 bg-gray-50">
          <label className="flex items-center gap-2 text-sm cursor-pointer font-medium text-gray-700">
            <input type="checkbox" checked={form.is_renewed}
              onChange={e => setForm(f => ({ ...f, is_renewed: e.target.checked }))} />
            Renewed and Active
          </label>
          <p className="text-xs text-gray-400">
            {form.is_renewed
              ? 'Status will show "Renewed and Active" and stop flashing until this item is reopened.'
              : 'Status will automatically count down (Due in N days…) as the expiry date approaches.'}
          </p>
          {form.is_renewed && (
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Renew On</label>
              <input type="date" className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                value={form.renewed_on} onChange={e => setForm(f => ({ ...f, renewed_on: e.target.value }))} />
            </div>
          )}
        </div>
      </form>
    </Modal>
  )
}

type TopManTab = 'meetings' | 'projects' | 'mou' | 'events' | 'renewals' | 'contacts' | 'my_tasks'
const TOPMAN_TABS: TopManTab[] = ['meetings', 'projects', 'mou', 'events', 'renewals', 'contacts', 'my_tasks']
const ADMIN_ONLY_TABS: TopManTab[] = ['contacts', 'my_tasks']

// ── Main Page ─────────────────────────────────────────────────────
export default function TopManPage() {
  const isAdmin = (useAuthStore(s => s.user?.role) || '').toLowerCase() === 'admin'
  const [projects, setProjects] = useState<Project[]>([])
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [loadingP, setLoadingP] = useState(true)
  const [loadingM, setLoadingM] = useState(true)

  const location = useLocation()
  const initialTab = (location.state as { tab?: string } | null)?.tab
  const [activeTab, setActiveTab] = useState<TopManTab>(
    TOPMAN_TABS.includes(initialTab as TopManTab) && (!ADMIN_ONLY_TABS.includes(initialTab as TopManTab) || isAdmin)
      ? (initialTab as TopManTab)
      : 'meetings'
  )

  const [showProjectForm, setShowProjectForm] = useState(false)
  const [editProject, setEditProject] = useState<Project | null>(null)

  const [showMeetingForm, setShowMeetingForm] = useState(false)
  const [editMeeting, setEditMeeting] = useState<Meeting | null>(null)
  const [detailMeeting, setDetailMeeting] = useState<Meeting | null>(null)

  const [boardMeetings, setBoardMeetings] = useState<BoardMeeting[]>([])
  const [loadingBM, setLoadingBM] = useState(true)
  const [showBoardMeetingTable, setShowBoardMeetingTable] = useState(false)
  const [showBoardMeetingForm, setShowBoardMeetingForm] = useState(false)
  const [editBoardMeeting, setEditBoardMeeting] = useState<BoardMeeting | null>(null)
  const [viewBoardMeeting, setViewBoardMeeting] = useState<BoardMeeting | null>(null)
  const [showArchivedBoardMeetings, setShowArchivedBoardMeetings] = useState(false)
  const [archivedBoardMeetings, setArchivedBoardMeetings] = useState<BoardMeeting[]>([])
  const [loadingArchivedBM, setLoadingArchivedBM] = useState(false)
  const [uploadingBmPptId, setUploadingBmPptId] = useState<number | null>(null)
  const bmPptTargetId = useRef<number | null>(null)
  const bmPptInputRef = useRef<HTMLInputElement>(null)

  type MeetingsSortKey = 'date_time' | 'meeting_with' | 'status'
  // Meetings can be read as the classic table or as a serpentine flow diagram.
  type MeetingsViewMode = 'normal' | 'flow'
  const [meetingsView, setMeetingsView] = useState<MeetingsViewMode>('normal')
  const [meetingsFlowEl, setMeetingsFlowEl] = useState<HTMLDivElement | null>(null)
  const meetingsCols = useFlowColumns(meetingsFlowEl, 230, 4)
  const [meetingsSortKey, setMeetingsSortKey] = useState<MeetingsSortKey>('date_time')
  const [meetingsSortDir, setMeetingsSortDir] = useState<SortDir>('asc')
  const toggleMeetingsSort = (key: MeetingsSortKey) => {
    if (meetingsSortKey === key) setMeetingsSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setMeetingsSortKey(key); setMeetingsSortDir('asc') }
  }

  type ProjectsSortKey = 'start_date' | 'title' | 'developed_for' | 'lead_owner_name' | 'project_lead_name' | 'due_date' | 'status'
  const [projectsSortKey, setProjectsSortKey] = useState<ProjectsSortKey>('start_date')
  const [projectsSortDir, setProjectsSortDir] = useState<SortDir>('desc')
  const toggleProjectsSort = (key: ProjectsSortKey) => {
    if (projectsSortKey === key) setProjectsSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setProjectsSortKey(key); setProjectsSortDir('asc') }
  }

  type MouSortKey = 'title' | 'date' | 'party_type' | 'details' | 'stage'
  const [mouSortKey, setMouSortKey] = useState<MouSortKey | null>(null)
  const [mouSortDir, setMouSortDir] = useState<SortDir>('asc')
  const toggleMouSort = (key: MouSortKey) => {
    if (mouSortKey === key) setMouSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setMouSortKey(key); setMouSortDir('asc') }
  }

  type EventsSortKey = 'date_time' | 'title' | 'target_date'
  const [eventsSortKey, setEventsSortKey] = useState<EventsSortKey | null>(null)
  const [eventsSortDir, setEventsSortDir] = useState<SortDir>('asc')
  const toggleEventsSort = (key: EventsSortKey) => {
    if (eventsSortKey === key) setEventsSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setEventsSortKey(key); setEventsSortDir('asc') }
  }

  const [completedEventsSortKey, setCompletedEventsSortKey] = useState<EventsSortKey | null>(null)
  const [completedEventsSortDir, setCompletedEventsSortDir] = useState<SortDir>('asc')
  const toggleCompletedEventsSort = (key: EventsSortKey) => {
    if (completedEventsSortKey === key) setCompletedEventsSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setCompletedEventsSortKey(key); setCompletedEventsSortDir('asc') }
  }

  type RenewalsSortKey = 'created_at' | 'description' | 'remarks' | 'effective_from' | 'expires_on' | 'renewed_on' | 'status'
  const [renewalsSortKey, setRenewalsSortKey] = useState<RenewalsSortKey | null>('expires_on')
  const [renewalsSortDir, setRenewalsSortDir] = useState<SortDir>('asc')
  const toggleRenewalsSort = (key: RenewalsSortKey) => {
    if (renewalsSortKey === key) setRenewalsSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setRenewalsSortKey(key); setRenewalsSortDir('asc') }
  }

  // ── Management Events state
  const [mgmtEvents, setMgmtEvents] = useState<ManagementEvent[]>([])
  const [loadingEvents, setLoadingEvents] = useState(true)
  const [showEventForm, setShowEventForm] = useState(false)
  const [editEvent, setEditEvent] = useState<ManagementEvent | null>(null)
  const [showArchivedEvents, setShowArchivedEvents] = useState(false)
  const [archivedEvents, setArchivedEvents] = useState<ManagementEvent[]>([])
  const [loadingArchivedEvents, setLoadingArchivedEvents] = useState(false)

  // ── MoU state
  const [mous, setMous] = useState<MoU[]>([])
  const [loadingMou, setLoadingMou] = useState(true)
  const [showMouForm, setShowMouForm] = useState(false)
  const [editMou, setEditMou] = useState<MoU | null>(null)
  const [viewMou, setViewMou] = useState<MoU | null>(null)
  const [showArchivedMous, setShowArchivedMous] = useState(false)
  const [archivedMous, setArchivedMous] = useState<MoU[]>([])
  const [loadingArchivedMou, setLoadingArchivedMou] = useState(false)

  // ── Renewals state
  const [renewals, setRenewals] = useState<Renewal[]>([])
  const [loadingRenewals, setLoadingRenewals] = useState(true)
  const [showRenewalForm, setShowRenewalForm] = useState(false)
  const [editRenewal, setEditRenewal] = useState<Renewal | null>(null)
  const [showArchivedRenewals, setShowArchivedRenewals] = useState(false)
  const [archivedRenewals, setArchivedRenewals] = useState<Renewal[]>([])
  const [loadingArchivedRenewals, setLoadingArchivedRenewals] = useState(false)

  // ── Archived state
  const [showArchivedProjects, setShowArchivedProjects] = useState(false)
  const [archivedProjects, setArchivedProjects] = useState<Project[]>([])
  const [loadingArchivedP, setLoadingArchivedP] = useState(false)
  const [showArchivedMeetings, setShowArchivedMeetings] = useState(false)
  const [archivedMeetings, setArchivedMeetings] = useState<Meeting[]>([])
  const [loadingArchivedM, setLoadingArchivedM] = useState(false)

  const loadProjects = useCallback(async () => {
    setLoadingP(true)
    try {
      const res = await topmanApi.projects()
      setProjects(res.data)
    } catch {
      toast.error('Failed to load projects')
    } finally {
      setLoadingP(false)
    }
  }, [])

  const loadMeetings = useCallback(async () => {
    setLoadingM(true)
    try {
      const res = await topmanApi.meetings()
      setMeetings(res.data)
    } catch {
      toast.error('Failed to load meetings')
    } finally {
      setLoadingM(false)
    }
  }, [])

  const loadBoardMeetings = useCallback(async () => {
    setLoadingBM(true)
    try {
      const res = await topmanApi.boardMeetings()
      setBoardMeetings(res.data)
    } catch {
      toast.error('Failed to load board meetings')
    } finally {
      setLoadingBM(false)
    }
  }, [])

  const loadArchivedBoardMeetings = useCallback(async () => {
    setLoadingArchivedBM(true)
    try {
      const res = await topmanApi.boardMeetings({ include_archived: true })
      setArchivedBoardMeetings(res.data.filter((m: BoardMeeting) => m.is_archived))
    } catch {
      toast.error('Failed to load archived board meetings')
    } finally {
      setLoadingArchivedBM(false)
    }
  }, [])

  const toggleArchivedBoardMeetings = () => {
    const next = !showArchivedBoardMeetings
    setShowArchivedBoardMeetings(next)
    if (next) loadArchivedBoardMeetings()
  }

  const loadArchivedProjects = useCallback(async () => {
    setLoadingArchivedP(true)
    try {
      const res = await topmanApi.projects({ include_archived: true })
      setArchivedProjects(res.data.filter((p: Project) => p.is_archived))
    } catch {
      toast.error('Failed to load archived projects')
    } finally {
      setLoadingArchivedP(false)
    }
  }, [])

  const loadArchivedMeetings = useCallback(async () => {
    setLoadingArchivedM(true)
    try {
      const res = await topmanApi.meetings({ include_archived: true })
      setArchivedMeetings(res.data.filter((m: Meeting) => m.is_archived))
    } catch {
      toast.error('Failed to load archived meetings')
    } finally {
      setLoadingArchivedM(false)
    }
  }, [])

  const loadMous = useCallback(async () => {
    setLoadingMou(true)
    try {
      const res = await topmanApi.mous()
      setMous(res.data)
    } catch {
      toast.error('Failed to load MoUs')
    } finally {
      setLoadingMou(false)
    }
  }, [])

  const loadArchivedMous = useCallback(async () => {
    setLoadingArchivedMou(true)
    try {
      const res = await topmanApi.mous({ include_archived: true })
      setArchivedMous(res.data.filter((m: MoU) => m.is_archived))
    } catch {
      toast.error('Failed to load archived MoUs')
    } finally {
      setLoadingArchivedMou(false)
    }
  }, [])

  const toggleArchivedProjects = () => {
    const next = !showArchivedProjects
    setShowArchivedProjects(next)
    if (next) loadArchivedProjects()
  }

  const toggleArchivedMeetings = () => {
    const next = !showArchivedMeetings
    setShowArchivedMeetings(next)
    if (next) loadArchivedMeetings()
  }

  const toggleArchivedMous = () => {
    const next = !showArchivedMous
    setShowArchivedMous(next)
    if (next) loadArchivedMous()
  }

  const loadMgmtEvents = useCallback(async () => {
    setLoadingEvents(true)
    try {
      const res = await topmanApi.mgmtEvents()
      setMgmtEvents(res.data)
    } catch {
      toast.error('Failed to load management events')
    } finally {
      setLoadingEvents(false)
    }
  }, [])

  const loadArchivedMgmtEvents = useCallback(async () => {
    setLoadingArchivedEvents(true)
    try {
      const res = await topmanApi.mgmtEvents({ include_archived: true })
      setArchivedEvents(res.data.filter((e: ManagementEvent) => e.is_archived))
    } catch {
      toast.error('Failed to load archived events')
    } finally {
      setLoadingArchivedEvents(false)
    }
  }, [])

  const toggleArchivedEvents = () => {
    const next = !showArchivedEvents
    setShowArchivedEvents(next)
    if (next) loadArchivedMgmtEvents()
  }

  const loadRenewals = useCallback(async () => {
    setLoadingRenewals(true)
    try {
      const res = await topmanApi.renewals()
      const list: Renewal[] = res.data
      setRenewals(list)

      // Once-per-day toast reminder for renewals inside the notification window.
      const dueCount = list.filter(r => !r.is_renewed && r.days_left !== null && r.days_left <= RENEWAL_NOTICE_DAYS).length
      if (dueCount > 0) {
        const todayKey = new Date().toISOString().slice(0, 10)
        const seenKey = `renewalNotifSeen_${todayKey}`
        if (sessionStorage.getItem(seenKey) !== '1') {
          sessionStorage.setItem(seenKey, '1')
          toast(`${dueCount} renewal${dueCount !== 1 ? 's' : ''} need attention — check the Renewals & Reminders tab`, {
            icon: '⏰',
            duration: 6000,
          })
        }
      }
    } catch {
      toast.error('Failed to load renewals')
    } finally {
      setLoadingRenewals(false)
    }
  }, [])

  const loadArchivedRenewals = useCallback(async () => {
    setLoadingArchivedRenewals(true)
    try {
      const res = await topmanApi.renewals({ include_archived: true })
      setArchivedRenewals(res.data.filter((r: Renewal) => r.is_archived))
    } catch {
      toast.error('Failed to load archived renewals')
    } finally {
      setLoadingArchivedRenewals(false)
    }
  }, [])

  const toggleArchivedRenewals = () => {
    const next = !showArchivedRenewals
    setShowArchivedRenewals(next)
    if (next) loadArchivedRenewals()
  }

  useEffect(() => {
    loadProjects(); loadMeetings(); loadBoardMeetings(); loadMous(); loadMgmtEvents(); loadRenewals()
  }, [loadProjects, loadMeetings, loadBoardMeetings, loadMous, loadMgmtEvents, loadRenewals])

  // ── Project handlers
  const handleSaveProject = async (data: Partial<Project>) => {
    if (editProject) {
      await topmanApi.updateProject(editProject.id, data)
      toast.success('Project updated')
    } else {
      await topmanApi.createProject(data)
      toast.success('Project added')
    }
    await loadProjects()
  }

  const handleArchiveProject = async (p: Project) => {
    if (!confirm(`Archive project "${p.title}"?`)) return
    try {
      await topmanApi.archiveProject(p.id)
      toast.success('Project archived')
      await loadProjects()
      if (showArchivedProjects) loadArchivedProjects()
    } catch {
      toast.error('Failed to archive project')
    }
  }

  const handleRestoreProject = async (p: Project) => {
    try {
      await topmanApi.restoreProject(p.id); toast.success('Project restored'); await loadProjects(); loadArchivedProjects()
    } catch { toast.error('Failed to restore project') }
  }

  const handleDeleteProject = async (p: Project) => {
    if (!confirm(`Permanently delete "${p.title}"? This cannot be undone.`)) return
    try {
      await topmanApi.deleteProject(p.id); toast.success('Project deleted'); loadArchivedProjects()
    } catch { toast.error('Failed to delete project') }
  }

  // ── Meeting handlers
  const handleSaveMeeting = async (data: Record<string, unknown>, participants?: { participant_type: 'staff' | 'external'; user_id?: number; name?: string }[]) => {
    if (editMeeting) {
      await topmanApi.updateMeeting(editMeeting.id, data)
      toast.success('Meeting updated')
      await loadMeetings()
    } else {
      const res = await topmanApi.createMeeting(data)
      const newMeetingId = res.data.id
      for (const p of participants ?? []) {
        await topmanApi.addParticipant(newMeetingId, p)
      }
      toast.success('Meeting added')
      await loadMeetings()
    }
  }

  const handleRestoreMeeting = async (m: Meeting) => {
    try {
      await topmanApi.restoreMeeting(m.id); toast.success('Meeting restored'); await loadMeetings(); loadArchivedMeetings()
    } catch { toast.error('Failed to restore meeting') }
  }

  const handleDeleteMeeting = async (m: Meeting) => {
    if (!confirm(`Permanently delete meeting with "${m.meeting_with}"? This cannot be undone.`)) return
    try {
      await topmanApi.deleteMeeting(m.id); toast.success('Meeting deleted'); loadArchivedMeetings()
    } catch { toast.error('Failed to delete meeting') }
  }

  const handleArchiveMeeting = async (m: Meeting) => {
    if (!confirm(`Archive meeting with "${m.meeting_with}"?`)) return
    try {
      await topmanApi.archiveMeeting(m.id)
      toast.success('Meeting archived')
      await loadMeetings()
      if (showArchivedMeetings) loadArchivedMeetings()
    } catch {
      toast.error('Failed to archive meeting')
    }
  }

  // ── Board Meeting handlers
  const handleSaveBoardMeeting = async (data: Record<string, unknown>) => {
    try {
      await topmanApi.createBoardMeeting(data)
      toast.success('Board meeting added')
      await loadBoardMeetings()
    } catch {
      toast.error('Failed to save board meeting')
    }
  }

  const handleRestoreBoardMeeting = async (m: BoardMeeting) => {
    try {
      await topmanApi.restoreBoardMeeting(m.id); toast.success('Board meeting restored'); await loadBoardMeetings(); loadArchivedBoardMeetings()
    } catch { toast.error('Failed to restore board meeting') }
  }

  const handleDeleteBoardMeeting = async (m: BoardMeeting) => {
    if (!confirm(`Permanently delete this board meeting (${fmtDate(m.date)})? This cannot be undone.`)) return
    try {
      await topmanApi.deleteBoardMeeting(m.id); toast.success('Board meeting deleted'); loadArchivedBoardMeetings()
    } catch { toast.error('Failed to delete board meeting') }
  }

  const handleArchiveBoardMeeting = async (m: BoardMeeting) => {
    if (!confirm(`Archive this board meeting (${fmtDate(m.date)})?`)) return
    try {
      await topmanApi.archiveBoardMeeting(m.id)
      toast.success('Board meeting archived')
      await loadBoardMeetings()
      if (showArchivedBoardMeetings) loadArchivedBoardMeetings()
    } catch {
      toast.error('Failed to archive board meeting')
    }
  }

  const openBmPptPicker = (id: number) => {
    bmPptTargetId.current = id
    bmPptInputRef.current?.click()
  }

  const handleBmPptFile = async (file: File) => {
    const id = bmPptTargetId.current
    if (!id) return
    const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
    if (ext !== '.ppt' && ext !== '.pptx') { toast.error('Only .ppt or .pptx files are allowed'); return }
    setUploadingBmPptId(id)
    try {
      await topmanApi.uploadBoardMeetingPpt(id, file)
      toast.success('Presentation attached')
      await loadBoardMeetings()
    } catch {
      toast.error('Failed to upload presentation')
    } finally {
      setUploadingBmPptId(null)
      if (bmPptInputRef.current) bmPptInputRef.current.value = ''
    }
  }

  const removeBmPpt = async (id: number) => {
    if (!confirm('Remove the attached presentation?')) return
    try {
      await topmanApi.deleteBoardMeetingPpt(id)
      toast.success('Presentation removed')
      await loadBoardMeetings()
    } catch {
      toast.error('Failed to remove presentation')
    }
  }

  // ── MoU handlers
  const handleSaveMou = async (data: Partial<MoU>) => {
    try {
      if (editMou) {
        await topmanApi.updateMou(editMou.id, data)
        toast.success('MoU updated')
      } else {
        await topmanApi.createMou(data)
        toast.success('MoU created')
      }
      await loadMous()
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      toast.error(msg ? `Failed to save MoU: ${msg}` : 'Failed to save MoU')
      throw err
    }
  }

  const handleArchiveMou = async (m: MoU) => {
    if (!confirm(`Archive this MoU (${m.party_type}, ${fmtDate(m.date)})?`)) return
    try {
      await topmanApi.archiveMou(m.id)
      toast.success('MoU archived')
      await loadMous()
      if (showArchivedMous) loadArchivedMous()
    } catch {
      toast.error('Failed to archive MoU')
    }
  }

  const handleRestoreMou = async (m: MoU) => {
    try {
      await topmanApi.restoreMou(m.id)
      toast.success('MoU restored')
      await loadMous()
      loadArchivedMous()
    } catch {
      toast.error('Failed to restore MoU')
    }
  }

  const handleDeleteMou = async (m: MoU) => {
    if (!confirm(`Permanently delete this MoU (${m.party_type}, ${fmtDate(m.date)})? This cannot be undone.`)) return
    try {
      await topmanApi.deleteMou(m.id)
      toast.success('MoU deleted')
      loadArchivedMous()
    } catch {
      toast.error('Failed to delete MoU')
    }
  }

  // ── Management Event handlers
  const handleSaveMgmtEvent = async (data: Partial<ManagementEvent>, picFile: File | null) => {
    try {
      let eventId: number
      if (editEvent) {
        await topmanApi.updateMgmtEvent(editEvent.id, data)
        eventId = editEvent.id
        toast.success('Event updated')
      } else {
        const res = await topmanApi.createMgmtEvent(data)
        eventId = res.data.id
        toast.success('Event created')
      }
      if (picFile) {
        await topmanApi.uploadMgmtEventPicture(eventId, picFile)
      }
      await loadMgmtEvents()
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      toast.error(msg ? `Failed to save event: ${msg}` : 'Failed to save event')
      throw err
    }
  }

  const handleArchiveMgmtEvent = async (e: ManagementEvent) => {
    if (!confirm(`Archive event "${e.title}"?`)) return
    try {
      await topmanApi.archiveMgmtEvent(e.id)
      toast.success('Event archived')
      await loadMgmtEvents()
      if (showArchivedEvents) loadArchivedMgmtEvents()
    } catch {
      toast.error('Failed to archive event')
    }
  }

  const handleRestoreMgmtEvent = async (e: ManagementEvent) => {
    try {
      await topmanApi.restoreMgmtEvent(e.id)
      toast.success('Event restored')
      await loadMgmtEvents()
      loadArchivedMgmtEvents()
    } catch {
      toast.error('Failed to restore event')
    }
  }

  const handleDeleteMgmtEvent = async (e: ManagementEvent) => {
    if (!confirm(`Permanently delete "${e.title}"? This cannot be undone.`)) return
    try {
      await topmanApi.deleteMgmtEvent(e.id)
      toast.success('Event deleted')
      loadArchivedMgmtEvents()
    } catch {
      toast.error('Failed to delete event')
    }
  }

  // ── Renewal handlers
  const handleSaveRenewal = async (data: Partial<Renewal>) => {
    try {
      if (editRenewal) {
        await topmanApi.updateRenewal(editRenewal.id, data)
        toast.success('Renewal updated')
      } else {
        await topmanApi.createRenewal(data)
        toast.success('Renewal added')
      }
      await loadRenewals()
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      toast.error(msg ? `Failed to save renewal: ${msg}` : 'Failed to save renewal')
      throw err
    }
  }

  const handleMarkRenewed = async (r: Renewal) => {
    if (!confirm('Mark this item as "Renewed and Active"? The countdown and flashing will stop.')) return
    try {
      const today = new Date().toISOString().slice(0, 10)
      await topmanApi.updateRenewal(r.id, { is_renewed: true, renewed_on: today })
      toast.success('Marked as Renewed and Active')
      await loadRenewals()
    } catch {
      toast.error('Failed to update renewal')
    }
  }

  const handleReopenRenewal = async (r: Renewal) => {
    if (!confirm('Reopen this renewal for a new cycle? The status will resume counting down to the expiry date.')) return
    try {
      await topmanApi.updateRenewal(r.id, { is_renewed: false, renewed_on: null })
      toast.success('Renewal reopened')
      await loadRenewals()
    } catch {
      toast.error('Failed to reopen renewal')
    }
  }

  const handleArchiveRenewal = async (r: Renewal) => {
    if (!confirm('Archive this renewal item?')) return
    try {
      await topmanApi.archiveRenewal(r.id)
      toast.success('Renewal archived')
      await loadRenewals()
      if (showArchivedRenewals) loadArchivedRenewals()
    } catch {
      toast.error('Failed to archive renewal')
    }
  }

  const handleRestoreRenewal = async (r: Renewal) => {
    try {
      await topmanApi.restoreRenewal(r.id)
      toast.success('Renewal restored')
      await loadRenewals()
      loadArchivedRenewals()
    } catch {
      toast.error('Failed to restore renewal')
    }
  }

  const handleDeleteRenewal = async (r: Renewal) => {
    if (!confirm('Permanently delete this renewal item? This cannot be undone.')) return
    try {
      await topmanApi.deleteRenewal(r.id)
      toast.success('Renewal deleted')
      loadArchivedRenewals()
    } catch {
      toast.error('Failed to delete renewal')
    }
  }

  const renewalsDueCount = renewals.filter(
    r => !r.is_renewed && r.days_left !== null && r.days_left <= RENEWAL_NOTICE_DAYS
  ).length

  return (
    <div className="space-y-4">
      {/* ── Tab bar ────────────────────────────────────────── */}
      <div className="border-b border-gray-200 overflow-x-auto">
        <div className="flex min-w-max">
          <button
            onClick={() => setActiveTab('meetings')}
            className={`px-5 py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'meetings'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
            }`}
          >
            Meetings
            {meetings.length > 0 && (
              <span className={`ml-2 text-xs px-1.5 py-0.5 rounded-full ${activeTab === 'meetings' ? 'bg-blue-100 text-blue-600' : 'bg-gray-100 text-gray-500'}`}>
                {meetings.length}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('projects')}
            className={`px-5 py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'projects'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
            }`}
          >
            Projects
            {projects.length > 0 && (
              <span className={`ml-2 text-xs px-1.5 py-0.5 rounded-full ${activeTab === 'projects' ? 'bg-blue-100 text-blue-600' : 'bg-gray-100 text-gray-500'}`}>
                {projects.length}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('mou')}
            className={`px-5 py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'mou'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
            }`}
          >
            MoU
            {mous.length > 0 && (
              <span className={`ml-2 text-xs px-1.5 py-0.5 rounded-full ${activeTab === 'mou' ? 'bg-blue-100 text-blue-600' : 'bg-gray-100 text-gray-500'}`}>
                {mous.length}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('events')}
            className={`px-5 py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'events'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
            }`}
          >
            Management Events
            {mgmtEvents.length > 0 && (
              <span className={`ml-2 text-xs px-1.5 py-0.5 rounded-full ${activeTab === 'events' ? 'bg-blue-100 text-blue-600' : 'bg-gray-100 text-gray-500'}`}>
                {mgmtEvents.length}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('renewals')}
            className={`px-5 py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'renewals'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
            }`}
          >
            Renewals &amp; Reminders
            {renewalsDueCount > 0 ? (
              <span className="ml-2 text-xs px-1.5 py-0.5 rounded-full bg-red-100 text-red-600 font-semibold animate-pulse">
                {renewalsDueCount}
              </span>
            ) : renewals.length > 0 && (
              <span className={`ml-2 text-xs px-1.5 py-0.5 rounded-full ${activeTab === 'renewals' ? 'bg-blue-100 text-blue-600' : 'bg-gray-100 text-gray-500'}`}>
                {renewals.length}
              </span>
            )}
          </button>
          {isAdmin && (
            <button
              onClick={() => setActiveTab('contacts')}
              className={`px-5 py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                activeTab === 'contacts'
                  ? 'border-blue-600 text-blue-600'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
              }`}
            >
              Contacts
            </button>
          )}
          {isAdmin && (
            <button
              onClick={() => setActiveTab('my_tasks')}
              className={`px-5 py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                activeTab === 'my_tasks'
                  ? 'border-blue-600 text-blue-600'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
              }`}
            >
              My Tasks
            </button>
          )}
        </div>
      </div>

      {/* ── Meetings tab ───────────────────────────────────── */}
      {activeTab === 'meetings' && (
        <section>
          {/* ── Board Meeting (collapsible) ───────────────────── */}
          <div className="mb-6">
            <div className="flex items-center justify-between mb-3">
              <button
                onClick={() => setShowBoardMeetingTable(v => !v)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
              >
                {showBoardMeetingTable ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                Board Meeting
                {boardMeetings.length > 0 && (
                  <span className="ml-1 text-xs px-1.5 py-0.5 rounded-full bg-white/20">{boardMeetings.length}</span>
                )}
              </button>
              {showBoardMeetingTable && (
                <button
                  onClick={() => { setEditBoardMeeting(null); setShowBoardMeetingForm(true) }}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-sm border rounded-lg hover:bg-gray-50"
                >
                  <Plus size={14} /> Add Board Meeting
                </button>
              )}
            </div>

            {showBoardMeetingTable && (
              <>
                <input
                  ref={bmPptInputRef}
                  type="file"
                  accept=".ppt,.pptx"
                  className="hidden"
                  onChange={e => { const f = e.target.files?.[0]; if (f) handleBmPptFile(f) }}
                />
                <DualScrollX className="bg-white rounded-xl border border-gray-200">
                  {loadingBM ? (
                    <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
                  ) : boardMeetings.length === 0 ? (
                    <div className="p-8 text-center text-gray-400 text-sm">No board meetings yet. Click "Add Board Meeting" to get started.</div>
                  ) : (
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                          <th className="px-4 py-3 text-left w-8">#</th>
                          <th className="px-4 py-3 text-left">Date</th>
                          <th className="px-4 py-3 text-left">Attended By</th>
                          <th className="px-4 py-3 text-left">Points Discussed</th>
                          <th className="px-4 py-3 text-center">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {boardMeetings.map((bm, i) => (
                          <tr key={bm.id} className="hover:bg-gray-50">
                            <td className="px-4 py-3 text-gray-400">{i + 1}</td>
                            <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fmtDate(bm.date)}</td>
                            <td className="px-4 py-3 text-gray-600 max-w-[220px]">
                              {(bm.participants ?? []).length === 0 ? (
                                <span className="text-gray-300">—</span>
                              ) : (
                                <div className="flex flex-wrap gap-1">
                                  {(bm.participants ?? []).map(p => (
                                    <span key={p.id} className={`text-xs px-1.5 py-0.5 rounded-full ${p.participant_type === 'staff' ? 'bg-blue-50 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                                      {p.name}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-gray-500 max-w-xs"><RichDisplay content={bm.points_discussed} compact /></td>
                            <td className="px-4 py-3">
                              <div className="flex items-center justify-center gap-2 flex-wrap">
                                <button
                                  onClick={() => setViewBoardMeeting(bm)}
                                  className="flex items-center gap-1 px-2 py-1 text-xs text-gray-600 border border-gray-200 rounded hover:bg-gray-50"
                                >
                                  <Eye size={11} /> View
                                </button>
                                <button
                                  onClick={() => setEditBoardMeeting(bm)}
                                  className="flex items-center gap-1 px-2 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50"
                                >
                                  <Pencil size={11} /> Edit
                                </button>
                                {bm.ppt_url ? (
                                  <>
                                    <button
                                      onClick={() => window.open(bm.ppt_url!, '_blank', 'noopener,noreferrer')}
                                      className="flex items-center gap-1 px-2 py-1 text-xs text-purple-700 border border-purple-200 rounded hover:bg-purple-50"
                                      title="Open the attached presentation in a new window"
                                    >
                                      <ExternalLink size={11} /> PPT
                                    </button>
                                    <button
                                      onClick={() => removeBmPpt(bm.id)}
                                      className="text-red-400 hover:text-red-600"
                                      title="Remove attached presentation"
                                    >
                                      <Trash2 size={11} />
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    onClick={() => openBmPptPicker(bm.id)}
                                    disabled={uploadingBmPptId === bm.id}
                                    className="flex items-center gap-1 px-2 py-1 text-xs text-gray-600 border border-gray-200 rounded hover:bg-gray-50 disabled:opacity-50"
                                    title="Attach a PowerPoint file to this board meeting"
                                  >
                                    <Paperclip size={11} /> {uploadingBmPptId === bm.id ? '…' : 'PPT'}
                                  </button>
                                )}
                                <button
                                  onClick={() => handleArchiveBoardMeeting(bm)}
                                  className="flex items-center gap-1 px-2 py-1 text-xs text-orange-600 border border-orange-200 rounded hover:bg-orange-50"
                                >
                                  <Archive size={11} /> Archive
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </DualScrollX>

                {/* View Archived Board Meetings */}
                <div className="mt-2 flex justify-end">
                  <button
                    onClick={toggleArchivedBoardMeetings}
                    className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-600"
                  >
                    <Archive size={12} />
                    {showArchivedBoardMeetings ? 'Hide Archived Items' : 'View Archived Items'}
                    {showArchivedBoardMeetings && archivedBoardMeetings.length > 0 && (
                      <span className="bg-gray-200 text-gray-500 rounded-full px-1.5 py-0.5">{archivedBoardMeetings.length}</span>
                    )}
                  </button>
                </div>
                {showArchivedBoardMeetings && (
                  <DualScrollX className="mt-1 bg-gray-50 rounded-xl border border-dashed border-gray-300">
                    {loadingArchivedBM ? (
                      <div className="p-6 text-center text-gray-400 text-sm">Loading archived…</div>
                    ) : archivedBoardMeetings.length === 0 ? (
                      <div className="p-6 text-center text-gray-400 text-sm">No archived board meetings.</div>
                    ) : (
                      <table className="w-full text-sm opacity-70">
                        <thead>
                          <tr className="border-b text-xs text-gray-400 uppercase tracking-wide">
                            <th className="px-4 py-2 text-left w-8">#</th>
                            <th className="px-4 py-2 text-left">Date</th>
                            <th className="px-4 py-2 text-left">Attended By</th>
                            <th className="px-4 py-2 text-left">Points Discussed</th>
                            <th className="px-4 py-2 text-left"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {archivedBoardMeetings.map((bm, i) => (
                            <tr key={bm.id} className="text-gray-400">
                              <td className="px-4 py-2">{i + 1}</td>
                              <td className="px-4 py-2 whitespace-nowrap">{fmtDate(bm.date)}</td>
                              <td className="px-4 py-2 max-w-[220px]">
                                {(bm.participants ?? []).map(p => p.name).filter(Boolean).join(', ') || '—'}
                              </td>
                              <td className="px-4 py-2 max-w-xs truncate">{bm.points_discussed ? 'See details' : '—'}</td>
                              <td className="px-4 py-2">
                                <div className="flex gap-1">
                                  <button onClick={() => handleRestoreBoardMeeting(bm)} title="Restore"
                                    className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium">
                                    <RotateCcw size={10} /> Restore
                                  </button>
                                  <button onClick={() => handleDeleteBoardMeeting(bm)} title="Delete"
                                    className="flex items-center gap-1 px-2 py-1 text-xs bg-red-50 text-red-600 rounded hover:bg-red-100 font-medium">
                                    <Trash2 size={10} /> Delete
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </DualScrollX>
                )}
              </>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 mb-3">
            <label htmlFor="meetings-view-mode" className="text-xs font-semibold text-gray-500 uppercase tracking-wide">View</label>
            <select
              id="meetings-view-mode"
              value={meetingsView}
              onChange={e => setMeetingsView(e.target.value as MeetingsViewMode)}
              className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="normal">Normal</option>
              <option value="flow">Flow Diagram</option>
            </select>
            <button
              onClick={() => { setEditMeeting(null); setShowMeetingForm(true) }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
            >
              <Plus size={14} /> Add Meeting
            </button>
          </div>
          {loadingM ? (
            <DualScrollX className="bg-white rounded-xl border border-gray-200">
              <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
            </DualScrollX>
          ) : meetings.length === 0 ? (
            <DualScrollX className="bg-white rounded-xl border border-gray-200">
              <div className="p-8 text-center text-gray-400 text-sm">No meetings yet. Click "Add Meeting" to get started.</div>
            </DualScrollX>
          ) : (() => {
            const sortRows = (rows: Meeting[]) => [...rows].sort((a, b) => {
              let cmp = 0
              switch (meetingsSortKey) {
                case 'date_time': cmp = dateCmp(a.latest_date_time, b.latest_date_time); break
                case 'meeting_with': cmp = strCmp(a.meeting_with, b.meeting_with); break
                case 'status': cmp = strCmp(a.status, b.status); break
              }
              return meetingsSortDir === 'asc' ? cmp : -cmp
            })

            const now = Date.now()
            const upcoming = sortRows(meetings.filter(m => !m.latest_date_time || new Date(m.latest_date_time).getTime() >= now))
            const completed = sortRows(meetings.filter(m => m.latest_date_time && new Date(m.latest_date_time).getTime() < now))

            const nextUpcomingId = upcoming.reduce<Meeting | null>((best, m) => {
              if (!m.latest_date_time) return best
              if (!best || !best.latest_date_time) return m
              return new Date(m.latest_date_time).getTime() < new Date(best.latest_date_time).getTime() ? m : best
            }, null)?.id

            const renderMeetingsTable = (rows: Meeting[]) => (
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                    <th className="px-4 py-3 text-left w-8">#</th>
                    <ThSort label="Date & Time" sortKey="date_time" activeKey={meetingsSortKey} dir={meetingsSortDir} onClick={toggleMeetingsSort} />
                    <ThSort label="Meeting With" sortKey="meeting_with" activeKey={meetingsSortKey} dir={meetingsSortDir} onClick={toggleMeetingsSort} />
                    <th className="px-4 py-3 text-left">Participants</th>
                    <th className="px-4 py-3 text-left">Details</th>
                    <ThSort label="Status" sortKey="status" activeKey={meetingsSortKey} dir={meetingsSortDir} onClick={toggleMeetingsSort} />
                    <th className="px-4 py-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {rows.map((m, i) => (
                    <tr key={m.id} className={m.id === nextUpcomingId ? 'bg-orange-50 hover:bg-orange-100' : 'hover:bg-gray-50'}>
                      <td className="px-4 py-3 text-gray-400">{i + 1}</td>
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fmtDateTime(m.latest_date_time)}</td>
                      <td className="px-4 py-3 font-medium text-gray-800">{m.meeting_with}</td>
                      <td className="px-4 py-3 text-gray-600 max-w-[180px]">
                        {(m.participants ?? []).length === 0 ? (
                          <span className="text-gray-300">—</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {(m.participants ?? []).map(p => (
                              <span key={p.id} className={`text-xs px-1.5 py-0.5 rounded-full ${p.participant_type === 'staff' ? 'bg-blue-50 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                                {p.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-gray-500 max-w-xs"><RichDisplay content={m.latest_details} compact /></td>
                      <td className="px-4 py-3"><StatusBadge status={m.status} /></td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => setDetailMeeting(m)}
                            className="flex items-center gap-1 px-2 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50"
                          >
                            <Pencil size={11} /> Edit
                          </button>
                          <button
                            onClick={() => handleArchiveMeeting(m)}
                            className="flex items-center gap-1 px-2 py-1 text-xs text-orange-600 border border-orange-200 rounded hover:bg-orange-50"
                          >
                            <Archive size={11} /> Archive
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )

            const renderMeetingsFlow = (rows: Meeting[], past: boolean) => (
              <SerpentineFlow
                items={rows}
                cols={meetingsCols}
                keyOf={m => m.id}
                render={(m, i) => (
                  <MeetingFlowCard
                    meeting={m}
                    step={i + 1}
                    past={past}
                    highlight={m.id === nextUpcomingId}
                    onEdit={setDetailMeeting}
                    onArchive={handleArchiveMeeting}
                  />
                )}
              />
            )

            const flowHeading = (label: string, count: number) => (
              <div className="flex items-center gap-2 mb-3 text-xs">
                <span className="font-semibold text-gray-500 uppercase tracking-wide">{label}</span>
                <span className="h-px flex-1 bg-gray-200" />
                <span className="text-gray-400">{count} meeting{count === 1 ? '' : 's'}</span>
              </div>
            )

            if (meetingsView === 'flow') {
              return (
                <div ref={setMeetingsFlowEl}>
                  {flowHeading('Current & Upcoming', upcoming.length)}
                  {upcoming.length === 0 ? (
                    <div className="bg-white rounded-xl border border-gray-200 p-6 mb-6 text-center text-gray-400 text-sm">No current or upcoming meetings.</div>
                  ) : (
                    <div className="mb-6">{renderMeetingsFlow(upcoming, false)}</div>
                  )}

                  {flowHeading('Completed', completed.length)}
                  {completed.length === 0 ? (
                    <div className="bg-white rounded-xl border border-gray-200 p-6 text-center text-gray-400 text-sm">No completed meetings.</div>
                  ) : renderMeetingsFlow(completed, true)}
                </div>
              )
            }

            return (
              <>
                <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Current &amp; Upcoming</div>
                <DualScrollX className="bg-white rounded-xl border border-gray-200 mb-6">
                  {upcoming.length === 0 ? (
                    <div className="p-6 text-center text-gray-400 text-sm">No current or upcoming meetings.</div>
                  ) : renderMeetingsTable(upcoming)}
                </DualScrollX>

                <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Completed</div>
                <DualScrollX className="bg-white rounded-xl border border-gray-200">
                  {completed.length === 0 ? (
                    <div className="p-6 text-center text-gray-400 text-sm">No completed meetings.</div>
                  ) : renderMeetingsTable(completed)}
                </DualScrollX>
              </>
            )
          })()}

          {/* View Archived Meetings */}
          <div className="mt-2 flex justify-end">
            <button
              onClick={toggleArchivedMeetings}
              className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-600"
            >
              <Archive size={12} />
              {showArchivedMeetings ? 'Hide Archived Items' : 'View Archived Items'}
              {showArchivedMeetings && archivedMeetings.length > 0 && (
                <span className="bg-gray-200 text-gray-500 rounded-full px-1.5 py-0.5">{archivedMeetings.length}</span>
              )}
            </button>
          </div>
          {showArchivedMeetings && (
            <DualScrollX className="mt-1 bg-gray-50 rounded-xl border border-dashed border-gray-300">
              {loadingArchivedM ? (
                <div className="p-6 text-center text-gray-400 text-sm">Loading archived…</div>
              ) : archivedMeetings.length === 0 ? (
                <div className="p-6 text-center text-gray-400 text-sm">No archived meetings.</div>
              ) : (
                <table className="w-full text-sm opacity-70">
                  <thead>
                    <tr className="border-b text-xs text-gray-400 uppercase tracking-wide">
                      <th className="px-4 py-2 text-left w-8">#</th>
                      <th className="px-4 py-2 text-left">Date &amp; Time</th>
                      <th className="px-4 py-2 text-left">Meeting With</th>
                      <th className="px-4 py-2 text-left">Details</th>
                      <th className="px-4 py-2 text-left">Status</th>
                      <th className="px-4 py-2 text-left"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {archivedMeetings.map((m, i) => (
                      <tr key={m.id} className="text-gray-400">
                        <td className="px-4 py-2">{i + 1}</td>
                        <td className="px-4 py-2 whitespace-nowrap">{fmtDateTime(m.latest_date_time)}</td>
                        <td className="px-4 py-2 font-medium line-through">{m.meeting_with}</td>
                        <td className="px-4 py-2 max-w-xs truncate">{m.latest_details ?? '—'}</td>
                        <td className="px-4 py-2"><StatusBadge status={m.status} /></td>
                        <td className="px-4 py-2">
                          <div className="flex gap-1">
                            <button onClick={() => handleRestoreMeeting(m)} title="Restore"
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium">
                              <RotateCcw size={10} /> Restore
                            </button>
                            <button onClick={() => handleDeleteMeeting(m)} title="Delete"
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-red-50 text-red-600 rounded hover:bg-red-100 font-medium">
                              <Trash2 size={10} /> Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </DualScrollX>
          )}
        </section>
      )}

      {/* ── Projects tab ───────────────────────────────────── */}
      {activeTab === 'projects' && (
        <section>
          {(() => {
            const totalValue = projects.reduce((s, p) => s + (evalFormula(p.project_value) ?? 0), 0)
            const totalCost = projects.reduce((s, p) => s + (evalFormula(p.projected_cost) ?? 0), 0)
            const totalProfit = totalValue - totalCost
            return (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
                <div className="card border-l-4 border-purple-500">
                  <div className="text-xs text-gray-500 font-semibold uppercase mb-1">Total Project Value</div>
                  <div className="text-2xl font-bold text-purple-600">{fmtINR(totalValue)}</div>
                </div>
                <div className="card border-l-4 border-red-400">
                  <div className="text-xs text-gray-500 font-semibold uppercase mb-1">Total Projected Cost</div>
                  <div className="text-2xl font-bold text-red-500">{fmtINR(totalCost)}</div>
                </div>
                <div className="card border-l-4 border-blue-500">
                  <div className="text-xs text-gray-500 font-semibold uppercase mb-1">Total Profit</div>
                  <div className={`text-2xl font-bold ${totalProfit >= 0 ? 'text-green-700' : 'text-red-600'}`}>{fmtINR(totalProfit)}</div>
                </div>
              </div>
            )
          })()}
          <div className="flex justify-end mb-3">
            <button
              onClick={() => { setEditProject(null); setShowProjectForm(true) }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
            >
              <Plus size={14} /> Add Project
            </button>
          </div>
          <DualScrollX className="bg-white rounded-xl border border-gray-200">
            {loadingP ? (
              <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
            ) : projects.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-sm">No projects yet. Click "Add Project" to get started.</div>
            ) : (() => {
              const sortedProjects = [...projects].sort((a, b) => {
                let cmp = 0
                switch (projectsSortKey) {
                  case 'start_date': cmp = dateCmp(a.start_date, b.start_date); break
                  case 'title': cmp = strCmp(a.title, b.title); break
                  case 'developed_for': cmp = strCmp(a.developed_for, b.developed_for); break
                  case 'lead_owner_name': cmp = strCmp(a.lead_owner_name, b.lead_owner_name); break
                  case 'project_lead_name': cmp = strCmp(a.project_lead_name, b.project_lead_name); break
                  case 'due_date': cmp = dateCmp(a.due_date, b.due_date); break
                  case 'status': cmp = strCmp(a.status, b.status); break
                }
                return projectsSortDir === 'asc' ? cmp : -cmp
              })
              return (
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                    <th className="px-4 py-3 text-left w-8">#</th>
                    <ThSort label="Start Date" sortKey="start_date" activeKey={projectsSortKey} dir={projectsSortDir} onClick={toggleProjectsSort} />
                    <ThSort label="Title" sortKey="title" activeKey={projectsSortKey} dir={projectsSortDir} onClick={toggleProjectsSort} />
                    <th className="px-4 py-3 text-left">Description</th>
                    <ThSort label="Client" sortKey="developed_for" activeKey={projectsSortKey} dir={projectsSortDir} onClick={toggleProjectsSort} />
                    <ThSort label="Lead Owner" sortKey="lead_owner_name" activeKey={projectsSortKey} dir={projectsSortDir} onClick={toggleProjectsSort} />
                    <ThSort label="Development" sortKey="project_lead_name" activeKey={projectsSortKey} dir={projectsSortDir} onClick={toggleProjectsSort} />
                    <th className="px-4 py-3 text-left">Project Value</th>
                    <th className="px-4 py-3 text-left">Projected Cost</th>
                    <th className="px-4 py-3 text-left">Profit</th>
                    <ThSort label="Due Date" sortKey="due_date" activeKey={projectsSortKey} dir={projectsSortDir} onClick={toggleProjectsSort} />
                    <ThSort label="Status" sortKey="status" activeKey={projectsSortKey} dir={projectsSortDir} onClick={toggleProjectsSort} />
                    <th className="px-4 py-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {sortedProjects.map((p, i) => {
                    const valueVal = evalFormula(p.project_value)
                    const hasValueText = !!p.project_value?.trim()
                    const costVal = evalFormula(p.projected_cost)
                    const hasCostText = !!p.projected_cost?.trim()
                    return (
                    <tr key={p.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3 text-gray-400">{i + 1}</td>
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fmtDate(p.start_date)}</td>
                      <td className="px-4 py-3 font-medium text-gray-800" title={p.remarks || undefined}>{p.title}</td>
                      <td className="px-4 py-3 text-gray-500 max-w-xs"><RichDisplay content={p.description} compact /></td>
                      <td className="px-4 py-3 text-gray-600">{p.developed_for ?? '—'}</td>
                      <td className="px-4 py-3 text-gray-600">{p.lead_owner_name ?? '—'}</td>
                      <td className="px-4 py-3 text-gray-600">{p.project_lead_name ?? '—'}</td>
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap" title={p.project_value || undefined}>
                        {hasValueText && valueVal === null ? <span className="text-red-500">Invalid formula</span> : fmtINR(valueVal)}
                      </td>
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap" title={p.projected_cost || undefined}>
                        {hasCostText && costVal === null ? <span className="text-red-500">Invalid formula</span> : fmtINR(costVal)}
                      </td>
                      <td className={`px-4 py-3 whitespace-nowrap font-medium ${
                        valueVal === null && costVal === null ? 'text-gray-400' :
                        (valueVal ?? 0) - (costVal ?? 0) < 0 ? 'text-red-600' : 'text-green-700'
                      }`}>
                        {valueVal === null && costVal === null ? '—' : fmtINR((valueVal ?? 0) - (costVal ?? 0))}
                      </td>
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fmtDate(p.due_date)}</td>
                      <td className="px-4 py-3"><StatusBadge status={p.status} /></td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => { setEditProject(p); setShowProjectForm(true) }}
                            className="flex items-center gap-1 px-2 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50"
                          >
                            <Pencil size={11} /> Edit
                          </button>
                          <button
                            onClick={() => handleArchiveProject(p)}
                            className="flex items-center gap-1 px-2 py-1 text-xs text-orange-600 border border-orange-200 rounded hover:bg-orange-50"
                          >
                            <Archive size={11} /> Archive
                          </button>
                        </div>
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
              )
            })()}
          </DualScrollX>

          {/* View Archived Projects */}
          <div className="mt-2 flex justify-end">
            <button
              onClick={toggleArchivedProjects}
              className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-600"
            >
              <Archive size={12} />
              {showArchivedProjects ? 'Hide Archived Items' : 'View Archived Items'}
              {showArchivedProjects && archivedProjects.length > 0 && (
                <span className="bg-gray-200 text-gray-500 rounded-full px-1.5 py-0.5">{archivedProjects.length}</span>
              )}
            </button>
          </div>
          {showArchivedProjects && (
            <DualScrollX className="mt-1 bg-gray-50 rounded-xl border border-dashed border-gray-300">
              {loadingArchivedP ? (
                <div className="p-6 text-center text-gray-400 text-sm">Loading archived…</div>
              ) : archivedProjects.length === 0 ? (
                <div className="p-6 text-center text-gray-400 text-sm">No archived projects.</div>
              ) : (
                <table className="w-full text-sm opacity-70">
                  <thead>
                    <tr className="border-b text-xs text-gray-400 uppercase tracking-wide">
                      <th className="px-4 py-2 text-left w-8">#</th>
                      <th className="px-4 py-2 text-left">Start Date</th>
                      <th className="px-4 py-2 text-left">Title</th>
                      <th className="px-4 py-2 text-left">Description</th>
                      <th className="px-4 py-2 text-left">Client</th>
                      <th className="px-4 py-2 text-left">Lead Owner</th>
                      <th className="px-4 py-2 text-left">Development</th>
                      <th className="px-4 py-2 text-left">Project Value</th>
                      <th className="px-4 py-2 text-left">Projected Cost</th>
                      <th className="px-4 py-2 text-left">Profit</th>
                      <th className="px-4 py-2 text-left">Due Date</th>
                      <th className="px-4 py-2 text-left">Status</th>
                      <th className="px-4 py-2 text-left"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {archivedProjects.map((p, i) => {
                      const valueVal = evalFormula(p.project_value)
                      const costVal = evalFormula(p.projected_cost)
                      return (
                      <tr key={p.id} className="text-gray-400">
                        <td className="px-4 py-2">{i + 1}</td>
                        <td className="px-4 py-2 whitespace-nowrap">{fmtDate(p.start_date)}</td>
                        <td className="px-4 py-2 font-medium line-through" title={p.remarks || undefined}>{p.title}</td>
                        <td className="px-4 py-2 max-w-xs truncate">{p.description ?? '—'}</td>
                        <td className="px-4 py-2">{p.developed_for ?? '—'}</td>
                        <td className="px-4 py-2">{p.lead_owner_name ?? '—'}</td>
                        <td className="px-4 py-2">{p.project_lead_name ?? '—'}</td>
                        <td className="px-4 py-2 whitespace-nowrap" title={p.project_value || undefined}>{fmtINR(valueVal)}</td>
                        <td className="px-4 py-2 whitespace-nowrap" title={p.projected_cost || undefined}>{fmtINR(costVal)}</td>
                        <td className="px-4 py-2 whitespace-nowrap">
                          {valueVal === null && costVal === null ? '—' : fmtINR((valueVal ?? 0) - (costVal ?? 0))}
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap">{fmtDate(p.due_date)}</td>
                        <td className="px-4 py-2"><StatusBadge status={p.status} /></td>
                        <td className="px-4 py-2">
                          <div className="flex gap-1">
                            <button onClick={() => handleRestoreProject(p)} title="Restore"
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium">
                              <RotateCcw size={10} /> Restore
                            </button>
                            <button onClick={() => handleDeleteProject(p)} title="Delete"
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-red-50 text-red-600 rounded hover:bg-red-100 font-medium">
                              <Trash2 size={10} /> Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </DualScrollX>
          )}
        </section>
      )}

      {/* ── MoU tab ────────────────────────────────────────── */}
      {activeTab === 'mou' && (
        <section>
          <div className="flex justify-end mb-3">
            <button
              onClick={() => { setEditMou(null); setShowMouForm(true) }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
            >
              <Plus size={14} /> New MoU
            </button>
          </div>
          <DualScrollX className="bg-white rounded-xl border border-gray-200">
            {loadingMou ? (
              <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
            ) : mous.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-sm">No MoUs yet. Click "New MoU" to get started.</div>
            ) : (() => {
              const sortedMous = mouSortKey === null ? mous : [...mous].sort((a, b) => {
                let cmp = 0
                switch (mouSortKey) {
                  case 'title': cmp = strCmp(a.title, b.title); break
                  case 'date': cmp = dateCmp(a.date, b.date); break
                  case 'party_type': cmp = strCmp(a.party_type, b.party_type); break
                  case 'details': cmp = strCmp(stripHtml(a.details), stripHtml(b.details)); break
                  case 'stage': cmp = strCmp(a.stage, b.stage); break
                }
                return mouSortDir === 'asc' ? cmp : -cmp
              })
              return (
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                    <th className="px-4 py-3 text-left w-8">#</th>
                    <ThSort label="Title" sortKey="title" activeKey={mouSortKey} dir={mouSortDir} onClick={toggleMouSort} />
                    <ThSort label="Date" sortKey="date" activeKey={mouSortKey} dir={mouSortDir} onClick={toggleMouSort} />
                    <ThSort label="Party II" sortKey="party_type" activeKey={mouSortKey} dir={mouSortDir} onClick={toggleMouSort} />
                    <ThSort label="MoU Details" sortKey="details" activeKey={mouSortKey} dir={mouSortDir} onClick={toggleMouSort} />
                    <ThSort label="Stage" sortKey="stage" activeKey={mouSortKey} dir={mouSortDir} onClick={toggleMouSort} />
                    <th className="px-4 py-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {sortedMous.map((m, i) => (
                    <tr key={m.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3 text-gray-400">{i + 1}</td>
                      <td className="px-4 py-3 text-gray-800 font-medium max-w-[180px] truncate">{m.title || '—'}</td>
                      <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fmtDate(m.date)}</td>
                      <td className="px-4 py-3 text-gray-700 font-medium">{m.party_type}</td>
                      <td className="px-4 py-3 text-gray-500 max-w-xs"><RichDisplay content={m.details} compact /></td>
                      <td className="px-4 py-3"><StatusBadge status={m.stage} /></td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => setViewMou(m)}
                            className="flex items-center gap-1 px-2 py-1 text-xs text-green-600 border border-green-200 rounded hover:bg-green-50"
                          >
                            <Eye size={11} /> View
                          </button>
                          <button
                            onClick={() => { setEditMou(m); setShowMouForm(true) }}
                            className="flex items-center gap-1 px-2 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50"
                          >
                            <Pencil size={11} /> Edit
                          </button>
                          <button
                            onClick={() => handleArchiveMou(m)}
                            className="flex items-center gap-1 px-2 py-1 text-xs text-orange-600 border border-orange-200 rounded hover:bg-orange-50"
                          >
                            <Archive size={11} /> Archive
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              )
            })()}
          </DualScrollX>

          {/* View Archived MoUs */}
          <div className="mt-2 flex justify-end">
            <button
              onClick={toggleArchivedMous}
              className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-600"
            >
              <Archive size={12} />
              {showArchivedMous ? 'Hide Archived Items' : 'View Archived Items'}
              {showArchivedMous && archivedMous.length > 0 && (
                <span className="bg-gray-200 text-gray-500 rounded-full px-1.5 py-0.5">{archivedMous.length}</span>
              )}
            </button>
          </div>
          {showArchivedMous && (
            <DualScrollX className="mt-1 bg-gray-50 rounded-xl border border-dashed border-gray-300">
              {loadingArchivedMou ? (
                <div className="p-6 text-center text-gray-400 text-sm">Loading archived…</div>
              ) : archivedMous.length === 0 ? (
                <div className="p-6 text-center text-gray-400 text-sm">No archived MoUs.</div>
              ) : (
                <table className="w-full text-sm opacity-70">
                  <thead>
                    <tr className="border-b text-xs text-gray-400 uppercase tracking-wide">
                      <th className="px-4 py-2 text-left w-8">#</th>
                      <th className="px-4 py-2 text-left">Title</th>
                      <th className="px-4 py-2 text-left">Date</th>
                      <th className="px-4 py-2 text-left">Party II</th>
                      <th className="px-4 py-2 text-left">Stage</th>
                      <th className="px-4 py-2 text-left"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {archivedMous.map((m, i) => (
                      <tr key={m.id} className="text-gray-400">
                        <td className="px-4 py-2">{i + 1}</td>
                        <td className="px-4 py-2 line-through max-w-[160px] truncate">{m.title || '—'}</td>
                        <td className="px-4 py-2 whitespace-nowrap">{fmtDate(m.date)}</td>
                        <td className="px-4 py-2 line-through">{m.party_type}</td>
                        <td className="px-4 py-2"><StatusBadge status={m.stage} /></td>
                        <td className="px-4 py-2">
                          <div className="flex gap-1">
                            <button onClick={() => handleRestoreMou(m)}
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium">
                              <RotateCcw size={10} /> Restore
                            </button>
                            <button onClick={() => handleDeleteMou(m)}
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-red-50 text-red-600 rounded hover:bg-red-100 font-medium">
                              <Trash2 size={10} /> Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </DualScrollX>
          )}
        </section>
      )}

      {/* ── Management Events tab ─────────────────────────── */}
      {activeTab === 'events' && (
        <section>
          <div className="flex justify-end mb-3">
            <button
              onClick={() => { setEditEvent(null); setShowEventForm(true) }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
            >
              <Plus size={14} /> New Event
            </button>
          </div>
          {(() => {
            const nowMs = Date.now()
            const isCompleted = (ev: ManagementEvent) => !!ev.date_time && new Date(ev.date_time).getTime() < nowMs
            const upcomingEvents = mgmtEvents.filter(ev => !isCompleted(ev))
            const completedEvents = mgmtEvents.filter(isCompleted)

            const renderEventsTable = (
              events: ManagementEvent[],
              sortKey: EventsSortKey | null,
              sortDir: SortDir,
              onSort: (key: EventsSortKey) => void,
              emptyLabel: string
            ) => {
              if (events.length === 0) {
                return <div className="p-6 text-center text-gray-400 text-sm">{emptyLabel}</div>
              }
              const sortedEvents = sortKey === null ? events : [...events].sort((a, b) => {
                let cmp = 0
                switch (sortKey) {
                  case 'date_time': cmp = dateCmp(a.date_time, b.date_time); break
                  case 'title': cmp = strCmp(a.title, b.title); break
                  case 'target_date': cmp = dateCmp(a.target_date, b.target_date); break
                }
                return sortDir === 'asc' ? cmp : -cmp
              })
              return (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                      <th className="px-4 py-3 text-left w-8">#</th>
                      <ThSort label="Date & Time" sortKey="date_time" activeKey={sortKey} dir={sortDir} onClick={onSort} />
                      <ThSort label="Event Title" sortKey="title" activeKey={sortKey} dir={sortDir} onClick={onSort} />
                      <th className="px-4 py-3 text-left">Description</th>
                      <th className="px-4 py-3 text-left">Picture</th>
                      <ThSort label="Target Date" sortKey="target_date" activeKey={sortKey} dir={sortDir} onClick={onSort} />
                      <th className="px-4 py-3 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {sortedEvents.map((ev, i) => (
                      <tr key={ev.id} className="hover:bg-gray-50">
                        <td className="px-4 py-3 text-gray-400">{i + 1}</td>
                        <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fmtDateTime(ev.date_time)}</td>
                        <td className="px-4 py-3 text-gray-800 font-medium max-w-[180px] truncate">{ev.title}</td>
                        <td className="px-4 py-3 text-gray-500 max-w-xs"><RichDisplay content={ev.description} compact /></td>
                        <td className="px-4 py-3">
                          {ev.picture_available ? (
                            ev.picture_url
                              ? <img src={ev.picture_url} alt="" className="h-10 w-10 object-cover rounded border" />
                              : <span className="text-xs text-amber-600 font-medium">Yes (no upload)</span>
                          ) : (
                            <span className="text-xs text-gray-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-gray-600 whitespace-nowrap">
                          {ev.target_date_reqd ? (ev.target_date ? fmtDate(ev.target_date) : <span className="text-xs text-amber-600">Reqd</span>) : <span className="text-xs text-gray-400">—</span>}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-center gap-2">
                            <button
                              onClick={() => { setEditEvent(ev); setShowEventForm(true) }}
                              className="flex items-center gap-1 px-2 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50"
                            >
                              <Pencil size={11} /> Edit
                            </button>
                            <button
                              onClick={() => handleArchiveMgmtEvent(ev)}
                              className="flex items-center gap-1 px-2 py-1 text-xs text-orange-600 border border-orange-200 rounded hover:bg-orange-50"
                            >
                              <Archive size={11} /> Archive
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            }

            return (
              <>
                <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Current &amp; Upcoming Events</h3>
                <DualScrollX className="bg-white rounded-xl border border-gray-200">
                  {loadingEvents ? (
                    <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
                  ) : mgmtEvents.length === 0 ? (
                    <div className="p-8 text-center text-gray-400 text-sm">No events yet. Click "New Event" to get started.</div>
                  ) : (
                    renderEventsTable(upcomingEvents, eventsSortKey, eventsSortDir, toggleEventsSort, 'No current or upcoming events.')
                  )}
                </DualScrollX>

                {!loadingEvents && mgmtEvents.length > 0 && (
                  <>
                    <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mt-5 mb-2">Completed Events</h3>
                    <DualScrollX className="bg-white rounded-xl border border-gray-200">
                      {renderEventsTable(completedEvents, completedEventsSortKey, completedEventsSortDir, toggleCompletedEventsSort, 'No completed events.')}
                    </DualScrollX>
                  </>
                )}
              </>
            )
          })()}

          {/* View Archived Events */}
          <div className="mt-2 flex justify-end">
            <button
              onClick={toggleArchivedEvents}
              className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-600"
            >
              <Archive size={12} />
              {showArchivedEvents ? 'Hide Archived Items' : 'View Archived Items'}
              {showArchivedEvents && archivedEvents.length > 0 && (
                <span className="bg-gray-200 text-gray-500 rounded-full px-1.5 py-0.5">{archivedEvents.length}</span>
              )}
            </button>
          </div>
          {showArchivedEvents && (
            <DualScrollX className="mt-1 bg-gray-50 rounded-xl border border-dashed border-gray-300">
              {loadingArchivedEvents ? (
                <div className="p-6 text-center text-gray-400 text-sm">Loading archived…</div>
              ) : archivedEvents.length === 0 ? (
                <div className="p-6 text-center text-gray-400 text-sm">No archived events.</div>
              ) : (
                <table className="w-full text-sm opacity-70">
                  <thead>
                    <tr className="border-b text-xs text-gray-400 uppercase tracking-wide">
                      <th className="px-4 py-2 text-left w-8">#</th>
                      <th className="px-4 py-2 text-left">Date &amp; Time</th>
                      <th className="px-4 py-2 text-left">Title</th>
                      <th className="px-4 py-2 text-left"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {archivedEvents.map((ev, i) => (
                      <tr key={ev.id} className="text-gray-400">
                        <td className="px-4 py-2">{i + 1}</td>
                        <td className="px-4 py-2 whitespace-nowrap">{fmtDateTime(ev.date_time)}</td>
                        <td className="px-4 py-2 line-through">{ev.title}</td>
                        <td className="px-4 py-2">
                          <div className="flex gap-1">
                            <button onClick={() => handleRestoreMgmtEvent(ev)}
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium">
                              <RotateCcw size={10} /> Restore
                            </button>
                            <button onClick={() => handleDeleteMgmtEvent(ev)}
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-red-50 text-red-600 rounded hover:bg-red-100 font-medium">
                              <Trash2 size={10} /> Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </DualScrollX>
          )}
        </section>
      )}

      {/* ── Renewals tab ───────────────────────────────────── */}
      {activeTab === 'renewals' && (
        <section>
          <div className="flex justify-end mb-3">
            <button
              onClick={() => { setEditRenewal(null); setShowRenewalForm(true) }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
            >
              <Plus size={14} /> New Renewal
            </button>
          </div>
          <DualScrollX className="bg-white rounded-xl border border-gray-200">
            {loadingRenewals ? (
              <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
            ) : renewals.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-sm">No renewals yet. Click "New Renewal" to get started.</div>
            ) : (() => {
              const sortedRenewals = renewalsSortKey === null ? renewals : [...renewals].sort((a, b) => {
                let cmp = 0
                switch (renewalsSortKey) {
                  case 'created_at': cmp = dateCmp(a.created_at, b.created_at); break
                  case 'description': cmp = strCmp(a.description, b.description); break
                  case 'remarks': cmp = strCmp(a.remarks, b.remarks); break
                  case 'effective_from': cmp = dateCmp(a.effective_from, b.effective_from); break
                  case 'expires_on': cmp = dateCmp(a.expires_on, b.expires_on); break
                  case 'renewed_on': cmp = dateCmp(a.renewed_on, b.renewed_on); break
                  case 'status': cmp = strCmp(a.status, b.status); break
                }
                return renewalsSortDir === 'asc' ? cmp : -cmp
              })
              return (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                      <th className="px-4 py-3 text-left w-8">#</th>
                      <ThSort label="Created On" sortKey="created_at" activeKey={renewalsSortKey} dir={renewalsSortDir} onClick={toggleRenewalsSort} />
                      <ThSort label="Description" sortKey="description" activeKey={renewalsSortKey} dir={renewalsSortDir} onClick={toggleRenewalsSort} />
                      <ThSort label="Remarks" sortKey="remarks" activeKey={renewalsSortKey} dir={renewalsSortDir} onClick={toggleRenewalsSort} />
                      <ThSort label="Effective From" sortKey="effective_from" activeKey={renewalsSortKey} dir={renewalsSortDir} onClick={toggleRenewalsSort} />
                      <ThSort label="Expires On" sortKey="expires_on" activeKey={renewalsSortKey} dir={renewalsSortDir} onClick={toggleRenewalsSort} />
                      <ThSort label="Renew On" sortKey="renewed_on" activeKey={renewalsSortKey} dir={renewalsSortDir} onClick={toggleRenewalsSort} />
                      <ThSort label="Status" sortKey="status" activeKey={renewalsSortKey} dir={renewalsSortDir} onClick={toggleRenewalsSort} />
                      <th className="px-4 py-3 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {sortedRenewals.map((r, i) => (
                      <tr key={r.id} className={`hover:bg-gray-50 ${renewalRowFlashClass(r)}`}>
                        <td className="px-4 py-3 text-gray-400">{i + 1}</td>
                        <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fmtDate(r.created_at)}</td>
                        <td className="px-4 py-3 text-gray-800 font-medium max-w-xs">{r.description}</td>
                        <td className="px-4 py-3 text-gray-500 max-w-xs">{r.remarks || <span className="text-xs text-gray-400">—</span>}</td>
                        <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fmtDate(r.effective_from)}</td>
                        <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fmtDate(r.expires_on)}</td>
                        <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{r.renewed_on ? fmtDate(r.renewed_on) : <span className="text-xs text-gray-400">—</span>}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${renewalStatusBadgeClasses(r)}`}>
                            {r.status}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-center gap-2 flex-wrap">
                            <button
                              onClick={() => { setEditRenewal(r); setShowRenewalForm(true) }}
                              className="flex items-center gap-1 px-2 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50"
                            >
                              <Pencil size={11} /> Edit
                            </button>
                            {r.is_renewed ? (
                              <button
                                onClick={() => handleReopenRenewal(r)}
                                className="flex items-center gap-1 px-2 py-1 text-xs text-amber-600 border border-amber-200 rounded hover:bg-amber-50"
                              >
                                <RotateCcw size={11} /> Reopen
                              </button>
                            ) : (
                              <button
                                onClick={() => handleMarkRenewed(r)}
                                className="flex items-center gap-1 px-2 py-1 text-xs text-green-600 border border-green-200 rounded hover:bg-green-50"
                              >
                                <RotateCcw size={11} /> Mark Renewed
                              </button>
                            )}
                            <button
                              onClick={() => handleArchiveRenewal(r)}
                              className="flex items-center gap-1 px-2 py-1 text-xs text-orange-600 border border-orange-200 rounded hover:bg-orange-50"
                            >
                              <Archive size={11} /> Archive
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            })()}
          </DualScrollX>

          {/* View Archived Renewals */}
          <div className="mt-2 flex justify-end">
            <button
              onClick={toggleArchivedRenewals}
              className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-600"
            >
              <Archive size={12} />
              {showArchivedRenewals ? 'Hide Archived Items' : 'View Archived Items'}
              {showArchivedRenewals && archivedRenewals.length > 0 && (
                <span className="bg-gray-200 text-gray-500 rounded-full px-1.5 py-0.5">{archivedRenewals.length}</span>
              )}
            </button>
          </div>
          {showArchivedRenewals && (
            <DualScrollX className="mt-1 bg-gray-50 rounded-xl border border-dashed border-gray-300">
              {loadingArchivedRenewals ? (
                <div className="p-6 text-center text-gray-400 text-sm">Loading archived…</div>
              ) : archivedRenewals.length === 0 ? (
                <div className="p-6 text-center text-gray-400 text-sm">No archived renewals.</div>
              ) : (
                <table className="w-full text-sm opacity-70">
                  <thead>
                    <tr className="border-b text-xs text-gray-400 uppercase tracking-wide">
                      <th className="px-4 py-2 text-left w-8">#</th>
                      <th className="px-4 py-2 text-left">Expires On</th>
                      <th className="px-4 py-2 text-left">Description</th>
                      <th className="px-4 py-2 text-left"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {archivedRenewals.map((r, i) => (
                      <tr key={r.id} className="text-gray-400">
                        <td className="px-4 py-2">{i + 1}</td>
                        <td className="px-4 py-2 whitespace-nowrap">{fmtDate(r.expires_on)}</td>
                        <td className="px-4 py-2 line-through max-w-xs">{r.description}</td>
                        <td className="px-4 py-2">
                          <div className="flex gap-1">
                            <button onClick={() => handleRestoreRenewal(r)}
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium">
                              <RotateCcw size={10} /> Restore
                            </button>
                            <button onClick={() => handleDeleteRenewal(r)}
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-red-50 text-red-600 rounded hover:bg-red-100 font-medium">
                              <Trash2 size={10} /> Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </DualScrollX>
          )}
        </section>
      )}

      {/* ── Contacts tab (Admin only) ─────────────────────── */}
      {activeTab === 'contacts' && isAdmin && (
        <TopManContactsTab />
      )}

      {/* ── My Tasks tab (Admin only, private per-admin) ────── */}
      {activeTab === 'my_tasks' && isAdmin && (
        <TopManMyTasksTab />
      )}

      {/* ── Modals ─────────────────────────────────────────── */}
      {showProjectForm && (
        <ProjectFormModal
          initial={editProject ?? undefined}
          onSave={handleSaveProject}
          onClose={() => { setShowProjectForm(false); setEditProject(null) }}
        />
      )}

      {showMeetingForm && (
        <MeetingFormModal
          initial={editMeeting ?? undefined}
          onSave={handleSaveMeeting}
          onClose={() => { setShowMeetingForm(false); setEditMeeting(null) }}
        />
      )}

      {detailMeeting && (
        <MeetingDetailModal
          meeting={detailMeeting}
          onClose={() => setDetailMeeting(null)}
          onUpdated={loadMeetings}
        />
      )}

      {showBoardMeetingForm && (
        <BoardMeetingFormModal
          onSave={handleSaveBoardMeeting}
          onClose={() => setShowBoardMeetingForm(false)}
        />
      )}

      {editBoardMeeting && (
        <BoardMeetingEditModal
          boardMeeting={editBoardMeeting}
          onClose={() => setEditBoardMeeting(null)}
          onUpdated={loadBoardMeetings}
        />
      )}

      {viewBoardMeeting && (
        <BoardMeetingViewModal
          boardMeeting={viewBoardMeeting}
          onClose={() => setViewBoardMeeting(null)}
        />
      )}

      {viewMou && (
        <MoUViewModal mou={viewMou} onClose={() => setViewMou(null)} />
      )}

      {showMouForm && (
        <MoUFormModal
          initial={editMou ?? undefined}
          onSave={handleSaveMou}
          onClose={() => { setShowMouForm(false); setEditMou(null) }}
        />
      )}

      {showEventForm && (
        <ManagementEventFormModal
          initial={editEvent ?? undefined}
          onSave={handleSaveMgmtEvent}
          onClose={() => { setShowEventForm(false); setEditEvent(null) }}
        />
      )}

      {showRenewalForm && (
        <RenewalFormModal
          initial={editRenewal ?? undefined}
          onSave={handleSaveRenewal}
          onClose={() => { setShowRenewalForm(false); setEditRenewal(null) }}
        />
      )}
    </div>
  )
}
