import { useState, useEffect } from 'react'
import { ncrApi, usersApi } from '../../api'
import { useAuthStore } from '../../store/authStore'
import toast from 'react-hot-toast'
import { Plus, ChevronRight, ClipboardList, AlertCircle } from 'lucide-react'

type NCR = {
  id: number
  ncr_number: string
  raised_date: string
  raised_by: number
  raiser_name: string
  responsible_person_id: number | null
  responsible_person_name: string | null
  problem_description: string
  rca_description: string | null
  remedy_description: string | null
  corrective_action: string | null
  preventive_action: string | null
  verification_notes: string | null
  stage: number
  is_closed: boolean
  created_at: string
}

const STAGE_LABELS = ['Problem Statement', 'RCA', 'Remedy', 'CAPA', 'Verification']

function StageBadge({ stage, closed }: { stage: number; closed: boolean }) {
  if (closed) return <span className="px-2 py-0.5 text-xs rounded-full bg-green-100 text-green-700 font-medium">Closed</span>
  const colors = ['', 'bg-red-100 text-red-700', 'bg-yellow-100 text-yellow-700', 'bg-blue-100 text-blue-700', 'bg-purple-100 text-purple-700', 'bg-orange-100 text-orange-700']
  return <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${colors[stage] || ''}`}>Step {stage}: {STAGE_LABELS[stage - 1]}</span>
}

function StepIndicator({ stage, closed }: { stage: number; closed: boolean }) {
  return (
    <div className="flex items-center gap-1 mb-6">
      {STAGE_LABELS.map((label, i) => {
        const s = i + 1
        const done = closed || s < stage
        const active = !closed && s === stage
        return (
          <div key={s} className="flex items-center">
            <div className={`flex flex-col items-center`}>
              <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold border-2
                ${done ? 'bg-green-500 border-green-500 text-white' : active ? 'bg-orange-500 border-orange-500 text-white' : 'bg-gray-100 border-gray-300 text-gray-400'}`}>
                {done ? '✓' : s}
              </div>
              <span className={`text-[10px] mt-1 w-14 text-center leading-tight ${active ? 'text-orange-600 font-semibold' : done ? 'text-green-600' : 'text-gray-400'}`}>{label}</span>
            </div>
            {i < STAGE_LABELS.length - 1 && <div className={`h-0.5 w-6 mb-4 mx-1 ${s < stage || closed ? 'bg-green-400' : 'bg-gray-200'}`} />}
          </div>
        )
      })}
    </div>
  )
}

