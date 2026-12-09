import { useState, useEffect, useCallback, useRef } from 'react'
import { requirementsApi } from '../../api'
import toast from 'react-hot-toast'
import { Plus, Pencil, Archive, ClipboardCheck, FileDown, AlignLeft, Table2, RotateCcw, Trash2 } from 'lucide-react'
import { DraggableModal } from '../../components/ui/DraggableModal'
import DualScrollX from '../../components/DualScrollX'

const CATEGORIES = ['MoU-Points', 'Costing', 'Expenses', 'General'] as const
type Category = typeof CATEGORIES[number]

const CATEGORY_STYLES: Record<Category, string> = {
  'MoU-Points': 'bg-purple-100 text-purple-700',
  'Costing':    'bg-blue-100 text-blue-700',
  'Expenses':   'bg-red-100 text-red-700',
  'General':    'bg-gray-100 text-gray-600',
}

type Note = {
  id: number
  category: string | null
  title: string | null
  requirement_details: string
  is_archived: boolean
  created_at: string
  updated_at: string | null
}

type TableData = {
  __note_type: 'table'
  columns: string[]
  rows: string[][]
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })

const fmtTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })

const fmtDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { weekday: 'short' })

const getFirstPara = (text: string) => {
  const i = text.indexOf('\n\n')
  return i !== -1 ? text.slice(0, i) : text
}

