import { useState, useEffect, useRef } from 'react'
import { projectionApi } from '../../api'
import toast from 'react-hot-toast'
import { DraggableModal } from '../../components/ui/DraggableModal'
import { Pencil, Trash2, Plus, X, Check, Paperclip, ExternalLink } from 'lucide-react'
import DualScrollX, { DualScrollXBar } from '../../components/DualScrollX'

// ── Types ─────────────────────────────────────────────────────────

type MonthKey = string // "YYYY-MM"

type RevenueItem = {
  id: string
  name: string
  type: 'sales_collections' | 'single'
  sales: Record<MonthKey, number>
  collections: Record<MonthKey, number>
  values: Record<MonthKey, number>
}

type ExpenseItem = {
  id: string
  name: string
  in_total: boolean
  values: Record<MonthKey, number>
}

// Projection B: every cell is a pair of numbers (A, B) whose product (C) is
// what actually rolls up into the row/column totals.
type ABValue = { a: number; b: number }

type RevenueItemB = {
  id: string
  name: string
  values: Record<MonthKey, ABValue>
}

type ExpenseItemB = {
  id: string
  name: string
  values: Record<MonthKey, ABValue>
}

type ProjData = {
  months: MonthKey[]
  revenue_items: RevenueItem[]
  expense_items: ExpenseItem[]
  revenue_items_b: RevenueItemB[]
  expense_items_b: ExpenseItemB[]
}

type ProjMeta = { id: number; name: string; created_at: string }

// ── Helpers ───────────────────────────────────────────────────────

const uid = () => Math.random().toString(36).slice(2, 10)

const fmtMonth = (mk: MonthKey) => {
  const [y, m] = mk.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
}

const fmtNum = (n: number) => {
  if (n === 0) return <span className="text-gray-300">0</span>
  return <>{Number.isInteger(n) ? n : n.toFixed(2)}</>
}

const totalRevenue = (data: ProjData, month: MonthKey) =>
  data.revenue_items.reduce((s, r) => {
    if (r.type === 'sales_collections') return s + (r.collections?.[month] ?? 0)
    return s + (r.values?.[month] ?? 0)
  }, 0)

const totalExpenses = (data: ProjData, month: MonthKey) =>
  data.expense_items.reduce((s, e) => (e.in_total ? s + (e.values?.[month] ?? 0) : s), 0)

const grossProfit = (data: ProjData, month: MonthKey) =>
  totalRevenue(data, month) - totalExpenses(data, month)

// Projection B: C = A × B for a cell; totals roll up C, never A or B alone.
const cVal = (v?: ABValue) => (v ? v.a * v.b : 0)

const totalRevenueB = (data: ProjData, month: MonthKey) =>
  !monthHasDataB(month) ? 0 : (data.revenue_items_b ?? []).reduce((s, r) => s + cVal(r.values?.[month]), 0)

const totalExpensesB = (data: ProjData, month: MonthKey) =>
  !monthHasDataB(month) ? 0 : (data.expense_items_b ?? []).reduce((s, e) => s + cVal(e.values?.[month]), 0)

const profitB = (data: ProjData, month: MonthKey) =>
  totalRevenueB(data, month) - totalExpensesB(data, month)

const sumAcross = (months: MonthKey[], fn: (m: MonthKey) => number) =>
  months.reduce((s, m) => s + fn(m), 0)

// Default column span for a fresh projection: Jul through Mar of the
// following year (the org's standard planning window — matches Projection A).
const DEFAULT_MONTHS: MonthKey[] = [
  '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
  '2027-01', '2027-02', '2027-03',
]

// Projection B's figures only start from Aug — the shared Jul column exists
// (to line up with Projection A) but B shows "-" for it and excludes it
// from every B total.
const PROJECTION_B_START_MONTH: MonthKey = '2026-08'
const monthHasDataB = (m: MonthKey) => m >= PROJECTION_B_START_MONTH

const buildDefaultData = (): ProjData => ({
  months: DEFAULT_MONTHS,
  revenue_items: [
    { id: uid(), name: 'Training', type: 'sales_collections', sales: {}, collections: {}, values: {} },
    { id: uid(), name: 'Software Dev.', type: 'sales_collections', sales: {}, collections: {}, values: {} },
    { id: uid(), name: 'Operation Exc', type: 'single', sales: {}, collections: {}, values: {} },
    { id: uid(), name: 'Products', type: 'single', sales: {}, collections: {}, values: {} },
  ],
  expense_items: [
    { id: uid(), name: 'Salary', in_total: true, values: {} },
    { id: uid(), name: 'Rent', in_total: true, values: {} },
    { id: uid(), name: 'Electricity', in_total: true, values: {} },
    { id: uid(), name: 'Additional Employees', in_total: true, values: {} },
    { id: uid(), name: 'Digital Marketing', in_total: true, values: {} },
    { id: uid(), name: 'Misc', in_total: true, values: {} },
  ],
  revenue_items_b: [],
  expense_items_b: [],
})

const DEFAULT_DATA: ProjData = buildDefaultData()

// Older saved projections predate revenue_items_b/expense_items_b — backfill
// them so every render can assume both arrays exist.
const normalizeData = (d: Partial<ProjData> | null | undefined): ProjData => ({
  months: d?.months ?? [],
  revenue_items: d?.revenue_items ?? [],
  expense_items: d?.expense_items ?? [],
  revenue_items_b: d?.revenue_items_b ?? [],
  expense_items_b: d?.expense_items_b ?? [],
})

// ── Inline editable cell ──────────────────────────────────────────