function ReadonlyField({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null
  return (
    <div className="mb-4">
      <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{label}</div>
      <div className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-800 whitespace-pre-wrap">{value}</div>
    </div>
  )
}

function TextArea({ label, value, onChange, required, rows = 4 }: {
  label: string; value: string; onChange: (v: string) => void; required?: boolean; rows?: number
}) {
  return (
    <div className="mb-4">
      <label className="block text-sm font-medium text-gray-700 mb-1">{label}{required && <span className="text-red-500 ml-1">*</span>}</label>
      <textarea className="input w-full" rows={rows} value={value} onChange={e => onChange(e.target.value)} required={required} />
    </div>
  )
}

export default function NCRPage() {
  const { user } = useAuthStore()
  const role = (user?.role || '').toLowerCase()
  const isAdmin = role === 'admin'
  const canEditSteps = ['admin', 'manager'].includes(role)

  const [ncrs, setNcrs] = useState<NCR[]>([])
  const [staffList, setStaffList] = useState<{ id: number; full_name: string }[]>([])
  const [selected, setSelected] = useState<NCR | null>(null)
  const [showRaise, setShowRaise] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  // Raise form
  const [probDesc, setProbDesc] = useState('')
  const [respPerson, setRespPerson] = useState<number | ''>('')

  // Step edit forms
  const [rcaText, setRcaText] = useState('')
  const [remedyText, setRemedyText] = useState('')
  const [correctiveText, setCorrectiveText] = useState('')
  const [preventiveText, setPreventiveText] = useState('')
  const [verifyText, setVerifyText] = useState('')
  const [doClose, setDoClose] = useState(false)

  const load = async () => {
    try {
      const r = await ncrApi.list()
      setNcrs(r.data)
    } catch { /* ignore */ } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    usersApi.staffList().then(r => setStaffList(r.data)).catch(() => {})
  }, [])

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

  /* ── Raise NCR ───────────────────────────────────────────────── */
  const handleRaise = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!probDesc.trim()) { toast.error('Problem description is required'); return }
    setSaving(true)
    try {
      await ncrApi.raise({ problem_description: probDesc, responsible_person_id: respPerson || null })
      toast.success('NCR raised successfully')
      setShowRaise(false)
      setProbDesc('')
      setRespPerson('')
      await load()
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || 'Failed to raise NCR')
    } finally {
      setSaving(false)
    }
  }

  /* ── Step updates ────────────────────────────────────────────── */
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
      setSelected(r.data)
      await load()
      toast.success('Saved')
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  /* ── Render detail panel ─────────────────────────────────────── */
  const renderDetail = () => {
    if (!selected) return null
    const n = selected
    const editable = !n.is_closed

    return (
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40" onClick={() => setSelected(null)}>
        <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6" onClick={e => e.stopPropagation()}>
          <div className="flex items-start justify-between mb-4">
            <div>
              <div className="font-bold text-lg text-gray-900">{n.ncr_number}</div>
              <div className="text-xs text-gray-500">Raised by {n.raiser_name} on {n.raised_date}</div>
              {n.responsible_person_name && <div className="text-xs text-gray-500">Responsible: {n.responsible_person_name}</div>}
            </div>
            <button className="text-gray-400 hover:text-gray-700 text-xl leading-none" onClick={() => setSelected(null)}>✕</button>
          </div>

          <StepIndicator stage={n.stage} closed={n.is_closed} />

          {/* Step 1: Problem Statement (always readonly) */}
          <div className="border rounded-lg p-4 mb-4">
            <div className="text-xs font-bold text-gray-400 uppercase mb-2">Step 1 — Problem Statement</div>
            <ReadonlyField label="Problem Description" value={n.problem_description} />
          </div>

          {/* Step 2: RCA */}
          <div className="border rounded-lg p-4 mb-4">
            <div className="text-xs font-bold text-gray-400 uppercase mb-2">Step 2 — Root Cause Analysis</div>
            {editable && canEditSteps ? (
              <>
                <TextArea label="RCA Description" value={rcaText} onChange={setRcaText} rows={5} />
                <button className="btn-primary text-sm" disabled={saving} onClick={() => saveStep('rca')}>Save RCA</button>
              </>
            ) : (
              <ReadonlyField label="RCA Description" value={n.rca_description} />
            )}
          </div>

          {/* Step 3: Remedy */}
          <div className="border rounded-lg p-4 mb-4">
            <div className="text-xs font-bold text-gray-400 uppercase mb-2">Step 3 — Remedy</div>
            {editable && canEditSteps ? (
              <>
                <TextArea label="Remedy Description" value={remedyText} onChange={setRemedyText} rows={5} />
                <button className="btn-primary text-sm" disabled={saving} onClick={() => saveStep('remedy')}>Save Remedy</button>
              </>
            ) : (
              <ReadonlyField label="Remedy Description" value={n.remedy_description} />
            )}
          </div>

          {/* Step 4: CAPA */}
          <div className="border rounded-lg p-4 mb-4">
            <div className="text-xs font-bold text-gray-400 uppercase mb-2">Step 4 — CAPA</div>
            {editable && canEditSteps ? (
              <>
                <TextArea label="Corrective Action" value={correctiveText} onChange={setCorrectiveText} rows={5} />
                <button className="btn-primary text-sm mb-5" disabled={saving} onClick={() => saveStep('corrective')}>
                  {saving ? 'Saving…' : 'Save Corrective Action'}
                </button>
                <TextArea label="Preventive Action" value={preventiveText} onChange={setPreventiveText} rows={5} />
                <button className="btn-primary text-sm" disabled={saving} onClick={() => saveStep('preventive')}>
                  {saving ? 'Saving…' : 'Save Preventive Action'}
                </button>
              </>
            ) : (
              <>
                <ReadonlyField label="Corrective Action" value={n.corrective_action} />
                <ReadonlyField label="Preventive Action" value={n.preventive_action} />
              </>
            )}
          </div>

          {/* Step 5: Verification & Close */}
          <div className="border rounded-lg p-4 mb-2">
            <div className="text-xs font-bold text-gray-400 uppercase mb-2">Step 5 — Verification & Closing</div>
            {editable && isAdmin ? (
              <>
                <TextArea label="Verification Notes" value={verifyText} onChange={setVerifyText} rows={5} />
                <label className="flex items-center gap-2 mb-3 cursor-pointer">
                  <input type="checkbox" checked={doClose} onChange={e => setDoClose(e.target.checked)} className="accent-orange-500" />
                  <span className="text-sm font-medium text-gray-700">Mark NCR as Closed</span>
                </label>
                <button className="btn-primary text-sm" disabled={saving} onClick={() => saveStep('verify')}>Save Verification</button>
              </>
            ) : (
              <ReadonlyField label="Verification Notes" value={n.verification_notes} />
            )}
          </div>
        </div>
      </div>
    )
  }

  /* ── Main list ───────────────────────────────────────────────── */
  return (
    <div className="w-full">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <ClipboardList size={24} className="text-orange-500" />
            NCR — Non-Conformance Reports
          </h1>
          <p className="text-sm text-gray-500 mt-1">Raise and track non-conformance issues through a 5-step workflow</p>
        </div>
        <button className="btn-primary flex items-center gap-2" onClick={() => setShowRaise(true)}>
          <Plus size={16} /> Raise NCR
        </button>
      </div>

      {/* Raise form modal */}
      {showRaise && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40" onClick={() => setShowRaise(false)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg p-6" onClick={e => e.stopPropagation()}>
            <h2 className="font-bold text-lg mb-4 text-gray-900 flex items-center gap-2"><AlertCircle size={18} className="text-orange-500" /> Raise New NCR</h2>
            <form onSubmit={handleRaise}>
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-1">Responsible Person <span className="text-gray-400 text-xs">(optional)</span></label>
                <select className="input w-full" value={respPerson} onChange={e => setRespPerson(e.target.value ? Number(e.target.value) : '')}>
                  <option value="">— Select —</option>
                  {staffList.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}
                </select>
              </div>
              <TextArea label="Problem Description" value={probDesc} onChange={setProbDesc} required rows={5} />
              <div className="flex gap-3 mt-2">
                <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Submitting…' : 'Submit NCR'}</button>
                <button type="button" className="btn-secondary" onClick={() => setShowRaise(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* NCR list */}
      {loading ? (
        <div className="text-center py-16 text-gray-400">Loading…</div>
      ) : ncrs.length === 0 ? (
        <div className="text-center py-16 text-gray-400">No NCRs raised yet.</div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">NCR No.</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Date</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Raised By</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Responsible</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Problem (summary)</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Status</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {ncrs.map(n => (
                <tr key={n.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => openNCR(n.id)}>
                  <td className="px-4 py-3 font-mono font-semibold text-orange-700">{n.ncr_number}</td>
                  <td className="px-4 py-3 text-gray-600">{n.raised_date}</td>
                  <td className="px-4 py-3 text-gray-800">{n.raiser_name}</td>
                  <td className="px-4 py-3 text-gray-600">{n.responsible_person_name || <span className="text-gray-300">—</span>}</td>
                  <td className="px-4 py-3 text-gray-700 max-w-xs truncate">{n.problem_description}</td>
                  <td className="px-4 py-3"><StageBadge stage={n.stage} closed={n.is_closed} /></td>
                  <td className="px-4 py-3 text-gray-400"><ChevronRight size={16} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && renderDetail()}
    </div>
  )
}
