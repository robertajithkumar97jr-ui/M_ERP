import { useState, useEffect, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { iso9001Api, ncrApi, usersApi } from '../../api'
import { useAuthStore } from '../../store/authStore'
import toast from 'react-hot-toast'
import {
  Award, ClipboardList, ClipboardCheck, TrendingUp, ShieldAlert,
  Plus, ChevronRight, AlertCircle, X, ChevronDown, ChevronUp,
  LayoutDashboard, CheckCircle2, AlertTriangle, Target,
  Building2, Layers, Network, ScrollText, GitBranch, FolderOpen,
  Package, ThumbsUp, RefreshCw, UserCog, GraduationCap,
} from 'lucide-react'
import DualScrollX from '../../components/DualScrollX'
import { RichTextEditor, RichDisplay, stripHtmlPreview } from '../../components/ui/RichText'
import { formatDate } from '../../utils/dateFormat'

// ─── Types ───────────────────────────────────────────────────────────────────

type NCR = {
  id: number; ncr_number: string; raised_date: string; raised_by: number
  raiser_name: string; responsible_person_id: number | null
  responsible_person_name: string | null; problem_description: string
  rca_description: string | null; remedy_description: string | null
  corrective_action: string | null; preventive_action: string | null
  verification_notes: string | null; stage: number; is_closed: boolean
  created_at: string
}

type AuditFinding = {
  id: number; finding_type: string; clause_ref: string | null
  description: string; ncr_id: number | null; status: string
}
type Audit = {
  id: number; audit_no: string; audit_date: string; area_process: string
  auditor_id: number; auditor_name: string | null; auditee_department: string
  scope: string | null; status: string; summary: string | null
  created_at: string; findings: AuditFinding[]
}

type Measurement = {
  id: number; period: string; actual_value: string | null; remarks: string | null; recorded_at: string
}
type Objective = {
  id: number; clause_ref: string; department: string; objective: string
  kpi: string | null; target: string | null; frequency: string
  status: string; year: number; created_at: string; measurements: Measurement[]
}

type Risk = {
  id: number; ref_no: string; entry_type: string; context: string
  clause_ref: string | null; description: string; likelihood: number
  severity: number; risk_score: number; treatment: string | null
  owner_id: number | null; owner_name: string | null; status: string
  residual_score: number | null; created_at: string; updated_at: string | null
}

type Summary = {
  ncr: { total: number; open: number; closed: number }
  audits: { total: number; planned: number; completed: number }
  objectives: { total: number; achieved: number; active: number }
  risks: { total: number; high: number; opportunities: number }
  context?: { total: number }
  interested_parties?: { total: number }
  processes?: { total: number }
  documents?: { total: number; approved: number }
  suppliers?: { total: number; approved: number }
  nco?: { total: number; open: number }
  csat?: { total: number }
  mgmt_reviews?: { total: number; completed: number }
  improvements?: { total: number; in_progress: number }
}

type ContextIssue = {
  id: number; issue_type: string; category: string; description: string
  impact: string; status: string; review_date: string | null; created_at: string
}
type InterestedParty = {
  id: number; name: string; party_type: string; needs_expectations: string | null
  relevant_requirements: string | null; monitoring_method: string | null
  review_frequency: string; status: string; created_at: string
}
type QMSScope = {
  id: number; version: string; scope_statement: string
  inclusions: string | null; exclusions: string | null
  clause_exclusions: string[] | null; approved_by_id: number | null
  approver_name: string | null; approved_date: string | null; is_current: boolean; created_at: string
}
type ISOProcess = {
  id: number; process_name: string; process_owner_id: number | null
  process_owner_name: string | null; inputs: string | null; outputs: string | null
  resources: string | null; kpis: string | null; linked_clause: string | null
  sequence_order: number; created_at: string
}
type QualityPolicy = {
  id: number; version: string; policy_text: string
  communication_method: string | null; review_date: string | null
  approved_by_id: number | null; approver_name: string | null; is_current: boolean; created_at: string
}
type ISORole = {
  id: number; role_title: string; user_id: number | null
  assigned_user_name: string | null; qms_responsibilities: string[]
  authority_level: string | null; created_at: string
}
type ChangeLog = {
  id: number; change_no: string; change_type: string; description: string
  reason: string | null; impact_assessment: string | null
  approved_by_id: number | null; approver_name: string | null
  planned_date: string | null; implemented_date: string | null
  status: string; created_at: string
}
type Competence = {
  id: number; user_id: number; staff_name: string | null; competence_type: string
  title: string; description: string | null; evidence_ref: string | null
  valid_from: string; valid_to: string | null; status: string; created_at: string
}
type ISODocument = {
  id: number; doc_no: string; title: string; doc_type: string
  revision: string; status: string; owner_id: number | null; owner_name: string | null
  approved_by_id: number | null; approver_name: string | null
  approval_date: string | null; review_due: string | null
  storage_location: string | null; created_at: string
}
type CustomerReview = {
  id: number; review_no: string; customer_name: string
  requirements_summary: string; review_date: string
  reviewer_id: number | null; reviewer_name: string | null
  outcome: string; conditions: string | null; created_at: string
}
type Supplier = {
  id: number; supplier_name: string; category: string; criticality: string
  evaluation_method: string | null; last_eval_date: string | null
  next_eval_date: string | null; overall_rating: string; notes: string | null
  created_at: string; updated_at: string | null
}
type NCO = {
  id: number; nco_no: string; detected_date: string; product_service: string
  description: string; disposition: string; disposition_details: string | null
  ncr_id: number | null; detected_by_id: number | null; detected_by_name: string | null
  reviewed_by_id: number | null; reviewed_by_name: string | null
  status: string; created_at: string
}
type CSAT = {
  id: number; period: string; customer_name: string | null; method: string
  score: number | null; comments: string | null; action_required: string | null; created_at: string
}
type MgmtReviewAction = {
  id: number; action_description: string; owner_id: number | null
  owner_name: string | null; due_date: string | null; status: string; completed_date: string | null
}
type MgmtReview = {
  id: number; review_no: string; review_date: string; attendees: string[]
  agenda_items: string[]; inputs_summary: string | null; outputs_summary: string | null
  status: string; created_at: string; actions: MgmtReviewAction[]
}
type Improvement = {
  id: number; ci_no: string; source: string; description: string
  expected_benefit: string | null; priority: string; owner_id: number | null
  owner_name: string | null; target_date: string | null; actual_date: string | null
  status: string; outcome: string | null; created_at: string
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const NCR_STAGES = ['Problem Statement', 'RCA', 'Remedy', 'CAPA', 'Verification']

const AUDIT_STATUS_COLORS: Record<string, string> = {
  planned: 'bg-blue-100 text-blue-700',
  in_progress: 'bg-yellow-100 text-yellow-700',
  completed: 'bg-green-100 text-green-700',
  closed: 'bg-gray-100 text-gray-600',
}

const FINDING_COLORS: Record<string, string> = {
  nc: 'bg-red-100 text-red-700',
  observation: 'bg-yellow-100 text-yellow-700',
  ofi: 'bg-blue-100 text-blue-700',
}

const FINDING_LABELS: Record<string, string> = {
  nc: 'Non-Conformance',
  observation: 'Observation',
  ofi: 'OFI',
}

function riskColor(score: number) {
  if (score >= 15) return 'bg-red-100 text-red-700 font-bold'
  if (score >= 8)  return 'bg-orange-100 text-orange-700 font-semibold'
  if (score >= 4)  return 'bg-yellow-100 text-yellow-700'
  return 'bg-green-100 text-green-700'
}

function riskLabel(score: number) {
  if (score >= 15) return 'High'
  if (score >= 8)  return 'Medium'
  if (score >= 4)  return 'Low'
  return 'Very Low'
}

function Badge({ label, cls }: { label: string; cls: string }) {
  return <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${cls}`}>{label}</span>
}

function TextAreaField({
  label, value, onChange, required, rows = 4,
}: { label: string; value: string; onChange: (v: string) => void; required?: boolean; rows?: number }) {
  return (
    <div className="mb-4">
      <label className="block text-sm font-medium text-gray-700 mb-1">
        {label}{required && <span className="text-red-500 ml-1">*</span>}
      </label>
      <RichTextEditor content={value} onChange={onChange} minHeight={rows * 24} />
    </div>
  )
}

// Plain (non-rich) textarea for fields whose value is parsed line-by-line
// (e.g. "one per line" lists split/joined on '\n') — HTML content from the
// rich editor would break that parsing, so these stay plain text.
function PlainTextAreaField({
  label, value, onChange, required, rows = 4,
}: { label: string; value: string; onChange: (v: string) => void; required?: boolean; rows?: number }) {
  return (
    <div className="mb-4">
      <label className="block text-sm font-medium text-gray-700 mb-1">
        {label}{required && <span className="text-red-500 ml-1">*</span>}
      </label>
      <textarea className="input w-full" rows={rows} value={value} onChange={e => onChange(e.target.value)} required={required} />
    </div>
  )
}

function InputField({
  label, value, onChange, required, type = 'text',
}: { label: string; value: string; onChange: (v: string) => void; required?: boolean; type?: string }) {
  return (
    <div className="mb-4">
      <label className="block text-sm font-medium text-gray-700 mb-1">
        {label}{required && <span className="text-red-500 ml-1">*</span>}
      </label>
      <input type={type} className="input w-full" value={value} onChange={e => onChange(e.target.value)} required={required} />
    </div>
  )
}

function SelectField({
  label, value, onChange, options, required,
}: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; required?: boolean }) {
  return (
    <div className="mb-4">
      <label className="block text-sm font-medium text-gray-700 mb-1">
        {label}{required && <span className="text-red-500 ml-1">*</span>}
      </label>
      <select className="input w-full" value={value} onChange={e => onChange(e.target.value)} required={required}>
        <option value="">— Select —</option>
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  )
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div
        className="bg-white rounded-xl shadow-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-6"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-bold text-lg text-gray-900">{title}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700"><X size={20} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

// ─── Overview Tab ─────────────────────────────────────────────────────────────

function OverviewTab({ summary, loading }: { summary: Summary | null; loading: boolean }) {
  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  if (!summary) return null

  const cards = [
    {
      title: 'NCR', icon: ClipboardList, color: 'text-red-500',
      items: [
        { label: 'Total', value: summary.ncr.total },
        { label: 'Open', value: summary.ncr.open },
        { label: 'Closed', value: summary.ncr.closed },
      ],
    },
    {
      title: 'Internal Audits', icon: ClipboardCheck, color: 'text-blue-500',
      items: [
        { label: 'Total', value: summary.audits.total },
        { label: 'Planned', value: summary.audits.planned },
        { label: 'Completed', value: summary.audits.completed },
      ],
    },
    {
      title: 'Quality Objectives', icon: Target, color: 'text-green-500',
      items: [
        { label: 'Total', value: summary.objectives.total },
        { label: 'Active', value: summary.objectives.active },
        { label: 'Achieved', value: summary.objectives.achieved },
      ],
    },
    {
      title: 'Risk Register', icon: ShieldAlert, color: 'text-orange-500',
      items: [
        { label: 'Risks', value: summary.risks.total },
        { label: 'High Risk', value: summary.risks.high },
        { label: 'Opportunities', value: summary.risks.opportunities },
      ],
    },
  ]

  return (
    <div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-8">
        {cards.map(c => (
          <div key={c.title} className="bg-white rounded-xl border border-gray-200 p-5">
            <div className="flex items-center gap-2 mb-3">
              <c.icon size={18} className={c.color} />
              <span className="font-semibold text-gray-800 text-sm">{c.title}</span>
            </div>
            {c.items.map(item => (
              <div key={item.label} className="flex items-center justify-between py-0.5">
                <span className="text-xs text-gray-500">{item.label}</span>
                <span className="text-sm font-bold text-gray-900">{item.value}</span>
              </div>
            ))}
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-gray-200 p-6">
        <h3 className="font-semibold text-gray-800 mb-4">ISO 9001:2015 Clauses Covered</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[
            { clause: '4', title: 'Context of the Organization', note: 'Scope, interested parties, internal/external issues' },
            { clause: '5', title: 'Leadership', note: 'Quality policy, roles and responsibilities' },
            { clause: '6', title: 'Planning', note: 'Risks & Opportunities, Quality Objectives ↗' },
            { clause: '7', title: 'Support', note: 'Resources, competence, documented information' },
            { clause: '8', title: 'Operation', note: 'Operational planning, nonconforming outputs' },
            { clause: '9', title: 'Performance Evaluation', note: 'Internal Audits ↗, management review' },
            { clause: '10', title: 'Improvement', note: 'NCR / CAPA ↗, continual improvement' },
          ].map(c => (
            <div key={c.clause} className="flex items-start gap-3 bg-gray-50 rounded-lg p-3">
              <div className="w-7 h-7 rounded-full bg-orange-100 text-orange-700 flex items-center justify-center text-xs font-bold flex-shrink-0">
                {c.clause}
              </div>
              <div>
                <div className="text-sm font-semibold text-gray-800">{c.title}</div>
                <div className="text-xs text-gray-500">{c.note}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ─── NCR Tab ─────────────────────────────────────────────────────────────────

function NCRTab() {
  const { user } = useAuthStore()
  const role = (user?.role || '').toLowerCase()
  const isAdmin = role === 'admin'
  const canEdit = ['admin', 'manager'].includes(role)

  const [ncrs, setNcrs] = useState<NCR[]>([])
  const [staff, setStaff] = useState<{ id: number; full_name: string }[]>([])
  const [selected, setSelected] = useState<NCR | null>(null)
  const [showRaise, setShowRaise] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [probDesc, setProbDesc] = useState('')
  const [respPerson, setRespPerson] = useState<number | ''>('')
  const [rcaText, setRcaText] = useState('')
  const [remedyText, setRemedyText] = useState('')
  const [correctiveText, setCorrectiveText] = useState('')
  const [preventiveText, setPreventiveText] = useState('')
  const [verifyText, setVerifyText] = useState('')
  const [doClose, setDoClose] = useState(false)

  const load = useCallback(async () => {
    try { const r = await ncrApi.list(); setNcrs(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])

  useEffect(() => {
    load()
    usersApi.staffList().then(r => setStaff(r.data)).catch(() => {})
  }, [load])

  const openNCR = async (id: number) => {
    const r = await ncrApi.get(id)
    const n: NCR = r.data
    setSelected(n)
    setRcaText(n.rca_description || '')
    setRemedyText(n.remedy_description || '')
    setCorrectiveText(n.corrective_action || '')
    setPreventiveText(n.preventive_action || '')
    setVerifyText(n.verification_notes || '')
    setDoClose(false)
  }

  const handleRaise = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!probDesc.trim()) { toast.error('Problem description is required'); return }
    setSaving(true)
    try {
      await ncrApi.raise({ problem_description: probDesc, responsible_person_id: respPerson || null })
      toast.success('NCR raised successfully')
      setShowRaise(false); setProbDesc(''); setRespPerson('')
      await load()
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || 'Failed to raise NCR')
    } finally { setSaving(false) }
  }

  const saveStep = async (step: 'rca' | 'remedy' | 'corrective' | 'preventive' | 'verify') => {
    if (!selected) return
    setSaving(true)
    try {
      let r
      if (step === 'rca') r = await ncrApi.updateRCA(selected.id, { rca_description: rcaText })
      else if (step === 'remedy') r = await ncrApi.updateRemedy(selected.id, { remedy_description: remedyText })
      else if (step === 'corrective') r = await ncrApi.updateCAPA(selected.id, { corrective_action: correctiveText })
      else if (step === 'preventive') r = await ncrApi.updateCAPA(selected.id, { preventive_action: preventiveText })
      else r = await ncrApi.verify(selected.id, { verification_notes: verifyText, close: doClose })
      setSelected(r.data); await load(); toast.success('Saved')
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || 'Failed to save')
    } finally { setSaving(false) }
  }

  const stageBadge = (n: NCR) => {
    if (n.is_closed) return <Badge label="Closed" cls="bg-green-100 text-green-700" />
    const cls = ['', 'bg-red-100 text-red-700', 'bg-yellow-100 text-yellow-700', 'bg-blue-100 text-blue-700', 'bg-purple-100 text-purple-700', 'bg-orange-100 text-orange-700']
    return <Badge label={`Step ${n.stage}: ${NCR_STAGES[n.stage - 1]}`} cls={cls[n.stage] || ''} />
  }

  const ReadOnly = ({ label, value }: { label: string; value: string | null | undefined }) => {
    if (!value) return null
    return (
      <div className="mb-4">
        <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{label}</div>
        <div className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-800">
          <RichDisplay content={value} />
        </div>
      </div>
    )
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <p className="text-sm text-gray-500">Clause 10.2 — Nonconformity & Corrective Action. Raise and track issues through a 5-step workflow.</p>
        <button className="btn-primary flex items-center gap-2" onClick={() => setShowRaise(true)}>
          <Plus size={16} /> Raise NCR
        </button>
      </div>

      {showRaise && (
        <Modal title="Raise New NCR" onClose={() => setShowRaise(false)}>
          <form onSubmit={handleRaise}>
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">Responsible Person <span className="text-gray-400 text-xs">(optional)</span></label>
              <select className="input w-full" value={respPerson} onChange={e => setRespPerson(e.target.value ? Number(e.target.value) : '')}>
                <option value="">— Select —</option>
                {staff.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}
              </select>
            </div>
            <TextAreaField label="Problem Description" value={probDesc} onChange={setProbDesc} required rows={5} />
            <div className="flex gap-3">
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Submitting…' : 'Submit NCR'}</button>
              <button type="button" className="btn-secondary" onClick={() => setShowRaise(false)}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}

      {loading ? (
        <div className="py-16 text-center text-gray-400">Loading…</div>
      ) : ncrs.length === 0 ? (
        <div className="py-16 text-center text-gray-400">No NCRs raised yet.</div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">NCR No.</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Date</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Raised By</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase hidden sm:table-cell">Responsible</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase hidden md:table-cell">Problem</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Status</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {ncrs.map(n => (
                <tr key={n.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => openNCR(n.id)}>
                  <td className="px-4 py-3 font-mono font-semibold text-orange-700">{n.ncr_number}</td>
                  <td className="px-4 py-3 text-gray-600">{formatDate(n.raised_date)}</td>
                  <td className="px-4 py-3 text-gray-800">{n.raiser_name}</td>
                  <td className="px-4 py-3 text-gray-600 hidden sm:table-cell">{n.responsible_person_name || <span className="text-gray-300">—</span>}</td>
                  <td className="px-4 py-3 text-gray-700 max-w-xs truncate hidden md:table-cell">{n.problem_description}</td>
                  <td className="px-4 py-3">{stageBadge(n)}</td>
                  <td className="px-4 py-3 text-gray-400"><ChevronRight size={16} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => setSelected(null)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between mb-4">
              <div>
                <div className="font-bold text-lg">{selected.ncr_number}</div>
                <div className="text-xs text-gray-500">Raised by {selected.raiser_name} on {formatDate(selected.raised_date)}</div>
                {selected.responsible_person_name && <div className="text-xs text-gray-500">Responsible: {selected.responsible_person_name}</div>}
              </div>
              <button className="text-gray-400 hover:text-gray-700" onClick={() => setSelected(null)}><X size={20} /></button>
            </div>
            {/* Step indicator */}
            <div className="flex items-center gap-1 mb-6">
              {NCR_STAGES.map((label, i) => {
                const s = i + 1
                const done = selected.is_closed || s < selected.stage
                const active = !selected.is_closed && s === selected.stage
                return (
                  <div key={s} className="flex items-center">
                    <div className="flex flex-col items-center">
                      <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold border-2 ${done ? 'bg-green-500 border-green-500 text-white' : active ? 'bg-orange-500 border-orange-500 text-white' : 'bg-gray-100 border-gray-300 text-gray-400'}`}>
                        {done ? '✓' : s}
                      </div>
                      <span className={`text-[10px] mt-1 w-14 text-center leading-tight ${active ? 'text-orange-600 font-semibold' : done ? 'text-green-600' : 'text-gray-400'}`}>{label}</span>
                    </div>
                    {i < NCR_STAGES.length - 1 && <div className={`h-0.5 w-6 mb-4 mx-1 ${s < selected.stage || selected.is_closed ? 'bg-green-400' : 'bg-gray-200'}`} />}
                  </div>
                )
              })}
            </div>
            {/* Steps */}
            {[
              { step: 1, title: 'Problem Statement', content: <ReadOnly label="Problem Description" value={selected.problem_description} />, editable: false },
            ].map(s => (
              <div key={s.step} className="border rounded-lg p-4 mb-4">
                <div className="text-xs font-bold text-gray-400 uppercase mb-2">Step {s.step} — {s.title}</div>
                {s.content}
              </div>
            ))}
            <div className="border rounded-lg p-4 mb-4">
              <div className="text-xs font-bold text-gray-400 uppercase mb-2">Step 2 — Root Cause Analysis</div>
              {!selected.is_closed && canEdit ? (
                <><TextAreaField label="RCA Description" value={rcaText} onChange={setRcaText} rows={5} /><button className="btn-primary text-sm" disabled={saving} onClick={() => saveStep('rca')}>Save RCA</button></>
              ) : <ReadOnly label="RCA Description" value={selected.rca_description} />}
            </div>
            <div className="border rounded-lg p-4 mb-4">
              <div className="text-xs font-bold text-gray-400 uppercase mb-2">Step 3 — Remedy</div>
              {!selected.is_closed && canEdit ? (
                <><TextAreaField label="Remedy Description" value={remedyText} onChange={setRemedyText} rows={5} /><button className="btn-primary text-sm" disabled={saving} onClick={() => saveStep('remedy')}>Save Remedy</button></>
              ) : <ReadOnly label="Remedy Description" value={selected.remedy_description} />}
            </div>
            <div className="border rounded-lg p-4 mb-4">
              <div className="text-xs font-bold text-gray-400 uppercase mb-2">Step 4 — CAPA</div>
              {!selected.is_closed && canEdit ? (
                <>
                  <TextAreaField label="Corrective Action" value={correctiveText} onChange={setCorrectiveText} rows={5} />
                  <button className="btn-primary text-sm mb-5" disabled={saving} onClick={() => saveStep('corrective')}>{saving ? 'Saving…' : 'Save Corrective Action'}</button>
                  <TextAreaField label="Preventive Action" value={preventiveText} onChange={setPreventiveText} rows={5} />
                  <button className="btn-primary text-sm" disabled={saving} onClick={() => saveStep('preventive')}>{saving ? 'Saving…' : 'Save Preventive Action'}</button>
                </>
              ) : (
                <><ReadOnly label="Corrective Action" value={selected.corrective_action} /><ReadOnly label="Preventive Action" value={selected.preventive_action} /></>
              )}
            </div>
            <div className="border rounded-lg p-4 mb-2">
              <div className="text-xs font-bold text-gray-400 uppercase mb-2">Step 5 — Verification & Closing</div>
              {!selected.is_closed && isAdmin ? (
                <>
                  <TextAreaField label="Verification Notes" value={verifyText} onChange={setVerifyText} rows={5} />
                  <label className="flex items-center gap-2 mb-3 cursor-pointer">
                    <input type="checkbox" checked={doClose} onChange={e => setDoClose(e.target.checked)} className="accent-orange-500" />
                    <span className="text-sm font-medium text-gray-700">Mark NCR as Closed</span>
                  </label>
                  <button className="btn-primary text-sm" disabled={saving} onClick={() => saveStep('verify')}>Save Verification</button>
                </>
              ) : <ReadOnly label="Verification Notes" value={selected.verification_notes} />}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Audits Tab ───────────────────────────────────────────────────────────────