function EditCell({
  value,
  onChange,
}: {
  value: number
  onChange: (v: number) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  const open = () => {
    setDraft(value === 0 ? '' : String(value))
    setEditing(true)
    setTimeout(() => inputRef.current?.select(), 0)
  }

  const commit = () => {
    const parsed = parseFloat(draft)
    onChange(isNaN(parsed) ? 0 : parsed)
    setEditing(false)
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="number"
        className="w-full text-right text-sm px-1 py-0.5 border border-blue-400 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
        value={draft}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false) }}
      />
    )
  }

  return (
    <div
      onClick={open}
      className="text-right text-sm cursor-pointer px-2 py-1 rounded hover:bg-blue-50 select-none min-w-[3rem]"
    >
      {fmtNum(value)}
    </div>
  )
}

// Two small editable cells (A, B) side by side — used in Projection B's
// A×B=C rows. Reuses EditCell so click-to-edit behaves identically to A/B/C.
function ABInputPair({
  value,
  onChangeA,
  onChangeB,
}: {
  value: ABValue | undefined
  onChangeA: (v: number) => void
  onChangeB: (v: number) => void
}) {
  return (
    <div className="flex items-center justify-center gap-0.5">
      <EditCell value={value?.a ?? 0} onChange={onChangeA} />
      <span className="text-gray-300 text-xs">×</span>
      <EditCell value={value?.b ?? 0} onChange={onChangeB} />
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────

export default function ProjectionPage() {
  const [projList, setProjList] = useState<ProjMeta[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [projName, setProjName] = useState('Projection')
  const [editingName, setEditingName] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [data, setData] = useState<ProjData>(DEFAULT_DATA)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [pptUrl, setPptUrl] = useState<string | null>(null)
  const [uploadingPpt, setUploadingPpt] = useState(false)
  const pptInputRef = useRef<HTMLInputElement>(null)

  // Modal states
  const [showNewProj, setShowNewProj] = useState(false)
  const [showAddMonth, setShowAddMonth] = useState(false)
  const [showAddRevenue, setShowAddRevenue] = useState(false)
  const [showAddExpense, setShowAddExpense] = useState(false)
  const [editRevenue, setEditRevenue] = useState<RevenueItem | null>(null)
  const [editExpense, setEditExpense] = useState<ExpenseItem | null>(null)

  // Projection B modal states
  const [showAddRevenueB, setShowAddRevenueB] = useState(false)
  const [showAddExpenseB, setShowAddExpenseB] = useState(false)
  const [editRevenueB, setEditRevenueB] = useState<RevenueItemB | null>(null)
  const [editExpenseB, setEditExpenseB] = useState<ExpenseItemB | null>(null)

  // Projection B row collapse: collapsed (default) shows only the C (A×B)
  // row; expanding (click the item name) reveals the A×B input row too.
  const [expandedItemsB, setExpandedItemsB] = useState<Set<string>>(new Set())
  const toggleCollapseB = (id: string) => {
    setExpandedItemsB(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // ── Load list ────────────────────────────────────────────────────

  useEffect(() => {
    projectionApi.list().then(r => {
      const list: ProjMeta[] = r.data
      setProjList(list)
      if (list.length > 0) loadProj(list[0].id)
      else setLoading(false)
    }).catch(() => setLoading(false))
  }, [])

  const loadProj = async (id: number) => {
    setLoading(true)
    try {
      const r = await projectionApi.get(id)
      setActiveId(r.data.id)
      setProjName(r.data.name)
      setData(normalizeData(r.data.data && r.data.data.months ? r.data.data : DEFAULT_DATA))
      setPptUrl(r.data.ppt_url ?? null)
    } catch {
      toast.error('Failed to load projection')
    } finally {
      setLoading(false)
    }
  }

  // ── Save ─────────────────────────────────────────────────────────

  const save = async (newData: ProjData, newName?: string) => {
    if (!activeId) return
    setSaving(true)
    try {
      await projectionApi.update(activeId, { data: newData, name: newName ?? projName })
    } catch {
      toast.error('Failed to save')
    } finally {
      setSaving(false)
    }
  }

  const applyData = (newData: ProjData) => {
    setData(newData)
    save(newData)
  }

  // ── Name edit ────────────────────────────────────────────────────

  const commitName = async () => {
    if (!draftName.trim()) { setEditingName(false); return }
    setProjName(draftName.trim())
    setEditingName(false)
    if (activeId) {
      setSaving(true)
      try {
        await projectionApi.update(activeId, { name: draftName.trim(), data })
        setProjList(l => l.map(p => p.id === activeId ? { ...p, name: draftName.trim() } : p))
      } catch { toast.error('Failed to rename') }
      finally { setSaving(false) }
    }
  }

  // ── Cell value update (Projection A) ────────────────────────────

  const setRevValue = (itemId: string, field: 'sales' | 'collections' | 'values', month: MonthKey, val: number) => {
    const nd: ProjData = {
      ...data,
      revenue_items: data.revenue_items.map(r =>
        r.id === itemId ? { ...r, [field]: { ...r[field], [month]: val } } : r
      ),
    }
    applyData(nd)
  }

  const setExpValue = (itemId: string, month: MonthKey, val: number) => {
    const nd: ProjData = {
      ...data,
      expense_items: data.expense_items.map(e =>
        e.id === itemId ? { ...e, values: { ...e.values, [month]: val } } : e
      ),
    }
    applyData(nd)
  }

  // ── Cell value update (Projection B) ────────────────────────────

  const setRevBValue = (itemId: string, month: MonthKey, field: 'a' | 'b', val: number) => {
    const nd: ProjData = {
      ...data,
      revenue_items_b: data.revenue_items_b.map(r =>
        r.id === itemId
          ? { ...r, values: { ...r.values, [month]: { ...(r.values[month] ?? { a: 0, b: 0 }), [field]: val } } }
          : r
      ),
    }
    applyData(nd)
  }

  const setExpBValue = (itemId: string, month: MonthKey, field: 'a' | 'b', val: number) => {
    const nd: ProjData = {
      ...data,
      expense_items_b: data.expense_items_b.map(e =>
        e.id === itemId
          ? { ...e, values: { ...e.values, [month]: { ...(e.values[month] ?? { a: 0, b: 0 }), [field]: val } } }
          : e
      ),
    }
    applyData(nd)
  }

  // ── Months ───────────────────────────────────────────────────────

  const removeMonth = (mk: MonthKey) => {
    applyData({ ...data, months: data.months.filter(m => m !== mk) })
  }

  // ── Revenue / Expense items (Projection A) ──────────────────────

  const deleteRevenue = (id: string) => {
    applyData({ ...data, revenue_items: data.revenue_items.filter(r => r.id !== id) })
  }

  const deleteExpense = (id: string) => {
    applyData({ ...data, expense_items: data.expense_items.filter(e => e.id !== id) })
  }

  // ── Revenue / Expense items (Projection B) ──────────────────────

  const deleteRevenueB = (id: string) => {
    applyData({ ...data, revenue_items_b: data.revenue_items_b.filter(r => r.id !== id) })
  }

  const deleteExpenseB = (id: string) => {
    applyData({ ...data, expense_items_b: data.expense_items_b.filter(e => e.id !== id) })
  }

  // ── New projection ────────────────────────────────────────────────

  const createProjection = async (name: string) => {
    try {
      const defaultData = buildDefaultData()
      const r = await projectionApi.create({ name, data: defaultData })
      setProjList(l => [{ id: r.data.id, name: r.data.name, created_at: r.data.created_at }, ...l])
      setActiveId(r.data.id)
      setProjName(r.data.name)
      setData(defaultData)
      setPptUrl(null)
      setShowNewProj(false)
      toast.success('Projection created')
    } catch {
      toast.error('Failed to create projection')
    }
  }

  const deleteProjection = async () => {
    if (!activeId || !confirm('Delete this projection?')) return
    try {
      await projectionApi.delete(activeId)
      const rest = projList.filter(p => p.id !== activeId)
      setProjList(rest)
      if (rest.length > 0) loadProj(rest[0].id)
      else { setActiveId(null); setProjName('Projection'); setData(DEFAULT_DATA); setPptUrl(null) }
      toast.success('Projection deleted')
    } catch {
      toast.error('Failed to delete')
    }
  }

  // ── PPT attachment ───────────────────────────────────────────────

  const handlePptFile = async (file: File) => {
    if (!activeId) return
    const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
    if (ext !== '.ppt' && ext !== '.pptx') { toast.error('Only .ppt or .pptx files are allowed'); return }
    setUploadingPpt(true)
    try {
      const r = await projectionApi.uploadPpt(activeId, file)
      setPptUrl(r.data.ppt_url)
      toast.success('Presentation attached')
    } catch {
      toast.error('Failed to upload presentation')
    } finally {
      setUploadingPpt(false)
      if (pptInputRef.current) pptInputRef.current.value = ''
    }
  }

  const removePpt = async () => {
    if (!activeId || !confirm('Remove the attached presentation?')) return
    try {
      await projectionApi.deletePpt(activeId)
      setPptUrl(null)
      toast.success('Presentation removed')
    } catch {
      toast.error('Failed to remove presentation')
    }
  }

  // ── Column totals ─────────────────────────────────────────────────

  const months = data.months

  const colCount = 2 + months.length + 1 + 1 // name + subtype + months + total + actions

  // ── Render ────────────────────────────────────────────────────────

  if (loading) return <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>

  if (projList.length === 0 && !activeId) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-4">
        <p className="text-gray-400 text-sm">No projections yet.</p>
        <button onClick={() => setShowNewProj(true)} className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700">
          <Plus size={14} className="inline mr-1" /> Create Projection
        </button>
        {showNewProj && <NewProjModal onClose={() => setShowNewProj(false)} onCreate={createProjection} />}
      </div>
    )
  }

  return (
    <div className="space-y-6 w-full">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Name */}
        {editingName ? (
          <div className="flex items-center gap-1">
            <input
              autoFocus
              className="text-xl font-bold border-b border-blue-400 focus:outline-none px-1"
              value={draftName}
              onChange={e => setDraftName(e.target.value)}
              onBlur={commitName}
              onKeyDown={e => { if (e.key === 'Enter') commitName(); if (e.key === 'Escape') setEditingName(false) }}
            />
            <button onClick={commitName} className="text-green-600"><Check size={16} /></button>
          </div>
        ) : (
          <h2
            className="text-xl font-bold text-gray-800 cursor-pointer hover:text-blue-600"
            onClick={() => { setDraftName(projName); setEditingName(true) }}
            title="Click to rename"
          >
            {projName}
          </h2>
        )}

        {/* Projection switcher */}
        {projList.length > 1 && (
          <select
            className="text-sm border rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={activeId ?? ''}
            onChange={e => loadProj(Number(e.target.value))}
          >
            {projList.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}

        <div className="flex items-center gap-2 ml-auto flex-wrap">
          {saving && <span className="text-xs text-gray-400">Saving…</span>}
          <input
            ref={pptInputRef}
            type="file"
            accept=".ppt,.pptx"
            className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) handlePptFile(f) }}
          />
          {pptUrl ? (
            <>
              <button
                onClick={() => window.open(pptUrl, '_blank', 'noopener,noreferrer')}
                className="flex items-center gap-1 px-3 py-1.5 text-sm border border-blue-200 text-blue-700 rounded-lg hover:bg-blue-50"
                title="Open the attached presentation in a new window"
              >
                <ExternalLink size={13} /> View PPT
              </button>
              <button
                onClick={removePpt}
                className="flex items-center gap-1 px-2 py-1.5 text-sm text-red-400 hover:text-red-600"
                title="Remove attached presentation"
              >
                <Trash2 size={13} />
              </button>
            </>
          ) : (
            <button
              onClick={() => pptInputRef.current?.click()}
              disabled={uploadingPpt || !activeId}
              className="flex items-center gap-1 px-3 py-1.5 text-sm border rounded-lg hover:bg-gray-50 disabled:opacity-50"
              title="Attach a PowerPoint file to this projection"
            >
              <Paperclip size={13} /> {uploadingPpt ? 'Uploading…' : 'Attach PPT'}
            </button>
          )}
          <button onClick={() => setShowAddMonth(true)} className="flex items-center gap-1 px-3 py-1.5 text-sm border rounded-lg hover:bg-gray-50">
            <Plus size={13} /> Add Month
          </button>
          <button onClick={() => setShowNewProj(true)} className="flex items-center gap-1 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700">
            <Plus size={13} /> New Projection
          </button>
          <button onClick={deleteProjection} className="flex items-center gap-1 px-3 py-1.5 text-sm text-red-600 border border-red-200 rounded-lg hover:bg-red-50">
            <Trash2 size={13} /> Delete
          </button>
        </div>
      </div>

      {/* ══════════════════ Projection A ══════════════════ */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-bold text-gray-800">Projection A</h3>
          <div className="flex items-center gap-2">
            <button onClick={() => setShowAddRevenue(true)} className="flex items-center gap-1 px-3 py-1.5 text-sm border rounded-lg hover:bg-gray-50">
              <Plus size={13} /> Revenue Item
            </button>
            <button onClick={() => setShowAddExpense(true)} className="flex items-center gap-1 px-3 py-1.5 text-sm border rounded-lg hover:bg-gray-50">
              <Plus size={13} /> Expense Item
            </button>
          </div>
        </div>

        <DualScrollX className="rounded-xl border border-gray-200 bg-white">
          <table className="w-full text-sm border-collapse">
            {/* Header */}
            <thead>
              <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                <th className="px-3 py-2 text-left font-semibold w-36">Category</th>
                <th className="px-3 py-2 text-left font-semibold w-24">Type</th>
                {months.map(mk => (
                  <th key={mk} className="px-2 py-2 text-center font-semibold whitespace-nowrap">
                    <div className="flex items-center justify-center gap-1">
                      {fmtMonth(mk)}
                      <button
                        onClick={() => removeMonth(mk)}
                        className="text-gray-300 hover:text-red-400 ml-1"
                        title="Remove month"
                      >
                        <X size={11} />
                      </button>
                    </div>
                  </th>
                ))}
                <th className="px-2 py-2 text-center font-semibold bg-gray-100 whitespace-nowrap">Total</th>
                <th className="px-2 py-2 text-center w-16">Actions</th>
              </tr>
            </thead>

            <tbody>
              {/* ── Revenue section header ── */}
              <tr className="bg-blue-50">
                <td colSpan={colCount} className="px-3 py-1.5 text-xs font-bold text-blue-700 uppercase tracking-wide">
                  Revenue Verticals
                </td>
              </tr>

              {/* ── Revenue items ── */}
              {data.revenue_items.map(item => {
                if (item.type === 'sales_collections') {
                  const salesTotal = sumAcross(months, m => item.sales?.[m] ?? 0)
                  const collTotal = sumAcross(months, m => item.collections?.[m] ?? 0)
                  return [
                    // Sales row
                    <tr key={`${item.id}-sales`} className="border-b border-gray-100 hover:bg-gray-50">
                      <td rowSpan={2} className="px-3 py-2 font-semibold text-gray-800 border-r border-gray-100 align-middle">
                        {item.name}
                      </td>
                      <td className="px-3 py-1.5 text-gray-500 text-xs">Sales</td>
                      {months.map(m => (
                        <td key={m} className="px-1 py-0.5">
                          <EditCell value={item.sales?.[m] ?? 0} onChange={v => setRevValue(item.id, 'sales', m, v)} />
                        </td>
                      ))}
                      <td className="px-2 py-1.5 text-right text-gray-500 bg-gray-50 font-medium">{fmtNum(salesTotal)}</td>
                      <td rowSpan={2} className="px-2 py-1 align-middle">
                        <div className="flex items-center justify-center gap-1">
                          <button onClick={() => setEditRevenue(item)} className="text-blue-400 hover:text-blue-600"><Pencil size={12} /></button>
                          <button onClick={() => deleteRevenue(item.id)} className="text-red-400 hover:text-red-600"><Trash2 size={12} /></button>
                        </div>
                      </td>
                    </tr>,
                    // Collections row
                    <tr key={`${item.id}-coll`} className="border-b border-gray-100 hover:bg-gray-50">
                      <td className="px-3 py-1.5 text-blue-600 text-xs font-medium">Collections</td>
                      {months.map(m => (
                        <td key={m} className="px-1 py-0.5">
                          <EditCell value={item.collections?.[m] ?? 0} onChange={v => setRevValue(item.id, 'collections', m, v)} />
                        </td>
                      ))}
                      <td className="px-2 py-1.5 text-right text-blue-600 bg-gray-50 font-medium">{fmtNum(collTotal)}</td>
                    </tr>,
                  ]
                }
                // Single row
                const vTotal = sumAcross(months, m => item.values?.[m] ?? 0)
                return (
                  <tr key={item.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="px-3 py-2 font-semibold text-gray-800">{item.name}</td>
                    <td className="px-3 py-1.5 text-gray-400 text-xs">—</td>
                    {months.map(m => (
                      <td key={m} className="px-1 py-0.5">
                        <EditCell value={item.values?.[m] ?? 0} onChange={v => setRevValue(item.id, 'values', m, v)} />
                      </td>
                    ))}
                    <td className="px-2 py-1.5 text-right text-gray-600 bg-gray-50 font-medium">{fmtNum(vTotal)}</td>
                    <td className="px-2 py-1">
                      <div className="flex items-center justify-center gap-1">
                        <button onClick={() => setEditRevenue(item)} className="text-blue-400 hover:text-blue-600"><Pencil size={12} /></button>
                        <button onClick={() => deleteRevenue(item.id)} className="text-red-400 hover:text-red-600"><Trash2 size={12} /></button>
                      </div>
                    </td>
                  </tr>
                )
              })}

              {/* ── Total Revenue row ── */}
              <tr className="bg-green-50 border-t-2 border-green-200">
                <td className="px-3 py-2 font-bold text-green-800" colSpan={2}>Total Revenues (Collections)</td>
                {months.map(m => {
                  const tv = totalRevenue(data, m)
                  return (
                    <td key={m} className="px-2 py-2 text-right font-bold text-green-700">
                      {fmtNum(tv)}
                    </td>
                  )
                })}
                <td className="px-2 py-2 text-right font-bold text-green-700 bg-green-100">
                  {fmtNum(sumAcross(months, m => totalRevenue(data, m)))}
                </td>
                <td />
              </tr>

              <DualScrollXBar colSpan={colCount} />

              {/* ── Expenses section header ── */}
              <tr className="bg-orange-50">
                <td colSpan={colCount} className="px-3 py-1.5 text-xs font-bold text-orange-700 uppercase tracking-wide">
                  Expenses
                </td>
              </tr>

              {/* ── Expense items ── */}
              {data.expense_items.map(item => {
                const eTotal = sumAcross(months, m => item.values?.[m] ?? 0)
                return (
                  <tr key={item.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="px-3 py-2 text-gray-800 font-medium" colSpan={2}>
                      {item.name}
                      {!item.in_total && (
                        <span className="ml-2 text-xs text-gray-400 font-normal">(ref)</span>
                      )}
                    </td>
                    {months.map(m => (
                      <td key={m} className="px-1 py-0.5">
                        <EditCell value={item.values?.[m] ?? 0} onChange={v => setExpValue(item.id, m, v)} />
                      </td>
                    ))}
                    <td className="px-2 py-1.5 text-right text-gray-600 bg-gray-50 font-medium">{fmtNum(eTotal)}</td>
                    <td className="px-2 py-1">
                      <div className="flex items-center justify-center gap-1">
                        <button onClick={() => setEditExpense(item)} className="text-blue-400 hover:text-blue-600"><Pencil size={12} /></button>
                        <button onClick={() => deleteExpense(item.id)} className="text-red-400 hover:text-red-600"><Trash2 size={12} /></button>
                      </div>
                    </td>
                  </tr>
                )
              })}

              {/* ── Total Expenses row ── */}
              <tr className="bg-red-50 border-t-2 border-red-200">
                <td className="px-3 py-2 font-bold text-red-800" colSpan={2}>Total Expenses</td>
                {months.map(m => (
                  <td key={m} className="px-2 py-2 text-right font-bold text-red-700">
                    {fmtNum(totalExpenses(data, m))}
                  </td>
                ))}
                <td className="px-2 py-2 text-right font-bold text-red-700 bg-red-100">
                  {fmtNum(sumAcross(months, m => totalExpenses(data, m)))}
                </td>
                <td />
              </tr>

              {/* ── Gross Profit row ── */}
              <tr className="bg-blue-50 border-t-2 border-blue-200">
                <td className="px-3 py-3 font-bold text-base text-blue-900" colSpan={2}>Gross Profit</td>
                {months.map(m => {
                  const gp = grossProfit(data, m)
                  return (
                    <td key={m} className={`px-2 py-3 text-right font-bold text-base ${gp >= 0 ? 'text-blue-700' : 'text-red-600'}`}>
                      {fmtNum(gp)}
                    </td>
                  )
                })}
                <td className={`px-2 py-3 text-right font-bold text-base bg-blue-100 ${sumAcross(months, m => grossProfit(data, m)) >= 0 ? 'text-blue-700' : 'text-red-600'}`}>
                  {fmtNum(sumAcross(months, m => grossProfit(data, m)))}
                </td>
                <td />
              </tr>
            </tbody>
          </table>
        </DualScrollX>
      </div>

      {/* ══════════════════ Projection B ══════════════════ */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-bold text-gray-800">Projection B</h3>
          <div className="flex items-center gap-2">
            <button onClick={() => setShowAddRevenueB(true)} className="flex items-center gap-1 px-3 py-1.5 text-sm border rounded-lg hover:bg-gray-50">
              <Plus size={13} /> Revenue Item
            </button>
            <button onClick={() => setShowAddExpenseB(true)} className="flex items-center gap-1 px-3 py-1.5 text-sm border rounded-lg hover:bg-gray-50">
              <Plus size={13} /> Expense Item
            </button>
          </div>
        </div>

        <DualScrollX className="rounded-xl border border-gray-200 bg-white">
          <table className="w-full text-sm border-collapse">
            {/* Header */}
            <thead>
              <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                <th className="px-3 py-2 text-left font-semibold w-36">Category</th>
                <th className="px-3 py-2 text-left font-semibold w-24">Type</th>
                {months.map(mk => (
                  <th key={mk} className="px-2 py-2 text-center font-semibold whitespace-nowrap">
                    {fmtMonth(mk)}
                  </th>
                ))}
                <th className="px-2 py-2 text-center font-semibold bg-gray-100 whitespace-nowrap">Total</th>
                <th className="px-2 py-2 text-center w-16">Actions</th>
              </tr>
            </thead>

            <tbody>
              {/* ── Total Revenue row (B) — moved above the Profit row ── */}
              <tr className="bg-green-50 border-b-2 border-green-200">
                <td className="px-3 py-2 font-bold text-green-800" colSpan={2}>Total Revenues</td>
                {months.map(m => (
                  <td key={m} className="px-2 py-2 text-right font-bold text-green-700">
                    {monthHasDataB(m) ? fmtNum(totalRevenueB(data, m)) : <span className="text-gray-300 font-normal">–</span>}
                  </td>
                ))}
                <td className="px-2 py-2 text-right font-bold text-green-700 bg-green-100">
                  {fmtNum(sumAcross(months, m => totalRevenueB(data, m)))}
                </td>
                <td />
              </tr>

              {/* ── Total Expenses row (B) — moved above the Profit row ── */}
              <tr className="bg-red-50 border-b-2 border-red-200">
                <td className="px-3 py-2 font-bold text-red-800" colSpan={2}>Total Expenses</td>
                {months.map(m => (
                  <td key={m} className="px-2 py-2 text-right font-bold text-red-700">
                    {monthHasDataB(m) ? fmtNum(totalExpensesB(data, m)) : <span className="text-gray-300 font-normal">–</span>}
                  </td>
                ))}
                <td className="px-2 py-2 text-right font-bold text-red-700 bg-red-100">
                  {fmtNum(sumAcross(months, m => totalExpensesB(data, m)))}
                </td>
                <td />
              </tr>

              {/* ── Profit row — above both the Revenue and Expenses tables ── */}
              <tr className="bg-blue-50 border-b-2 border-blue-200">
                <td className="px-3 py-3 font-bold text-base text-blue-900" colSpan={2}>Profit</td>
                {months.map(m => {
                  if (!monthHasDataB(m)) {
                    return <td key={m} className="px-2 py-3 text-center text-gray-300">–</td>
                  }
                  const p = profitB(data, m)
                  return (
                    <td key={m} className={`px-2 py-3 text-right font-bold text-base ${p >= 0 ? 'text-blue-700' : 'text-red-600'}`}>
                      {fmtNum(p)}
                    </td>
                  )
                })}
                <td className={`px-2 py-3 text-right font-bold text-base bg-blue-100 ${sumAcross(months, m => profitB(data, m)) >= 0 ? 'text-blue-700' : 'text-red-600'}`}>
                  {fmtNum(sumAcross(months, m => profitB(data, m)))}
                </td>
                <td />
              </tr>

              {/* ── Revenue section header ── */}
              <tr className="bg-blue-50">
                <td colSpan={colCount} className="px-3 py-1.5 text-xs font-bold text-blue-700 uppercase tracking-wide">
                  Revenue Verticals
                </td>
              </tr>

              {/* ── Revenue items (B) ── */}
              {data.revenue_items_b.map(item => {
                const cTotal = sumAcross(months, m => cVal(item.values?.[m]))
                const collapsed = !expandedItemsB.has(item.id)
                const nameCell = (
                  <button
                    onClick={() => toggleCollapseB(item.id)}
                    className="font-semibold text-gray-800 hover:text-blue-600 text-left"
                    title={collapsed ? 'Click to expand' : 'Click to collapse'}
                  >
                    {item.name}
                  </button>
                )
                if (collapsed) {
                  return (
                    <tr key={`${item.id}-c`} className="border-b border-gray-100 hover:bg-gray-50">
                      <td className="px-3 py-2 border-r border-gray-100 align-middle">{nameCell}</td>
                      <td className="px-3 py-1.5 text-purple-600 text-xs font-medium">C (A×B)</td>
                      {months.map(m => (
                        <td key={m} className="px-2 py-1.5 text-right text-sm">
                          {monthHasDataB(m) ? fmtNum(cVal(item.values?.[m])) : <span className="text-gray-300">–</span>}
                        </td>
                      ))}
                      <td className="px-2 py-1.5 text-right text-gray-700 bg-gray-50 font-medium">{fmtNum(cTotal)}</td>
                      <td className="px-2 py-1 align-middle">
                        <div className="flex items-center justify-center gap-1">
                          <button onClick={() => setEditRevenueB(item)} className="text-blue-400 hover:text-blue-600"><Pencil size={12} /></button>
                          <button onClick={() => deleteRevenueB(item.id)} className="text-red-400 hover:text-red-600"><Trash2 size={12} /></button>
                        </div>
                      </td>
                    </tr>
                  )
                }
                return [
                  <tr key={`${item.id}-ab`} className="border-b border-gray-100 hover:bg-gray-50">
                    <td rowSpan={2} className="px-3 py-2 border-r border-gray-100 align-middle">
                      {nameCell}
                    </td>
                    <td className="px-3 py-1.5 text-gray-500 text-xs">A × B</td>
                    {months.map(m => (
                      <td key={m} className="px-1 py-0.5 text-center">
                        {monthHasDataB(m) ? (
                          <ABInputPair
                            value={item.values?.[m]}
                            onChangeA={v => setRevBValue(item.id, m, 'a', v)}
                            onChangeB={v => setRevBValue(item.id, m, 'b', v)}
                          />
                        ) : (
                          <span className="text-gray-300">–</span>
                        )}
                      </td>
                    ))}
                    <td className="px-2 py-1.5 text-right text-gray-300 bg-gray-50 text-xs">—</td>
                    <td rowSpan={2} className="px-2 py-1 align-middle">
                      <div className="flex items-center justify-center gap-1">
                        <button onClick={() => setEditRevenueB(item)} className="text-blue-400 hover:text-blue-600"><Pencil size={12} /></button>
                        <button onClick={() => deleteRevenueB(item.id)} className="text-red-400 hover:text-red-600"><Trash2 size={12} /></button>
                      </div>
                    </td>
                  </tr>,
                  <tr key={`${item.id}-c`} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="px-3 py-1.5 text-purple-600 text-xs font-medium">C (A×B)</td>
                    {months.map(m => (
                      <td key={m} className="px-2 py-1.5 text-right text-sm">
                        {monthHasDataB(m) ? fmtNum(cVal(item.values?.[m])) : <span className="text-gray-300">–</span>}
                      </td>
                    ))}
                    <td className="px-2 py-1.5 text-right text-gray-700 bg-gray-50 font-medium">{fmtNum(cTotal)}</td>
                  </tr>,
                ]
              })}

              <DualScrollXBar colSpan={colCount} />

              {/* ── Expenses section header ── */}
              <tr className="bg-orange-50">
                <td colSpan={colCount} className="px-3 py-1.5 text-xs font-bold text-orange-700 uppercase tracking-wide">
                  Expenses
                </td>
              </tr>

              {/* ── Expense items (B) ── */}
              {data.expense_items_b.map(item => {
                const cTotal = sumAcross(months, m => cVal(item.values?.[m]))
                const collapsed = !expandedItemsB.has(item.id)
                const nameCell = (
                  <button
                    onClick={() => toggleCollapseB(item.id)}
                    className="font-semibold text-gray-800 hover:text-blue-600 text-left"
                    title={collapsed ? 'Click to expand' : 'Click to collapse'}
                  >
                    {item.name}
                  </button>
                )
                if (collapsed) {
                  return (
                    <tr key={`${item.id}-c`} className="border-b border-gray-100 hover:bg-gray-50">
                      <td className="px-3 py-2 border-r border-gray-100 align-middle">{nameCell}</td>
                      <td className="px-3 py-1.5 text-purple-600 text-xs font-medium">C (A×B)</td>
                      {months.map(m => (
                        <td key={m} className="px-2 py-1.5 text-right text-sm">
                          {monthHasDataB(m) ? fmtNum(cVal(item.values?.[m])) : <span className="text-gray-300">–</span>}
                        </td>
                      ))}
                      <td className="px-2 py-1.5 text-right text-gray-700 bg-gray-50 font-medium">{fmtNum(cTotal)}</td>
                      <td className="px-2 py-1 align-middle">
                        <div className="flex items-center justify-center gap-1">
                          <button onClick={() => setEditExpenseB(item)} className="text-blue-400 hover:text-blue-600"><Pencil size={12} /></button>
                          <button onClick={() => deleteExpenseB(item.id)} className="text-red-400 hover:text-red-600"><Trash2 size={12} /></button>
                        </div>
                      </td>
                    </tr>
                  )
                }
                return [
                  <tr key={`${item.id}-ab`} className="border-b border-gray-100 hover:bg-gray-50">
                    <td rowSpan={2} className="px-3 py-2 border-r border-gray-100 align-middle">
                      {nameCell}
                    </td>
                    <td className="px-3 py-1.5 text-gray-500 text-xs">A × B</td>
                    {months.map(m => (
                      <td key={m} className="px-1 py-0.5 text-center">
                        {monthHasDataB(m) ? (
                          <ABInputPair
                            value={item.values?.[m]}
                            onChangeA={v => setExpBValue(item.id, m, 'a', v)}
                            onChangeB={v => setExpBValue(item.id, m, 'b', v)}
                          />
                        ) : (
                          <span className="text-gray-300">–</span>
                        )}
                      </td>
                    ))}
                    <td className="px-2 py-1.5 text-right text-gray-300 bg-gray-50 text-xs">—</td>
                    <td rowSpan={2} className="px-2 py-1 align-middle">
                      <div className="flex items-center justify-center gap-1">
                        <button onClick={() => setEditExpenseB(item)} className="text-blue-400 hover:text-blue-600"><Pencil size={12} /></button>
                        <button onClick={() => deleteExpenseB(item.id)} className="text-red-400 hover:text-red-600"><Trash2 size={12} /></button>
                      </div>
                    </td>
                  </tr>,
                  <tr key={`${item.id}-c`} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="px-3 py-1.5 text-purple-600 text-xs font-medium">C (A×B)</td>
                    {months.map(m => (
                      <td key={m} className="px-2 py-1.5 text-right text-sm">
                        {monthHasDataB(m) ? fmtNum(cVal(item.values?.[m])) : <span className="text-gray-300">–</span>}
                      </td>
                    ))}
                    <td className="px-2 py-1.5 text-right text-gray-700 bg-gray-50 font-medium">{fmtNum(cTotal)}</td>
                  </tr>,
                ]
              })}
            </tbody>
          </table>
        </DualScrollX>
      </div>

      {/* ── Modals ── */}
      {showNewProj && <NewProjModal onClose={() => setShowNewProj(false)} onCreate={createProjection} />}
      {showAddMonth && (
        <AddMonthModal
          existing={months}
          onClose={() => setShowAddMonth(false)}
          onAdd={mk => {
            if (months.includes(mk)) { toast.error('Month already added'); return }
            const sorted = [...months, mk].sort()
            applyData({ ...data, months: sorted })
            setShowAddMonth(false)
          }}
        />
      )}
      {(showAddRevenue || editRevenue) && (
        <RevenueItemModal
          initial={editRevenue}
          onClose={() => { setShowAddRevenue(false); setEditRevenue(null) }}
          onSave={item => {
            let nd: ProjData
            if (editRevenue) {
              nd = { ...data, revenue_items: data.revenue_items.map(r => r.id === item.id ? item : r) }
            } else {
              nd = { ...data, revenue_items: [...data.revenue_items, item] }
            }
            applyData(nd)
            setShowAddRevenue(false)
            setEditRevenue(null)
          }}
        />
      )}
      {(showAddExpense || editExpense) && (
        <ExpenseItemModal
          initial={editExpense}
          onClose={() => { setShowAddExpense(false); setEditExpense(null) }}
          onSave={item => {
            let nd: ProjData
            if (editExpense) {
              nd = { ...data, expense_items: data.expense_items.map(e => e.id === item.id ? item : e) }
            } else {
              nd = { ...data, expense_items: [...data.expense_items, item] }
            }
            applyData(nd)
            setShowAddExpense(false)
            setEditExpense(null)
          }}
        />
      )}
      {(showAddRevenueB || editRevenueB) && (
        <NameOnlyModal
          title={editRevenueB ? 'Edit Revenue Item' : 'Add Revenue Item'}
          initialName={editRevenueB?.name ?? ''}
          onClose={() => { setShowAddRevenueB(false); setEditRevenueB(null) }}
          onSave={name => {
            let nd: ProjData
            if (editRevenueB) {
              nd = { ...data, revenue_items_b: data.revenue_items_b.map(r => r.id === editRevenueB.id ? { ...r, name } : r) }
            } else {
              nd = { ...data, revenue_items_b: [...data.revenue_items_b, { id: uid(), name, values: {} }] }
            }
            applyData(nd)
            setShowAddRevenueB(false)
            setEditRevenueB(null)
          }}
        />
      )}
      {(showAddExpenseB || editExpenseB) && (
        <NameOnlyModal
          title={editExpenseB ? 'Edit Expense Item' : 'Add Expense Item'}
          initialName={editExpenseB?.name ?? ''}
          onClose={() => { setShowAddExpenseB(false); setEditExpenseB(null) }}
          onSave={name => {
            let nd: ProjData
            if (editExpenseB) {
              nd = { ...data, expense_items_b: data.expense_items_b.map(e => e.id === editExpenseB.id ? { ...e, name } : e) }
            } else {
              nd = { ...data, expense_items_b: [...data.expense_items_b, { id: uid(), name, values: {} }] }
            }
            applyData(nd)
            setShowAddExpenseB(false)
            setEditExpenseB(null)
          }}
        />
      )}
    </div>
  )
}

// ── Sub-modals ────────────────────────────────────────────────────

function NewProjModal({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string) => void }) {
  const [name, setName] = useState('')
  return (
    <DraggableModal title="New Projection" onClose={onClose} maxWidth="max-w-sm">
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Projection Name</label>
          <input
            autoFocus
            className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            placeholder="e.g. FY 2026-27"
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && name.trim()) onCreate(name.trim()) }}
          />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button
            type="button"
            onClick={() => name.trim() && onCreate(name.trim())}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60"
            disabled={!name.trim()}
          >
            Create
          </button>
        </div>
      </div>
    </DraggableModal>
  )
}

function AddMonthModal({ existing, onClose, onAdd }: { existing: MonthKey[]; onClose: () => void; onAdd: (mk: MonthKey) => void }) {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const years = Array.from({ length: 5 }, (_, i) => now.getFullYear() - 1 + i)
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const mk = `${year}-${String(month).padStart(2, '0')}`
  return (
    <DraggableModal title="Add Month" onClose={onClose} maxWidth="max-w-xs">
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Year</label>
            <select className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={year} onChange={e => setYear(Number(e.target.value))}>
              {years.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Month</label>
            <select className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={month} onChange={e => setMonth(Number(e.target.value))}>
              {MONTHS.map((mn, i) => <option key={i} value={i + 1}>{mn}</option>)}
            </select>
          </div>
        </div>
        {existing.includes(mk) && <p className="text-xs text-red-500">This month is already added.</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button
            type="button"
            onClick={() => onAdd(mk)}
            disabled={existing.includes(mk)}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60"
          >
            Add
          </button>
        </div>
      </div>
    </DraggableModal>
  )
}

function RevenueItemModal({ initial, onClose, onSave }: {
  initial: RevenueItem | null
  onClose: () => void
  onSave: (item: RevenueItem) => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [type, setType] = useState<'sales_collections' | 'single'>(initial?.type ?? 'sales_collections')
  return (
    <DraggableModal title={initial ? 'Edit Revenue Item' : 'Add Revenue Item'} onClose={onClose} maxWidth="max-w-sm">
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Name</label>
          <input
            autoFocus
            className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={name}
            onChange={e => setName(e.target.value)}
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-2">Type</label>
          <div className="space-y-2">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="radio" checked={type === 'sales_collections'} onChange={() => setType('sales_collections')} />
              <span className="text-sm">Sales + Collections (two rows)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="radio" checked={type === 'single'} onChange={() => setType('single')} />
              <span className="text-sm">Single Value</span>
            </label>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button
            type="button"
            onClick={() => name.trim() && onSave({
              id: initial?.id ?? uid(),
              name: name.trim(),
              type,
              sales: initial?.sales ?? {},
              collections: initial?.collections ?? {},
              values: initial?.values ?? {},
            })}
            disabled={!name.trim()}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60"
          >
            Save
          </button>
        </div>
      </div>
    </DraggableModal>
  )
}

function ExpenseItemModal({ initial, onClose, onSave }: {
  initial: ExpenseItem | null
  onClose: () => void
  onSave: (item: ExpenseItem) => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [inTotal, setInTotal] = useState(initial?.in_total ?? true)
  return (
    <DraggableModal title={initial ? 'Edit Expense Item' : 'Add Expense Item'} onClose={onClose} maxWidth="max-w-sm">
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Name</label>
          <input
            autoFocus
            className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={name}
            onChange={e => setName(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={inTotal} onChange={e => setInTotal(e.target.checked)} className="rounded" />
          <span className="text-sm text-gray-700">Include in Total Expenses</span>
        </label>
        {!inTotal && <p className="text-xs text-gray-400">This item will be shown for reference but not counted in Total Expenses or Gross Profit.</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button
            type="button"
            onClick={() => name.trim() && onSave({
              id: initial?.id ?? uid(),
              name: name.trim(),
              in_total: inTotal,
              values: initial?.values ?? {},
            })}
            disabled={!name.trim()}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60"
          >
            Save
          </button>
        </div>
      </div>
    </DraggableModal>
  )
}

// Projection B items only ever need a name — the A×B=C cell shape is fixed,
// so unlike Projection A's revenue items there's no "type" to choose.
function NameOnlyModal({ title, initialName, onClose, onSave }: {
  title: string
  initialName: string
  onClose: () => void
  onSave: (name: string) => void
}) {
  const [name, setName] = useState(initialName)
  return (
    <DraggableModal title={title} onClose={onClose} maxWidth="max-w-sm">
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Name</label>
          <input
            autoFocus
            className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && name.trim()) onSave(name.trim()) }}
          />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button
            type="button"
            onClick={() => name.trim() && onSave(name.trim())}
            disabled={!name.trim()}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60"
          >
            Save
          </button>
        </div>
      </div>
    </DraggableModal>
  )
}
