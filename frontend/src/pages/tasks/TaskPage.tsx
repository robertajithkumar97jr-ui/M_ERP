import { useState, useEffect, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import toast from 'react-hot-toast'
import { tasksApi } from '../../api'
import { useAuthStore } from '../../store/authStore'
import { useTaskBadgeStore } from '../../store/taskBadgeStore'
import { Plus, Send, CheckCircle, Archive, Edit2, RotateCcw, Trash2, ArrowRight, AlignLeft, Table2, ChevronDown, Search, LayoutList, GitBranch } from 'lucide-react'
import { DraggableModal } from '../../components/ui/DraggableModal'
import WorkflowTaskSection from './WorkflowTaskSection'
import DualScrollX from '../../components/DualScrollX'

// ── Types ─────────────────────────────────────────────────────────
interface Round {
  id: number
  round_number: number
  assigned_by_id: number
  assigned_by_name: string
  assigned_to_id: number
  assigned_to_name: string
  assigned_to_department: string
  assigned_at: string
  due_date: string | null
  completed_at: string | null
  remarks: string | null
  status: 'pending' | 'completed'
}

interface Task {
  id: number
  code: string
  title: string
  description: string | null
  created_by: number
  created_by_name: string
  created_at: string
  due_date: string | null
  is_archived: boolean
  status: 'draft' | 'assigned' | 'returned' | 'archived'
  rounds: Round[]
  latest_round: Round | null
  pending_rounds: Round[]
}

interface AssignedItem {
  round: Round
  task: Task
}

interface AssignableUser {
  id: number
  full_name: string
  department: string
  role: string
}

// ── Table support ─────────────────────────────────────────────────
type TableData = {
  __note_type: 'table'
  columns: string[]
  rows: string[][]
}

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

// ── Renders stored text or table content ──────────────────────────
function DescDisplay({ content, compact }: { content: string | null | undefined; compact?: boolean }) {
  if (!content) return null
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
  return <div className={compact ? 'text-xs text-gray-500 mt-1 line-clamp-2' : 'text-xs text-gray-500 mt-1'}>{content}</div>
}

// ── Inline text-or-table toggle ───────────────────────────────────
type InputMode = 'text' | 'col-count' | 'table'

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

// ── Multi-user selector ───────────────────────────────────────────
function UserMultiSelect({
  users, selected, onChange, placeholder = '— Select people —', currentUserId,
}: {
  users: AssignableUser[]
  selected: number[]
  onChange: (ids: number[]) => void
  placeholder?: string
  currentUserId?: number
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [coords, setCoords] = useState<{ top: number; left: number; width: number } | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const reposition = useCallback(() => {
    const rect = btnRef.current?.getBoundingClientRect()
    if (rect) setCoords({ top: rect.bottom + 4, left: rect.left, width: rect.width })
  }, [])

  const toggleOpen = () => {
    if (open) { setOpen(false); return }
    reposition()
    setSearch('')
    setOpen(true)
  }

  useEffect(() => {
    if (!open) return
    const handleClick = (e: MouseEvent) => {
      const target = e.target as Node
      if (btnRef.current?.contains(target)) return
      if (panelRef.current?.contains(target)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, reposition])

  const toggle = (id: number) =>
    onChange(selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id])

  const labelFor = (u: AssignableUser) => u.id === currentUserId ? 'Assign to Myself' : u.full_name

  const selectedUsers = users.filter(u => selected.includes(u.id))
  const q = search.trim().toLowerCase()
  const filteredUsers = (q
    ? users.filter(u => u.full_name.toLowerCase().includes(q) || u.department.toLowerCase().includes(q) || (u.id === currentUserId && 'assign to myself'.includes(q)))
    : users
  ).slice().sort((a, b) => (a.id === currentUserId ? -1 : b.id === currentUserId ? 1 : 0))

  return (
    <div className="relative">
      <button ref={btnRef} type="button" onClick={toggleOpen}
        className="input w-full text-left min-h-[38px] flex flex-wrap items-center gap-1 pr-7">
        {selectedUsers.length === 0
          ? <span className="text-gray-400 text-sm">{placeholder}</span>
          : selectedUsers.map(u => (
            <span key={u.id} className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-100 text-blue-700 text-xs rounded-full font-medium">
              {labelFor(u)}
              <span role="button" onClick={e => { e.stopPropagation(); toggle(u.id) }}
                className="text-blue-400 hover:text-blue-800 cursor-pointer leading-none">×</span>
            </span>
          ))
        }
        <ChevronDown size={13} className="text-gray-400 absolute right-2.5 top-1/2 -translate-y-1/2 flex-shrink-0 pointer-events-none" />
      </button>
      {open && coords && createPortal(
        <div ref={panelRef} style={{ position: 'fixed', top: coords.top, left: coords.left, width: coords.width }}
          className="z-[1000] bg-white border border-gray-200 rounded-lg shadow-lg max-h-64 flex flex-col overflow-hidden">
          <div className="p-1.5 border-b border-gray-100 flex-shrink-0 relative">
            <Search size={13} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
            <input
              type="text"
              autoFocus
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search people…"
              className="w-full pl-7 pr-2 py-1.5 text-sm border border-gray-200 rounded focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
          </div>
          <div className="overflow-y-auto">
            {filteredUsers.map(u => {
              const isSelf = u.id === currentUserId
              return (
                <label key={u.id} className={`flex items-center gap-2.5 px-3 py-2 hover:bg-gray-50 cursor-pointer ${isSelf ? 'bg-blue-50/60 border-b border-gray-100' : ''}`}>
                  <input type="checkbox" checked={selected.includes(u.id)} onChange={() => toggle(u.id)} className="accent-blue-600" />
                  <div>
                    <div className={`text-sm font-medium ${isSelf ? 'text-blue-700' : 'text-gray-800'}`}>{labelFor(u)}</div>
                    <div className="text-xs text-gray-400">{isSelf ? `${u.full_name} · ${u.department}` : u.department}</div>
                  </div>
                </label>
              )
            })}
            {filteredUsers.length === 0 && (
              <div className="px-3 py-2 text-xs text-gray-400">
                {users.length === 0 ? 'No users available' : 'No matching people'}
              </div>
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}

// ── Co-assignee panel: who else got same wave + their replies ─────
function WavePanel({ task, roundNumber, excludeUserId }: {
  task: Task
  roundNumber: number
  excludeUserId?: number
}) {
  const sameWave = task.rounds.filter(r => r.round_number === roundNumber)
  const others = sameWave.filter(r => r.assigned_to_id !== excludeUserId)
  if (others.length === 0) return null

  const completedOthers = others.filter(r => r.status === 'completed')
  const pendingOthers = others.filter(r => r.status === 'pending')

  return (
    <div className="mt-2 p-2.5 bg-amber-50 border border-amber-100 rounded-lg text-xs">
      <div className="font-semibold text-amber-800 mb-1.5">
        Round {roundNumber} was sent to {sameWave.length} people:
      </div>
      {pendingOthers.length > 0 && (
        <div className="text-amber-700 mb-1.5">
          Awaiting reply: {pendingOthers.map(r => r.assigned_to_name).join(', ')}
        </div>
      )}
      {completedOthers.length > 0 && (
        <div className="space-y-1.5">
          {completedOthers.map(r => (
            <div key={r.id} className="pl-2 border-l-2 border-green-300">
              <div className="text-green-700 font-medium">
                {r.assigned_to_name} replied on {fmtDate(r.completed_at)}:
              </div>
              {r.remarks
                ? parseTableData(r.remarks)
                  ? <DescDisplay content={r.remarks} />
                  : <div className="text-gray-600 italic mt-0.5">"{r.remarks}"</div>
                : <div className="text-gray-400 italic mt-0.5">No remarks</div>
              }
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Status badge ──────────────────────────────────────────────────
const STATUS_STYLE: Record<string, string> = {
  draft:    'bg-gray-100 text-gray-600',
  assigned: 'bg-blue-100 text-blue-700',
  returned: 'bg-green-100 text-green-700',
  archived: 'bg-gray-100 text-gray-400',
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold uppercase ${STATUS_STYLE[status] ?? 'bg-gray-100 text-gray-500'}`}>
      {status}
    </span>
  )
}

export function fmtDate(d: string | null | undefined) {
  if (!d) return '—'
  return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

// ── Round history — grouped by wave ──────────────────────────────
function RoundHistory({ rounds }: { rounds: Round[] }) {
  const [open, setOpen] = useState(false)
  if (rounds.length === 0) return null

  const groups: Record<number, Round[]> = {}
  for (const r of rounds) {
    if (!groups[r.round_number]) groups[r.round_number] = []
    groups[r.round_number].push(r)
  }
  const roundNums = Object.keys(groups).map(Number).sort((a, b) => a - b)

  return (
    <div className="mt-2 border-t border-gray-100 pt-2">
      <button onClick={() => setOpen(o => !o)}
        className="text-xs text-blue-600 hover:underline flex items-center gap-1">
        <RotateCcw size={11} /> {rounds.length} round{rounds.length > 1 ? 's' : ''} {open ? '▲' : '▼'}
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          {roundNums.map(rn => {
            const wave = groups[rn]
            const allDone = wave.every(r => r.status === 'completed')
            const pendingCount = wave.filter(r => r.status === 'pending').length
            return (
              <div key={rn} className="text-xs bg-gray-50 rounded p-2 border border-gray-100">
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="font-semibold text-gray-700">Round {rn}</span>
                  {allDone
                    ? <span className="px-1.5 py-0.5 rounded bg-green-50 text-green-700 text-[10px] font-medium">all completed</span>
                    : <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 text-[10px] font-medium">{pendingCount} pending</span>
                  }
                </div>
                <div className="space-y-1.5">
                  {wave.map(r => (
                    <div key={r.id} className={`pl-2 border-l-2 ${r.status === 'completed' ? 'border-green-300' : 'border-blue-300'}`}>
                      <div className="text-gray-600">
                        <span className="font-medium text-gray-800">{r.assigned_to_name}</span>
                        {' '}({r.assigned_to_department})
                        <span className={`ml-1.5 px-1 py-0.5 rounded text-[10px] font-medium ${r.status === 'pending' ? 'bg-blue-50 text-blue-600' : 'bg-green-50 text-green-700'}`}>
                          {r.status}
                        </span>
                      </div>
                      <div className="text-gray-400 mt-0.5">By: {r.assigned_by_name} · Due: {fmtDate(r.due_date)}</div>
                      {r.status === 'completed' && (
                        <>
                          <div className="text-gray-400 mt-0.5">
                            Completed: <span className="text-green-700">{fmtDate(r.completed_at)}</span>
                          </div>
                          {r.remarks && (
                            parseTableData(r.remarks)
                              ? <div className="mt-0.5"><span className="text-gray-400">Remarks:</span><DescDisplay content={r.remarks} /></div>
                              : <div className="text-gray-400 mt-0.5">Remarks: <span className="text-gray-700 italic">"{r.remarks}"</span></div>
                          )}
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

const Modal = DraggableModal

// ── Task Flow Chart ───────────────────────────────────────────────
export function FlowArrow() {
  return (
    <div className="flex flex-col items-center my-1 pointer-events-none select-none">
      <div className="w-px h-6 bg-gray-300" />
      <svg width="14" height="9" viewBox="0 0 14 9" className="fill-gray-300">
        <path d="M7 9L0 0h14L7 9z" />
      </svg>
    </div>
  )
}

export function FlowNode({
  label, sublabel, isCompleted, isOrigin, isPending, completedAt,
}: {
  label: string
  sublabel?: string
  isCompleted?: boolean
  isOrigin?: boolean
  isPending?: boolean
  completedAt?: string | null
}) {
  if (isOrigin) {
    return (
      <div className="rounded-xl border-2 border-blue-700 bg-blue-600 text-white px-5 py-3 text-center min-w-[140px] max-w-[200px] shadow-md">
        <div className="text-[10px] font-semibold tracking-widest opacity-75 mb-0.5 uppercase">Originator</div>
        <div className="font-bold text-sm leading-tight">{label}</div>
      </div>
    )
  }
  if (isCompleted) {
    return (
      <div className="rounded-xl border-2 border-red-800 bg-red-600 px-5 py-3 text-center min-w-[140px] max-w-[200px] shadow-md">
        <div className="font-bold text-sm leading-tight text-yellow-300">{label}</div>
        {sublabel && <div className="text-[11px] text-yellow-200/70 mt-0.5">{sublabel}</div>}
        <div className="flex items-center justify-center gap-1 mt-1.5">
          <CheckCircle size={11} className="text-yellow-300" />
          <span className="text-[11px] text-yellow-300 font-medium">
            Done{completedAt ? ` · ${fmtDate(completedAt)}` : ''}
          </span>
        </div>
      </div>
    )
  }
  return (
    <div className="rounded-xl border-2 border-blue-300 bg-white text-gray-800 px-5 py-3 text-center min-w-[140px] max-w-[200px] shadow-sm">
      <div className="font-bold text-sm leading-tight">{label}</div>
      {sublabel && <div className="text-[11px] text-gray-400 mt-0.5">{sublabel}</div>}
      <div className="text-[11px] text-orange-500 font-medium mt-1.5">⏳ Pending</div>
    </div>
  )
}

function TaskFlowChart({ task }: { task: Task }) {
  const groups: Record<number, Round[]> = {}
  for (const r of task.rounds) {
    if (!groups[r.round_number]) groups[r.round_number] = []
    groups[r.round_number].push(r)
  }
  const roundNums = Object.keys(groups).map(Number).sort((a, b) => a - b)

  return (
    <div className="overflow-auto">
      {/* Task header summary */}
      <div className="mb-5 p-3 bg-gray-50 rounded-lg border border-gray-200 text-center">
        <div className="font-mono text-xs text-gray-400">{task.code}</div>
        <div className="font-bold text-gray-800 mt-0.5">{task.title}</div>
        {task.description && !parseTableData(task.description) && (
          <div className="text-xs text-gray-500 mt-1 line-clamp-2">{task.description}</div>
        )}
        <div className="flex items-center justify-center gap-4 mt-2 text-xs text-gray-400">
          <span>Created: {fmtDate(task.created_at?.slice(0, 10))}</span>
          {task.due_date && <span>Due: {fmtDate(task.due_date)}</span>}
        </div>
      </div>

      {/* Flow diagram */}
      <div className="flex flex-col items-center pb-4 min-w-[320px]">
        {/* Originator node */}
        <FlowNode label={task.created_by_name} isOrigin />

        {roundNums.length === 0 ? (
          <div className="mt-5 text-sm text-gray-400 italic">No assignments yet — task is a draft.</div>
        ) : (
          roundNums.map(rn => (
            <div key={rn} className="flex flex-col items-center w-full">
              <FlowArrow />
              <div className="text-[10px] text-gray-400 font-semibold tracking-wider uppercase mb-2">
                Round {rn}
              </div>
              <div className="flex flex-row flex-wrap justify-center gap-3">
                {groups[rn].map(r => (
                  <FlowNode
                    key={r.id}
                    label={r.assigned_to_name}
                    sublabel={r.assigned_to_department}
                    isCompleted={r.status === 'completed'}
                    isPending={r.status === 'pending'}
                    completedAt={r.completed_at}
                  />
                ))}
              </div>
            </div>
          ))
        )}

        {/* Closed / archived terminal */}
        {task.is_archived && roundNums.length > 0 && (
          <>
            <FlowArrow />
            <div className="rounded-xl border-2 border-gray-500 bg-gray-600 text-white px-5 py-3 text-center min-w-[140px] shadow-md">
              <div className="font-bold text-sm">CLOSED</div>
              <div className="text-xs text-gray-300 mt-0.5">Task Archived</div>
            </div>
          </>
        )}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap justify-center gap-4 mt-3 pt-3 border-t border-gray-100 text-xs text-gray-500">
        <div className="flex items-center gap-1.5">
          <div className="w-4 h-4 rounded bg-blue-600 border-2 border-blue-700" />
          <span>Originator</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-4 h-4 rounded bg-red-600 border-2 border-red-800" />
          <span className="text-yellow-600 font-medium">Completed</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-4 h-4 rounded bg-white border-2 border-blue-300" />
          <span>Pending</span>
        </div>
      </div>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────
export default function TaskPage() {
  const { user } = useAuthStore()
  const myUserId = user?.id
  const isAdmin = user?.role === 'admin'
  const canCreateWorkflow = user?.department === 'Sales' || isAdmin

  const [tab, setTab] = useState<'my' | 'assigned' | 'all' | 'workflow'>('my')
  const [showWorkflowCreate, setShowWorkflowCreate] = useState(false)
  const [statusFilter, setStatusFilter] = useState<'active' | 'archived'>('active')
  const [allStatusFilter, setAllStatusFilter] = useState<'active' | 'archived'>('active')
  const [data, setData] = useState<{ my_tasks: Task[]; assigned_to_me: AssignedItem[] } | null>(null)
  const [allTasks, setAllTasks] = useState<Task[] | null>(null)
  const [assignableUsers, setAssignableUsers] = useState<AssignableUser[]>([])
  const [loading, setLoading] = useState(false)
  const [allLoading, setAllLoading] = useState(false)

  // modals
  const [showCreate, setShowCreate] = useState(false)
  const [editTask, setEditTask] = useState<Task | null>(null)
  const [pushTask, setPushTask] = useState<Task | null>(null)
  const [completeItem, setCompleteItem] = useState<AssignedItem | null>(null)
  const [flowTask, setFlowTask] = useState<Task | null>(null)

  // create form
  const [createForm, setCreateForm] = useState({ title: '', description: '', due_date: '' })
  const [createAssignTo, setCreateAssignTo] = useState<number[]>([])
  const [createDescMode, setCreateDescMode] = useState<InputMode>('text')
  const [createDescColCount, setCreateDescColCount] = useState(3)
  const [createDescTableData, setCreateDescTableData] = useState<TableData>(() => makeEmptyTable(3))

  // edit form
  const [editForm, setEditForm] = useState({ title: '', description: '', due_date: '' })
  const [editAssignTo, setEditAssignTo] = useState<number[]>([])
  const [editDescMode, setEditDescMode] = useState<InputMode>('text')
  const [editDescColCount, setEditDescColCount] = useState(3)
  const [editDescTableData, setEditDescTableData] = useState<TableData>(() => makeEmptyTable(3))

  // push form
  const [pushAssignTo, setPushAssignTo] = useState<number[]>([])
  const [pushDueDate, setPushDueDate] = useState('')

  // complete form
  const [completeForm, setCompleteForm] = useState({
    completed_at: '',
    remarks: '',
    next_action: 'complete' as 'complete' | 'forward' | 'close',
    forward_due_date: '',
  })
  const [completeForwardTo, setCompleteForwardTo] = useState<number[]>([])
  const [completeRemarksMode, setCompleteRemarksMode] = useState<InputMode>('text')
  const [completeRemarksColCount, setCompleteRemarksColCount] = useState(3)
  const [completeRemarksTableData, setCompleteRemarksTableData] = useState<TableData>(() => makeEmptyTable(3))

  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [tasksRes, usersRes] = await Promise.all([
        tasksApi.list(),
        tasksApi.assignableUsers(),
      ])
      setData(tasksRes.data)
      setAssignableUsers(usersRes.data ?? [])
      useTaskBadgeStore.getState().setCount((tasksRes.data.assigned_to_me ?? []).length)
    } catch {
      toast.error('Failed to load tasks')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadAll = useCallback(async () => {
    setAllLoading(true)
    try {
      const res = await tasksApi.listAll()
      setAllTasks(res.data ?? [])
    } catch {
      toast.error('Failed to load all tasks')
    } finally {
      setAllLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (tab === 'all' && isAdmin && allTasks === null) loadAll()
  }, [tab, isAdmin, allTasks, loadAll])

  const myTasksFiltered = (data?.my_tasks ?? []).filter(t =>
    statusFilter === 'active' ? !t.is_archived : t.is_archived
  )

  const resetCreateForm = () => {
    setCreateForm({ title: '', description: '', due_date: '' })
    setCreateAssignTo([])
    setCreateDescMode('text')
    setCreateDescTableData(makeEmptyTable(3))
  }

  // ── Create ─────────────────────────────────────────────────────
  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!createForm.title.trim()) { toast.error('Title is required'); return }
    setBusy(true)
    try {
      const description = createDescMode === 'table'
        ? JSON.stringify(createDescTableData)
        : createForm.description.trim() || undefined
      await tasksApi.create({
        title: createForm.title.trim(),
        description,
        due_date: createForm.due_date || undefined,
        assigned_to: createAssignTo.length > 0 ? createAssignTo : undefined,
      })
      toast.success('Task created')
      setShowCreate(false)
      resetCreateForm()
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to create task')
    } finally { setBusy(false) }
  }

  // ── Edit ────────────────────────────────────────────────────────
  const openEdit = (t: Task) => {
    const existingTable = parseTableData(t.description)
    setEditForm({ title: t.title, description: existingTable ? '' : (t.description ?? ''), due_date: t.due_date ?? '' })
    setEditDescMode(existingTable ? 'table' : 'text')
    setEditDescTableData(existingTable ?? makeEmptyTable(3))
    setEditDescColCount(3)
    setEditAssignTo([])
    setEditTask(t)
  }

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editTask) return
    setBusy(true)
    try {
      const description = editDescMode === 'table'
        ? JSON.stringify(editDescTableData)
        : editForm.description.trim() || undefined
      await tasksApi.update(editTask.id, {
        title: editForm.title.trim(),
        description,
        due_date: editForm.due_date || undefined,
        assigned_to: editTask.rounds.length === 0 && editAssignTo.length > 0 ? editAssignTo : undefined,
      })
      toast.success('Task updated')
      setEditTask(null)
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to update task')
    } finally { setBusy(false) }
  }

  // ── Archive ─────────────────────────────────────────────────────
  const handleArchive = async (t: Task) => {
    if (!confirm(`Archive "${t.title}"? It will no longer be active.`)) return
    try {
      await tasksApi.archive(t.id)
      toast.success('Task archived')
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to archive task')
    }
  }

  const handleRestoreTask = async (t: Task) => {
    try {
      await tasksApi.restore(t.id)
      toast.success('Task restored')
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to restore task')
    }
  }

  const handleDeleteTask = async (t: Task) => {
    if (!confirm(`Permanently delete "${t.title}"? This cannot be undone.`)) return
    try {
      await tasksApi.deleteTask(t.id)
      toast.success('Task deleted')
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to delete task')
    }
  }

  // ── Push ────────────────────────────────────────────────────────
  const openPush = (t: Task) => {
    setPushAssignTo([])
    setPushDueDate(t.due_date ?? '')
    setPushTask(t)
  }

  const handlePush = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pushTask) return
    if (pushAssignTo.length === 0) { toast.error('Select at least one assignee'); return }
    setBusy(true)
    try {
      await tasksApi.push(pushTask.id, {
        assigned_to: pushAssignTo,
        due_date: pushDueDate || undefined,
      })
      toast.success('Task assigned')
      setPushTask(null)
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to push task')
    } finally { setBusy(false) }
  }

  // ── Complete ────────────────────────────────────────────────────
  const openComplete = (item: AssignedItem) => {
    setCompleteForm({
      completed_at: new Date().toISOString().slice(0, 10),
      remarks: '',
      next_action: 'complete',
      forward_due_date: '',
    })
    setCompleteForwardTo([])
    setCompleteRemarksMode('text')
    setCompleteRemarksTableData(makeEmptyTable(3))
    setCompleteRemarksColCount(3)
    setCompleteItem(item)
  }

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!completeItem || !completeForm.completed_at) { toast.error('Completion date is required'); return }
    if (completeForm.next_action === 'forward' && completeForwardTo.length === 0) {
      toast.error('Select at least one person to forward to'); return
    }
    setBusy(true)
    try {
      const remarks = completeRemarksMode === 'table'
        ? JSON.stringify(completeRemarksTableData)
        : completeForm.remarks.trim() || undefined
      const payload: Record<string, unknown> = {
        completed_at: completeForm.completed_at,
        remarks,
      }
      if (completeForm.next_action === 'forward') {
        payload.forward_to = completeForwardTo
        if (completeForm.forward_due_date) payload.forward_due_date = completeForm.forward_due_date
      } else if (completeForm.next_action === 'close') {
        payload.close_task = true
      }
      await tasksApi.complete(completeItem.task.id, payload)
      const msg = completeForm.next_action === 'forward'
        ? 'Task completed and forwarded'
        : completeForm.next_action === 'close'
        ? 'Task completed and closed'
        : 'Task marked as complete'
      toast.success(msg)
      setCompleteItem(null)
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to complete task')
    } finally { setBusy(false) }
  }

  // ── Render ───────────────────────────────────────────────────────
  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-gray-800">Task Manager</h1>
        <div className="flex items-center gap-2">
          <button onClick={() => setShowCreate(true)} className="btn-primary flex items-center gap-1.5">
            <Plus size={15} /> New Task
          </button>
          {canCreateWorkflow && (
            <button onClick={() => { setTab('workflow'); setShowWorkflowCreate(true) }}
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-purple-600 text-white rounded-lg hover:bg-purple-700">
              <GitBranch size={15} /> Workflow Task
            </button>
          )}
        </div>
      </div>

      {/* Tab bar */}
      <div className="flex gap-1 border-b border-gray-200">
        <button onClick={() => setTab('my')}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px ${tab === 'my' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
          My Tasks
          {data && (
            <span className="ml-2 text-xs bg-gray-100 text-gray-600 rounded-full px-1.5 py-0.5">
              {data.my_tasks.filter(t => !t.is_archived).length}
            </span>
          )}
        </button>
        <button onClick={() => setTab('assigned')}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px ${tab === 'assigned' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
          Assigned to Me
          {data?.assigned_to_me.length ? (
            <span className="ml-2 text-xs bg-orange-100 text-orange-600 rounded-full px-1.5 py-0.5 font-semibold">
              {data.assigned_to_me.length}
            </span>
          ) : null}
        </button>
        <button onClick={() => setTab('workflow')}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px flex items-center gap-1.5 ${tab === 'workflow' ? 'border-purple-600 text-purple-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
          <GitBranch size={13} /> Workflow Tasks
        </button>
        {isAdmin && (
          <button onClick={() => setTab('all')}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px flex items-center gap-1.5 ${tab === 'all' ? 'border-purple-600 text-purple-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
            <LayoutList size={13} /> All Tasks
            {allTasks !== null && (
              <span className="ml-1 text-xs bg-purple-100 text-purple-700 rounded-full px-1.5 py-0.5 font-semibold">
                {allTasks.filter(t => !t.is_archived).length}
              </span>
            )}
          </button>
        )}
      </div>

      {loading ? (
        <div className="text-center py-12 text-gray-400 text-sm">Loading…</div>
      ) : (
        <>
          {/* ── MY TASKS TAB ─────────────────────────────────── */}
          {tab === 'my' && (
            <div className="space-y-4">
              <div className="flex gap-2">
                {(['active', 'archived'] as const).map(f => (
                  <button key={f} onClick={() => setStatusFilter(f)}
                    className={`px-3 py-1 text-xs rounded-full border font-medium transition-colors ${statusFilter === f ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-500 hover:bg-gray-50'}`}>
                    {f.charAt(0).toUpperCase() + f.slice(1)}
                  </button>
                ))}
              </div>
              {myTasksFiltered.length === 0 ? (
                <div className="bg-white rounded-xl border border-gray-200 p-10 text-center text-gray-400 text-sm">
                  No {statusFilter} tasks. {statusFilter === 'active' && 'Create one to get started.'}
                </div>
              ) : (
                <div className="space-y-3">
                  {myTasksFiltered.map(task => (
                    <TaskCard key={task.id} task={task} myUserId={myUserId} isAdmin={isAdmin}
                      onEdit={openEdit} onPush={openPush} onArchive={handleArchive}
                      onRestore={handleRestoreTask} onDelete={handleDeleteTask}
                      onViewFlow={setFlowTask} />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── ASSIGNED TO ME TAB ───────────────────────────── */}
          {tab === 'assigned' && (
            <div className="space-y-3">
              {(data?.assigned_to_me ?? []).length === 0 ? (
                <div className="bg-white rounded-xl border border-gray-200 p-10 text-center text-gray-400 text-sm">
                  No tasks currently assigned to you.
                </div>
              ) : (
                (data?.assigned_to_me ?? []).map(item => (
                  <AssignedCard key={item.round.id} item={item} onComplete={openComplete} onViewFlow={setFlowTask} />
                ))
              )}
            </div>
          )}

          {/* ── ALL TASKS TAB (admin only) ───────────────────── */}
          {tab === 'all' && isAdmin && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex gap-2">
                  {(['active', 'archived'] as const).map(f => (
                    <button key={f} onClick={() => setAllStatusFilter(f)}
                      className={`px-3 py-1 text-xs rounded-full border font-medium transition-colors ${allStatusFilter === f ? 'bg-purple-600 text-white border-purple-600' : 'border-gray-300 text-gray-500 hover:bg-gray-50'}`}>
                      {f.charAt(0).toUpperCase() + f.slice(1)}
                    </button>
                  ))}
                </div>
                <button onClick={loadAll}
                  className="text-xs text-purple-600 hover:underline flex items-center gap-1">
                  <RotateCcw size={11} /> Refresh
                </button>
              </div>
              {allLoading ? (
                <div className="text-center py-12 text-gray-400 text-sm">Loading…</div>
              ) : (() => {
                const filtered = (allTasks ?? []).filter(t =>
                  allStatusFilter === 'active' ? !t.is_archived : t.is_archived
                )
                return filtered.length === 0 ? (
                  <div className="bg-white rounded-xl border border-gray-200 p-10 text-center text-gray-400 text-sm">
                    No {allStatusFilter} tasks found.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filtered.map(task => (
                      <AllTaskCard key={task.id} task={task} onViewFlow={setFlowTask} />
                    ))}
                  </div>
                )
              })()}
            </div>
          )}

          {/* ── WORKFLOW TASKS TAB ───────────────────────────── */}
          {tab === 'workflow' && (
            <WorkflowTaskSection
              canCreate={canCreateWorkflow}
              showCreate={showWorkflowCreate}
              onCreateClose={() => setShowWorkflowCreate(false)}
              onOpenCreate={() => setShowWorkflowCreate(true)}
            />
          )}
        </>
      )}

      {/* ── CREATE MODAL ──────────────────────────────────────────── */}
      {showCreate && (
        <Modal title="New Task" onClose={() => { setShowCreate(false); resetCreateForm() }}>
          <form onSubmit={handleCreate} className="space-y-3">
            <div className="flex gap-3 pb-2 border-b border-gray-100">
              <button type="submit" className="btn-primary flex-1 flex items-center justify-center gap-2" disabled={busy}>
                <Send size={14} /> {busy ? 'Creating…' : createAssignTo.length > 0 ? 'Create & Assign' : 'Create as Draft'}
              </button>
              <button type="button" onClick={() => { setShowCreate(false); resetCreateForm() }}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
            </div>
            <div>
              <label className="label-sm">Title *</label>
              <input className="input" value={createForm.title}
                onChange={e => setCreateForm(f => ({ ...f, title: e.target.value }))} required />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="label-sm mb-0">Description</label>
                <FieldModeBar mode={createDescMode} onText={() => setCreateDescMode('text')}
                  onTable={() => { if (createDescMode === 'text') setCreateDescMode('col-count') }} />
              </div>
              {createDescMode === 'text' && (
                <textarea className="input min-h-[80px] resize-none" value={createForm.description}
                  onChange={e => setCreateForm(f => ({ ...f, description: e.target.value }))} />
              )}
              {createDescMode === 'col-count' && (
                <div className="border rounded-lg p-3 bg-green-50 space-y-2">
                  <p className="text-xs text-gray-600">How many columns?</p>
                  <div className="flex items-center gap-2">
                    <input type="number" min={1} max={10} value={createDescColCount} autoFocus
                      className="w-20 border rounded px-2 py-1 text-sm text-center focus:outline-none focus:ring-2 focus:ring-green-500"
                      onChange={e => setCreateDescColCount(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setCreateDescTableData(makeEmptyTable(createDescColCount)); setCreateDescMode('table') } }}
                    />
                    <span className="text-xs text-gray-500">columns (max 10)</span>
                    <button type="button" onClick={() => { setCreateDescTableData(makeEmptyTable(createDescColCount)); setCreateDescMode('table') }}
                      className="px-3 py-1 text-xs bg-green-600 text-white rounded hover:bg-green-700">
                      Create Table →
                    </button>
                  </div>
                </div>
              )}
              {createDescMode === 'table' && (
                <TableEditor data={createDescTableData} onChange={setCreateDescTableData} />
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label-sm">Assign To</label>
                <UserMultiSelect users={assignableUsers} selected={createAssignTo} onChange={setCreateAssignTo} currentUserId={myUserId} />
                {assignableUsers.length === 0 && (
                  <p className="text-xs text-red-500 mt-1">No eligible users found.</p>
                )}
              </div>
              <div>
                <label className="label-sm">Due Date</label>
                <input type="date" className="input" value={createForm.due_date}
                  onChange={e => setCreateForm(f => ({ ...f, due_date: e.target.value }))} />
              </div>
            </div>
          </form>
        </Modal>
      )}

      {/* ── EDIT MODAL ────────────────────────────────────────────── */}
      {editTask && (
        <Modal title={`Edit Task — ${editTask.code}`} onClose={() => setEditTask(null)}>
          <form onSubmit={handleEdit} className="space-y-3">
            <div className="flex gap-3 pb-2 border-b border-gray-100">
              <button type="submit" className="btn-primary flex-1" disabled={busy}>
                {busy ? 'Saving…' : editAssignTo.length > 0 ? 'Save & Assign' : 'Save Changes'}
              </button>
              <button type="button" onClick={() => setEditTask(null)}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
            </div>
            <div>
              <label className="label-sm">Title *</label>
              <input className="input" value={editForm.title}
                onChange={e => setEditForm(f => ({ ...f, title: e.target.value }))} required />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="label-sm mb-0">Description</label>
                <FieldModeBar mode={editDescMode} onText={() => setEditDescMode('text')}
                  onTable={() => { if (editDescMode === 'text') setEditDescMode('col-count') }} />
              </div>
              {editDescMode === 'text' && (
                <textarea className="input min-h-[80px] resize-none" value={editForm.description}
                  onChange={e => setEditForm(f => ({ ...f, description: e.target.value }))} />
              )}
              {editDescMode === 'col-count' && (
                <div className="border rounded-lg p-3 bg-green-50 space-y-2">
                  <p className="text-xs text-gray-600">How many columns?</p>
                  <div className="flex items-center gap-2">
                    <input type="number" min={1} max={10} value={editDescColCount} autoFocus
                      className="w-20 border rounded px-2 py-1 text-sm text-center focus:outline-none focus:ring-2 focus:ring-green-500"
                      onChange={e => setEditDescColCount(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setEditDescTableData(makeEmptyTable(editDescColCount)); setEditDescMode('table') } }}
                    />
                    <span className="text-xs text-gray-500">columns (max 10)</span>
                    <button type="button" onClick={() => { setEditDescTableData(makeEmptyTable(editDescColCount)); setEditDescMode('table') }}
                      className="px-3 py-1 text-xs bg-green-600 text-white rounded hover:bg-green-700">
                      Create Table →
                    </button>
                  </div>
                </div>
              )}
              {editDescMode === 'table' && (
                <TableEditor data={editDescTableData} onChange={setEditDescTableData} />
              )}
            </div>
            {editTask.rounds.length === 0 && (
              <div>
                <label className="label-sm">Assign To</label>
                <UserMultiSelect users={assignableUsers} selected={editAssignTo} onChange={setEditAssignTo} currentUserId={myUserId} />
                {assignableUsers.length === 0 && (
                  <p className="text-xs text-red-500 mt-1">No eligible users found.</p>
                )}
              </div>
            )}
            <div>
              <label className="label-sm">Due Date</label>
              <input type="date" className="input" value={editForm.due_date}
                onChange={e => setEditForm(f => ({ ...f, due_date: e.target.value }))} />
            </div>
          </form>
        </Modal>
      )}

      {/* ── PUSH / REASSIGN MODAL ─────────────────────────────────── */}
      {pushTask && (
        <Modal title={`Assign Next Round — ${pushTask.code}`} onClose={() => setPushTask(null)}>
          <div className="mb-4 p-3 bg-gray-50 rounded-lg border border-gray-100 text-sm">
            <div className="font-medium text-gray-800">{pushTask.title}</div>
            <DescDisplay content={pushTask.description} compact />
            {pushTask.rounds.length > 0 && (
              <div className="text-xs text-orange-600 mt-1 font-medium">
                Round {Math.max(...pushTask.rounds.map(r => r.round_number)) + 1}
              </div>
            )}
          </div>
          <form onSubmit={handlePush} className="space-y-3">
            <div className="flex gap-3 pb-2 border-b border-gray-100">
              <button type="submit" className="btn-primary flex-1 flex items-center justify-center gap-2" disabled={busy}>
                <Send size={14} /> {busy ? 'Assigning…' : `Assign to ${pushAssignTo.length || '…'} ${pushAssignTo.length === 1 ? 'person' : 'people'}`}
              </button>
              <button type="button" onClick={() => setPushTask(null)}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
            </div>
            <div>
              <label className="label-sm">Assign To *</label>
              <UserMultiSelect users={assignableUsers} selected={pushAssignTo} onChange={setPushAssignTo} currentUserId={myUserId} />
              {assignableUsers.length === 0 && (
                <p className="text-xs text-red-500 mt-1">No eligible users found.</p>
              )}
            </div>
            <div>
              <label className="label-sm">Due Date for this round</label>
              <input type="date" className="input" value={pushDueDate}
                onChange={e => setPushDueDate(e.target.value)} />
            </div>
          </form>
        </Modal>
      )}

      {/* ── COMPLETE MODAL ────────────────────────────────────────── */}
      {completeItem && (
        <Modal title={`Complete — ${completeItem.task.code}`} onClose={() => setCompleteItem(null)}>
          <div className="mb-4 p-3 bg-gray-50 rounded-lg border border-gray-100 text-sm">
            <div className="font-medium text-gray-800">{completeItem.task.title}</div>
            <DescDisplay content={completeItem.task.description} compact />
            <div className="text-xs text-gray-500 mt-2">
              Round {completeItem.round.round_number} · Assigned by: <span className="text-gray-700 font-medium">{completeItem.round.assigned_by_name}</span> · Due: {fmtDate(completeItem.round.due_date)}
            </div>
            <WavePanel task={completeItem.task} roundNumber={completeItem.round.round_number} excludeUserId={completeItem.round.assigned_to_id} />
          </div>
          <form onSubmit={handleComplete} className="space-y-3">
            <div className="flex gap-3 pb-2 border-b border-gray-100">
              <button type="submit" className="btn-primary flex-1 flex items-center justify-center gap-2" disabled={busy}>
                {completeForm.next_action === 'forward'
                  ? <><ArrowRight size={14} /> {busy ? 'Forwarding…' : `Complete & Forward to ${completeForwardTo.length || '…'}`}</>
                  : completeForm.next_action === 'close'
                  ? <><CheckCircle size={14} /> {busy ? 'Closing…' : 'Complete & Close Task'}</>
                  : <><CheckCircle size={14} /> {busy ? 'Submitting…' : 'Mark as Complete'}</>
                }
              </button>
              <button type="button" onClick={() => setCompleteItem(null)}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
            </div>
            <div>
              <label className="label-sm">Actual Completion Date *</label>
              <input type="date" className="input" value={completeForm.completed_at}
                onChange={e => setCompleteForm(f => ({ ...f, completed_at: e.target.value }))} required />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="label-sm mb-0">Remarks / Notes</label>
                <FieldModeBar mode={completeRemarksMode} onText={() => setCompleteRemarksMode('text')}
                  onTable={() => { if (completeRemarksMode === 'text') setCompleteRemarksMode('col-count') }} />
              </div>
              {completeRemarksMode === 'text' && (
                <textarea className="input min-h-[80px] resize-none" placeholder="Add your remarks or completion notes…"
                  value={completeForm.remarks}
                  onChange={e => setCompleteForm(f => ({ ...f, remarks: e.target.value }))} />
              )}
              {completeRemarksMode === 'col-count' && (
                <div className="border rounded-lg p-3 bg-green-50 space-y-2">
                  <p className="text-xs text-gray-600">How many columns?</p>
                  <div className="flex items-center gap-2">
                    <input type="number" min={1} max={10} value={completeRemarksColCount} autoFocus
                      className="w-20 border rounded px-2 py-1 text-sm text-center focus:outline-none focus:ring-2 focus:ring-green-500"
                      onChange={e => setCompleteRemarksColCount(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setCompleteRemarksTableData(makeEmptyTable(completeRemarksColCount)); setCompleteRemarksMode('table') } }}
                    />
                    <span className="text-xs text-gray-500">columns (max 10)</span>
                    <button type="button" onClick={() => { setCompleteRemarksTableData(makeEmptyTable(completeRemarksColCount)); setCompleteRemarksMode('table') }}
                      className="px-3 py-1 text-xs bg-green-600 text-white rounded hover:bg-green-700">
                      Create Table →
                    </button>
                  </div>
                </div>
              )}
              {completeRemarksMode === 'table' && (
                <TableEditor data={completeRemarksTableData} onChange={setCompleteRemarksTableData} />
              )}
            </div>
            <div>
              <label className="label-sm">What to do next?</label>
              <div className="mt-1.5 flex flex-col gap-2">
                {([
                  { value: 'complete', label: 'Mark complete only', desc: 'Task returns to creator to reassign or close' },
                  { value: 'forward', label: 'Forward to staff', desc: 'Complete and immediately assign to one or more people' },
                  { value: 'close', label: 'Close this task', desc: 'Mark as final completion — no further rounds' },
                ] as const).map(opt => (
                  <label key={opt.value}
                    className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${completeForm.next_action === opt.value ? 'border-blue-400 bg-blue-50' : 'border-gray-200 hover:bg-gray-50'}`}>
                    <input type="radio" name="next_action" value={opt.value} className="mt-0.5"
                      checked={completeForm.next_action === opt.value}
                      onChange={() => setCompleteForm(f => ({ ...f, next_action: opt.value }))} />
                    <div>
                      <div className="text-sm font-medium text-gray-800">{opt.label}</div>
                      <div className="text-xs text-gray-500">{opt.desc}</div>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            {completeForm.next_action === 'forward' && (
              <div className="space-y-3 pt-1">
                <div>
                  <label className="label-sm">Forward To *</label>
                  <UserMultiSelect users={assignableUsers} selected={completeForwardTo} onChange={setCompleteForwardTo} />
                </div>
                <div>
                  <label className="label-sm">Due Date for next round</label>
                  <input type="date" className="input" value={completeForm.forward_due_date}
                    onChange={e => setCompleteForm(f => ({ ...f, forward_due_date: e.target.value }))} />
                </div>
              </div>
            )}

          </form>
        </Modal>
      )}

      {/* ── FLOW CHART MODAL ──────────────────────────────────────── */}
      {flowTask && (
        <Modal
          title={
            <span className="flex items-center gap-2">
              <GitBranch size={15} className="text-blue-500" />
              Task Flow — {flowTask.code}
            </span>
          }
          onClose={() => setFlowTask(null)}
        >
          <TaskFlowChart task={flowTask} />
        </Modal>
      )}
    </div>
  )
}

// ── Task card (My Tasks) ──────────────────────────────────────────
function TaskCard({
  task, myUserId, isAdmin, onEdit, onPush, onArchive, onRestore, onDelete, onViewFlow,
}: {
  task: Task
  myUserId?: number
  isAdmin?: boolean
  onEdit: (t: Task) => void
  onPush: (t: Task) => void
  onArchive: (t: Task) => void
  onRestore?: (t: Task) => void
  onDelete?: (t: Task) => void
  onViewFlow?: (t: Task) => void
}) {
  const isOwner = task.created_by === myUserId
  const canEdit = isOwner && !task.is_archived
  const canPush = isOwner && !task.is_archived && task.status !== 'assigned'
  const canArchive = isOwner && !task.is_archived
  const canRestore = task.is_archived && (isOwner || isAdmin)
  const canDelete = task.is_archived && isAdmin

  return (
    <div className={`bg-white rounded-xl border ${task.is_archived ? 'border-gray-200 opacity-60' : 'border-gray-200'} p-4`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className="font-mono text-xs text-gray-400">{task.code}</span>
            <StatusBadge status={task.status} />
          </div>
          <button
            type="button"
            onClick={() => onViewFlow?.(task)}
            className="font-semibold text-gray-800 text-sm text-left hover:text-blue-600 hover:underline flex items-center gap-1 group"
            title="View task flow"
          >
            {task.title}
            <GitBranch size={12} className="text-gray-300 group-hover:text-blue-500 flex-shrink-0 transition-colors" />
          </button>
          <DescDisplay content={task.description} compact />
          <div className="flex gap-4 mt-2 text-xs text-gray-400">
            <span>Created: {fmtDate(task.created_at?.slice(0, 10))}</span>
            {task.due_date && <span>Due: <span className="text-gray-600">{fmtDate(task.due_date)}</span></span>}
          </div>

          {/* Current assignees */}
          {task.pending_rounds.length > 0 && (
            <div className="mt-2 text-xs text-blue-600">
              Round {task.pending_rounds[0].round_number} — with{' '}
              {task.pending_rounds.map((r, i) => (
                <span key={r.id}>{i > 0 && ', '}<strong>{r.assigned_to_name}</strong></span>
              ))}
              {task.pending_rounds[0].due_date && (
                <span className="text-gray-400 ml-1">· Due {fmtDate(task.pending_rounds[0].due_date)}</span>
              )}
            </div>
          )}

          {/* Latest completed summary (when no pending) */}
          {task.pending_rounds.length === 0 && task.latest_round?.status === 'completed' && (
            <div className="mt-2 text-xs text-green-700">
              Round {task.latest_round.round_number} returned by <strong>{task.latest_round.assigned_to_name}</strong> on {fmtDate(task.latest_round.completed_at)}
              {task.latest_round.remarks && !parseTableData(task.latest_round.remarks) && (
                <span className="text-gray-500 italic ml-1">"{task.latest_round.remarks}"</span>
              )}
            </div>
          )}

          <RoundHistory rounds={task.rounds} />
        </div>

        {(isOwner || isAdmin) && (
          <div className="flex flex-col gap-1.5 flex-shrink-0">
            {canPush && (
              <button onClick={() => onPush(task)}
                className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-blue-50 text-blue-700 rounded-lg hover:bg-blue-100 font-medium whitespace-nowrap">
                <Send size={11} /> Assign
              </button>
            )}
            {canEdit && (
              <button onClick={() => onEdit(task)}
                className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-gray-50 text-gray-600 rounded-lg hover:bg-gray-100 font-medium whitespace-nowrap">
                <Edit2 size={11} /> Edit
              </button>
            )}
            {canArchive && (
              <button onClick={() => onArchive(task)}
                className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-red-50 text-red-600 rounded-lg hover:bg-red-100 font-medium whitespace-nowrap">
                <Archive size={11} /> Archive
              </button>
            )}
            {canRestore && onRestore && (
              <button onClick={() => onRestore(task)}
                className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-green-50 text-green-700 rounded-lg hover:bg-green-100 font-medium whitespace-nowrap">
                <RotateCcw size={11} /> Restore
              </button>
            )}
            {canDelete && onDelete && (
              <button onClick={() => onDelete(task)}
                className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-red-50 text-red-700 rounded-lg hover:bg-red-100 font-medium whitespace-nowrap">
                <Trash2 size={11} /> Delete
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// ── All Tasks card (Admin overview) ──────────────────────────────
function AllTaskCard({ task, onViewFlow }: { task: Task; onViewFlow?: (t: Task) => void }) {
  return (
    <div className={`bg-white rounded-xl border ${task.is_archived ? 'border-gray-200 opacity-60' : 'border-purple-100'} p-4`}>
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className="font-mono text-xs text-gray-400">{task.code}</span>
            <StatusBadge status={task.status} />
          </div>
          <button
            type="button"
            onClick={() => onViewFlow?.(task)}
            className="font-semibold text-gray-800 text-sm text-left hover:text-purple-600 hover:underline flex items-center gap-1 group"
            title="View task flow"
          >
            {task.title}
            <GitBranch size={12} className="text-gray-300 group-hover:text-purple-500 flex-shrink-0 transition-colors" />
          </button>
          <DescDisplay content={task.description} compact />
          <div className="flex flex-wrap gap-4 mt-2 text-xs text-gray-400">
            <span>By: <span className="text-gray-600 font-medium">{task.created_by_name}</span></span>
            <span>Created: {fmtDate(task.created_at?.slice(0, 10))}</span>
            {task.due_date && <span>Due: <span className="text-gray-600">{fmtDate(task.due_date)}</span></span>}
          </div>

          {task.pending_rounds.length > 0 && (
            <div className="mt-2 text-xs text-blue-600">
              Round {task.pending_rounds[0].round_number} — with{' '}
              {task.pending_rounds.map((r, i) => (
                <span key={r.id}>{i > 0 && ', '}<strong>{r.assigned_to_name}</strong>{' '}({r.assigned_to_department})</span>
              ))}
              {task.pending_rounds[0].due_date && (
                <span className="text-gray-400 ml-1">· Due {fmtDate(task.pending_rounds[0].due_date)}</span>
              )}
            </div>
          )}

          {task.pending_rounds.length === 0 && task.latest_round?.status === 'completed' && (
            <div className="mt-2 text-xs text-green-700">
              Round {task.latest_round.round_number} returned by <strong>{task.latest_round.assigned_to_name}</strong> on {fmtDate(task.latest_round.completed_at)}
            </div>
          )}

          <RoundHistory rounds={task.rounds} />
        </div>
      </div>
    </div>
  )
}

// ── Assigned card (Assigned to Me) ────────────────────────────────
function AssignedCard({ item, onComplete, onViewFlow }: {
  item: AssignedItem
  onComplete: (i: AssignedItem) => void
  onViewFlow?: (t: Task) => void
}) {
  const { task, round } = item
  const isDue = round.due_date && new Date(round.due_date) < new Date()

  return (
    <div className="bg-white rounded-xl border border-orange-100 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className="font-mono text-xs text-gray-400">{task.code}</span>
            <span className="text-xs bg-orange-100 text-orange-700 font-semibold px-2 py-0.5 rounded">
              Round {round.round_number}
            </span>
            {isDue && (
              <span className="text-xs bg-red-100 text-red-600 font-semibold px-2 py-0.5 rounded">Overdue</span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onViewFlow?.(task)}
            className="font-semibold text-gray-800 text-sm text-left hover:text-orange-600 hover:underline flex items-center gap-1 group"
            title="View task flow"
          >
            {task.title}
            <GitBranch size={12} className="text-gray-300 group-hover:text-orange-500 flex-shrink-0 transition-colors" />
          </button>
          <DescDisplay content={task.description} compact />
          <div className="flex gap-4 mt-2 text-xs text-gray-400 flex-wrap">
            <span>From: <span className="text-gray-600 font-medium">{round.assigned_by_name}</span></span>
            <span>Assigned: {fmtDate(round.assigned_at?.slice(0, 10))}</span>
            <span className={isDue ? 'text-red-500 font-medium' : ''}>Due: {fmtDate(round.due_date)}</span>
          </div>
          <WavePanel task={task} roundNumber={round.round_number} excludeUserId={round.assigned_to_id} />
        </div>
        <button onClick={() => onComplete(item)}
          className="flex items-center gap-1.5 px-3 py-2 text-xs bg-green-50 text-green-700 rounded-lg hover:bg-green-100 font-semibold whitespace-nowrap flex-shrink-0">
          <CheckCircle size={13} /> Mark Complete
        </button>
      </div>
    </div>
  )
}