function parseTableData(content: string): TableData | null {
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

// ── Table editor ──────────────────────────────────────────────────
function TableEditor({ data, onChange }: { data: TableData; onChange: (d: TableData) => void }) {
  const tbodyRef = useRef<HTMLTableSectionElement>(null)

  const setCol = (ci: number, val: string) => {
    const columns = [...data.columns]
    columns[ci] = val
    onChange({ ...data, columns })
  }

  const setCell = (ri: number, ci: number, val: string) => {
    const rows = data.rows.map(r => [...r])
    rows[ri][ci] = val
    onChange({ ...data, rows })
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
                <input
                  className="w-full px-2 py-1.5 text-center font-semibold text-gray-700 bg-transparent focus:outline-none focus:bg-blue-50 min-w-[80px]"
                  value={col}
                  onChange={e => setCol(ci, e.target.value)}
                  placeholder={`Column ${ci + 1}`}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody ref={tbodyRef}>
          {data.rows.map((row, ri) => (
            <tr key={ri} className={ri % 2 === 1 ? 'bg-gray-50/60' : ''}>
              {row.map((cell, ci) => (
                <td key={ci} className="border border-gray-200 p-0">
                  <input
                    className="w-full px-2 py-1.5 text-gray-800 bg-transparent focus:outline-none focus:bg-blue-50 min-w-[80px]"
                    value={cell}
                    onChange={e => setCell(ri, ci, e.target.value)}
                    onKeyDown={e => handleKeyDown(e, ri, ci)}
                    onPaste={e => handlePaste(e, ri, ci)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <button
        type="button"
        onClick={() => onChange({ ...data, rows: [...data.rows, data.columns.map(() => '')] })}
        className="w-full text-xs text-gray-400 hover:text-blue-600 py-1.5 border-t border-gray-200 hover:bg-blue-50 transition-colors"
      >
        + Add Row
      </button>
    </DualScrollX>
  )
}

// ── Note display in the list ──────────────────────────────────────
function NoteDisplay({ item, isOpen, onToggle }: { item: Note; isOpen: boolean; onToggle: () => void }) {
  const tableData = parseTableData(item.requirement_details)

  if (tableData) {
    return (
      <div className="space-y-1">
        {item.title && <p className="font-bold text-gray-900">{item.title}</p>}
        <DualScrollX>
          <table className="text-xs border-collapse border border-gray-200">
            <thead className="bg-gray-50">
              <tr>
                {tableData.columns.map((col, ci) => (
                  <th key={ci} className="border border-gray-200 px-2 py-1 text-left font-semibold text-gray-700 whitespace-nowrap">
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
      </div>
    )
  }

  const first = getFirstPara(item.requirement_details)
  const isTruncated = first !== item.requirement_details
  return (
    <div className="space-y-1">
      {item.title && <p className="font-bold text-gray-900">{item.title}</p>}
      <p className="whitespace-pre-wrap text-gray-700">{isOpen ? item.requirement_details : first}</p>
      {isTruncated && (
        <button onClick={onToggle} className="text-xs text-blue-500 hover:text-blue-700 font-medium">
          {isOpen ? 'Less View' : 'Full View'}
        </button>
      )}
    </div>
  )
}

// ── Note form ─────────────────────────────────────────────────────
type FormData = { category: string; title: string; requirement_details: string }
type FormStep = 'type-select' | 'col-count' | 'text' | 'table'

function NoteForm({
  initial, onSave, onClose,
}: {
  initial?: Partial<Note>
  onSave: (data: FormData) => Promise<void>
  onClose: () => void
}) {
  const isEditing = !!initial?.id
  const existingTable = initial?.requirement_details ? parseTableData(initial.requirement_details) : null

  const [step, setStep] = useState<FormStep>(() => {
    if (isEditing) return existingTable ? 'table' : 'text'
    return 'type-select'
  })
  const [colCountInput, setColCountInput] = useState(3)
  const [tableData, setTableData] = useState<TableData>(existingTable ?? makeEmptyTable(3))
  const [form, setForm] = useState<FormData>({
    category: initial?.category ?? '',
    title: initial?.title ?? '',
    requirement_details: existingTable ? '' : (initial?.requirement_details ?? ''),
  })
  const [saving, setSaving] = useState(false)

  const handleSaveText = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.requirement_details.trim()) { toast.error('Notes are required'); return }
    setSaving(true)
    try { await onSave(form); onClose() } finally { setSaving(false) }
  }

  const handleSaveTable = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await onSave({
        category: form.category,
        title: form.title,
        requirement_details: JSON.stringify(tableData),
      })
      onClose()
    } finally { setSaving(false) }
  }

  const modalTitle = isEditing ? (existingTable ? 'Edit Table Note' : 'Edit Note') : 'New Note'

  const commonFields = (
    <>
      <div>
        <label className="block text-xs font-medium text-gray-600 mb-1">Category</label>
        <select
          className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
          value={form.category}
          onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
        >
          <option value="">— Select category —</option>
          {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <div>
        <label className="block text-xs font-medium text-gray-600 mb-1">Title</label>
        <input
          type="text"
          className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          value={form.title}
          onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
          placeholder="Optional title"
        />
      </div>
    </>
  )

  return (
    <DraggableModal title={modalTitle} onClose={onClose}>
      {/* Type selection */}
      {step === 'type-select' && (
        <div className="space-y-4">
          <p className="text-sm text-gray-500">Choose a note type:</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setStep('text')}
              className="flex flex-col items-center gap-2 p-5 border-2 border-gray-200 rounded-xl hover:border-blue-400 hover:bg-blue-50 transition-colors"
            >
              <AlignLeft size={28} className="text-blue-500" />
              <span className="font-semibold text-gray-800">Text</span>
              <span className="text-xs text-gray-400 text-center">Free-form text note</span>
            </button>
            <button
              type="button"
              onClick={() => setStep('col-count')}
              className="flex flex-col items-center gap-2 p-5 border-2 border-gray-200 rounded-xl hover:border-green-400 hover:bg-green-50 transition-colors"
            >
              <Table2 size={28} className="text-green-500" />
              <span className="font-semibold text-gray-800">Table</span>
              <span className="text-xs text-gray-400 text-center">Structured table note</span>
            </button>
          </div>
          <div className="flex justify-end">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          </div>
        </div>
      )}

      {/* Column count input */}
      {step === 'col-count' && (
        <div className="space-y-5">
          <p className="text-sm text-gray-600">How many columns should the table have?</p>
          <div className="flex items-center gap-3">
            <input
              type="number"
              min={1}
              max={10}
              value={colCountInput}
              autoFocus
              onChange={e => {
                const v = parseInt(e.target.value) || 1
                setColCountInput(Math.max(1, Math.min(10, v)))
              }}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  setTableData(makeEmptyTable(colCountInput))
                  setStep('table')
                }
              }}
              className="w-24 border rounded-lg px-3 py-2 text-sm text-center focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <span className="text-sm text-gray-500">columns (max 10)</span>
          </div>
          <div className="flex items-center justify-between pt-1">
            <button type="button" onClick={() => setStep('type-select')} className="px-4 py-2 text-sm text-gray-500 hover:text-gray-700">← Back</button>
            <div className="flex gap-2">
              <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
              <button
                type="button"
                onClick={() => {
                  setTableData(makeEmptyTable(colCountInput))
                  setStep('table')
                }}
                className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
              >
                Create Table →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Text form */}
      {step === 'text' && (
        <form onSubmit={handleSaveText} className="space-y-4">
          <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
            <button
              type="submit" disabled={saving}
              className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
          {commonFields}
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Notes *</label>
            <textarea
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
              rows={6}
              value={form.requirement_details}
              onChange={e => setForm(f => ({ ...f, requirement_details: e.target.value }))}
            />
          </div>
          {!isEditing && (
            <div className="flex items-center pt-1">
              <button type="button" onClick={() => setStep('type-select')} className="px-4 py-2 text-sm text-gray-500 hover:text-gray-700">← Back</button>
            </div>
          )}
        </form>
      )}

      {/* Table form */}
      {step === 'table' && (
        <form onSubmit={handleSaveTable} className="space-y-4">
          <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
            <button
              type="submit" disabled={saving}
              className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
          {commonFields}
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">
              Table
              <span className="ml-1.5 font-normal text-gray-400">(Tab on last cell adds a new row)</span>
            </label>
            <TableEditor data={tableData} onChange={setTableData} />
          </div>
          {!isEditing && (
            <div className="flex items-center pt-1">
              <button type="button" onClick={() => setStep('col-count')} className="px-4 py-2 text-sm text-gray-500 hover:text-gray-700">← Back</button>
            </div>
          )}
        </form>
      )}
    </DraggableModal>
  )
}

// ── Compile modal ─────────────────────────────────────────────────
function CompileModal({ onClose }: { onClose: () => void }) {
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate]     = useState('')
  const [compiling, setCompiling] = useState(false)

  const handleCompile = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!startDate || !endDate) { toast.error('Select both start and end dates'); return }
    if (endDate < startDate)    { toast.error('End date must be on or after start date'); return }

    setCompiling(true)
    try {
      const res = await requirementsApi.list(true)
      const all: Note[] = res.data

      const start = new Date(startDate + 'T00:00:00')
      const end   = new Date(endDate   + 'T23:59:59')

      const filtered = all
        .filter(n => { const d = new Date(n.created_at); return d >= start && d <= end })
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())

      if (filtered.length === 0) {
        toast.error('No notes found in the selected date range')
        return
      }

      const startLabel = fmtDate(startDate + 'T00:00:00')
      const endLabel   = fmtDate(endDate   + 'T00:00:00')
      const nowLabel   = fmtDate(new Date().toISOString())
      const divider    = '═'.repeat(60)
      const sep        = '─'.repeat(60)

      const lines: string[] = [
        'NOTES AND APPOINTMENTS',
        divider,
        `Compiled  : ${nowLabel}`,
        `Period    : ${startLabel}  —  ${endLabel}`,
        `Records   : ${filtered.length}`,
        divider,
        '',
      ]

      filtered.forEach((item, i) => {
        lines.push(`[${i + 1}]  ${fmtDate(item.created_at)} (${fmtDay(item.created_at)})  ${fmtTime(item.created_at)}`)
        if (item.category) lines.push(`     Category : ${item.category}`)
        if (item.title)    lines.push(`     Title    : ${item.title}`)

        const tableData = parseTableData(item.requirement_details)
        if (tableData) {
          const colWidths = tableData.columns.map((col, ci) =>
            Math.max(col.length, ...tableData.rows.map(r => (r[ci] || '').length), 4)
          )
          const border = '     +' + colWidths.map(w => '-'.repeat(w + 2)).join('+') + '+'
          const renderRow = (cells: string[]) =>
            '     | ' + cells.map((c, ci) => (c || '').padEnd(colWidths[ci])).join(' | ') + ' |'

          lines.push('     Table    :')
          lines.push(border)
          lines.push(renderRow(tableData.columns))
          lines.push(border)
          tableData.rows.forEach(row => lines.push(renderRow(row)))
          lines.push(border)
        } else {
          lines.push(`     Notes    :`)
          item.requirement_details.split('\n').forEach(l => lines.push(`       ${l}`))
        }

        lines.push('')
        if (i < filtered.length - 1) { lines.push(sep); lines.push('') }
      })

      const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' })
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `Notes_Appointments_${startDate}_to_${endDate}.txt`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)

      toast.success(`${filtered.length} record${filtered.length !== 1 ? 's' : ''} compiled and downloaded`)
      onClose()
    } catch {
      toast.error('Compilation failed')
    } finally {
      setCompiling(false)
    }
  }

  return (
    <DraggableModal title="Compile Notes and Appointments" onClose={onClose}>
      <form onSubmit={handleCompile} className="space-y-4">
        <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button
            type="submit" disabled={compiling}
            className="flex items-center gap-1.5 px-4 py-2 text-sm bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-60"
          >
            <FileDown size={14} />
            {compiling ? 'Compiling…' : 'Compile & Download'}
          </button>
        </div>
        <p className="text-xs text-gray-500">
          Select a date range to compile all notes (including archived) into a text file.
          Records will be sorted in chronological order.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Start Date</label>
            <input
              type="date"
              required
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-green-500"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">End Date</label>
            <input
              type="date"
              required
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-green-500"
              value={endDate}
              onChange={e => setEndDate(e.target.value)}
            />
          </div>
        </div>
      </form>
    </DraggableModal>
  )
}