function AuditsTab() {
  const { user } = useAuthStore()
  const role = (user?.role || '').toLowerCase()
  const canEdit = ['admin', 'manager'].includes(role)

  const [audits, setAudits] = useState<Audit[]>([])
  const [staff, setStaff] = useState<{ id: number; full_name: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [editAudit, setEditAudit] = useState<Audit | null>(null)
  const [showFinding, setShowFinding] = useState<number | null>(null)

  // Create/Edit form
  const [form, setForm] = useState({ audit_date: '', area_process: '', auditor_id: '', auditee_department: '', scope: '', status: 'planned', summary: '' })
  const [finding, setFinding] = useState({ finding_type: 'nc', clause_ref: '', description: '' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listAudits(); setAudits(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])

  useEffect(() => {
    load()
    usersApi.staffList().then(r => setStaff(r.data)).catch(() => {})
  }, [load])

  const openCreate = () => {
    setForm({ audit_date: '', area_process: '', auditor_id: '', auditee_department: '', scope: '', status: 'planned', summary: '' })
    setEditAudit(null)
    setShowCreate(true)
  }

  const openEdit = (a: Audit) => {
    setForm({ audit_date: a.audit_date, area_process: a.area_process, auditor_id: String(a.auditor_id), auditee_department: a.auditee_department, scope: a.scope || '', status: a.status, summary: a.summary || '' })
    setEditAudit(a)
    setShowCreate(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.audit_date || !form.area_process || !form.auditor_id || !form.auditee_department) {
      toast.error('Please fill all required fields'); return
    }
    setSaving(true)
    try {
      const payload = { ...form, auditor_id: Number(form.auditor_id), scope: form.scope || null, summary: form.summary || null }
      if (editAudit) await iso9001Api.updateAudit(editAudit.id, payload)
      else await iso9001Api.createAudit(payload)
      toast.success(editAudit ? 'Audit updated' : 'Audit created')
      setShowCreate(false); await load()
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || 'Failed to save')
    } finally { setSaving(false) }
  }

  const handleAddFinding = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!finding.description.trim()) { toast.error('Description is required'); return }
    if (!showFinding) return
    setSaving(true)
    try {
      await iso9001Api.addFinding(showFinding, { ...finding, clause_ref: finding.clause_ref || null })
      toast.success('Finding added')
      setShowFinding(null)
      setFinding({ finding_type: 'nc', clause_ref: '', description: '' })
      await load()
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || 'Failed to add finding')
    } finally { setSaving(false) }
  }

  const closeFinding = async (auditId: number, findingId: number, currentStatus: string) => {
    try {
      await iso9001Api.updateFinding(auditId, findingId, { status: currentStatus === 'closed' ? 'open' : 'closed' })
      toast.success('Finding updated')
      await load()
    } catch { toast.error('Failed to update') }
  }

  const depts = ['Management', 'HR', 'Operations', 'Accounts', 'IT', 'Training', 'Quality']

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <p className="text-sm text-gray-500">Clause 9.2 — Internal Audit programme and findings.</p>
        {canEdit && (
          <button className="btn-primary flex items-center gap-2" onClick={openCreate}>
            <Plus size={16} /> Schedule Audit
          </button>
        )}
      </div>

      {showCreate && (
        <Modal title={editAudit ? 'Edit Audit' : 'Schedule New Audit'} onClose={() => setShowCreate(false)}>
          <form onSubmit={handleSubmit}>
            <InputField label="Audit Date" value={form.audit_date} onChange={v => setForm(f => ({ ...f, audit_date: v }))} type="date" required />
            <InputField label="Area / Process" value={form.area_process} onChange={v => setForm(f => ({ ...f, area_process: v }))} required />
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">Auditor <span className="text-red-500">*</span></label>
              <select className="input w-full" value={form.auditor_id} onChange={e => setForm(f => ({ ...f, auditor_id: e.target.value }))} required>
                <option value="">— Select —</option>
                {staff.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}
              </select>
            </div>
            <SelectField label="Auditee Department" value={form.auditee_department} onChange={v => setForm(f => ({ ...f, auditee_department: v }))} required
              options={depts.map(d => ({ value: d, label: d }))} />
            <SelectField label="Status" value={form.status} onChange={v => setForm(f => ({ ...f, status: v }))}
              options={[
                { value: 'planned', label: 'Planned' },
                { value: 'in_progress', label: 'In Progress' },
                { value: 'completed', label: 'Completed' },
                { value: 'closed', label: 'Closed' },
              ]} />
            <TextAreaField label="Scope / Objective" value={form.scope} onChange={v => setForm(f => ({ ...f, scope: v }))} rows={2} />
            <TextAreaField label="Summary / Conclusion" value={form.summary} onChange={v => setForm(f => ({ ...f, summary: v }))} rows={3} />
            <div className="flex gap-3 mt-2">
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : editAudit ? 'Update' : 'Create'}</button>
              <button type="button" className="btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}

      {showFinding !== null && (
        <Modal title="Add Finding" onClose={() => setShowFinding(null)}>
          <form onSubmit={handleAddFinding}>
            <SelectField label="Finding Type" value={finding.finding_type} onChange={v => setFinding(f => ({ ...f, finding_type: v }))} required
              options={[
                { value: 'nc', label: 'Non-Conformance (NC)' },
                { value: 'observation', label: 'Observation' },
                { value: 'ofi', label: 'Opportunity for Improvement (OFI)' },
              ]} />
            <InputField label="Clause Reference" value={finding.clause_ref} onChange={v => setFinding(f => ({ ...f, clause_ref: v }))} />
            <TextAreaField label="Description" value={finding.description} onChange={v => setFinding(f => ({ ...f, description: v }))} required rows={4} />
            <div className="flex gap-3">
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Adding…' : 'Add Finding'}</button>
              <button type="button" className="btn-secondary" onClick={() => setShowFinding(null)}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}

      {loading ? (
        <div className="py-16 text-center text-gray-400">Loading…</div>
      ) : audits.length === 0 ? (
        <div className="py-16 text-center text-gray-400">No audits scheduled yet.</div>
      ) : (
        <div className="space-y-3">
          {audits.map(a => (
            <div key={a.id} className="bg-white rounded-xl border border-gray-200">
              <div
                className="flex items-center gap-4 px-4 py-4 cursor-pointer hover:bg-gray-50"
                onClick={() => setExpanded(expanded === a.id ? null : a.id)}
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-semibold text-orange-700 text-sm">{a.audit_no}</span>
                    <Badge label={a.status.replace('_', ' ')} cls={AUDIT_STATUS_COLORS[a.status] || 'bg-gray-100 text-gray-600'} />
                    <span className="text-xs text-gray-400">{formatDate(a.audit_date)}</span>
                  </div>
                  <div className="text-sm font-medium text-gray-800 mt-0.5">{a.area_process}</div>
                  <div className="text-xs text-gray-500">Auditor: {a.auditor_name} · Dept: {a.auditee_department} · {a.findings.length} finding{a.findings.length !== 1 ? 's' : ''}</div>
                </div>
                <div className="flex items-center gap-2">
                  {canEdit && (
                    <button className="text-xs text-gray-400 hover:text-gray-700 px-2 py-1 rounded" onClick={e => { e.stopPropagation(); openEdit(a) }}>Edit</button>
                  )}
                  {expanded === a.id ? <ChevronUp size={16} className="text-gray-400" /> : <ChevronDown size={16} className="text-gray-400" />}
                </div>
              </div>

              {expanded === a.id && (
                <div className="border-t border-gray-100 px-4 pb-4">
                  {a.scope && (
                    <div className="py-3 text-sm text-gray-600 border-b border-gray-100">
                      <span className="font-medium text-gray-500 text-xs uppercase">Scope: </span>
                      <RichDisplay content={a.scope} />
                    </div>
                  )}
                  {a.summary && (
                    <div className="py-3 text-sm text-gray-600 border-b border-gray-100">
                      <span className="font-medium text-gray-500 text-xs uppercase">Summary: </span>
                      <RichDisplay content={a.summary} />
                    </div>
                  )}
                  <div className="pt-3">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-gray-500 uppercase">Findings</span>
                      {canEdit && (
                        <button className="text-xs text-orange-600 hover:underline flex items-center gap-1" onClick={() => { setFinding({ finding_type: 'nc', clause_ref: '', description: '' }); setShowFinding(a.id) }}>
                          <Plus size={12} /> Add Finding
                        </button>
                      )}
                    </div>
                    {a.findings.length === 0 ? (
                      <div className="text-xs text-gray-400 py-2">No findings recorded.</div>
                    ) : (
                      <div className="space-y-2">
                        {a.findings.map(f => (
                          <div key={f.id} className="flex items-start gap-2 bg-gray-50 rounded-lg p-3">
                            <Badge label={FINDING_LABELS[f.finding_type] || f.finding_type} cls={FINDING_COLORS[f.finding_type] || 'bg-gray-100 text-gray-600'} />
                            <div className="flex-1 min-w-0">
                              {f.clause_ref && <span className="text-xs text-gray-400 mr-1">§{f.clause_ref}</span>}
                              <RichDisplay content={f.description} />
                            </div>
                            {canEdit && (
                              <button
                                onClick={() => closeFinding(a.id, f.id, f.status)}
                                className={`text-xs px-2 py-0.5 rounded flex-shrink-0 ${f.status === 'closed' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500 hover:bg-green-50'}`}
                              >
                                {f.status === 'closed' ? '✓ Closed' : 'Close'}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Quality Objectives Tab ───────────────────────────────────────────────────

function ObjectivesTab() {
  const { user } = useAuthStore()
  const role = (user?.role || '').toLowerCase()
  const canEdit = ['admin', 'manager'].includes(role)

  const currentYear = new Date().getFullYear()
  const [year, setYear] = useState(currentYear)
  const [objectives, setObjectives] = useState<Objective[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [editObj, setEditObj] = useState<Objective | null>(null)
  const [showMeasure, setShowMeasure] = useState<number | null>(null)
  const [form, setForm] = useState({ clause_ref: '6.2', department: '', objective: '', kpi: '', target: '', frequency: 'monthly', status: 'active', year: String(currentYear) })
  const [measure, setMeasure] = useState({ period: '', actual_value: '', remarks: '' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listObjectives(year); setObjectives(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [year])

  useEffect(() => { load() }, [load])

  const openCreate = () => {
    setForm({ clause_ref: '6.2', department: '', objective: '', kpi: '', target: '', frequency: 'monthly', status: 'active', year: String(year) })
    setEditObj(null); setShowCreate(true)
  }

  const openEdit = (o: Objective) => {
    setForm({ clause_ref: o.clause_ref, department: o.department, objective: o.objective, kpi: o.kpi || '', target: o.target || '', frequency: o.frequency, status: o.status, year: String(o.year) })
    setEditObj(o); setShowCreate(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.department || !form.objective) { toast.error('Department and objective are required'); return }
    setSaving(true)
    try {
      const payload = { ...form, year: Number(form.year), kpi: form.kpi || null, target: form.target || null }
      if (editObj) await iso9001Api.updateObjective(editObj.id, payload)
      else await iso9001Api.createObjective(payload)
      toast.success(editObj ? 'Updated' : 'Created')
      setShowCreate(false); await load()
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || 'Failed')
    } finally { setSaving(false) }
  }

  const handleAddMeasure = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!measure.period.trim()) { toast.error('Period is required'); return }
    if (!showMeasure) return
    setSaving(true)
    try {
      await iso9001Api.addMeasurement(showMeasure, { ...measure, actual_value: measure.actual_value || null, remarks: measure.remarks || null })
      toast.success('Measurement recorded')
      setShowMeasure(null); setMeasure({ period: '', actual_value: '', remarks: '' })
      await load()
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || 'Failed')
    } finally { setSaving(false) }
  }

  const STATUS_COLORS: Record<string, string> = {
    active: 'bg-blue-100 text-blue-700',
    achieved: 'bg-green-100 text-green-700',
    cancelled: 'bg-gray-100 text-gray-600',
  }

  const depts = ['Management', 'HR', 'Operations', 'Accounts', 'IT', 'Training', 'Quality', 'All Departments']
  const years = [currentYear - 1, currentYear, currentYear + 1]

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <p className="text-sm text-gray-500">Clause 6.2 — Quality objectives and planning to achieve them.</p>
          <select className="input text-sm py-1" value={year} onChange={e => setYear(Number(e.target.value))}>
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        {canEdit && (
          <button className="btn-primary flex items-center gap-2" onClick={openCreate}>
            <Plus size={16} /> Add Objective
          </button>
        )}
      </div>

      {showCreate && (
        <Modal title={editObj ? 'Edit Objective' : 'New Quality Objective'} onClose={() => setShowCreate(false)}>
          <form onSubmit={handleSubmit}>
            <div className="grid grid-cols-2 gap-3">
              <InputField label="Clause Ref" value={form.clause_ref} onChange={v => setForm(f => ({ ...f, clause_ref: v }))} />
              <SelectField label="Year" value={form.year} onChange={v => setForm(f => ({ ...f, year: v }))} options={years.map(y => ({ value: String(y), label: String(y) }))} />
            </div>
            <SelectField label="Department" value={form.department} onChange={v => setForm(f => ({ ...f, department: v }))} required options={depts.map(d => ({ value: d, label: d }))} />
            <TextAreaField label="Objective" value={form.objective} onChange={v => setForm(f => ({ ...f, objective: v }))} required rows={3} />
            <InputField label="KPI / Measure" value={form.kpi} onChange={v => setForm(f => ({ ...f, kpi: v }))} />
            <InputField label="Target" value={form.target} onChange={v => setForm(f => ({ ...f, target: v }))} />
            <div className="grid grid-cols-2 gap-3">
              <SelectField label="Frequency" value={form.frequency} onChange={v => setForm(f => ({ ...f, frequency: v }))} options={[{ value: 'monthly', label: 'Monthly' }, { value: 'quarterly', label: 'Quarterly' }, { value: 'annually', label: 'Annually' }]} />
              <SelectField label="Status" value={form.status} onChange={v => setForm(f => ({ ...f, status: v }))} options={[{ value: 'active', label: 'Active' }, { value: 'achieved', label: 'Achieved' }, { value: 'cancelled', label: 'Cancelled' }]} />
            </div>
            <div className="flex gap-3 mt-2">
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : editObj ? 'Update' : 'Create'}</button>
              <button type="button" className="btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}

      {showMeasure !== null && (
        <Modal title="Record Measurement" onClose={() => setShowMeasure(null)}>
          <form onSubmit={handleAddMeasure}>
            <InputField label="Period (e.g. 2025-01, Q1-2025)" value={measure.period} onChange={v => setMeasure(m => ({ ...m, period: v }))} required />
            <InputField label="Actual Value" value={measure.actual_value} onChange={v => setMeasure(m => ({ ...m, actual_value: v }))} />
            <TextAreaField label="Remarks" value={measure.remarks} onChange={v => setMeasure(m => ({ ...m, remarks: v }))} rows={3} />
            <div className="flex gap-3">
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Record'}</button>
              <button type="button" className="btn-secondary" onClick={() => setShowMeasure(null)}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}

      {loading ? (
        <div className="py-16 text-center text-gray-400">Loading…</div>
      ) : objectives.length === 0 ? (
        <div className="py-16 text-center text-gray-400">No quality objectives defined for {year}.</div>
      ) : (
        <div className="space-y-3">
          {objectives.map(o => (
            <div key={o.id} className="bg-white rounded-xl border border-gray-200">
              <div className="flex items-center gap-4 px-4 py-4 cursor-pointer hover:bg-gray-50" onClick={() => setExpanded(expanded === o.id ? null : o.id)}>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-0.5">
                    <span className="text-xs font-mono bg-orange-50 text-orange-700 px-1.5 py-0.5 rounded">§{o.clause_ref}</span>
                    <span className="text-xs text-gray-500">{o.department}</span>
                    <Badge label={o.status} cls={STATUS_COLORS[o.status] || 'bg-gray-100 text-gray-600'} />
                    <span className="text-xs text-gray-400">{o.frequency}</span>
                  </div>
                  <div className="text-sm font-medium text-gray-800"><RichDisplay content={o.objective} /></div>
                  {o.kpi && <div className="text-xs text-gray-500 mt-0.5">KPI: {o.kpi}{o.target ? ` · Target: ${o.target}` : ''}</div>}
                  <div className="text-xs text-gray-400 mt-0.5">{o.measurements.length} measurement{o.measurements.length !== 1 ? 's' : ''}</div>
                </div>
                <div className="flex items-center gap-2">
                  {canEdit && <button className="text-xs text-gray-400 hover:text-gray-700 px-2 py-1 rounded" onClick={e => { e.stopPropagation(); openEdit(o) }}>Edit</button>}
                  {expanded === o.id ? <ChevronUp size={16} className="text-gray-400" /> : <ChevronDown size={16} className="text-gray-400" />}
                </div>
              </div>
              {expanded === o.id && (
                <div className="border-t border-gray-100 px-4 pb-4 pt-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-gray-500 uppercase">Measurements</span>
                    {canEdit && (
                      <button className="text-xs text-orange-600 hover:underline flex items-center gap-1" onClick={() => { setMeasure({ period: '', actual_value: '', remarks: '' }); setShowMeasure(o.id) }}>
                        <Plus size={12} /> Record
                      </button>
                    )}
                  </div>
                  {o.measurements.length === 0 ? (
                    <div className="text-xs text-gray-400">No measurements recorded yet.</div>
                  ) : (
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-gray-100">
                          <th className="text-left py-1 text-gray-400 font-medium">Period</th>
                          <th className="text-left py-1 text-gray-400 font-medium">Actual</th>
                          <th className="text-left py-1 text-gray-400 font-medium">Remarks</th>
                        </tr>
                      </thead>
                      <tbody>
                        {o.measurements.map(m => (
                          <tr key={m.id} className="border-b border-gray-50">
                            <td className="py-1.5 font-medium text-gray-700">{m.period}</td>
                            <td className="py-1.5 text-gray-800">{m.actual_value || <span className="text-gray-300">—</span>}</td>
                            <td className="py-1.5 text-gray-500">{m.remarks ? stripHtmlPreview(m.remarks) : <span className="text-gray-300">—</span>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Risk Register Tab ────────────────────────────────────────────────────────

function RiskTab() {
  const { user } = useAuthStore()
  const role = (user?.role || '').toLowerCase()
  const canEdit = ['admin', 'manager'].includes(role)

  const [entries, setEntries] = useState<Risk[]>([])
  const [staff, setStaff] = useState<{ id: number; full_name: string }[]>([])
  const [filter, setFilter] = useState<'all' | 'risk' | 'opportunity'>('all')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [editEntry, setEditEntry] = useState<Risk | null>(null)
  const [form, setForm] = useState({ entry_type: 'risk', context: 'internal', clause_ref: '', description: '', likelihood: '1', severity: '1', treatment: '', owner_id: '', status: 'open', residual_score: '' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listRisks(); setEntries(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])

  useEffect(() => {
    load()
    usersApi.staffList().then(r => setStaff(r.data)).catch(() => {})
  }, [load])

  const openCreate = () => {
    setForm({ entry_type: 'risk', context: 'internal', clause_ref: '', description: '', likelihood: '1', severity: '1', treatment: '', owner_id: '', status: 'open', residual_score: '' })
    setEditEntry(null); setShowCreate(true)
  }

  const openEdit = (r: Risk) => {
    setForm({ entry_type: r.entry_type, context: r.context, clause_ref: r.clause_ref || '', description: r.description, likelihood: String(r.likelihood), severity: String(r.severity), treatment: r.treatment || '', owner_id: r.owner_id ? String(r.owner_id) : '', status: r.status, residual_score: r.residual_score ? String(r.residual_score) : '' })
    setEditEntry(r); setShowCreate(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.description.trim() || !form.context) { toast.error('Please fill required fields'); return }
    setSaving(true)
    try {
      const payload = {
        entry_type: form.entry_type, context: form.context,
        clause_ref: form.clause_ref || null, description: form.description,
        likelihood: Number(form.likelihood), severity: Number(form.severity),
        treatment: form.treatment || null,
        owner_id: form.owner_id ? Number(form.owner_id) : null,
        status: form.status,
        residual_score: form.residual_score ? Number(form.residual_score) : null,
      }
      if (editEntry) await iso9001Api.updateRisk(editEntry.id, payload)
      else await iso9001Api.createRisk(payload)
      toast.success(editEntry ? 'Updated' : 'Created')
      setShowCreate(false); await load()
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || 'Failed')
    } finally { setSaving(false) }
  }

  const shown = filter === 'all' ? entries : entries.filter(e => e.entry_type === filter)
  const STATUS_COLORS: Record<string, string> = { open: 'bg-red-100 text-red-700', treated: 'bg-blue-100 text-blue-700', accepted: 'bg-yellow-100 text-yellow-700', closed: 'bg-green-100 text-green-700' }
  const CTX_LABELS: Record<string, string> = { internal: 'Internal', external: 'External', interested_party: 'Interested Party' }

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <p className="text-sm text-gray-500">Clause 6.1 — Risks and opportunities register.</p>
          <div className="flex rounded-lg border border-gray-200 overflow-hidden">
            {(['all', 'risk', 'opportunity'] as const).map(f => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`px-3 py-1 text-xs capitalize transition-colors ${filter === f ? 'bg-orange-500 text-white font-medium' : 'text-gray-500 hover:bg-gray-50'}`}
              >
                {f === 'all' ? 'All' : f === 'risk' ? 'Risks' : 'Opportunities'}
              </button>
            ))}
          </div>
        </div>
        {canEdit && (
          <button className="btn-primary flex items-center gap-2" onClick={openCreate}>
            <Plus size={16} /> Add Entry
          </button>
        )}
      </div>

      {showCreate && (
        <Modal title={editEntry ? 'Edit Entry' : 'New Risk / Opportunity'} onClose={() => setShowCreate(false)}>
          <form onSubmit={handleSubmit}>
            <div className="grid grid-cols-2 gap-3">
              <SelectField label="Type" value={form.entry_type} onChange={v => setForm(f => ({ ...f, entry_type: v }))} required options={[{ value: 'risk', label: 'Risk' }, { value: 'opportunity', label: 'Opportunity' }]} />
              <SelectField label="Context" value={form.context} onChange={v => setForm(f => ({ ...f, context: v }))} required options={[{ value: 'internal', label: 'Internal' }, { value: 'external', label: 'External' }, { value: 'interested_party', label: 'Interested Party' }]} />
            </div>
            <InputField label="Clause Reference" value={form.clause_ref} onChange={v => setForm(f => ({ ...f, clause_ref: v }))} />
            <TextAreaField label="Description" value={form.description} onChange={v => setForm(f => ({ ...f, description: v }))} required rows={4} />
            <div className="grid grid-cols-3 gap-3">
              <SelectField label="Likelihood (1–5)" value={form.likelihood} onChange={v => setForm(f => ({ ...f, likelihood: v }))} options={[1,2,3,4,5].map(n => ({ value: String(n), label: String(n) }))} />
              <SelectField label="Severity (1–5)" value={form.severity} onChange={v => setForm(f => ({ ...f, severity: v }))} options={[1,2,3,4,5].map(n => ({ value: String(n), label: String(n) }))} />
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-1">Score</label>
                <div className={`px-3 py-2.5 rounded-lg text-center font-bold text-sm ${riskColor(Number(form.likelihood) * Number(form.severity))}`}>
                  {Number(form.likelihood) * Number(form.severity)} — {riskLabel(Number(form.likelihood) * Number(form.severity))}
                </div>
              </div>
            </div>
            <TextAreaField label="Treatment / Action" value={form.treatment} onChange={v => setForm(f => ({ ...f, treatment: v }))} rows={3} />
            <div className="grid grid-cols-2 gap-3">
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-1">Owner</label>
                <select className="input w-full" value={form.owner_id} onChange={e => setForm(f => ({ ...f, owner_id: e.target.value }))}>
                  <option value="">— None —</option>
                  {staff.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}
                </select>
              </div>
              <SelectField label="Status" value={form.status} onChange={v => setForm(f => ({ ...f, status: v }))} options={[{ value: 'open', label: 'Open' }, { value: 'treated', label: 'Treated' }, { value: 'accepted', label: 'Accepted' }, { value: 'closed', label: 'Closed' }]} />
            </div>
            <InputField label="Residual Score (after treatment)" value={form.residual_score} onChange={v => setForm(f => ({ ...f, residual_score: v }))} type="number" />
            <div className="flex gap-3 mt-2">
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : editEntry ? 'Update' : 'Create'}</button>
              <button type="button" className="btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}

      {loading ? (
        <div className="py-16 text-center text-gray-400">Loading…</div>
      ) : shown.length === 0 ? (
        <div className="py-16 text-center text-gray-400">No entries found.</div>
      ) : (
        <DualScrollX className="bg-white rounded-xl border border-gray-200">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Ref</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Type</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Context</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Description</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Score</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Owner</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Status</th>
                {canEdit && <th className="px-4 py-3" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {shown.map(r => (
                <tr key={r.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-orange-700">{r.ref_no}</td>
                  <td className="px-4 py-3">
                    <Badge label={r.entry_type === 'risk' ? 'Risk' : 'Opportunity'} cls={r.entry_type === 'risk' ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'} />
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-600">{CTX_LABELS[r.context] || r.context}</td>
                  <td className="px-4 py-3 text-gray-800 max-w-xs">
                    <div className="truncate" title={stripHtmlPreview(r.description)}>{stripHtmlPreview(r.description)}</div>
                    {r.clause_ref && <div className="text-xs text-gray-400">§{r.clause_ref}</div>}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded text-xs font-bold ${riskColor(r.risk_score)}`}>{r.risk_score}</span>
                    {r.residual_score && <span className="text-xs text-gray-400 ml-1">→{r.residual_score}</span>}
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-600">{r.owner_name || <span className="text-gray-300">—</span>}</td>
                  <td className="px-4 py-3"><Badge label={r.status} cls={STATUS_COLORS[r.status] || 'bg-gray-100 text-gray-600'} /></td>
                  {canEdit && (
                    <td className="px-4 py-3">
                      <button className="text-xs text-gray-400 hover:text-gray-700" onClick={() => openEdit(r)}>Edit</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </DualScrollX>
      )}
    </div>
  )
}

// ─── §4.1 Context Issues Tab ──────────────────────────────────────────────────

function ContextIssuesTab() {
  const { user } = useAuthStore()
  const canEdit = ['admin', 'manager'].includes((user?.role || '').toLowerCase())
  const [items, setItems] = useState<ContextIssue[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<ContextIssue | null>(null)
  const [form, setForm] = useState({ issue_type: 'internal', category: '', description: '', impact: 'neutral', status: 'open', review_date: '' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listContextIssues(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const openForm = (item?: ContextIssue) => {
    if (item) { setEditing(item); setForm({ issue_type: item.issue_type, category: item.category, description: item.description, impact: item.impact, status: item.status, review_date: item.review_date || '' }) }
    else { setEditing(null); setForm({ issue_type: 'internal', category: '', description: '', impact: 'neutral', status: 'open', review_date: '' }) }
    setShowForm(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.description.trim()) { toast.error('Description is required'); return }
    try {
      if (editing) await iso9001Api.updateContextIssue(editing.id, form)
      else await iso9001Api.createContextIssue(form)
      toast.success('Saved'); setShowForm(false); load()
    } catch { toast.error('Save failed') }
  }

  const del = async (id: number) => {
    if (!confirm('Archive this item?')) return
    try { await iso9001Api.deleteContextIssue(id); load() } catch { toast.error('Failed') }
  }

  const IMPACT_CLS: Record<string, string> = { positive: 'bg-green-100 text-green-700', negative: 'bg-red-100 text-red-700', neutral: 'bg-gray-100 text-gray-600' }
  const STATUS_CLS: Record<string, string> = { open: 'bg-yellow-100 text-yellow-700', monitored: 'bg-blue-100 text-blue-700', closed: 'bg-gray-100 text-gray-600' }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><Building2 size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Context Issues (§4.1)</h2></div>
        {canEdit && <button onClick={() => openForm()} className="btn-primary flex items-center gap-2"><Plus size={15} />Add Issue</button>}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No context issues recorded yet.</div> : (
        <DualScrollX className="bg-white rounded-xl border border-gray-200">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>{['Type','Category','Description','Impact','Status','Review Date',''].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map(item => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3"><Badge label={item.issue_type} cls="bg-blue-100 text-blue-700" /></td>
                  <td className="px-4 py-3 text-gray-600">{item.category}</td>
                  <td className="px-4 py-3 text-gray-800 max-w-xs"><div className="truncate" title={stripHtmlPreview(item.description)}>{stripHtmlPreview(item.description)}</div></td>
                  <td className="px-4 py-3"><Badge label={item.impact} cls={IMPACT_CLS[item.impact] || 'bg-gray-100 text-gray-600'} /></td>
                  <td className="px-4 py-3"><Badge label={item.status} cls={STATUS_CLS[item.status] || 'bg-gray-100 text-gray-600'} /></td>
                  <td className="px-4 py-3 text-xs text-gray-500">{formatDate(item.review_date) || '—'}</td>
                  {canEdit && <td className="px-4 py-3 flex gap-2"><button className="text-xs text-gray-400 hover:text-gray-700" onClick={() => openForm(item)}>Edit</button><button className="text-xs text-red-400 hover:text-red-600" onClick={() => del(item.id)}>Del</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </DualScrollX>
      )}
      {showForm && (
        <Modal title={editing ? 'Edit Context Issue' : 'Add Context Issue'} onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <SelectField label="Type" value={form.issue_type} onChange={v => setForm(f => ({ ...f, issue_type: v }))} options={[{value:'internal',label:'Internal'},{value:'external',label:'External'}]} required />
            <InputField label="Category" value={form.category} onChange={v => setForm(f => ({ ...f, category: v }))} required />
            <TextAreaField label="Description" value={form.description} onChange={v => setForm(f => ({ ...f, description: v }))} required rows={3} />
            <SelectField label="Impact" value={form.impact} onChange={v => setForm(f => ({ ...f, impact: v }))} options={[{value:'positive',label:'Positive'},{value:'neutral',label:'Neutral'},{value:'negative',label:'Negative'}]} />
            <SelectField label="Status" value={form.status} onChange={v => setForm(f => ({ ...f, status: v }))} options={[{value:'open',label:'Open'},{value:'monitored',label:'Monitored'},{value:'closed',label:'Closed'}]} />
            <InputField label="Review Date" type="date" value={form.review_date} onChange={v => setForm(f => ({ ...f, review_date: v }))} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §4.2 Interested Parties Tab ──────────────────────────────────────────────

function InterestedPartiesTab() {
  const { user } = useAuthStore()
  const canEdit = ['admin', 'manager'].includes((user?.role || '').toLowerCase())
  const [items, setItems] = useState<InterestedParty[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<InterestedParty | null>(null)
  const [form, setForm] = useState({ name: '', party_type: 'customer', needs_expectations: '', relevant_requirements: '', monitoring_method: '', review_frequency: 'annually', status: 'active' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listInterestedParties(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const openForm = (item?: InterestedParty) => {
    if (item) { setEditing(item); setForm({ name: item.name, party_type: item.party_type, needs_expectations: item.needs_expectations || '', relevant_requirements: item.relevant_requirements || '', monitoring_method: item.monitoring_method || '', review_frequency: item.review_frequency, status: item.status }) }
    else { setEditing(null); setForm({ name: '', party_type: 'customer', needs_expectations: '', relevant_requirements: '', monitoring_method: '', review_frequency: 'annually', status: 'active' }) }
    setShowForm(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      if (editing) await iso9001Api.updateInterestedParty(editing.id, form)
      else await iso9001Api.createInterestedParty(form)
      toast.success('Saved'); setShowForm(false); load()
    } catch { toast.error('Save failed') }
  }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><Layers size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Interested Parties (§4.2)</h2></div>
        {canEdit && <button onClick={() => openForm()} className="btn-primary flex items-center gap-2"><Plus size={15} />Add Party</button>}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No interested parties recorded yet.</div> : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map(item => (
            <div key={item.id} className="bg-white rounded-xl border border-gray-200 p-4">
              <div className="flex items-start justify-between mb-2">
                <div>
                  <div className="font-semibold text-gray-900">{item.name}</div>
                  <Badge label={item.party_type} cls="bg-blue-100 text-blue-700 mt-1" />
                </div>
                <Badge label={item.status} cls={item.status === 'active' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'} />
              </div>
              {item.needs_expectations && <div className="text-xs text-gray-600 mt-2"><span className="font-medium">Needs:</span> <RichDisplay content={item.needs_expectations} /></div>}
              {item.relevant_requirements && <div className="text-xs text-gray-600 mt-1"><span className="font-medium">Requirements:</span> <RichDisplay content={item.relevant_requirements} /></div>}
              <div className="text-xs text-gray-400 mt-2">Review: {item.review_frequency}</div>
              {canEdit && <button className="text-xs text-gray-400 hover:text-gray-700 mt-2" onClick={() => openForm(item)}>Edit</button>}
            </div>
          ))}
        </div>
      )}
      {showForm && (
        <Modal title={editing ? 'Edit Interested Party' : 'Add Interested Party'} onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <InputField label="Name" value={form.name} onChange={v => setForm(f => ({ ...f, name: v }))} required />
            <SelectField label="Type" value={form.party_type} onChange={v => setForm(f => ({ ...f, party_type: v }))} options={[{value:'customer',label:'Customer'},{value:'supplier',label:'Supplier'},{value:'regulator',label:'Regulator'},{value:'employee',label:'Employee'},{value:'shareholder',label:'Shareholder'},{value:'community',label:'Community'}]} />
            <TextAreaField label="Needs & Expectations" value={form.needs_expectations} onChange={v => setForm(f => ({ ...f, needs_expectations: v }))} rows={2} />
            <TextAreaField label="Relevant Requirements" value={form.relevant_requirements} onChange={v => setForm(f => ({ ...f, relevant_requirements: v }))} rows={2} />
            <InputField label="Monitoring Method" value={form.monitoring_method} onChange={v => setForm(f => ({ ...f, monitoring_method: v }))} />
            <SelectField label="Review Frequency" value={form.review_frequency} onChange={v => setForm(f => ({ ...f, review_frequency: v }))} options={[{value:'monthly',label:'Monthly'},{value:'quarterly',label:'Quarterly'},{value:'semi-annually',label:'Semi-Annually'},{value:'annually',label:'Annually'}]} />
            <SelectField label="Status" value={form.status} onChange={v => setForm(f => ({ ...f, status: v }))} options={[{value:'active',label:'Active'},{value:'inactive',label:'Inactive'}]} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §4.3 QMS Scope Tab ───────────────────────────────────────────────────────

function ScopeTab() {
  const { user } = useAuthStore()
  const isAdmin = (user?.role || '').toLowerCase() === 'admin'
  const [items, setItems] = useState<QMSScope[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ version: '', scope_statement: '', inclusions: '', exclusions: '' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listScopes(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.scope_statement.trim()) { toast.error('Scope statement is required'); return }
    try { await iso9001Api.createScope(form); toast.success('Scope version created'); setShowForm(false); load() }
    catch { toast.error('Save failed') }
  }

  const approve = async (id: number) => {
    try { await iso9001Api.approveScope(id); toast.success('Scope approved as current'); load() }
    catch { toast.error('Failed') }
  }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><Layers size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">QMS Scope (§4.3)</h2></div>
        {isAdmin && <button onClick={() => setShowForm(true)} className="btn-primary flex items-center gap-2"><Plus size={15} />New Version</button>}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No scope defined yet.</div> : (
        <div className="space-y-4">
          {items.map(item => (
            <div key={item.id} className={`bg-white rounded-xl border p-5 ${item.is_current ? 'border-orange-300 shadow-md' : 'border-gray-200'}`}>
              <div className="flex items-start justify-between mb-3">
                <div className="flex items-center gap-3">
                  <span className="font-bold text-gray-900">v{item.version}</span>
                  {item.is_current && <Badge label="Current" cls="bg-orange-100 text-orange-700" />}
                </div>
                {isAdmin && !item.is_current && <button className="text-xs text-blue-600 hover:underline" onClick={() => approve(item.id)}>Set as Current</button>}
              </div>
              <p className="text-sm text-gray-700 mb-3"><RichDisplay content={item.scope_statement} /></p>
              {item.inclusions && <div className="text-xs text-gray-600 mb-1"><span className="font-medium">Inclusions:</span> <RichDisplay content={item.inclusions} /></div>}
              {item.exclusions && <div className="text-xs text-gray-600 mb-1"><span className="font-medium">Exclusions:</span> <RichDisplay content={item.exclusions} /></div>}
              {item.approved_date && <div className="text-xs text-gray-400 mt-2">Approved by {item.approver_name} on {formatDate(item.approved_date)}</div>}
            </div>
          ))}
        </div>
      )}
      {showForm && (
        <Modal title="Create Scope Version" onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <InputField label="Version" value={form.version} onChange={v => setForm(f => ({ ...f, version: v }))} required />
            <TextAreaField label="Scope Statement" value={form.scope_statement} onChange={v => setForm(f => ({ ...f, scope_statement: v }))} required rows={4} />
            <TextAreaField label="Inclusions" value={form.inclusions} onChange={v => setForm(f => ({ ...f, inclusions: v }))} rows={2} />
            <TextAreaField label="Exclusions" value={form.exclusions} onChange={v => setForm(f => ({ ...f, exclusions: v }))} rows={2} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §4.4 Process Register Tab ────────────────────────────────────────────────

function ProcessesTab() {
  const { user } = useAuthStore()
  const canEdit = ['admin', 'manager'].includes((user?.role || '').toLowerCase())
  const [items, setItems] = useState<ISOProcess[]>([])
  const [staff, setStaff] = useState<{ id: number; full_name: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<ISOProcess | null>(null)
  const [form, setForm] = useState({ process_name: '', process_owner_id: '', inputs: '', outputs: '', resources: '', kpis: '', linked_clause: '', sequence_order: '0' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listProcesses(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load(); usersApi.staffList().then(r => setStaff(r.data)).catch(() => {}) }, [load])

  const openForm = (item?: ISOProcess) => {
    if (item) { setEditing(item); setForm({ process_name: item.process_name, process_owner_id: item.process_owner_id?.toString() || '', inputs: item.inputs || '', outputs: item.outputs || '', resources: item.resources || '', kpis: item.kpis || '', linked_clause: item.linked_clause || '', sequence_order: item.sequence_order.toString() }) }
    else { setEditing(null); setForm({ process_name: '', process_owner_id: '', inputs: '', outputs: '', resources: '', kpis: '', linked_clause: '', sequence_order: '0' }) }
    setShowForm(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const payload = { ...form, process_owner_id: form.process_owner_id ? Number(form.process_owner_id) : null, sequence_order: Number(form.sequence_order) }
    try {
      if (editing) await iso9001Api.updateProcess(editing.id, payload)
      else await iso9001Api.createProcess(payload)
      toast.success('Saved'); setShowForm(false); load()
    } catch { toast.error('Save failed') }
  }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><Network size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Process Register (§4.4)</h2></div>
        {canEdit && <button onClick={() => openForm()} className="btn-primary flex items-center gap-2"><Plus size={15} />Add Process</button>}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No processes defined yet.</div> : (
        <DualScrollX className="bg-white rounded-xl border border-gray-200">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>{['#','Process','Owner','Inputs','Outputs','KPIs','Clause',''].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map(item => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 text-gray-400 text-xs">{item.sequence_order}</td>
                  <td className="px-4 py-3 font-medium text-gray-900">{item.process_name}</td>
                  <td className="px-4 py-3 text-xs text-gray-600">{item.process_owner_name || '—'}</td>
                  <td className="px-4 py-3 text-xs text-gray-600 max-w-[120px]"><div className="truncate">{stripHtmlPreview(item.inputs) || '—'}</div></td>
                  <td className="px-4 py-3 text-xs text-gray-600 max-w-[120px]"><div className="truncate">{stripHtmlPreview(item.outputs) || '—'}</div></td>
                  <td className="px-4 py-3 text-xs text-gray-600 max-w-[120px]"><div className="truncate">{stripHtmlPreview(item.kpis) || '—'}</div></td>
                  <td className="px-4 py-3 text-xs text-gray-500">{item.linked_clause || '—'}</td>
                  {canEdit && <td className="px-4 py-3"><button className="text-xs text-gray-400 hover:text-gray-700" onClick={() => openForm(item)}>Edit</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </DualScrollX>
      )}
      {showForm && (
        <Modal title={editing ? 'Edit Process' : 'Add Process'} onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <InputField label="Process Name" value={form.process_name} onChange={v => setForm(f => ({ ...f, process_name: v }))} required />
            <div className="mb-4"><label className="block text-sm font-medium text-gray-700 mb-1">Process Owner</label><select className="input w-full" value={form.process_owner_id} onChange={e => setForm(f => ({ ...f, process_owner_id: e.target.value }))}><option value="">— Select —</option>{staff.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></div>
            <InputField label="Sequence Order" type="number" value={form.sequence_order} onChange={v => setForm(f => ({ ...f, sequence_order: v }))} />
            <TextAreaField label="Inputs" value={form.inputs} onChange={v => setForm(f => ({ ...f, inputs: v }))} rows={2} />
            <TextAreaField label="Outputs" value={form.outputs} onChange={v => setForm(f => ({ ...f, outputs: v }))} rows={2} />
            <TextAreaField label="Resources" value={form.resources} onChange={v => setForm(f => ({ ...f, resources: v }))} rows={2} />
            <TextAreaField label="KPIs" value={form.kpis} onChange={v => setForm(f => ({ ...f, kpis: v }))} rows={2} />
            <InputField label="Linked Clause (e.g. §8.1)" value={form.linked_clause} onChange={v => setForm(f => ({ ...f, linked_clause: v }))} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §5.2 Quality Policy Tab ──────────────────────────────────────────────────

function QualityPolicyTab() {
  const { user } = useAuthStore()
  const isAdmin = (user?.role || '').toLowerCase() === 'admin'
  const [items, setItems] = useState<QualityPolicy[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ version: '', policy_text: '', communication_method: '', review_date: '' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listQualityPolicies(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.policy_text.trim()) { toast.error('Policy text is required'); return }
    try { await iso9001Api.createQualityPolicy(form); toast.success('Policy created'); setShowForm(false); load() }
    catch { toast.error('Save failed') }
  }

  const approve = async (id: number) => {
    try { await iso9001Api.approveQualityPolicy(id); toast.success('Policy set as current'); load() }
    catch { toast.error('Failed') }
  }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><ScrollText size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Quality Policy (§5.2)</h2></div>
        {isAdmin && <button onClick={() => setShowForm(true)} className="btn-primary flex items-center gap-2"><Plus size={15} />New Version</button>}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No quality policy recorded yet.</div> : (
        <div className="space-y-4">
          {items.map(item => (
            <div key={item.id} className={`bg-white rounded-xl border p-5 ${item.is_current ? 'border-orange-300 shadow-md' : 'border-gray-200'}`}>
              <div className="flex items-start justify-between mb-3">
                <div className="flex items-center gap-3">
                  <span className="font-bold text-gray-900">v{item.version}</span>
                  {item.is_current && <Badge label="Current" cls="bg-orange-100 text-orange-700" />}
                </div>
                {isAdmin && !item.is_current && <button className="text-xs text-blue-600 hover:underline" onClick={() => approve(item.id)}>Set as Current</button>}
              </div>
              <blockquote className="border-l-4 border-orange-300 pl-4 text-sm text-gray-700 italic mb-3"><RichDisplay content={item.policy_text} /></blockquote>
              {item.communication_method && <div className="text-xs text-gray-600"><span className="font-medium">Communication:</span> <RichDisplay content={item.communication_method} /></div>}
              {item.review_date && <div className="text-xs text-gray-400 mt-1">Review due: {formatDate(item.review_date)}</div>}
              {item.approver_name && <div className="text-xs text-gray-400 mt-1">Approved by {item.approver_name}</div>}
            </div>
          ))}
        </div>
      )}
      {showForm && (
        <Modal title="Create Quality Policy Version" onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <InputField label="Version" value={form.version} onChange={v => setForm(f => ({ ...f, version: v }))} required />
            <TextAreaField label="Policy Text" value={form.policy_text} onChange={v => setForm(f => ({ ...f, policy_text: v }))} required rows={5} />
            <TextAreaField label="Communication Method" value={form.communication_method} onChange={v => setForm(f => ({ ...f, communication_method: v }))} rows={2} />
            <InputField label="Review Date" type="date" value={form.review_date} onChange={v => setForm(f => ({ ...f, review_date: v }))} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §5.3 Roles & Responsibilities Tab ───────────────────────────────────────

function RolesTab() {
  const { user } = useAuthStore()
  const canEdit = ['admin', 'manager'].includes((user?.role || '').toLowerCase())
  const [items, setItems] = useState<ISORole[]>([])
  const [staff, setStaff] = useState<{ id: number; full_name: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<ISORole | null>(null)
  const [form, setForm] = useState({ role_title: '', user_id: '', qms_responsibilities: '', authority_level: '' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listRoles(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load(); usersApi.staffList().then(r => setStaff(r.data)).catch(() => {}) }, [load])

  const openForm = (item?: ISORole) => {
    if (item) { setEditing(item); setForm({ role_title: item.role_title, user_id: item.user_id?.toString() || '', qms_responsibilities: (item.qms_responsibilities || []).join('\n'), authority_level: item.authority_level || '' }) }
    else { setEditing(null); setForm({ role_title: '', user_id: '', qms_responsibilities: '', authority_level: '' }) }
    setShowForm(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const payload = { role_title: form.role_title, user_id: form.user_id ? Number(form.user_id) : null, qms_responsibilities: form.qms_responsibilities.split('\n').map(s => s.trim()).filter(Boolean), authority_level: form.authority_level || null }
    try {
      if (editing) await iso9001Api.updateRole(editing.id, payload)
      else await iso9001Api.createRole(payload)
      toast.success('Saved'); setShowForm(false); load()
    } catch { toast.error('Save failed') }
  }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><UserCog size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Roles & Responsibilities (§5.3)</h2></div>
        {canEdit && <button onClick={() => openForm()} className="btn-primary flex items-center gap-2"><Plus size={15} />Add Role</button>}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No roles defined yet.</div> : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map(item => (
            <div key={item.id} className="bg-white rounded-xl border border-gray-200 p-4">
              <div className="flex items-start justify-between mb-2">
                <div className="font-semibold text-gray-900">{item.role_title}</div>
                {canEdit && <button className="text-xs text-gray-400 hover:text-gray-700" onClick={() => openForm(item)}>Edit</button>}
              </div>
              {item.assigned_user_name && <div className="text-xs text-blue-600 mb-2">Assigned: {item.assigned_user_name}</div>}
              {item.authority_level && <div className="text-xs text-gray-600 mb-2"><span className="font-medium">Authority:</span> {item.authority_level}</div>}
              {(item.qms_responsibilities || []).length > 0 && (
                <ul className="text-xs text-gray-600 list-disc list-inside space-y-0.5">
                  {item.qms_responsibilities.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
      {showForm && (
        <Modal title={editing ? 'Edit Role' : 'Add Role'} onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <InputField label="Role Title" value={form.role_title} onChange={v => setForm(f => ({ ...f, role_title: v }))} required />
            <div className="mb-4"><label className="block text-sm font-medium text-gray-700 mb-1">Assigned Person</label><select className="input w-full" value={form.user_id} onChange={e => setForm(f => ({ ...f, user_id: e.target.value }))}><option value="">— Select —</option>{staff.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></div>
            <PlainTextAreaField label="QMS Responsibilities (one per line)" value={form.qms_responsibilities} onChange={v => setForm(f => ({ ...f, qms_responsibilities: v }))} rows={4} />
            <InputField label="Authority Level" value={form.authority_level} onChange={v => setForm(f => ({ ...f, authority_level: v }))} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §6.3 Change Log Tab ─────────────────────────────────────────────────────

function ChangesTab() {
  const { user } = useAuthStore()
  const canEdit = ['admin', 'manager'].includes((user?.role || '').toLowerCase())
  const [items, setItems] = useState<ChangeLog[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<ChangeLog | null>(null)
  const [form, setForm] = useState({ change_type: 'process', description: '', reason: '', impact_assessment: '', planned_date: '', status: 'proposed' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listChanges(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const openForm = (item?: ChangeLog) => {
    if (item) { setEditing(item); setForm({ change_type: item.change_type, description: item.description, reason: item.reason || '', impact_assessment: item.impact_assessment || '', planned_date: item.planned_date || '', status: item.status }) }
    else { setEditing(null); setForm({ change_type: 'process', description: '', reason: '', impact_assessment: '', planned_date: '', status: 'proposed' }) }
    setShowForm(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.description.trim()) { toast.error('Description is required'); return }
    try {
      if (editing) await iso9001Api.updateChange(editing.id, form)
      else await iso9001Api.createChange(form)
      toast.success('Saved'); setShowForm(false); load()
    } catch { toast.error('Save failed') }
  }

  const STATUS_CLS: Record<string, string> = { proposed: 'bg-blue-100 text-blue-700', approved: 'bg-green-100 text-green-700', implemented: 'bg-purple-100 text-purple-700', rejected: 'bg-red-100 text-red-700' }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><GitBranch size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Change Log (§6.3)</h2></div>
        {canEdit && <button onClick={() => openForm()} className="btn-primary flex items-center gap-2"><Plus size={15} />Add Change</button>}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No planned changes recorded.</div> : (
        <DualScrollX className="bg-white rounded-xl border border-gray-200">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>{['Ref','Type','Description','Reason','Planned Date','Status',''].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map(item => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-mono text-xs text-gray-500">{item.change_no}</td>
                  <td className="px-4 py-3"><Badge label={item.change_type} cls="bg-blue-100 text-blue-700" /></td>
                  <td className="px-4 py-3 text-gray-800 max-w-xs"><div className="truncate" title={stripHtmlPreview(item.description)}>{stripHtmlPreview(item.description)}</div></td>
                  <td className="px-4 py-3 text-xs text-gray-600 max-w-[120px]"><div className="truncate">{stripHtmlPreview(item.reason) || '—'}</div></td>
                  <td className="px-4 py-3 text-xs text-gray-500">{formatDate(item.planned_date) || '—'}</td>
                  <td className="px-4 py-3"><Badge label={item.status} cls={STATUS_CLS[item.status] || 'bg-gray-100 text-gray-600'} /></td>
                  {canEdit && <td className="px-4 py-3"><button className="text-xs text-gray-400 hover:text-gray-700" onClick={() => openForm(item)}>Edit</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </DualScrollX>
      )}
      {showForm && (
        <Modal title={editing ? 'Edit Change' : 'Log Change'} onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <SelectField label="Type" value={form.change_type} onChange={v => setForm(f => ({ ...f, change_type: v }))} options={[{value:'process',label:'Process'},{value:'product',label:'Product'},{value:'system',label:'QMS System'},{value:'supplier',label:'Supplier'},{value:'regulatory',label:'Regulatory'},{value:'technology',label:'Technology'}]} />
            <TextAreaField label="Description" value={form.description} onChange={v => setForm(f => ({ ...f, description: v }))} required rows={3} />
            <TextAreaField label="Reason" value={form.reason} onChange={v => setForm(f => ({ ...f, reason: v }))} rows={2} />
            <TextAreaField label="Impact Assessment" value={form.impact_assessment} onChange={v => setForm(f => ({ ...f, impact_assessment: v }))} rows={2} />
            <InputField label="Planned Date" type="date" value={form.planned_date} onChange={v => setForm(f => ({ ...f, planned_date: v }))} />
            <SelectField label="Status" value={form.status} onChange={v => setForm(f => ({ ...f, status: v }))} options={[{value:'proposed',label:'Proposed'},{value:'approved',label:'Approved'},{value:'implemented',label:'Implemented'},{value:'rejected',label:'Rejected'}]} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §7.2 Competence Register Tab ────────────────────────────────────────────

function CompetenceTab() {
  const { user } = useAuthStore()
  const canEdit = ['admin', 'manager'].includes((user?.role || '').toLowerCase())
  const [items, setItems] = useState<Competence[]>([])
  const [staff, setStaff] = useState<{ id: number; full_name: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<Competence | null>(null)
  const [form, setForm] = useState({ user_id: '', competence_type: 'training', title: '', description: '', evidence_ref: '', valid_from: '', valid_to: '' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listCompetence(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load(); usersApi.staffList().then(r => setStaff(r.data)).catch(() => {}) }, [load])

  const openForm = (item?: Competence) => {
    if (item) { setEditing(item); setForm({ user_id: item.user_id.toString(), competence_type: item.competence_type, title: item.title, description: item.description || '', evidence_ref: item.evidence_ref || '', valid_from: item.valid_from, valid_to: item.valid_to || '' }) }
    else { setEditing(null); setForm({ user_id: '', competence_type: 'training', title: '', description: '', evidence_ref: '', valid_from: '', valid_to: '' }) }
    setShowForm(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const payload = { ...form, user_id: Number(form.user_id) }
    try {
      if (editing) await iso9001Api.updateCompetence(editing.id, payload)
      else await iso9001Api.createCompetence(payload)
      toast.success('Saved'); setShowForm(false); load()
    } catch { toast.error('Save failed') }
  }

  const STATUS_CLS: Record<string, string> = { current: 'bg-green-100 text-green-700', expiring_soon: 'bg-yellow-100 text-yellow-700', expired: 'bg-red-100 text-red-700' }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><GraduationCap size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Competence Register (§7.2)</h2></div>
        {canEdit && <button onClick={() => openForm()} className="btn-primary flex items-center gap-2"><Plus size={15} />Add Record</button>}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No competence records yet.</div> : (
        <DualScrollX className="bg-white rounded-xl border border-gray-200">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>{['Staff','Type','Title','Evidence','Valid From','Valid To','Status',''].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map(item => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 text-gray-800 font-medium">{item.staff_name || `#${item.user_id}`}</td>
                  <td className="px-4 py-3"><Badge label={item.competence_type} cls="bg-blue-100 text-blue-700" /></td>
                  <td className="px-4 py-3 text-gray-800">{item.title}</td>
                  <td className="px-4 py-3 text-xs text-gray-500">{item.evidence_ref || '—'}</td>
                  <td className="px-4 py-3 text-xs text-gray-500">{formatDate(item.valid_from)}</td>
                  <td className="px-4 py-3 text-xs text-gray-500">{formatDate(item.valid_to) || '—'}</td>
                  <td className="px-4 py-3"><Badge label={item.status} cls={STATUS_CLS[item.status] || 'bg-gray-100 text-gray-600'} /></td>
                  {canEdit && <td className="px-4 py-3"><button className="text-xs text-gray-400 hover:text-gray-700" onClick={() => openForm(item)}>Edit</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </DualScrollX>
      )}
      {showForm && (
        <Modal title={editing ? 'Edit Competence Record' : 'Add Competence Record'} onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <div className="mb-4"><label className="block text-sm font-medium text-gray-700 mb-1">Staff Member <span className="text-red-500">*</span></label><select className="input w-full" value={form.user_id} onChange={e => setForm(f => ({ ...f, user_id: e.target.value }))} required><option value="">— Select —</option>{staff.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></div>
            <SelectField label="Type" value={form.competence_type} onChange={v => setForm(f => ({ ...f, competence_type: v }))} options={[{value:'training',label:'Training'},{value:'certification',label:'Certification'},{value:'education',label:'Education'},{value:'experience',label:'Experience'},{value:'skill',label:'Skill'}]} />
            <InputField label="Title / Course Name" value={form.title} onChange={v => setForm(f => ({ ...f, title: v }))} required />
            <TextAreaField label="Description" value={form.description} onChange={v => setForm(f => ({ ...f, description: v }))} rows={2} />
            <InputField label="Evidence Reference (e.g. cert no.)" value={form.evidence_ref} onChange={v => setForm(f => ({ ...f, evidence_ref: v }))} />
            <InputField label="Valid From" type="date" value={form.valid_from} onChange={v => setForm(f => ({ ...f, valid_from: v }))} required />
            <InputField label="Valid To" type="date" value={form.valid_to} onChange={v => setForm(f => ({ ...f, valid_to: v }))} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §7.5 Document Control Tab ────────────────────────────────────────────────

function DocumentsTab() {
  const { user } = useAuthStore()
  const canEdit = ['admin', 'manager'].includes((user?.role || '').toLowerCase())
  const [items, setItems] = useState<ISODocument[]>([])
  const [staff, setStaff] = useState<{ id: number; full_name: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<ISODocument | null>(null)
  const [form, setForm] = useState({ doc_no: '', title: '', doc_type: 'procedure', revision: 'A', status: 'draft', owner_id: '', review_due: '', storage_location: '' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listDocuments(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load(); usersApi.staffList().then(r => setStaff(r.data)).catch(() => {}) }, [load])

  const openForm = (item?: ISODocument) => {
    if (item) { setEditing(item); setForm({ doc_no: item.doc_no, title: item.title, doc_type: item.doc_type, revision: item.revision, status: item.status, owner_id: item.owner_id?.toString() || '', review_due: item.review_due || '', storage_location: item.storage_location || '' }) }
    else { setEditing(null); setForm({ doc_no: '', title: '', doc_type: 'procedure', revision: 'A', status: 'draft', owner_id: '', review_due: '', storage_location: '' }) }
    setShowForm(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const payload = { ...form, owner_id: form.owner_id ? Number(form.owner_id) : null }
    try {
      if (editing) await iso9001Api.updateDocument(editing.id, payload)
      else await iso9001Api.createDocument(payload)
      toast.success('Saved'); setShowForm(false); load()
    } catch { toast.error('Save failed') }
  }

  const STATUS_CLS: Record<string, string> = { draft: 'bg-yellow-100 text-yellow-700', approved: 'bg-green-100 text-green-700', obsolete: 'bg-gray-100 text-gray-500' }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><FolderOpen size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Document Control (§7.5)</h2></div>
        {canEdit && <button onClick={() => openForm()} className="btn-primary flex items-center gap-2"><Plus size={15} />Add Document</button>}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No documents registered yet.</div> : (
        <DualScrollX className="bg-white rounded-xl border border-gray-200">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>{['Doc No','Title','Type','Rev','Status','Owner','Review Due',''].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map(item => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-mono text-xs text-gray-700">{item.doc_no}</td>
                  <td className="px-4 py-3 text-gray-800 font-medium">{item.title}</td>
                  <td className="px-4 py-3"><Badge label={item.doc_type} cls="bg-purple-100 text-purple-700" /></td>
                  <td className="px-4 py-3 text-xs text-gray-600">{item.revision}</td>
                  <td className="px-4 py-3"><Badge label={item.status} cls={STATUS_CLS[item.status] || 'bg-gray-100 text-gray-600'} /></td>
                  <td className="px-4 py-3 text-xs text-gray-600">{item.owner_name || '—'}</td>
                  <td className="px-4 py-3 text-xs text-gray-500">{item.review_due || '—'}</td>
                  {canEdit && <td className="px-4 py-3"><button className="text-xs text-gray-400 hover:text-gray-700" onClick={() => openForm(item)}>Edit</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </DualScrollX>
      )}
      {showForm && (
        <Modal title={editing ? 'Edit Document' : 'Register Document'} onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <InputField label="Document No." value={form.doc_no} onChange={v => setForm(f => ({ ...f, doc_no: v }))} required />
            <InputField label="Title" value={form.title} onChange={v => setForm(f => ({ ...f, title: v }))} required />
            <SelectField label="Type" value={form.doc_type} onChange={v => setForm(f => ({ ...f, doc_type: v }))} options={[{value:'procedure',label:'Procedure'},{value:'work_instruction',label:'Work Instruction'},{value:'form',label:'Form/Template'},{value:'policy',label:'Policy'},{value:'manual',label:'Manual'},{value:'record',label:'Record'}]} />
            <InputField label="Revision" value={form.revision} onChange={v => setForm(f => ({ ...f, revision: v }))} required />
            <SelectField label="Status" value={form.status} onChange={v => setForm(f => ({ ...f, status: v }))} options={[{value:'draft',label:'Draft'},{value:'approved',label:'Approved'},{value:'obsolete',label:'Obsolete'}]} />
            <div className="mb-4"><label className="block text-sm font-medium text-gray-700 mb-1">Document Owner</label><select className="input w-full" value={form.owner_id} onChange={e => setForm(f => ({ ...f, owner_id: e.target.value }))}><option value="">— Select —</option>{staff.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></div>
            <InputField label="Review Due Date" type="date" value={form.review_due} onChange={v => setForm(f => ({ ...f, review_due: v }))} />
            <InputField label="Storage Location" value={form.storage_location} onChange={v => setForm(f => ({ ...f, storage_location: v }))} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §8.2 Customer Reviews Tab ───────────────────────────────────────────────

function CustomerReviewsTab() {
  const { user } = useAuthStore()
  const canEdit = ['admin', 'manager'].includes((user?.role || '').toLowerCase())
  const [items, setItems] = useState<CustomerReview[]>([])
  const [staff, setStaff] = useState<{ id: number; full_name: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<CustomerReview | null>(null)
  const [form, setForm] = useState({ customer_name: '', requirements_summary: '', review_date: '', reviewer_id: '', outcome: 'accepted', conditions: '' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listCustomerReviews(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load(); usersApi.staffList().then(r => setStaff(r.data)).catch(() => {}) }, [load])

  const openForm = (item?: CustomerReview) => {
    if (item) { setEditing(item); setForm({ customer_name: item.customer_name, requirements_summary: item.requirements_summary, review_date: item.review_date, reviewer_id: item.reviewer_id?.toString() || '', outcome: item.outcome, conditions: item.conditions || '' }) }
    else { setEditing(null); setForm({ customer_name: '', requirements_summary: '', review_date: '', reviewer_id: '', outcome: 'accepted', conditions: '' }) }
    setShowForm(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.requirements_summary.trim()) { toast.error('Requirements summary is required'); return }
    const payload = { ...form, reviewer_id: form.reviewer_id ? Number(form.reviewer_id) : null }
    try {
      if (editing) await iso9001Api.updateCustomerReview(editing.id, payload)
      else await iso9001Api.createCustomerReview(payload)
      toast.success('Saved'); setShowForm(false); load()
    } catch { toast.error('Save failed') }
  }

  const OUTCOME_CLS: Record<string, string> = { accepted: 'bg-green-100 text-green-700', conditional: 'bg-yellow-100 text-yellow-700', rejected: 'bg-red-100 text-red-700' }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><ClipboardCheck size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Customer Requirements Review (§8.2)</h2></div>
        {canEdit && <button onClick={() => openForm()} className="btn-primary flex items-center gap-2"><Plus size={15} />Add Review</button>}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No customer reviews recorded yet.</div> : (
        <DualScrollX className="bg-white rounded-xl border border-gray-200">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>{['Ref','Customer','Requirements','Date','Reviewer','Outcome',''].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map(item => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-mono text-xs text-gray-500">{item.review_no}</td>
                  <td className="px-4 py-3 font-medium text-gray-900">{item.customer_name}</td>
                  <td className="px-4 py-3 text-xs text-gray-600 max-w-xs"><div className="truncate" title={stripHtmlPreview(item.requirements_summary)}>{stripHtmlPreview(item.requirements_summary)}</div></td>
                  <td className="px-4 py-3 text-xs text-gray-500">{item.review_date}</td>
                  <td className="px-4 py-3 text-xs text-gray-600">{item.reviewer_name || '—'}</td>
                  <td className="px-4 py-3"><Badge label={item.outcome} cls={OUTCOME_CLS[item.outcome] || 'bg-gray-100 text-gray-600'} /></td>
                  {canEdit && <td className="px-4 py-3"><button className="text-xs text-gray-400 hover:text-gray-700" onClick={() => openForm(item)}>Edit</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </DualScrollX>
      )}
      {showForm && (
        <Modal title={editing ? 'Edit Customer Review' : 'Add Customer Review'} onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <InputField label="Customer Name" value={form.customer_name} onChange={v => setForm(f => ({ ...f, customer_name: v }))} required />
            <TextAreaField label="Requirements Summary" value={form.requirements_summary} onChange={v => setForm(f => ({ ...f, requirements_summary: v }))} required rows={3} />
            <InputField label="Review Date" type="date" value={form.review_date} onChange={v => setForm(f => ({ ...f, review_date: v }))} required />
            <div className="mb-4"><label className="block text-sm font-medium text-gray-700 mb-1">Reviewer</label><select className="input w-full" value={form.reviewer_id} onChange={e => setForm(f => ({ ...f, reviewer_id: e.target.value }))}><option value="">— Select —</option>{staff.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></div>
            <SelectField label="Outcome" value={form.outcome} onChange={v => setForm(f => ({ ...f, outcome: v }))} options={[{value:'accepted',label:'Accepted'},{value:'conditional',label:'Conditional'},{value:'rejected',label:'Rejected'}]} />
            <TextAreaField label="Conditions / Notes" value={form.conditions} onChange={v => setForm(f => ({ ...f, conditions: v }))} rows={2} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §8.4 Supplier Evaluation Tab ────────────────────────────────────────────

function SuppliersTab() {
  const { user } = useAuthStore()
  const canEdit = ['admin', 'manager'].includes((user?.role || '').toLowerCase())
  const [items, setItems] = useState<Supplier[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<Supplier | null>(null)
  const [form, setForm] = useState({ supplier_name: '', category: '', criticality: 'minor', evaluation_method: '', last_eval_date: '', next_eval_date: '', overall_rating: 'approved', notes: '' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listSuppliers(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const openForm = (item?: Supplier) => {
    if (item) { setEditing(item); setForm({ supplier_name: item.supplier_name, category: item.category, criticality: item.criticality, evaluation_method: item.evaluation_method || '', last_eval_date: item.last_eval_date || '', next_eval_date: item.next_eval_date || '', overall_rating: item.overall_rating, notes: item.notes || '' }) }
    else { setEditing(null); setForm({ supplier_name: '', category: '', criticality: 'minor', evaluation_method: '', last_eval_date: '', next_eval_date: '', overall_rating: 'approved', notes: '' }) }
    setShowForm(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      if (editing) await iso9001Api.updateSupplier(editing.id, form)
      else await iso9001Api.createSupplier(form)
      toast.success('Saved'); setShowForm(false); load()
    } catch { toast.error('Save failed') }
  }

  const RATING_CLS: Record<string, string> = { approved: 'bg-green-100 text-green-700', conditional: 'bg-yellow-100 text-yellow-700', unapproved: 'bg-red-100 text-red-700', new: 'bg-blue-100 text-blue-700' }
  const CRIT_CLS: Record<string, string> = { critical: 'bg-red-100 text-red-700', major: 'bg-orange-100 text-orange-700', minor: 'bg-gray-100 text-gray-600' }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><Package size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Supplier Evaluation (§8.4)</h2></div>
        {canEdit && <button onClick={() => openForm()} className="btn-primary flex items-center gap-2"><Plus size={15} />Add Supplier</button>}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No suppliers registered yet.</div> : (
        <DualScrollX className="bg-white rounded-xl border border-gray-200">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>{['Supplier','Category','Criticality','Method','Last Eval','Next Eval','Rating',''].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map(item => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-medium text-gray-900">{item.supplier_name}</td>
                  <td className="px-4 py-3 text-xs text-gray-600">{item.category}</td>
                  <td className="px-4 py-3"><Badge label={item.criticality} cls={CRIT_CLS[item.criticality] || 'bg-gray-100 text-gray-600'} /></td>
                  <td className="px-4 py-3 text-xs text-gray-600">{item.evaluation_method || '—'}</td>
                  <td className="px-4 py-3 text-xs text-gray-500">{item.last_eval_date || '—'}</td>
                  <td className="px-4 py-3 text-xs text-gray-500">{item.next_eval_date || '—'}</td>
                  <td className="px-4 py-3"><Badge label={item.overall_rating} cls={RATING_CLS[item.overall_rating] || 'bg-gray-100 text-gray-600'} /></td>
                  {canEdit && <td className="px-4 py-3"><button className="text-xs text-gray-400 hover:text-gray-700" onClick={() => openForm(item)}>Edit</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </DualScrollX>
      )}
      {showForm && (
        <Modal title={editing ? 'Edit Supplier' : 'Add Supplier'} onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <InputField label="Supplier Name" value={form.supplier_name} onChange={v => setForm(f => ({ ...f, supplier_name: v }))} required />
            <InputField label="Category / Products-Services" value={form.category} onChange={v => setForm(f => ({ ...f, category: v }))} required />
            <SelectField label="Criticality" value={form.criticality} onChange={v => setForm(f => ({ ...f, criticality: v }))} options={[{value:'critical',label:'Critical'},{value:'major',label:'Major'},{value:'minor',label:'Minor'}]} />
            <InputField label="Evaluation Method" value={form.evaluation_method} onChange={v => setForm(f => ({ ...f, evaluation_method: v }))} />
            <InputField label="Last Evaluation Date" type="date" value={form.last_eval_date} onChange={v => setForm(f => ({ ...f, last_eval_date: v }))} />
            <InputField label="Next Evaluation Date" type="date" value={form.next_eval_date} onChange={v => setForm(f => ({ ...f, next_eval_date: v }))} />
            <SelectField label="Overall Rating" value={form.overall_rating} onChange={v => setForm(f => ({ ...f, overall_rating: v }))} options={[{value:'approved',label:'Approved'},{value:'conditional',label:'Conditional'},{value:'unapproved',label:'Unapproved'},{value:'new',label:'New / Pending Eval'}]} />
            <TextAreaField label="Notes" value={form.notes} onChange={v => setForm(f => ({ ...f, notes: v }))} rows={2} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §8.7 Nonconforming Output Register Tab ──────────────────────────────────

function NCOTab() {
  const { user } = useAuthStore()
  const canEdit = ['admin', 'manager'].includes((user?.role || '').toLowerCase())
  const [items, setItems] = useState<NCO[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<NCO | null>(null)
  const [form, setForm] = useState({ product_service: '', description: '', disposition: 'rework', disposition_details: '', status: 'open' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listNCO(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const openForm = (item?: NCO) => {
    if (item) { setEditing(item); setForm({ product_service: item.product_service, description: item.description, disposition: item.disposition, disposition_details: item.disposition_details || '', status: item.status }) }
    else { setEditing(null); setForm({ product_service: '', description: '', disposition: 'rework', disposition_details: '', status: 'open' }) }
    setShowForm(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.description.trim()) { toast.error('Description is required'); return }
    try {
      if (editing) await iso9001Api.updateNCO(editing.id, form)
      else await iso9001Api.createNCO(form)
      toast.success('Saved'); setShowForm(false); load()
    } catch { toast.error('Save failed') }
  }

  const STATUS_CLS: Record<string, string> = { open: 'bg-red-100 text-red-700', in_review: 'bg-yellow-100 text-yellow-700', closed: 'bg-green-100 text-green-700' }
  const DISP_LABELS: Record<string, string> = { rework: 'Rework', scrap: 'Scrap', concession: 'Concession', use_as_is: 'Use As-Is', return: 'Return to Supplier' }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><AlertTriangle size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Nonconforming Output Register (§8.7)</h2></div>
        <button onClick={() => openForm()} className="btn-primary flex items-center gap-2"><Plus size={15} />Report NCO</button>
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No nonconforming outputs recorded.</div> : (
        <DualScrollX className="bg-white rounded-xl border border-gray-200">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>{['Ref','Product/Service','Description','Disposition','Detected By','Status',''].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map(item => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-mono text-xs text-gray-500">{item.nco_no}</td>
                  <td className="px-4 py-3 text-gray-800 font-medium">{item.product_service}</td>
                  <td className="px-4 py-3 text-xs text-gray-600 max-w-xs"><div className="truncate" title={stripHtmlPreview(item.description)}>{stripHtmlPreview(item.description)}</div></td>
                  <td className="px-4 py-3 text-xs text-gray-600">{DISP_LABELS[item.disposition] || item.disposition}</td>
                  <td className="px-4 py-3 text-xs text-gray-600">{item.detected_by_name || '—'}</td>
                  <td className="px-4 py-3"><Badge label={item.status} cls={STATUS_CLS[item.status] || 'bg-gray-100 text-gray-600'} /></td>
                  {canEdit && <td className="px-4 py-3"><button className="text-xs text-gray-400 hover:text-gray-700" onClick={() => openForm(item)}>Edit</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </DualScrollX>
      )}
      {showForm && (
        <Modal title={editing ? 'Update NCO' : 'Report Nonconforming Output'} onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <InputField label="Product / Service" value={form.product_service} onChange={v => setForm(f => ({ ...f, product_service: v }))} required />
            <TextAreaField label="Description of Nonconformity" value={form.description} onChange={v => setForm(f => ({ ...f, description: v }))} required rows={3} />
            <SelectField label="Disposition" value={form.disposition} onChange={v => setForm(f => ({ ...f, disposition: v }))} options={[{value:'rework',label:'Rework'},{value:'scrap',label:'Scrap'},{value:'concession',label:'Concession'},{value:'use_as_is',label:'Use As-Is'},{value:'return',label:'Return to Supplier'}]} />
            <TextAreaField label="Disposition Details" value={form.disposition_details} onChange={v => setForm(f => ({ ...f, disposition_details: v }))} rows={2} />
            {editing && canEdit && <SelectField label="Status" value={form.status} onChange={v => setForm(f => ({ ...f, status: v }))} options={[{value:'open',label:'Open'},{value:'in_review',label:'In Review'},{value:'closed',label:'Closed'}]} />}
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §9.1.2 Customer Satisfaction Tab ────────────────────────────────────────

function CSATTab() {
  const { user } = useAuthStore()
  const canEdit = ['admin', 'manager'].includes((user?.role || '').toLowerCase())
  const [items, setItems] = useState<CSAT[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<CSAT | null>(null)
  const [form, setForm] = useState({ period: '', customer_name: '', method: 'survey', score: '', comments: '', action_required: '' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listCSAT(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const openForm = (item?: CSAT) => {
    if (item) { setEditing(item); setForm({ period: item.period, customer_name: item.customer_name || '', method: item.method, score: item.score?.toString() || '', comments: item.comments || '', action_required: item.action_required || '' }) }
    else { setEditing(null); setForm({ period: '', customer_name: '', method: 'survey', score: '', comments: '', action_required: '' }) }
    setShowForm(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const payload = { ...form, score: form.score ? parseFloat(form.score) : null, customer_name: form.customer_name || null }
    try {
      if (editing) await iso9001Api.updateCSAT(editing.id, payload)
      else await iso9001Api.createCSAT(payload)
      toast.success('Saved'); setShowForm(false); load()
    } catch { toast.error('Save failed') }
  }

  const scoreColor = (score: number | null) => {
    if (!score) return ''
    if (score >= 4) return 'text-green-600 font-bold'
    if (score >= 3) return 'text-yellow-600 font-semibold'
    return 'text-red-600 font-bold'
  }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><ThumbsUp size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Customer Satisfaction (§9.1.2)</h2></div>
        {canEdit && <button onClick={() => openForm()} className="btn-primary flex items-center gap-2"><Plus size={15} />Record CSAT</button>}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No customer satisfaction data recorded yet.</div> : (
        <DualScrollX className="bg-white rounded-xl border border-gray-200">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>{['Period','Customer','Method','Score','Comments','Action Required',''].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map(item => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 text-gray-700 font-medium">{item.period}</td>
                  <td className="px-4 py-3 text-xs text-gray-600">{item.customer_name || '—'}</td>
                  <td className="px-4 py-3"><Badge label={item.method} cls="bg-blue-100 text-blue-700" /></td>
                  <td className={`px-4 py-3 ${scoreColor(item.score)}`}>{item.score ?? '—'}</td>
                  <td className="px-4 py-3 text-xs text-gray-600 max-w-xs"><div className="truncate">{stripHtmlPreview(item.comments) || '—'}</div></td>
                  <td className="px-4 py-3 text-xs text-gray-600 max-w-xs"><div className="truncate">{stripHtmlPreview(item.action_required) || '—'}</div></td>
                  {canEdit && <td className="px-4 py-3"><button className="text-xs text-gray-400 hover:text-gray-700" onClick={() => openForm(item)}>Edit</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </DualScrollX>
      )}
      {showForm && (
        <Modal title={editing ? 'Edit CSAT Record' : 'Record Customer Satisfaction'} onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <InputField label="Period (e.g. Q1 2025)" value={form.period} onChange={v => setForm(f => ({ ...f, period: v }))} required />
            <InputField label="Customer Name (optional)" value={form.customer_name} onChange={v => setForm(f => ({ ...f, customer_name: v }))} />
            <SelectField label="Method" value={form.method} onChange={v => setForm(f => ({ ...f, method: v }))} options={[{value:'survey',label:'Survey'},{value:'interview',label:'Interview'},{value:'complaint_analysis',label:'Complaint Analysis'},{value:'feedback_form',label:'Feedback Form'},{value:'repeat_business',label:'Repeat Business Rate'}]} />
            <InputField label="Score (0–5 scale, optional)" type="number" value={form.score} onChange={v => setForm(f => ({ ...f, score: v }))} />
            <TextAreaField label="Comments" value={form.comments} onChange={v => setForm(f => ({ ...f, comments: v }))} rows={2} />
            <TextAreaField label="Action Required" value={form.action_required} onChange={v => setForm(f => ({ ...f, action_required: v }))} rows={2} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §9.3 Management Review Tab ───────────────────────────────────────────────

function MgmtReviewTab() {
  const { user } = useAuthStore()
  const canEdit = ['admin', 'manager'].includes((user?.role || '').toLowerCase())
  const [items, setItems] = useState<MgmtReview[]>([])
  const [staff, setStaff] = useState<{ id: number; full_name: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [editing, setEditing] = useState<MgmtReview | null>(null)
  const [form, setForm] = useState({ review_date: '', attendees: '', agenda_items: '', inputs_summary: '', outputs_summary: '', status: 'planned' })
  const [actionForm, setActionForm] = useState({ reviewId: 0, description: '', owner_id: '', due_date: '' })
  const [showActionForm, setShowActionForm] = useState(false)

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listMgmtReviews(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load(); usersApi.staffList().then(r => setStaff(r.data)).catch(() => {}) }, [load])

  const openForm = (item?: MgmtReview) => {
    if (item) { setEditing(item); setForm({ review_date: item.review_date, attendees: item.attendees.join('\n'), agenda_items: item.agenda_items.join('\n'), inputs_summary: item.inputs_summary || '', outputs_summary: item.outputs_summary || '', status: item.status }) }
    else { setEditing(null); setForm({ review_date: '', attendees: '', agenda_items: '', inputs_summary: '', outputs_summary: '', status: 'planned' }) }
    setShowForm(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const payload = { ...form, attendees: form.attendees.split('\n').map(s => s.trim()).filter(Boolean), agenda_items: form.agenda_items.split('\n').map(s => s.trim()).filter(Boolean) }
    try {
      if (editing) await iso9001Api.updateMgmtReview(editing.id, payload)
      else await iso9001Api.createMgmtReview(payload)
      toast.success('Saved'); setShowForm(false); load()
    } catch { toast.error('Save failed') }
  }

  const addAction = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!actionForm.description.trim()) { toast.error('Action description is required'); return }
    const payload = { action_description: actionForm.description, owner_id: actionForm.owner_id ? Number(actionForm.owner_id) : null, due_date: actionForm.due_date || null }
    try { await iso9001Api.addReviewAction(actionForm.reviewId, payload); toast.success('Action added'); setShowActionForm(false); load() }
    catch { toast.error('Failed') }
  }

  const closeAction = async (reviewId: number, actionId: number) => {
    try { await iso9001Api.updateReviewAction(reviewId, actionId, { status: 'closed', completed_date: new Date().toISOString().slice(0,10) }); load() }
    catch { toast.error('Failed') }
  }

  const STATUS_CLS: Record<string, string> = { planned: 'bg-blue-100 text-blue-700', in_progress: 'bg-yellow-100 text-yellow-700', completed: 'bg-green-100 text-green-700' }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><TrendingUp size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Management Review (§9.3)</h2></div>
        {canEdit && <button onClick={() => openForm()} className="btn-primary flex items-center gap-2"><Plus size={15} />Schedule Review</button>}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No management reviews recorded yet.</div> : (
        <div className="space-y-4">
          {items.map(item => (
            <div key={item.id} className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <button className="w-full flex items-center justify-between px-5 py-4 text-left hover:bg-gray-50" onClick={() => setExpanded(expanded === item.id ? null : item.id)}>
                <div className="flex items-center gap-4">
                  <span className="font-mono text-xs text-gray-500">{item.review_no}</span>
                  <span className="font-semibold text-gray-900">{item.review_date}</span>
                  <Badge label={item.status} cls={STATUS_CLS[item.status] || 'bg-gray-100 text-gray-600'} />
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-gray-400">{item.actions?.length || 0} actions</span>
                  {expanded === item.id ? <ChevronUp size={16} className="text-gray-400" /> : <ChevronDown size={16} className="text-gray-400" />}
                </div>
              </button>
              {expanded === item.id && (
                <div className="border-t border-gray-100 px-5 py-4 space-y-4">
                  {item.attendees.length > 0 && <div><div className="text-xs font-semibold text-gray-500 uppercase mb-1">Attendees</div><div className="text-sm text-gray-700">{item.attendees.join(', ')}</div></div>}
                  {item.agenda_items.length > 0 && <div><div className="text-xs font-semibold text-gray-500 uppercase mb-1">Agenda</div><ul className="text-sm text-gray-700 list-disc list-inside space-y-0.5">{item.agenda_items.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
                  {item.inputs_summary && <div><div className="text-xs font-semibold text-gray-500 uppercase mb-1">Inputs</div><RichDisplay content={item.inputs_summary} className="text-sm" /></div>}
                  {item.outputs_summary && <div><div className="text-xs font-semibold text-gray-500 uppercase mb-1">Outputs / Decisions</div><RichDisplay content={item.outputs_summary} className="text-sm" /></div>}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <div className="text-xs font-semibold text-gray-500 uppercase">Action Items</div>
                      {canEdit && <button className="text-xs text-blue-600 hover:underline" onClick={() => { setActionForm({ reviewId: item.id, description: '', owner_id: '', due_date: '' }); setShowActionForm(true) }}>+ Add Action</button>}
                    </div>
                    {(item.actions || []).length === 0 ? <div className="text-xs text-gray-400">No actions yet.</div> : (
                      <div className="space-y-2">
                        {item.actions.map(a => (
                          <div key={a.id} className={`flex items-start justify-between text-sm rounded-lg px-3 py-2 ${a.status === 'closed' ? 'bg-green-50' : 'bg-gray-50'}`}>
                            <div>
                              <div className={a.status === 'closed' ? 'text-gray-400 line-through' : 'text-gray-800'}><RichDisplay content={a.action_description} /></div>
                              <div className="text-xs text-gray-400">{a.owner_name || 'Unassigned'}{a.due_date && ` — Due: ${a.due_date}`}</div>
                            </div>
                            {canEdit && a.status !== 'closed' && <button className="text-xs text-green-600 hover:underline ml-4 flex-shrink-0" onClick={() => closeAction(item.id, a.id)}>Close</button>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  {canEdit && <div className="flex gap-2 pt-2"><button className="text-xs text-gray-500 hover:text-gray-800" onClick={() => openForm(item)}>Edit Review</button></div>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {showForm && (
        <Modal title={editing ? 'Edit Management Review' : 'Schedule Management Review'} onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <InputField label="Review Date" type="date" value={form.review_date} onChange={v => setForm(f => ({ ...f, review_date: v }))} required />
            <PlainTextAreaField label="Attendees (one per line)" value={form.attendees} onChange={v => setForm(f => ({ ...f, attendees: v }))} rows={3} />
            <PlainTextAreaField label="Agenda Items (one per line)" value={form.agenda_items} onChange={v => setForm(f => ({ ...f, agenda_items: v }))} rows={3} />
            <TextAreaField label="Inputs Summary" value={form.inputs_summary} onChange={v => setForm(f => ({ ...f, inputs_summary: v }))} rows={3} />
            <TextAreaField label="Outputs / Decisions" value={form.outputs_summary} onChange={v => setForm(f => ({ ...f, outputs_summary: v }))} rows={3} />
            <SelectField label="Status" value={form.status} onChange={v => setForm(f => ({ ...f, status: v }))} options={[{value:'planned',label:'Planned'},{value:'in_progress',label:'In Progress'},{value:'completed',label:'Completed'}]} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
      {showActionForm && (
        <Modal title="Add Action Item" onClose={() => setShowActionForm(false)}>
          <form onSubmit={addAction} className="space-y-1">
            <TextAreaField label="Action Description" value={actionForm.description} onChange={v => setActionForm(f => ({ ...f, description: v }))} required rows={3} />
            <div className="mb-4"><label className="block text-sm font-medium text-gray-700 mb-1">Owner</label><select className="input w-full" value={actionForm.owner_id} onChange={e => setActionForm(f => ({ ...f, owner_id: e.target.value }))}><option value="">— Select —</option>{staff.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></div>
            <InputField label="Due Date" type="date" value={actionForm.due_date} onChange={v => setActionForm(f => ({ ...f, due_date: v }))} />
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowActionForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Add</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── §10.3 Continual Improvement Tab ─────────────────────────────────────────

function ImprovementsTab() {
  const { user } = useAuthStore()
  const canEdit = ['admin', 'manager'].includes((user?.role || '').toLowerCase())
  const [items, setItems] = useState<Improvement[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<Improvement | null>(null)
  const [staff, setStaff] = useState<{ id: number; full_name: string }[]>([])
  const [form, setForm] = useState({ source: '', description: '', expected_benefit: '', priority: 'medium', owner_id: '', target_date: '', status: 'proposed', outcome: '' })

  const load = useCallback(async () => {
    try { const r = await iso9001Api.listImprovements(); setItems(r.data) }
    catch { /* ignore */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load(); usersApi.staffList().then(r => setStaff(r.data)).catch(() => {}) }, [load])

  const openForm = (item?: Improvement) => {
    if (item) { setEditing(item); setForm({ source: item.source, description: item.description, expected_benefit: item.expected_benefit || '', priority: item.priority, owner_id: item.owner_id?.toString() || '', target_date: item.target_date || '', status: item.status, outcome: item.outcome || '' }) }
    else { setEditing(null); setForm({ source: '', description: '', expected_benefit: '', priority: 'medium', owner_id: '', target_date: '', status: 'proposed', outcome: '' }) }
    setShowForm(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.description.trim()) { toast.error('Description is required'); return }
    const payload = { ...form, owner_id: form.owner_id ? Number(form.owner_id) : null }
    try {
      if (editing) await iso9001Api.updateImprovement(editing.id, payload)
      else await iso9001Api.createImprovement(payload)
      toast.success('Saved'); setShowForm(false); load()
    } catch { toast.error('Save failed') }
  }

  const STATUS_CLS: Record<string, string> = { proposed: 'bg-blue-100 text-blue-700', approved: 'bg-purple-100 text-purple-700', in_progress: 'bg-yellow-100 text-yellow-700', completed: 'bg-green-100 text-green-700', cancelled: 'bg-gray-100 text-gray-500' }
  const PRIORITY_CLS: Record<string, string> = { high: 'bg-red-100 text-red-700', medium: 'bg-yellow-100 text-yellow-700', low: 'bg-green-100 text-green-700' }

  if (loading) return <div className="py-16 text-center text-gray-400">Loading…</div>
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2"><RefreshCw size={18} className="text-orange-500" /><h2 className="font-semibold text-gray-800">Continual Improvement Register (§10.3)</h2></div>
        <button onClick={() => openForm()} className="btn-primary flex items-center gap-2"><Plus size={15} />Add Improvement</button>
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-gray-400">No improvement initiatives recorded yet.</div> : (
        <DualScrollX className="bg-white rounded-xl border border-gray-200">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>{['Ref','Source','Description','Benefit','Priority','Owner','Target','Status',''].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map(item => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-mono text-xs text-gray-500">{item.ci_no}</td>
                  <td className="px-4 py-3 text-xs text-gray-600">{item.source}</td>
                  <td className="px-4 py-3 text-gray-800 max-w-xs"><div className="truncate" title={stripHtmlPreview(item.description)}>{stripHtmlPreview(item.description)}</div></td>
                  <td className="px-4 py-3 text-xs text-gray-600 max-w-[100px]"><div className="truncate">{stripHtmlPreview(item.expected_benefit) || '—'}</div></td>
                  <td className="px-4 py-3"><Badge label={item.priority} cls={PRIORITY_CLS[item.priority] || 'bg-gray-100 text-gray-600'} /></td>
                  <td className="px-4 py-3 text-xs text-gray-600">{item.owner_name || '—'}</td>
                  <td className="px-4 py-3 text-xs text-gray-500">{item.target_date || '—'}</td>
                  <td className="px-4 py-3"><Badge label={item.status} cls={STATUS_CLS[item.status] || 'bg-gray-100 text-gray-600'} /></td>
                  {canEdit && <td className="px-4 py-3"><button className="text-xs text-gray-400 hover:text-gray-700" onClick={() => openForm(item)}>Edit</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </DualScrollX>
      )}
      {showForm && (
        <Modal title={editing ? 'Edit Improvement' : 'Log Improvement Initiative'} onClose={() => setShowForm(false)}>
          <form onSubmit={save} className="space-y-1">
            <InputField label="Source (e.g. audit, CSAT, staff suggestion)" value={form.source} onChange={v => setForm(f => ({ ...f, source: v }))} required />
            <TextAreaField label="Description" value={form.description} onChange={v => setForm(f => ({ ...f, description: v }))} required rows={3} />
            <TextAreaField label="Expected Benefit" value={form.expected_benefit} onChange={v => setForm(f => ({ ...f, expected_benefit: v }))} rows={2} />
            <SelectField label="Priority" value={form.priority} onChange={v => setForm(f => ({ ...f, priority: v }))} options={[{value:'high',label:'High'},{value:'medium',label:'Medium'},{value:'low',label:'Low'}]} />
            <div className="mb-4"><label className="block text-sm font-medium text-gray-700 mb-1">Owner</label><select className="input w-full" value={form.owner_id} onChange={e => setForm(f => ({ ...f, owner_id: e.target.value }))}><option value="">— Select —</option>{staff.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></div>
            <InputField label="Target Date" type="date" value={form.target_date} onChange={v => setForm(f => ({ ...f, target_date: v }))} />
            {editing && canEdit && <SelectField label="Status" value={form.status} onChange={v => setForm(f => ({ ...f, status: v }))} options={[{value:'proposed',label:'Proposed'},{value:'approved',label:'Approved'},{value:'in_progress',label:'In Progress'},{value:'completed',label:'Completed'},{value:'cancelled',label:'Cancelled'}]} />}
            {editing && <TextAreaField label="Outcome" value={form.outcome} onChange={v => setForm(f => ({ ...f, outcome: v }))} rows={2} />}
            <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

const ALL_TABS = [
  { key: '',                   label: 'Overview',           icon: LayoutDashboard },
  { key: 'context',            label: '§4.1 Context',       icon: Building2       },
  { key: 'interested-parties', label: '§4.2 Int. Parties',  icon: AlertCircle     },
  { key: 'scope',              label: '§4.3 QMS Scope',     icon: Layers          },
  { key: 'processes',          label: '§4.4 Processes',     icon: Network         },
  { key: 'quality-policy',     label: '§5.2 Quality Policy',icon: ScrollText      },
  { key: 'roles',              label: '§5.3 Roles',         icon: UserCog         },
  { key: 'risks',              label: '§6.1 Risks',         icon: ShieldAlert     },
  { key: 'objectives',         label: '§6.2 Objectives',    icon: Target          },
  { key: 'changes',            label: '§6.3 Changes',       icon: GitBranch       },
  { key: 'competence',         label: '§7.2 Competence',    icon: GraduationCap   },
  { key: 'documents',          label: '§7.5 Documents',     icon: FolderOpen      },
  { key: 'customer-reviews',   label: '§8.2 Cust. Reviews', icon: ClipboardCheck  },
  { key: 'suppliers',          label: '§8.4 Suppliers',     icon: Package         },
  { key: 'nco',                label: '§8.7 NCO',           icon: AlertTriangle   },
  { key: 'csat',               label: '§9.1 CSAT',          icon: ThumbsUp        },
  { key: 'audits',             label: '§9.2 Audits',        icon: ClipboardList   },
  { key: 'mgmt-review',        label: '§9.3 Mgmt Review',   icon: TrendingUp      },
  { key: 'ncr',                label: '§10.2 NCR/CAPA',     icon: CheckCircle2    },
  { key: 'improvements',       label: '§10.3 Improvement',  icon: RefreshCw       },
]

export default function ISO9001Page() {
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = searchParams.get('tab') || ''

  const [summary, setSummary] = useState<Summary | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(true)

  useEffect(() => {
    iso9001Api.summary()
      .then(r => setSummary(r.data))
      .catch(() => {})
      .finally(() => setSummaryLoading(false))
  }, [])

  const setTab = (key: string) => setSearchParams(key === '' ? {} : { tab: key })

  return (
    <div className="w-full">
      {/* Header */}
      <div className="flex items-center gap-3 mb-4">
        <Award size={24} className="text-orange-500 flex-shrink-0" />
        <div>
          <h1 className="text-2xl font-bold text-gray-900">ISO 9001</h1>
          <p className="text-sm text-gray-500">Quality Management System — ISO 9001:2015</p>
        </div>
      </div>

      {/* Tab bar — scrollable */}
      <div className="flex gap-1 bg-gray-100 rounded-xl p-1 mb-6 overflow-x-auto">
        {ALL_TABS.map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors flex-shrink-0
              ${tab === t.key ? 'bg-white text-orange-600 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}
          >
            <t.icon size={13} />
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === ''                   && <OverviewTab summary={summary} loading={summaryLoading} />}
      {tab === 'ncr'                && <NCRTab />}
      {tab === 'audits'             && <AuditsTab />}
      {tab === 'objectives'         && <ObjectivesTab />}
      {tab === 'risks'              && <RiskTab />}
      {tab === 'context'            && <ContextIssuesTab />}
      {tab === 'interested-parties' && <InterestedPartiesTab />}
      {tab === 'scope'              && <ScopeTab />}
      {tab === 'processes'          && <ProcessesTab />}
      {tab === 'quality-policy'     && <QualityPolicyTab />}
      {tab === 'roles'              && <RolesTab />}
      {tab === 'changes'            && <ChangesTab />}
      {tab === 'competence'         && <CompetenceTab />}
      {tab === 'documents'          && <DocumentsTab />}
      {tab === 'customer-reviews'   && <CustomerReviewsTab />}
      {tab === 'suppliers'          && <SuppliersTab />}
      {tab === 'nco'                && <NCOTab />}
      {tab === 'csat'               && <CSATTab />}
      {tab === 'mgmt-review'        && <MgmtReviewTab />}
      {tab === 'improvements'       && <ImprovementsTab />}
    </div>
  )
}
