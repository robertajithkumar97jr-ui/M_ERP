import { useState, useEffect, useCallback } from 'react'
import { recruitmentApi } from '../../api'
import toast from 'react-hot-toast'
import { Plus, Pencil, Archive, Search, ShieldCheck, Users, RotateCcw, Trash2 } from 'lucide-react'
import { DraggableModal } from '../../components/ui/DraggableModal'
import DualScrollX from '../../components/DualScrollX'

// ── Types ─────────────────────────────────────────────────────────

type Candidate = {
  id: number; cand_id: string; name: string; position: string
  department?: string; source?: string; experience?: string; applied_on?: string
  resume_status: string; stage: string; outcome: string
  interview_round?: string; interviewer?: string
  interview_date?: string; interview_mode?: string
  offered_ctc?: string; negotiated_ctc?: string
  offer_issued_date?: string; offer_deadline?: string; offer_response?: string
  remarks?: string; mrq_id?: number; is_archived: boolean
}

type MRQ = {
  id: number; req_id: string; department: string; role: string
  positions: number; emp_type: string; experience?: string; priority: string
  status: string; required_by?: string; budget?: string
  jd?: string; is_archived: boolean
}

type BGVRecord = {
  id: number; candidate_id: number; candidate_name: string; candidate_position: string
  id_proof: string; education: string; employment: string; address: string
  criminal: string; reference: string; clearance: string; overall_pct: number
}

type OnboardingRecord = {
  id: number; candidate_id: number; candidate_name: string; candidate_position: string
  doj?: string
  offer_letter_signed: boolean; id_document_collected: boolean; system_email_access: boolean
  employee_id_card: boolean; induction_scheduled: boolean; reporting_manager_assigned: boolean
  payroll_enrolled: boolean; policies_signed: boolean; training_plan_shared: boolean
  first_week_review: boolean; pct_complete: number
}

// ── Constants ─────────────────────────────────────────────────────

const EXPERIENCE_OPTIONS = ['Fresher', '0 to 1 year', '1 year', '2 years', '3 years', '4 years', '5 years', '5+ years']
const STAGES = ['applied', 'screening', 'interview', 'offered', 'joined', 'rejected', 'withdrawn']

const ROUND_TO_STAGE: Record<string, string> = {
  'Screening': 'screening',
  'Technical': 'interview',
  'HR Round': 'interview',
  'Management': 'interview',
  'Offer Stage': 'offered',
}
const OUTCOMES = ['pending', 'selected', 'rejected', 'on-hold', 'withdrawn']
const RESUME_STATUSES = ['pending', 'shortlisted', 'rejected']
const INTERVIEW_MODES = ['online', 'in-person', 'phone']
const EMP_TYPES = ['full-time', 'part-time', 'contract', 'internship']
const PRIORITIES = ['low', 'medium', 'high']
const MRQ_STATUSES = ['open', 'in-progress', 'on-hold', 'filled', 'closed']
const DEPTS = ['Training', 'Software', 'Sales', 'Admin', 'HR', 'Consultancy', 'Accounts']
const INTERVIEW_ROUNDS = ['Screening', 'Technical', 'HR Round', 'Management', 'Offer Stage']
const OFFER_RESPONSES = ['Pending', 'Negotiating', 'Accepted', 'Awaited', 'Declined']
const BGV_STATUSES = ['pending', 'in-progress', 'verified', 'failed']

const STAGE_COLORS: Record<string, string> = {
  applied: 'bg-gray-100 text-gray-600',
  screening: 'bg-blue-100 text-blue-700',
  interview: 'bg-yellow-100 text-yellow-700',
  offered: 'bg-purple-100 text-purple-700',
  joined: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-600',
  withdrawn: 'bg-gray-100 text-gray-400',
}

const PRIORITY_COLORS: Record<string, string> = {
  high: 'bg-red-100 text-red-600',
  medium: 'bg-yellow-100 text-yellow-700',
  low: 'bg-blue-100 text-blue-700',
}

const MRQ_STATUS_COLORS: Record<string, string> = {
  open: 'bg-green-100 text-green-700',
  'in-progress': 'bg-blue-100 text-blue-700',
  'on-hold': 'bg-yellow-100 text-yellow-700',
  filled: 'bg-purple-100 text-purple-700',
  closed: 'bg-gray-100 text-gray-500',
}

const OFFER_RESPONSE_COLORS: Record<string, string> = {
  Pending: 'bg-gray-100 text-gray-500',
  Negotiating: 'bg-orange-100 text-orange-700',
  Accepted: 'bg-green-100 text-green-700',
  Awaited: 'bg-blue-100 text-blue-700',
  Declined: 'bg-red-100 text-red-600',
}

const BGV_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-700',
  'in-progress': 'bg-blue-100 text-blue-700',
  verified: 'bg-green-100 text-green-700',
  failed: 'bg-red-100 text-red-600',
}

// ── UI Primitives ─────────────────────────────────────────────────