// ── Main page ─────────────────────────────────────────────────────
export default function NotesAndAppointmentsPage() {
  const [items, setItems]               = useState<Note[]>([])
  const [loading, setLoading]           = useState(true)
  const [showArchived, setShowArchived] = useState(false)
  const [showForm, setShowForm]         = useState(false)
  const [editing, setEditing]           = useState<Note | null>(null)
  const [showCompile, setShowCompile]   = useState(false)
  const [expanded, setExpanded]         = useState<Set<number>>(new Set())

  const toggleExpand = (id: number) =>
    setExpanded(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await requirementsApi.list(showArchived)
      setItems(res.data)
    } catch {
      toast.error('Failed to load notes')
    } finally {
      setLoading(false)
    }
  }, [showArchived])

  useEffect(() => { load() }, [load])

  const handleSave = async (data: FormData) => {
    if (editing) {
      await requirementsApi.update(editing.id, {
        category: data.category || null,
        title: data.title || null,
        requirement_details: data.requirement_details,
      })
      toast.success('Note updated')
    } else {
      await requirementsApi.create({
        category: data.category || null,
        title: data.title || null,
        requirement_details: data.requirement_details,
      })
      toast.success('Note added')
    }
    await load()
  }

  const handleRestore = async (item: Note) => {
    try {
      await requirementsApi.restore(item.id)
      toast.success('Note restored')
      await load()
    } catch { toast.error('Failed to restore') }
  }

  const handleDelete = async (item: Note) => {
    if (!confirm('Permanently delete this note? This cannot be undone.')) return
    try {
      await requirementsApi.delete(item.id)
      toast.success('Note deleted')
      await load()
    } catch { toast.error('Failed to delete') }
  }

  const handleArchive = async (item: Note) => {
    if (!confirm('Archive this note?')) return
    try {
      await requirementsApi.archive(item.id)
      toast.success('Note archived')
      await load()
    } catch {
      toast.error('Failed to archive')
    }
  }

  const openNew  = () => { setEditing(null); setShowForm(true) }
  const openEdit = (item: Note) => { setEditing(item); setShowForm(true) }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ClipboardCheck size={22} className="text-blue-600" />
          <h2 className="text-xl font-bold text-gray-800">Notes and Appointments</h2>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-sm text-gray-500 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={e => setShowArchived(e.target.checked)}
              className="accent-blue-600"
            />
            Show archived
          </label>
          <button
            onClick={openNew}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >
            <Plus size={14} /> New Note
          </button>
        </div>
      </div>

      {/* Table */}
      <DualScrollX className="bg-white rounded-xl border border-gray-200">
        {loading ? (
          <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-gray-400 text-sm">
            No notes yet. Click "New Note" to get started.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                <th className="px-4 py-3 text-left w-6">#</th>
                <th className="px-4 py-3 text-left whitespace-nowrap">Date / Time</th>
                <th className="px-4 py-3 text-left whitespace-nowrap">Category</th>
                <th className="px-4 py-3 text-left w-3/4">Notes</th>
                <th className="px-4 py-3 text-center whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map((item, i) => (
                <tr key={item.id} className={`hover:bg-gray-50 align-top ${item.is_archived ? 'opacity-50' : ''}`}>
                  <td className="px-4 py-3 text-gray-400">{i + 1}</td>
                  <td className="px-4 py-3 text-gray-600 whitespace-nowrap">
                    <div className="text-gray-700 font-medium">{fmtDate(item.created_at)} ({fmtDay(item.created_at)})</div>
                    <div className="text-gray-400 text-xs mt-0.5">{fmtTime(item.created_at)}</div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {item.category ? (
                      <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${CATEGORY_STYLES[item.category as Category] ?? 'bg-gray-100 text-gray-600'}`}>
                        {item.category}
                      </span>
                    ) : '—'}
                  </td>
                  <td className="px-4 py-3 text-gray-800 w-3/4">
                    <NoteDisplay
                      item={item}
                      isOpen={expanded.has(item.id)}
                      onToggle={() => toggleExpand(item.id)}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-center gap-2">
                      {!item.is_archived && (
                        <>
                          <button
                            onClick={() => openEdit(item)}
                            title="Edit"
                            className="p-1.5 text-blue-600 border border-blue-200 rounded hover:bg-blue-50"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            onClick={() => handleArchive(item)}
                            title="Archive"
                            className="p-1.5 text-orange-600 border border-orange-200 rounded hover:bg-orange-50"
                          >
                            <Archive size={13} />
                          </button>
                        </>
                      )}
                      {item.is_archived && (
                        <>
                          <button onClick={() => handleRestore(item)} title="Restore"
                            className="p-1.5 text-green-700 border border-green-200 rounded hover:bg-green-50">
                            <RotateCcw size={13} />
                          </button>
                          <button onClick={() => handleDelete(item)} title="Delete permanently"
                            className="p-1.5 text-red-600 border border-red-200 rounded hover:bg-red-50">
                            <Trash2 size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {/* Footer — Compile button */}
        <div className="px-4 py-3 border-t border-gray-100 flex items-center justify-end">
          <button
            onClick={() => setShowCompile(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-green-600 text-white rounded-lg hover:bg-green-700"
          >
            <FileDown size={14} /> Compile
          </button>
        </div>
      </DualScrollX>

      {showForm && (
        <NoteForm
          initial={editing ?? undefined}
          onSave={handleSave}
          onClose={() => { setShowForm(false); setEditing(null) }}
        />
      )}

      {showCompile && (
        <CompileModal onClose={() => setShowCompile(false)} />
      )}
    </div>
  )
}