function Badge({ label, colorMap }: { label: string; colorMap: Record<string, string> }) {
  const cls = colorMap[label] ?? colorMap[label?.toLowerCase()] ?? 'bg-gray-100 text-gray-500'
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${cls}`}>{label}</span>
  )
}

function Modal({ title, onClose, wide, children }: {
  title: string; onClose: () => void; wide?: boolean; children: React.ReactNode
}) {
  return <DraggableModal title={title} onClose={onClose} maxWidth={wide ? 'max-w-2xl' : 'max-w-lg'}>{children}</DraggableModal>
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
      {children}
    </div>
  )
}

const inp = "w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"

const fmtDate = (d?: string) => d
  ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  : '—'

// ── Candidate Form ─────────────────────────────────────────────────

type CandFormProps = { initial?: Candidate; mrqList: MRQ[]; onSave: (d: Record<string, unknown>) => Promise<void>; onClose: () => void }

const emptyCand = () => ({
  name: '', position: '', department: '', source: '', experience: '', applied_on: '',
  resume_status: 'pending', stage: 'applied', outcome: 'pending',
  interview_round: '', interviewer: '', interview_date: '', interview_mode: '',
  offered_ctc: '', negotiated_ctc: '', offer_issued_date: '', offer_deadline: '',
  offer_response: '', remarks: '', mrq_id: '',
})

function CandidateForm({ initial, mrqList, onSave, onClose }: CandFormProps) {
  const [form, setForm] = useState(() => initial ? {
    name: initial.name, position: initial.position,
    department: initial.department ?? '', source: initial.source ?? '',
    experience: initial.experience ?? '', applied_on: initial.applied_on ?? '',
    resume_status: initial.resume_status, stage: initial.stage, outcome: initial.outcome,
    interview_round: initial.interview_round ?? '', interviewer: initial.interviewer ?? '',
    interview_date: initial.interview_date ? initial.interview_date.slice(0, 16) : '',
    interview_mode: initial.interview_mode ?? '',
    offered_ctc: initial.offered_ctc ?? '', negotiated_ctc: initial.negotiated_ctc ?? '',
    offer_issued_date: initial.offer_issued_date ?? '', offer_deadline: initial.offer_deadline ?? '',
    offer_response: initial.offer_response ?? '',
    remarks: initial.remarks ?? '', mrq_id: initial.mrq_id ? String(initial.mrq_id) : '',
  } : emptyCand())
  const [saving, setSaving] = useState(false)
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = e.target.value
    setForm(f => {
      if (k === 'interview_round' && value && ROUND_TO_STAGE[value]) {
        return { ...f, [k]: value, stage: ROUND_TO_STAGE[value] }
      }
      return { ...f, [k]: value }
    })
  }

  const handle = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim() || !form.position.trim()) { toast.error('Name and Position are required'); return }
    setSaving(true)
    try {
      await onSave({
        name: form.name, position: form.position,
        department: form.department || undefined, source: form.source || undefined,
        experience: form.experience || undefined, applied_on: form.applied_on || undefined,
        resume_status: form.resume_status, stage: form.stage, outcome: form.outcome,
        interview_round: form.interview_round || undefined, interviewer: form.interviewer || undefined,
        interview_date: form.interview_date || undefined, interview_mode: form.interview_mode || undefined,
        offered_ctc: form.offered_ctc || undefined, negotiated_ctc: form.negotiated_ctc || undefined,
        offer_issued_date: form.offer_issued_date || undefined,
        offer_deadline: form.offer_deadline || undefined,
        offer_response: form.offer_response || undefined,
        remarks: form.remarks || undefined,
        mrq_id: form.mrq_id ? Number(form.mrq_id) : undefined,
      })
      onClose()
    } finally { setSaving(false) }
  }

  return (
    <form onSubmit={handle} className="space-y-4">
      <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
        <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
        <button type="submit" disabled={saving}
          className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Name *"><input className={inp} value={form.name} onChange={set('name')} /></Field>
        <Field label="Position *"><input className={inp} value={form.position} onChange={set('position')} /></Field>
        <Field label="Department">
          <select className={inp} value={form.department} onChange={set('department')}>
            <option value="">— Select —</option>
            {DEPTS.map(d => <option key={d}>{d}</option>)}
          </select>
        </Field>
        <Field label="Source"><input className={inp} placeholder="LinkedIn, Referral…" value={form.source} onChange={set('source')} /></Field>
        <Field label="Experience">
          <select className={inp} value={form.experience} onChange={set('experience')}>
            <option value="">— Select —</option>
            {EXPERIENCE_OPTIONS.map(e => <option key={e}>{e}</option>)}
          </select>
        </Field>
        <Field label="Applied On"><input type="date" className={inp} value={form.applied_on} onChange={set('applied_on')} /></Field>
        <Field label="Linked Requisition">
          <select className={inp} value={form.mrq_id} onChange={set('mrq_id')}>
            <option value="">— None —</option>
            {mrqList.map(m => <option key={m.id} value={m.id}>{m.req_id} — {m.role}</option>)}
          </select>
        </Field>
      </div>

      <div className="border-t pt-3">
        <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Status</div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Resume Status">
            <select className={inp} value={form.resume_status} onChange={set('resume_status')}>
              {RESUME_STATUSES.map(s => <option key={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="Stage">
            <select className={inp} value={form.stage} onChange={set('stage')}>
              {STAGES.map(s => <option key={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="Outcome">
            <select className={inp} value={form.outcome} onChange={set('outcome')}>
              {OUTCOMES.map(s => <option key={s}>{s}</option>)}
            </select>
          </Field>
        </div>
      </div>

      <div className="border-t pt-3">
        <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Interview</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Round">
            <select className={inp} value={form.interview_round} onChange={set('interview_round')}>
              <option value="">— Select —</option>
              {INTERVIEW_ROUNDS.map(r => <option key={r}>{r}</option>)}
            </select>
          </Field>
          <Field label="Interviewer"><input className={inp} value={form.interviewer} onChange={set('interviewer')} /></Field>
          <Field label="Date & Time"><input type="datetime-local" className={inp} value={form.interview_date} onChange={set('interview_date')} /></Field>
          <Field label="Mode">
            <select className={inp} value={form.interview_mode} onChange={set('interview_mode')}>
              <option value="">— Select —</option>
              {INTERVIEW_MODES.map(m => <option key={m}>{m}</option>)}
            </select>
          </Field>
        </div>
      </div>

      <div className="border-t pt-3">
        <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Offer</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Offered CTC"><input className={inp} placeholder="e.g. 6 LPA" value={form.offered_ctc} onChange={set('offered_ctc')} /></Field>
          <Field label="Negotiated CTC"><input className={inp} placeholder="e.g. 6.5 LPA" value={form.negotiated_ctc} onChange={set('negotiated_ctc')} /></Field>
          <Field label="Offer Issued Date"><input type="date" className={inp} value={form.offer_issued_date} onChange={set('offer_issued_date')} /></Field>
          <Field label="Offer Deadline"><input type="date" className={inp} value={form.offer_deadline} onChange={set('offer_deadline')} /></Field>
          <Field label="Offer Response">
            <select className={inp} value={form.offer_response} onChange={set('offer_response')}>
              <option value="">— Select —</option>
              {OFFER_RESPONSES.map(r => <option key={r}>{r}</option>)}
            </select>
          </Field>
        </div>
      </div>

      <Field label="Remarks">
        <textarea className={`${inp} resize-y`} rows={4} value={form.remarks} onChange={set('remarks')} />
      </Field>

    </form>
  )
}

// ── MRQ Form ───────────────────────────────────────────────────────

type MRQFormProps = { initial?: MRQ; onSave: (d: Record<string, unknown>) => Promise<void>; onClose: () => void }

const emptyMRQ = () => ({
  department: '', role: '', positions: '1', emp_type: 'full-time', experience: '',
  priority: 'medium', required_by: '', budget: '', jd: '', status: 'open',
})

function MRQForm({ initial, onSave, onClose }: MRQFormProps) {
  const [form, setForm] = useState(() => initial ? {
    department: initial.department, role: initial.role,
    positions: String(initial.positions), emp_type: initial.emp_type,
    experience: initial.experience ?? '', priority: initial.priority,
    required_by: initial.required_by ?? '', budget: initial.budget ?? '',
    jd: initial.jd ?? '', status: initial.status,
  } : emptyMRQ())
  const [saving, setSaving] = useState(false)
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm(f => ({ ...f, [k]: e.target.value }))

  const handle = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.department || !form.role) { toast.error('Department and Role are required'); return }
    setSaving(true)
    try {
      await onSave({
        department: form.department, role: form.role,
        positions: Number(form.positions) || 1, emp_type: form.emp_type,
        experience: form.experience || undefined, priority: form.priority,
        required_by: form.required_by || undefined, budget: form.budget || undefined,
        jd: form.jd || undefined, status: form.status,
      })
      onClose()
    } finally { setSaving(false) }
  }

  return (
    <form onSubmit={handle} className="space-y-3">
      <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
        <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
        <button type="submit" disabled={saving}
          className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Department *">
          <select className={inp} value={form.department} onChange={set('department')}>
            <option value="">— Select —</option>
            {DEPTS.map(d => <option key={d}>{d}</option>)}
          </select>
        </Field>
        <Field label="Role *"><input className={inp} value={form.role} onChange={set('role')} /></Field>
        <Field label="Positions"><input type="number" min="1" className={inp} value={form.positions} onChange={set('positions')} /></Field>
        <Field label="Emp Type">
          <select className={inp} value={form.emp_type} onChange={set('emp_type')}>
            {EMP_TYPES.map(t => <option key={t}>{t}</option>)}
          </select>
        </Field>
        <Field label="Experience">
          <select className={inp} value={form.experience} onChange={set('experience')}>
            <option value="">— Select —</option>
            {EXPERIENCE_OPTIONS.map(e => <option key={e}>{e}</option>)}
          </select>
        </Field>
        <Field label="Priority">
          <select className={inp} value={form.priority} onChange={set('priority')}>
            {PRIORITIES.map(p => <option key={p}>{p}</option>)}
          </select>
        </Field>
        <Field label="Status">
          <select className={inp} value={form.status} onChange={set('status')}>
            {MRQ_STATUSES.map(s => <option key={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Required By"><input type="date" className={inp} value={form.required_by} onChange={set('required_by')} /></Field>
        <Field label="Budget"><input className={inp} placeholder="e.g. 8-10 LPA" value={form.budget} onChange={set('budget')} /></Field>
      </div>
      <Field label="Job Description">
        <textarea className={`${inp} resize-y`} rows={5} value={form.jd} onChange={set('jd')} />
      </Field>
    </form>
  )
}

// ── BGV Update Modal ───────────────────────────────────────────────

function BGVUpdateModal({ record, onSave, onClose }: {
  record: BGVRecord; onSave: (d: Record<string, unknown>) => Promise<void>; onClose: () => void
}) {
  const checks = ['id_proof', 'education', 'employment', 'address', 'criminal', 'reference', 'clearance'] as const
  const labels: Record<string, string> = {
    id_proof: 'ID Proof', education: 'Education', employment: 'Employment',
    address: 'Address', criminal: 'Criminal', reference: 'Reference', clearance: 'Clearance',
  }
  const [form, setForm] = useState<Record<string, string>>({
    id_proof: record.id_proof, education: record.education, employment: record.employment,
    address: record.address, criminal: record.criminal, reference: record.reference, clearance: record.clearance,
  })
  const [saving, setSaving] = useState(false)

  const handle = async (e: React.FormEvent) => {
    e.preventDefault(); setSaving(true)
    try { await onSave(form); onClose() } finally { setSaving(false) }
  }

  return (
    <form onSubmit={handle} className="space-y-3">
      <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
        <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600">Cancel</button>
        <button type="submit" disabled={saving}
          className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
          {saving ? 'Saving…' : 'Update BGV'}
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {checks.map(k => (
          <Field key={k} label={labels[k]}>
            <select className={inp} value={form[k]}
              onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))}>
              {BGV_STATUSES.map(s => <option key={s}>{s}</option>)}
            </select>
          </Field>
        ))}
      </div>
    </form>
  )
}

// ── Onboarding Checklist Modal ─────────────────────────────────────

const ONBOARDING_ITEMS: { key: keyof OnboardingRecord; label: string }[] = [
  { key: 'offer_letter_signed', label: 'Offer Letter Signed' },
  { key: 'id_document_collected', label: 'ID & Document Collection' },
  { key: 'system_email_access', label: 'System / Email Access Created' },
  { key: 'employee_id_card', label: 'Employee ID & Access Card Issued' },
  { key: 'induction_scheduled', label: 'Induction / Orientation Scheduled' },
  { key: 'reporting_manager_assigned', label: 'Reporting Manager Assigned' },
  { key: 'payroll_enrolled', label: 'Payroll Enrolled' },
  { key: 'policies_signed', label: 'Policies Acknowledgment Signed' },
  { key: 'training_plan_shared', label: 'Training Plan Shared' },
  { key: 'first_week_review', label: 'First Week Review Scheduled' },
]

function OnboardingModal({ record, onSave, onClose }: {
  record: OnboardingRecord; onSave: (d: Record<string, unknown>) => Promise<void>; onClose: () => void
}) {
  const [form, setForm] = useState({
    doj: record.doj ?? '',
    offer_letter_signed: record.offer_letter_signed,
    id_document_collected: record.id_document_collected,
    system_email_access: record.system_email_access,
    employee_id_card: record.employee_id_card,
    induction_scheduled: record.induction_scheduled,
    reporting_manager_assigned: record.reporting_manager_assigned,
    payroll_enrolled: record.payroll_enrolled,
    policies_signed: record.policies_signed,
    training_plan_shared: record.training_plan_shared,
    first_week_review: record.first_week_review,
  })
  const [saving, setSaving] = useState(false)
  const completed = ONBOARDING_ITEMS.filter(i => form[i.key as keyof typeof form]).length

  const handle = async (e: React.FormEvent) => {
    e.preventDefault(); setSaving(true)
    try { await onSave({ ...form, doj: form.doj || undefined }); onClose() } finally { setSaving(false) }
  }

  return (
    <form onSubmit={handle} className="space-y-4">
      <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
        <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600">Cancel</button>
        <button type="submit" disabled={saving}
          className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
          {saving ? 'Saving…' : 'Update'}
        </button>
      </div>
      <Field label="Date of Joining">
        <input type="date" className={inp} value={form.doj}
          onChange={e => setForm(f => ({ ...f, doj: e.target.value }))} />
      </Field>
      <div className="space-y-2">
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Checklist</span>
          <span className="text-xs text-gray-400">{completed} of {ONBOARDING_ITEMS.length} completed</span>
        </div>
        {ONBOARDING_ITEMS.map(item => (
          <label key={item.key} className="flex items-center gap-3 py-1.5 cursor-pointer group">
            <input type="checkbox" className="w-4 h-4 rounded accent-blue-600"
              checked={!!form[item.key as keyof typeof form]}
              onChange={e => setForm(f => ({ ...f, [item.key]: e.target.checked }))} />
            <span className={`text-sm ${form[item.key as keyof typeof form] ? 'line-through text-gray-400' : 'text-gray-700'}`}>
              {item.label}
            </span>
          </label>
        ))}
      </div>
    </form>
  )
}

// ── Main Page ──────────────────────────────────────────────────────

type Tab = 'candidates' | 'requisitions' | 'pipeline' | 'selection' | 'bgv' | 'onboarding'

const TABS: { key: Tab; label: string }[] = [
  { key: 'candidates', label: 'Recruitment' },
  { key: 'requisitions', label: 'Manpower Requisition' },
  { key: 'pipeline', label: 'Interview Pipeline' },
  { key: 'selection', label: 'Selection Status' },
  { key: 'bgv', label: 'Background Verification' },
  { key: 'onboarding', label: 'Onboarding' },
]

export default function RecruitmentPage() {
  const [tab, setTab] = useState<Tab>('candidates')
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [mrqList, setMrqList] = useState<MRQ[]>([])
  const [bgvList, setBgvList] = useState<BGVRecord[]>([])
  const [onboardingList, setOnboardingList] = useState<OnboardingRecord[]>([])
  const [loadingC, setLoadingC] = useState(true)
  const [loadingM, setLoadingM] = useState(true)
  const [searchC, setSearchC] = useState('')
  const [searchM, setSearchM] = useState('')

  const [showCandForm, setShowCandForm] = useState(false)
  const [editCand, setEditCand] = useState<Candidate | null>(null)
  const [showMRQForm, setShowMRQForm] = useState(false)
  const [editMRQ, setEditMRQ] = useState<MRQ | null>(null)
  const [editBGV, setEditBGV] = useState<BGVRecord | null>(null)
  const [editOnboarding, setEditOnboarding] = useState<OnboardingRecord | null>(null)

  // ── Archived state
  const [showArchivedCands, setShowArchivedCands] = useState(false)
  const [archivedCands, setArchivedCands] = useState<Candidate[]>([])
  const [loadingArchivedC, setLoadingArchivedC] = useState(false)
  const [showArchivedMRQs, setShowArchivedMRQs] = useState(false)
  const [archivedMRQs, setArchivedMRQs] = useState<MRQ[]>([])
  const [loadingArchivedM, setLoadingArchivedM] = useState(false)

  const loadCandidates = useCallback(async () => {
    setLoadingC(true)
    try { const r = await recruitmentApi.candidates(); setCandidates(r.data) }
    catch { toast.error('Failed to load candidates') }
    finally { setLoadingC(false) }
  }, [])

  const loadMRQ = useCallback(async () => {
    setLoadingM(true)
    try { const r = await recruitmentApi.requisitions(); setMrqList(r.data) }
    catch { toast.error('Failed to load requisitions') }
    finally { setLoadingM(false) }
  }, [])

  const loadBGV = useCallback(async () => {
    try { const r = await recruitmentApi.bgv(); setBgvList(r.data) } catch { /* ignore */ }
  }, [])

  const loadOnboarding = useCallback(async () => {
    try { const r = await recruitmentApi.candidateOnboarding(); setOnboardingList(r.data) } catch { /* ignore */ }
  }, [])

  useEffect(() => { loadCandidates(); loadMRQ(); loadBGV(); loadOnboarding() }, [loadCandidates, loadMRQ, loadBGV, loadOnboarding])

  const loadArchivedCands = useCallback(async () => {
    setLoadingArchivedC(true)
    try {
      const r = await recruitmentApi.candidates({ include_archived: true })
      setArchivedCands(r.data.filter((c: Candidate) => c.is_archived))
    } catch { /* ignore */ }
    finally { setLoadingArchivedC(false) }
  }, [])

  const loadArchivedMRQs = useCallback(async () => {
    setLoadingArchivedM(true)
    try {
      const r = await recruitmentApi.requisitions({ include_archived: true })
      setArchivedMRQs(r.data.filter((m: MRQ) => m.is_archived))
    } catch { /* ignore */ }
    finally { setLoadingArchivedM(false) }
  }, [])

  const toggleArchivedCands = () => {
    const next = !showArchivedCands
    setShowArchivedCands(next)
    if (next) loadArchivedCands()
  }

  const toggleArchivedMRQs = () => {
    const next = !showArchivedMRQs
    setShowArchivedMRQs(next)
    if (next) loadArchivedMRQs()
  }

  // ── Handlers ───────────────────────────────────────────────────────
  const handleSaveCand = async (data: Record<string, unknown>) => {
    try {
      if (editCand) { await recruitmentApi.updateCandidate(editCand.id, data); toast.success('Candidate updated') }
      else { await recruitmentApi.createCandidate(data); toast.success('Candidate added') }
      await loadCandidates()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to save candidate')
      throw err
    }
  }

  const handleArchiveCand = async (c: Candidate) => {
    if (!confirm(`Archive candidate "${c.name}"?`)) return
    try {
      await recruitmentApi.archiveCandidate(c.id); toast.success('Archived'); await loadCandidates()
      if (showArchivedCands) loadArchivedCands()
    }
    catch { toast.error('Failed to archive') }
  }

  const handleRestoreCand = async (c: Candidate) => {
    try {
      await recruitmentApi.restoreCandidate(c.id); toast.success('Candidate restored'); await loadCandidates(); loadArchivedCands()
    } catch { toast.error('Failed to restore') }
  }

  const handleDeleteCand = async (c: Candidate) => {
    if (!confirm(`Permanently delete "${c.name}"? This cannot be undone.`)) return
    try {
      await recruitmentApi.deleteCandidate(c.id); toast.success('Candidate deleted'); loadArchivedCands()
    } catch { toast.error('Failed to delete') }
  }

  const handleSaveMRQ = async (data: Record<string, unknown>) => {
    if (editMRQ) { await recruitmentApi.updateRequisition(editMRQ.id, data); toast.success('Requisition updated') }
    else { await recruitmentApi.createRequisition(data); toast.success('Requisition created') }
    await loadMRQ()
  }

  const handleArchiveMRQ = async (m: MRQ) => {
    if (!confirm(`Archive "${m.req_id} — ${m.role}"?`)) return
    try {
      await recruitmentApi.archiveRequisition(m.id); toast.success('Archived'); await loadMRQ()
      if (showArchivedMRQs) loadArchivedMRQs()
    }
    catch { toast.error('Failed to archive') }
  }

  const handleRestoreMRQ = async (m: MRQ) => {
    try {
      await recruitmentApi.restoreRequisition(m.id); toast.success('Requisition restored'); await loadMRQ(); loadArchivedMRQs()
    } catch { toast.error('Failed to restore') }
  }

  const handleDeleteMRQ = async (m: MRQ) => {
    if (!confirm(`Permanently delete "${m.req_id} — ${m.role}"? This cannot be undone.`)) return
    try {
      await recruitmentApi.deleteRequisition(m.id); toast.success('Requisition deleted'); loadArchivedMRQs()
    } catch { toast.error('Failed to delete') }
  }

  const handleInitiateBGV = async (cand: Candidate) => {
    try { await recruitmentApi.initiateBGV(cand.id); toast.success('BGV initiated'); await loadBGV() }
    catch { toast.error('BGV already initiated or failed') }
  }

  const handleUpdateBGV = async (data: Record<string, unknown>) => {
    if (!editBGV) return
    await recruitmentApi.updateBGV(editBGV.candidate_id, data)
    toast.success('BGV updated')
    await loadBGV()
  }

  const handleInitiateOnboarding = async (cand: Candidate) => {
    try { await recruitmentApi.initiateOnboarding(cand.id); toast.success('Onboarding initiated'); await loadOnboarding() }
    catch { toast.error('Onboarding already initiated or failed') }
  }

  const handleUpdateOnboarding = async (data: Record<string, unknown>) => {
    if (!editOnboarding) return
    await recruitmentApi.updateOnboarding(editOnboarding.candidate_id, data)
    toast.success('Onboarding updated')
    await loadOnboarding()
  }

  // ── Derived data ───────────────────────────────────────────────────

  // Stats
  const stats = {
    applications: candidates.length,
    screening: candidates.filter(c => c.stage === 'screening').length,
    shortlisted: candidates.filter(c => c.resume_status === 'shortlisted').length,
    offerSent: candidates.filter(c => c.stage === 'offered').length,
    joined: candidates.filter(c => c.stage === 'joined').length,
  }

  const filteredCandidates = candidates.filter(c =>
    !searchC || c.name.toLowerCase().includes(searchC.toLowerCase()) ||
    c.position.toLowerCase().includes(searchC.toLowerCase())
  )
  const filteredMRQ = mrqList.filter(m =>
    !searchM || m.department.toLowerCase().includes(searchM.toLowerCase()) ||
    m.role.toLowerCase().includes(searchM.toLowerCase())
  )

  // Interview pipeline columns
  const PIPELINE_COLS = ['Screening', 'Technical', 'HR Round', 'Management', 'Offer Stage']
  const interviewCandidates = candidates.filter(c => c.stage === 'interview' || c.stage === 'offered')
  const pipelineGroups: Record<string, Candidate[]> = {}
  PIPELINE_COLS.forEach(col => { pipelineGroups[col] = [] })
  interviewCandidates.forEach(c => {
    const round = c.interview_round ?? 'Screening'
    const col = PIPELINE_COLS.find(p => p.toLowerCase() === round.toLowerCase()) ?? 'Screening'
    pipelineGroups[col].push(c)
  })

  // This week's interview schedule
  const now = new Date()
  const weekStart = new Date(now); weekStart.setDate(now.getDate() - now.getDay())
  const weekEnd = new Date(weekStart); weekEnd.setDate(weekStart.getDate() + 6)
  const thisWeekInterviews = candidates.filter(c => {
    if (!c.interview_date) return false
    const d = new Date(c.interview_date)
    return d >= weekStart && d <= weekEnd
  }).sort((a, b) => new Date(a.interview_date!).getTime() - new Date(b.interview_date!).getTime())

  // Selection status
  const selectionCandidates = candidates.filter(c => c.outcome === 'selected' || c.outcome === 'on-hold')

  // BGV: candidates eligible (not yet in BGV list)
  const bgvCandidateIds = new Set(bgvList.map(b => b.candidate_id))
  const bgvEligible = candidates.filter(c => c.outcome === 'selected' && !bgvCandidateIds.has(c.id))

  // Onboarding: candidates eligible (offer accepted or joined, not yet in onboarding)
  const onboardingCandidateIds = new Set(onboardingList.map(o => o.candidate_id))
  const onboardingEligible = candidates.filter(c =>
    (c.stage === 'joined' || (c.stage === 'offered' && c.offer_response === 'Accepted'))
    && !onboardingCandidateIds.has(c.id)
  )

  return (
    <div className="w-full space-y-4">
      <h1 className="text-xl font-bold text-gray-800">Recruitment</h1>

      {/* Tab nav */}
      <div className="flex gap-0 border-b border-gray-200 overflow-x-auto">
        {TABS.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors -mb-px whitespace-nowrap ${
              tab === t.key ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ══ Candidates (Recruitment Tracker) ══════════════════════════ */}
      {tab === 'candidates' && (
        <section className="space-y-4">
          {/* Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              { label: 'Applications', value: stats.applications },
              { label: 'Screening', value: stats.screening },
              { label: 'Shortlisted', value: stats.shortlisted },
              { label: 'Offer Sent', value: stats.offerSent },
              { label: 'Joined', value: stats.joined },
            ].map(s => (
              <div key={s.label} className="bg-white rounded-xl border border-gray-200 px-4 py-3">
                <div className="text-xs text-gray-500 uppercase tracking-wide mb-1">{s.label}</div>
                <div className="text-2xl font-bold text-gray-800">{s.value}</div>
              </div>
            ))}
          </div>

          {/* Candidate Tracker */}
          <div className="bg-white rounded-xl border border-gray-200">
            <div className="flex items-center justify-between px-4 py-3 border-b">
              <h2 className="font-semibold text-gray-700">Candidate Tracker</h2>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input className="border rounded-lg pl-8 pr-3 py-1.5 text-sm w-48 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Search candidate…" value={searchC} onChange={e => setSearchC(e.target.value)} />
                </div>
                <button onClick={() => { setEditCand(null); setShowCandForm(true) }}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700">
                  <Plus size={14} /> Add Candidate
                </button>
              </div>
            </div>
            {loadingC ? (
              <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
            ) : filteredCandidates.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-sm">No candidates found.</div>
            ) : (
              <DualScrollX>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                      {['Candidate', 'Position', 'Source', 'Applied On', 'Resume', 'Stage', 'Action'].map(h => (
                        <th key={h} className="px-4 py-2.5 text-left whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filteredCandidates.map(c => (
                      <tr key={c.id} className="hover:bg-gray-50">
                        <td className="px-4 py-2.5 font-medium text-gray-800">{c.name}</td>
                        <td className="px-4 py-2.5 text-gray-600">{c.position}</td>
                        <td className="px-4 py-2.5">
                          {c.source ? <span className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">{c.source}</span> : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-gray-500 whitespace-nowrap">{fmtDate(c.applied_on)}</td>
                        <td className="px-4 py-2.5">
                          <Badge label={c.resume_status}
                            colorMap={{ pending: 'bg-gray-100 text-gray-500', shortlisted: 'bg-green-100 text-green-700', rejected: 'bg-red-100 text-red-600' }} />
                        </td>
                        <td className="px-4 py-2.5"><Badge label={c.stage} colorMap={STAGE_COLORS} /></td>
                        <td className="px-4 py-2.5">
                          <div className="flex gap-1.5">
                            <button onClick={() => { setEditCand(c); setShowCandForm(true) }}
                              className="px-2.5 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50">
                              Edit
                            </button>
                            <button onClick={() => handleArchiveCand(c)}
                              className="px-2.5 py-1 text-xs text-orange-600 border border-orange-200 rounded hover:bg-orange-50">
                              <Archive size={11} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DualScrollX>
            )}
          </div>

          {/* View Archived Candidates */}
          <div className="flex justify-end">
            <button
              onClick={toggleArchivedCands}
              className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-600"
            >
              <Archive size={12} />
              {showArchivedCands ? 'Hide Archived Items' : 'View Archived Items'}
              {showArchivedCands && archivedCands.length > 0 && (
                <span className="bg-gray-200 text-gray-500 rounded-full px-1.5 py-0.5">{archivedCands.length}</span>
              )}
            </button>
          </div>
          {showArchivedCands && (
            <DualScrollX className="bg-gray-50 rounded-xl border border-dashed border-gray-300">
              {loadingArchivedC ? (
                <div className="p-6 text-center text-gray-400 text-sm">Loading archived…</div>
              ) : archivedCands.length === 0 ? (
                <div className="p-6 text-center text-gray-400 text-sm">No archived candidates.</div>
              ) : (
                <table className="w-full text-sm opacity-70">
                  <thead>
                    <tr className="border-b text-xs text-gray-400 uppercase tracking-wide">
                      {['Candidate', 'Position', 'Source', 'Applied On', 'Resume', 'Stage', ''].map(h => (
                        <th key={h} className="px-4 py-2 text-left whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {archivedCands.map(c => (
                      <tr key={c.id} className="text-gray-400">
                        <td className="px-4 py-2 font-medium line-through">{c.name}</td>
                        <td className="px-4 py-2">{c.position}</td>
                        <td className="px-4 py-2">
                          {c.source ? <span className="text-xs bg-gray-100 text-gray-400 px-2 py-0.5 rounded-full">{c.source}</span> : '—'}
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap">{fmtDate(c.applied_on)}</td>
                        <td className="px-4 py-2">
                          <Badge label={c.resume_status}
                            colorMap={{ pending: 'bg-gray-100 text-gray-400', shortlisted: 'bg-gray-100 text-gray-400', rejected: 'bg-gray-100 text-gray-400' }} />
                        </td>
                        <td className="px-4 py-2"><Badge label={c.stage} colorMap={STAGE_COLORS} /></td>
                        <td className="px-4 py-2">
                          <div className="flex gap-1">
                            <button onClick={() => handleRestoreCand(c)} title="Restore"
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium">
                              <RotateCcw size={10} /> Restore
                            </button>
                            <button onClick={() => handleDeleteCand(c)} title="Delete"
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

      {/* ══ Manpower Requisition ══════════════════════════════════════ */}
      {tab === 'requisitions' && (
        <section className="space-y-4">
          <div className="flex gap-2">
            <button onClick={() => { setEditMRQ(null); setShowMRQForm(true) }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700">
              <Plus size={14} /> New Requisition
            </button>
          </div>

          <div className="bg-white rounded-xl border border-gray-200">
            <div className="flex items-center justify-between px-4 py-3 border-b">
              <h2 className="font-semibold text-gray-700">All Requisitions</h2>
              <div className="relative">
                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input className="border rounded-lg pl-8 pr-3 py-1.5 text-sm w-56 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="Search department, role…" value={searchM} onChange={e => setSearchM(e.target.value)} />
              </div>
            </div>
            {loadingM ? (
              <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
            ) : filteredMRQ.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-sm">No requisitions yet.</div>
            ) : (
              <DualScrollX>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                      {['#', 'Department', 'Role', 'Positions', 'Type', 'Priority', 'Required By', 'Status', 'Action'].map(h => (
                        <th key={h} className="px-4 py-2.5 text-left whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filteredMRQ.map(m => (
                      <tr key={m.id} className="hover:bg-gray-50">
                        <td className="px-4 py-2.5 font-mono text-xs font-semibold text-gray-600">{m.req_id}</td>
                        <td className="px-4 py-2.5 text-gray-600">{m.department}</td>
                        <td className="px-4 py-2.5 font-medium text-gray-800">{m.role}</td>
                        <td className="px-4 py-2.5 text-center text-gray-600">{m.positions}</td>
                        <td className="px-4 py-2.5 text-gray-500 capitalize">{m.emp_type}</td>
                        <td className="px-4 py-2.5"><Badge label={m.priority} colorMap={PRIORITY_COLORS} /></td>
                        <td className="px-4 py-2.5 text-gray-500 whitespace-nowrap">{fmtDate(m.required_by)}</td>
                        <td className="px-4 py-2.5"><Badge label={m.status} colorMap={MRQ_STATUS_COLORS} /></td>
                        <td className="px-4 py-2.5">
                          <div className="flex gap-1.5">
                            <button onClick={() => { setEditMRQ(m); setShowMRQForm(true) }}
                              className="px-2.5 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50">Edit</button>
                            <button onClick={() => handleArchiveMRQ(m)}
                              className="px-2.5 py-1 text-xs text-orange-600 border border-orange-200 rounded hover:bg-orange-50">
                              <Archive size={11} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DualScrollX>
            )}
          </div>

          {/* View Archived Requisitions */}
          <div className="flex justify-end">
            <button
              onClick={toggleArchivedMRQs}
              className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-600"
            >
              <Archive size={12} />
              {showArchivedMRQs ? 'Hide Archived Items' : 'View Archived Items'}
              {showArchivedMRQs && archivedMRQs.length > 0 && (
                <span className="bg-gray-200 text-gray-500 rounded-full px-1.5 py-0.5">{archivedMRQs.length}</span>
              )}
            </button>
          </div>
          {showArchivedMRQs && (
            <DualScrollX className="bg-gray-50 rounded-xl border border-dashed border-gray-300">
              {loadingArchivedM ? (
                <div className="p-6 text-center text-gray-400 text-sm">Loading archived…</div>
              ) : archivedMRQs.length === 0 ? (
                <div className="p-6 text-center text-gray-400 text-sm">No archived requisitions.</div>
              ) : (
                <table className="w-full text-sm opacity-70">
                  <thead>
                    <tr className="border-b text-xs text-gray-400 uppercase tracking-wide">
                      {['#', 'Department', 'Role', 'Positions', 'Type', 'Priority', 'Required By', 'Status', ''].map(h => (
                        <th key={h} className="px-4 py-2 text-left whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {archivedMRQs.map(m => (
                      <tr key={m.id} className="text-gray-400">
                        <td className="px-4 py-2 font-mono text-xs font-semibold line-through">{m.req_id}</td>
                        <td className="px-4 py-2">{m.department}</td>
                        <td className="px-4 py-2 font-medium">{m.role}</td>
                        <td className="px-4 py-2 text-center">{m.positions}</td>
                        <td className="px-4 py-2 capitalize">{m.emp_type}</td>
                        <td className="px-4 py-2"><Badge label={m.priority} colorMap={PRIORITY_COLORS} /></td>
                        <td className="px-4 py-2 whitespace-nowrap">{fmtDate(m.required_by)}</td>
                        <td className="px-4 py-2"><Badge label={m.status} colorMap={MRQ_STATUS_COLORS} /></td>
                        <td className="px-4 py-2">
                          <div className="flex gap-1">
                            <button onClick={() => handleRestoreMRQ(m)} title="Restore"
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium">
                              <RotateCcw size={10} /> Restore
                            </button>
                            <button onClick={() => handleDeleteMRQ(m)} title="Delete"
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

      {/* ══ Interview Pipeline ════════════════════════════════════════ */}
      {tab === 'pipeline' && (
        <section className="space-y-5">
          {/* Kanban */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 overflow-x-auto">
            {PIPELINE_COLS.map(col => (
              <div key={col} className="bg-gray-50 rounded-xl p-3 min-w-[180px]">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-bold text-gray-600 uppercase tracking-wide">{col}</span>
                  {pipelineGroups[col].length > 0 && (
                    <span className="bg-blue-600 text-white text-xs rounded-full w-5 h-5 flex items-center justify-center font-bold">
                      {pipelineGroups[col].length}
                    </span>
                  )}
                </div>
                <div className="space-y-2">
                  {pipelineGroups[col].length === 0 ? (
                    <div className="text-xs text-gray-400 text-center py-4">—</div>
                  ) : (
                    pipelineGroups[col].map(c => (
                      <div key={c.id} className="bg-white rounded-lg p-2.5 border border-gray-200 shadow-sm">
                        <div className="font-medium text-sm text-gray-800">{c.name}</div>
                        <div className="text-xs text-gray-500 mt-0.5">{c.position}</div>
                        <div className="flex items-center justify-between mt-2">
                          <Badge label={c.outcome === 'selected' ? 'Selected' : 'Pending'}
                            colorMap={{ Selected: 'bg-green-100 text-green-700', Pending: 'bg-yellow-100 text-yellow-700' }} />
                          {c.interview_date && (
                            <span className="text-xs text-gray-400">{fmtDate(c.interview_date)}</span>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Interview Schedule This Week */}
          <div className="bg-white rounded-xl border border-gray-200">
            <div className="px-4 py-3 border-b">
              <h2 className="font-semibold text-gray-700">Interview Schedule — This Week</h2>
            </div>
            {thisWeekInterviews.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-sm">No interviews scheduled this week.</div>
            ) : (
              <DualScrollX>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                      {['Candidate', 'Position', 'Round', 'Interviewer', 'Date & Time', 'Mode', 'Outcome'].map(h => (
                        <th key={h} className="px-4 py-2.5 text-left whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {thisWeekInterviews.map(c => (
                      <tr key={c.id} className="hover:bg-gray-50">
                        <td className="px-4 py-2.5 font-medium text-gray-800">{c.name}</td>
                        <td className="px-4 py-2.5 text-gray-600">{c.position}</td>
                        <td className="px-4 py-2.5">
                          {c.interview_round
                            ? <Badge label={c.interview_round}
                                colorMap={{ Screening: 'bg-red-100 text-red-600', Technical: 'bg-purple-100 text-purple-700', 'HR Round': 'bg-blue-100 text-blue-700', Management: 'bg-orange-100 text-orange-700', 'Offer Stage': 'bg-green-100 text-green-700' }} />
                            : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-gray-500">{c.interviewer ?? '—'}</td>
                        <td className="px-4 py-2.5 text-gray-500 whitespace-nowrap">
                          {c.interview_date ? new Date(c.interview_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-gray-500 capitalize">{c.interview_mode ?? '—'}</td>
                        <td className="px-4 py-2.5">
                          <Badge label={c.outcome === 'selected' ? 'Selected' : 'Pending'}
                            colorMap={{ Selected: 'bg-green-100 text-green-700', Pending: 'bg-yellow-100 text-yellow-700' }} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DualScrollX>
            )}
          </div>
        </section>
      )}

      {/* ══ Selection Status ══════════════════════════════════════════ */}
      {tab === 'selection' && (
        <section className="grid grid-cols-2 gap-4">
          {/* Selection Pipeline */}
          <div className="bg-white rounded-xl border border-gray-200">
            <div className="px-4 py-3 border-b">
              <h2 className="font-semibold text-gray-700">Selection Pipeline</h2>
            </div>
            {selectionCandidates.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-sm">No selected candidates yet.</div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                    {['Candidate', 'Role', 'Decision', 'Offered CTC', 'Status'].map(h => (
                      <th key={h} className="px-4 py-2.5 text-left whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {selectionCandidates.map(c => (
                    <tr key={c.id} className="hover:bg-gray-50">
                      <td className="px-4 py-2.5 font-medium text-gray-800">{c.name}</td>
                      <td className="px-4 py-2.5 text-gray-600">{c.position}</td>
                      <td className="px-4 py-2.5">
                        <Badge label={c.outcome === 'selected' ? 'Selected' : 'Hold'}
                          colorMap={{ Selected: 'bg-green-100 text-green-700', Hold: 'bg-gray-100 text-gray-500' }} />
                      </td>
                      <td className="px-4 py-2.5 text-gray-600">{c.offered_ctc ?? '—'}</td>
                      <td className="px-4 py-2.5">
                        <Badge label={c.offer_response ?? 'Pending'} colorMap={OFFER_RESPONSE_COLORS} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Offer Letters */}
          <div className="bg-white rounded-xl border border-gray-200">
            <div className="px-4 py-3 border-b">
              <h2 className="font-semibold text-gray-700">Offer Letters</h2>
            </div>
            {selectionCandidates.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-sm">No offer letters yet.</div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                    {['Candidate', 'Issued', 'Deadline', 'Response'].map(h => (
                      <th key={h} className="px-4 py-2.5 text-left whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {selectionCandidates.map(c => (
                    <tr key={c.id} className="hover:bg-gray-50">
                      <td className="px-4 py-2.5 font-medium text-gray-800">{c.name}</td>
                      <td className="px-4 py-2.5 text-gray-500">{fmtDate(c.offer_issued_date)}</td>
                      <td className="px-4 py-2.5 text-gray-500">{fmtDate(c.offer_deadline)}</td>
                      <td className="px-4 py-2.5">
                        <Badge label={c.offer_response ?? 'Pending'} colorMap={OFFER_RESPONSE_COLORS} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      {/* ══ Background Verification ═══════════════════════════════════ */}
      {tab === 'bgv' && (
        <section className="space-y-4">
          {/* Progress legend */}
          <div className="bg-white rounded-xl border border-gray-200 px-4 py-3">
            <div className="flex items-center gap-6 overflow-x-auto">
              {['ID Proof', 'Education', 'Employment', 'Address', 'Criminal', 'Reference', 'Clearance'].map((item, i) => (
                <div key={item} className="flex items-center gap-2 whitespace-nowrap">
                  <span className="w-6 h-6 rounded-full bg-gray-200 text-gray-600 text-xs font-bold flex items-center justify-center">{i + 1}</span>
                  <span className="text-sm text-gray-600">{item}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200">
            <div className="flex items-center justify-between px-4 py-3 border-b">
              <h2 className="font-semibold text-gray-700">Background Verification Tracker</h2>
              {bgvEligible.length > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-gray-500">Initiate BGV for:</span>
                  {bgvEligible.map(c => (
                    <button key={c.id} onClick={() => handleInitiateBGV(c)}
                      className="flex items-center gap-1 px-2.5 py-1 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700">
                      <ShieldCheck size={12} /> {c.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {bgvList.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-sm">
                No BGV records yet. Initiate BGV for selected candidates.
              </div>
            ) : (
              <DualScrollX>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                      {['Candidate', 'ID Proof', 'Education', 'Employment', 'Address', 'Criminal', 'Reference', 'Overall', 'Action'].map(h => (
                        <th key={h} className="px-3 py-2.5 text-left whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {bgvList.map(b => (
                      <tr key={b.id} className="hover:bg-gray-50">
                        <td className="px-3 py-2.5 font-medium text-gray-800">{b.candidate_name}</td>
                        {(['id_proof', 'education', 'employment', 'address', 'criminal', 'reference'] as const).map(field => (
                          <td key={field} className="px-3 py-2.5">
                            <Badge label={b[field]} colorMap={BGV_STATUS_COLORS} />
                          </td>
                        ))}
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <div className="w-16 bg-gray-200 rounded-full h-1.5">
                              <div className="h-1.5 rounded-full bg-blue-500" style={{ width: `${b.overall_pct}%` }} />
                            </div>
                            <span className="text-xs text-gray-500">{b.overall_pct}%</span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <button onClick={() => setEditBGV(b)}
                            className="px-2.5 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50">
                            Update
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DualScrollX>
            )}
          </div>
        </section>
      )}

      {/* ══ Onboarding ════════════════════════════════════════════════ */}
      {tab === 'onboarding' && (
        <section className="grid grid-cols-2 gap-4">
          {/* Onboarding Candidates */}
          <div className="bg-white rounded-xl border border-gray-200">
            <div className="flex items-center justify-between px-4 py-3 border-b">
              <h2 className="font-semibold text-gray-700">Onboarding Candidates</h2>
              {onboardingEligible.length > 0 && (
                <div className="flex items-center gap-1 flex-wrap">
                  {onboardingEligible.map(c => (
                    <button key={c.id} onClick={() => handleInitiateOnboarding(c)}
                      className="flex items-center gap-1 px-2 py-0.5 text-xs bg-green-600 text-white rounded hover:bg-green-700">
                      <Users size={11} /> {c.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {onboardingList.length === 0 ? (
              <div className="p-8 text-center text-gray-400 text-sm">No onboarding records yet.</div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                    {['Name', 'Role', 'DOJ', 'Progress', ''].map(h => (
                      <th key={h} className="px-4 py-2.5 text-left whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {onboardingList.map(o => (
                    <tr key={o.id} className={`hover:bg-gray-50 cursor-pointer ${editOnboarding?.id === o.id ? 'bg-blue-50' : ''}`}>
                      <td className="px-4 py-2.5 font-medium text-gray-800">{o.candidate_name}</td>
                      <td className="px-4 py-2.5 text-gray-600">{o.candidate_position}</td>
                      <td className="px-4 py-2.5 text-gray-500 whitespace-nowrap">{fmtDate(o.doj)}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="w-20 bg-gray-200 rounded-full h-1.5">
                            <div className="h-1.5 rounded-full bg-blue-500" style={{ width: `${o.pct_complete}%` }} />
                          </div>
                          <span className="text-xs text-gray-500">{o.pct_complete}% complete</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <button onClick={() => setEditOnboarding(o)}
                          className="px-2.5 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50">
                          <Pencil size={11} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Onboarding Checklist panel */}
          <div className="bg-white rounded-xl border border-gray-200">
            {editOnboarding ? (
              <>
                <div className="px-4 py-3 border-b">
                  <h2 className="font-semibold text-gray-700">Onboarding Checklist — {editOnboarding.candidate_name}</h2>
                  <p className="text-xs text-gray-400 mt-0.5">
                    {ONBOARDING_ITEMS.filter(i => editOnboarding[i.key as keyof OnboardingRecord]).length} of {ONBOARDING_ITEMS.length} completed
                  </p>
                </div>
                <div className="px-4 py-3 space-y-1">
                  {ONBOARDING_ITEMS.map(item => {
                    const checked = !!editOnboarding[item.key as keyof OnboardingRecord]
                    return (
                      <label key={item.key} className="flex items-center gap-3 py-1.5 cursor-pointer">
                        <input type="checkbox" className="w-4 h-4 rounded accent-blue-600" checked={checked}
                          onChange={async (e) => {
                            const updated = { ...editOnboarding, [item.key]: e.target.checked }
                            setEditOnboarding(updated as OnboardingRecord)
                            await recruitmentApi.updateOnboarding(editOnboarding.candidate_id, { [item.key]: e.target.checked })
                            await loadOnboarding()
                          }} />
                        <span className={`text-sm ${checked ? 'line-through text-gray-400' : 'text-gray-700'}`}>{item.label}</span>
                      </label>
                    )
                  })}
                </div>
                <div className="px-4 pb-3">
                  <Field label="Date of Joining">
                    <input type="date" className={inp}
                      value={editOnboarding.doj ?? ''}
                      onChange={async (e) => {
                        const updated = { ...editOnboarding, doj: e.target.value }
                        setEditOnboarding(updated as OnboardingRecord)
                        await recruitmentApi.updateOnboarding(editOnboarding.candidate_id, { doj: e.target.value || undefined })
                        await loadOnboarding()
                      }} />
                  </Field>
                </div>
              </>
            ) : (
              <div className="p-8 text-center text-gray-400 text-sm">
                Select a candidate from the list to view their checklist.
              </div>
            )}
          </div>
        </section>
      )}

      {/* ── Modals ──────────────────────────────────────────────── */}
      {showCandForm && (
        <Modal title={editCand ? 'Edit Candidate' : 'Add Candidate'} onClose={() => { setShowCandForm(false); setEditCand(null) }} wide>
          <CandidateForm initial={editCand ?? undefined} mrqList={mrqList} onSave={handleSaveCand}
            onClose={() => { setShowCandForm(false); setEditCand(null) }} />
        </Modal>
      )}
      {showMRQForm && (
        <Modal title={editMRQ ? 'Edit Requisition' : 'Add Requisition'} onClose={() => { setShowMRQForm(false); setEditMRQ(null) }}>
          <MRQForm initial={editMRQ ?? undefined} onSave={handleSaveMRQ}
            onClose={() => { setShowMRQForm(false); setEditMRQ(null) }} />
        </Modal>
      )}
      {editBGV && (
        <Modal title={`Update BGV — ${editBGV.candidate_name}`} onClose={() => setEditBGV(null)}>
          <BGVUpdateModal record={editBGV} onSave={handleUpdateBGV} onClose={() => setEditBGV(null)} />
        </Modal>
      )}
      {editOnboarding && showCandForm === false && tab !== 'onboarding' && (
        <Modal title={`Onboarding — ${editOnboarding.candidate_name}`} onClose={() => setEditOnboarding(null)}>
          <OnboardingModal record={editOnboarding} onSave={handleUpdateOnboarding} onClose={() => setEditOnboarding(null)} />
        </Modal>
      )}
    </div>
  )
}
