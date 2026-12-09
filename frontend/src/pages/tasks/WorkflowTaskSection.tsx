import { useState, useEffect, useCallback, useRef } from 'react'
import toast from 'react-hot-toast'
import { workflowTasksApi, tasksApi } from '../../api'
import { Plus, X, Play, Pause, CheckCircle, GitBranch, Send } from 'lucide-react'
import { DraggableModal } from '../../components/ui/DraggableModal'
import { StatusBadge, fmtDate, FlowArrow, FlowNode } from './TaskPage'

// ── Types ─────────────────────────────────────────────────────────
interface StageDef {
  id: number
  sequence: number
  name: string
  is_fixed: boolean
}

interface StageRound {
  id: number
  stage_def_id: number
  assigned_by_id: number
  assigned_by_name: string | null
  assigned_to_id: number
  assigned_to_name: string | null
  assigned_at: string | null
  started_at: string | null
  ended_at: string | null
  is_paused: boolean
  status: 'pending' | 'running' | 'paused' | 'completed'
  processed_seconds: number
}

interface WorkflowTask {
  id: number
  code: string
  client_name: string
  title: string
  description: string | null
  created_by: number
  created_by_name: string | null
  manager_id: number
  manager_name: string | null
  current_stage_index: number
  current_stage_name: string | null
  state: 'awaiting_manager' | 'in_progress' | 'awaiting_close' | 'closed'
  is_archived: boolean
  created_at: string | null
  closed_at: string | null
  stages: StageDef[]
  rounds: StageRound[]
}

interface ActiveRoundItem {
  round: StageRound
  task: WorkflowTask
}

interface AssignableUser {
  id: number
  full_name: string
  department: string
  role: string
}

interface ListResponse {
  created_by_me: WorkflowTask[]
  awaiting_my_close: WorkflowTask[]
  awaiting_my_assignment: WorkflowTask[]
  my_active_rounds: ActiveRoundItem[]
}

const WORKFLOW_STATE_STYLE: Record<string, string> = {
  awaiting_manager: 'bg-blue-100 text-blue-700',
  in_progress: 'bg-amber-100 text-amber-700',
  awaiting_close: 'bg-purple-100 text-purple-700',
  closed: 'bg-gray-100 text-gray-400',
}

const WORKFLOW_STATE_LABEL: Record<string, string> = {
  awaiting_manager: 'Awaiting Assignment',
  in_progress: 'In Progress',
  awaiting_close: 'Awaiting Close',
  closed: 'Closed',
}

function fmtDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`
}

const Modal = DraggableModal

// ── Timer controls (Start / Pause-Resume / End) ───────────────────
function TimerControls({ round, taskId, onRefresh }: {
  round: StageRound
  taskId: number
  onRefresh: () => void | Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [, forceTick] = useState(0)
  const snapshot = useRef({ processed: round.processed_seconds, loadedAt: Date.now() })

  useEffect(() => {
    snapshot.current = { processed: round.processed_seconds, loadedAt: Date.now() }
  }, [round.processed_seconds, round.status])

  useEffect(() => {
    if (round.status !== 'running') return
    const id = setInterval(() => forceTick(t => t + 1), 1000)
    return () => clearInterval(id)
  }, [round.status])

  const display = round.status === 'running'
    ? snapshot.current.processed + Math.floor((Date.now() - snapshot.current.loadedAt) / 1000)
    : round.processed_seconds

  const call = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
      await onRefresh()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Action failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="font-mono text-sm font-semibold text-gray-700 bg-gray-50 border border-gray-200 rounded px-2 py-1">
        {fmtDuration(display)}
      </span>
      {round.status === 'pending' && (
        <button disabled={busy} onClick={() => call(() => workflowTasksApi.timerStart(taskId))}
          className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-green-50 text-green-700 rounded-lg hover:bg-green-100 font-medium disabled:opacity-50">
          <Play size={11} /> Start
        </button>
      )}
      {(round.status === 'running' || round.status === 'paused') && (
        <>
          <button disabled={busy} onClick={() => call(() => workflowTasksApi.timerPause(taskId))}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-amber-50 text-amber-700 rounded-lg hover:bg-amber-100 font-medium disabled:opacity-50">
            <Pause size={11} /> {round.status === 'paused' ? 'Resume' : 'Pause'}
          </button>
          <button disabled={busy} onClick={() => call(() => workflowTasksApi.timerEnd(taskId))}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-red-50 text-red-700 rounded-lg hover:bg-red-100 font-medium disabled:opacity-50">
            <CheckCircle size={11} /> End
          </button>
        </>
      )}
    </div>
  )
}

// ── Flow chart ──────────────────────────────────────────────────
function StageNode({ stageName, round }: { stageName: string; round?: StageRound }) {
  if (!round) {
    return (
      <div className="rounded-xl border-2 border-dashed border-gray-300 bg-white text-gray-400 px-5 py-3 text-center min-w-[140px] max-w-[200px]">
        <div className="font-bold text-sm leading-tight">{stageName}</div>
        <div className="text-[11px] mt-1">Upcoming</div>
      </div>
    )
  }
  if (round.status === 'completed') {
    return (
      <div className="rounded-xl border-2 border-red-800 bg-red-600 px-5 py-3 text-center min-w-[140px] max-w-[200px] shadow-md">
        <div className="font-bold text-sm leading-tight text-yellow-300">{stageName}</div>
        <div className="text-[11px] text-yellow-200/70 mt-0.5">{round.assigned_to_name}</div>
        <div className="flex items-center justify-center gap-1 mt-1.5">
          <CheckCircle size={11} className="text-yellow-300" />
          <span className="text-[11px] text-yellow-300 font-medium">{fmtDuration(round.processed_seconds)}</span>
        </div>
      </div>
    )
  }
  const label = round.status === 'running' ? 'Running' : round.status === 'paused' ? 'Paused' : 'Pending'
  const color = round.status === 'running' ? 'text-green-600' : round.status === 'paused' ? 'text-amber-600' : 'text-blue-500'
  return (
    <div className="rounded-xl border-2 border-blue-300 bg-white text-gray-800 px-5 py-3 text-center min-w-[140px] max-w-[200px] shadow-sm">
      <div className="font-bold text-sm leading-tight">{stageName}</div>
      <div className="text-[11px] text-gray-400 mt-0.5">{round.assigned_to_name}</div>
      <div className={`text-[11px] font-medium mt-1.5 ${color}`}>{label} · {fmtDuration(round.processed_seconds)}</div>
    </div>
  )
}

function WorkflowFlowChart({ task }: { task: WorkflowTask }) {
  const stagesSorted = [...task.stages].sort((a, b) => a.sequence - b.sequence)

  const reached: { stageDef: StageDef; round?: StageRound }[] = []
  const upcoming: string[] = []
  stagesSorted.forEach((stageDef, i) => {
    const round = task.rounds.find(r => r.stage_def_id === stageDef.id)
    const isCurrentAwaiting = i === task.current_stage_index && task.state === 'awaiting_manager'
    if (!round && !isCurrentAwaiting) {
      upcoming.push(stageDef.name)
    } else {
      reached.push({ stageDef, round })
    }
  })

  return (
    <div className="overflow-auto">
      <div className="mb-5 p-3 bg-gray-50 rounded-lg border border-gray-200 text-center">
        <div className="font-mono text-xs text-gray-400">{task.code}</div>
        <div className="font-bold text-gray-800 mt-0.5">{task.title}</div>
        <div className="text-xs text-gray-500 mt-1">Client: {task.client_name}</div>
        <div className="text-xs text-gray-400 mt-1">Created: {fmtDate(task.created_at?.slice(0, 10))}</div>
      </div>

      <div className="flex flex-col items-center pb-4 min-w-[320px]">
        <FlowNode label={task.created_by_name ?? 'Sales'} sublabel="Sales" isOrigin />

        {reached.map(({ stageDef, round }) => (
          <div key={stageDef.id} className="flex flex-col items-center w-full">
            <FlowArrow />
            <FlowNode
              label={task.manager_name ?? 'Manager'}
              sublabel="Development Manager"
              isCompleted={!!round}
              completedAt={round?.assigned_at}
            />
            <FlowArrow />
            <StageNode stageName={stageDef.name} round={round} />
          </div>
        ))}

        {upcoming.length > 0 && task.state !== 'closed' && task.state !== 'awaiting_close' && (
          <div className="mt-3 text-xs text-gray-400 italic">Upcoming: {upcoming.join(', ')}</div>
        )}

        {task.state === 'awaiting_close' && (
          <>
            <FlowArrow />
            <FlowNode label="Awaiting Sales Close" sublabel={task.created_by_name ?? 'Sales'} />
          </>
        )}

        {task.state === 'closed' && (
          <>
            <FlowArrow />
            <div className="rounded-xl border-2 border-gray-500 bg-gray-600 text-white px-5 py-3 text-center min-w-[140px] shadow-md">
              <div className="font-bold text-sm">CLOSED</div>
              <div className="text-xs text-gray-300 mt-0.5">{fmtDate(task.closed_at?.slice(0, 10))}</div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ── Create modal ──────────────────────────────────────────────────
function CreateWorkflowModal({ assignableUsers, onClose, onCreated }: {
  assignableUsers: AssignableUser[]
  onClose: () => void
  onCreated: () => void | Promise<void>
}) {
  const [clientName, setClientName] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [extraStages, setExtraStages] = useState<string[]>([])
  const [managerId, setManagerId] = useState<number | ''>('')
  const [busy, setBusy] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!clientName.trim()) { toast.error('Client name is required'); return }
    if (!title.trim()) { toast.error('Title is required'); return }
    if (!managerId) { toast.error('Select a Development Manager'); return }
    setBusy(true)
    try {
      await workflowTasksApi.create({
        client_name: clientName.trim(),
        title: title.trim(),
        description: description.trim() || undefined,
        manager_id: managerId,
        extra_stages: extraStages.map(s => s.trim()).filter(Boolean),
      })
      toast.success('Workflow task created')
      onClose()
      await onCreated()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to create workflow task')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="New Workflow Task" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="flex gap-3 pb-2 border-b border-gray-100">
          <button type="submit" className="btn-primary flex-1 flex items-center justify-center gap-2" disabled={busy}>
            <Send size={14} /> {busy ? 'Creating…' : 'Create Workflow Task'}
          </button>
          <button type="button" onClick={onClose}
            className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
        </div>

        <div>
          <label className="label-sm">Client Name *</label>
          <input className="input" value={clientName} onChange={e => setClientName(e.target.value)} required />
        </div>

        <div>
          <label className="label-sm">Title *</label>
          <input className="input" value={title} onChange={e => setTitle(e.target.value)} required />
        </div>

        <div>
          <label className="label-sm">Description</label>
          <textarea className="input min-h-[70px] resize-none" value={description}
            onChange={e => setDescription(e.target.value)} placeholder="Requirement details…" />
        </div>

        <div>
          <label className="label-sm">Process Stages</label>
          <div className="flex flex-wrap gap-2 mb-2">
            <span className="px-2.5 py-1 bg-blue-100 text-blue-700 text-xs font-medium rounded-full">1. Development</span>
            <span className="px-2.5 py-1 bg-blue-100 text-blue-700 text-xs font-medium rounded-full">2. QA</span>
          </div>
          <div className="space-y-2">
            {extraStages.map((s, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="text-xs text-gray-400 w-6">{i + 3}.</span>
                <input className="input flex-1" value={s}
                  placeholder="Stage name"
                  onChange={e => setExtraStages(list => list.map((v, vi) => vi === i ? e.target.value : v))} />
                <button type="button" onClick={() => setExtraStages(list => list.filter((_, vi) => vi !== i))}
                  className="text-gray-400 hover:text-red-500">
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
          <button type="button" onClick={() => setExtraStages(list => [...list, ''])}
            className="mt-2 flex items-center gap-1 px-2.5 py-1 text-xs bg-green-50 text-green-700 rounded-lg hover:bg-green-100 font-medium">
            <Plus size={12} /> Add process
          </button>
        </div>

        <div>
          <label className="label-sm">Development Manager *</label>
          <select className="input" value={managerId} onChange={e => setManagerId(e.target.value ? Number(e.target.value) : '')} required>
            <option value="">— Select manager —</option>
            {assignableUsers.map(u => (
              <option key={u.id} value={u.id}>{u.full_name} ({u.department})</option>
            ))}
          </select>
          {assignableUsers.length === 0 && (
            <p className="text-xs text-red-500 mt-1">No eligible users found.</p>
          )}
        </div>
      </form>
    </Modal>
  )
}

// ── Task summary row ────────────────────────────────────────────
function TaskSummaryRow({ task }: { task: WorkflowTask }) {
  return (
    <div className="flex items-center gap-2 mb-1 flex-wrap">
      <span className="font-mono text-xs text-gray-400">{task.code}</span>
      <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold uppercase ${WORKFLOW_STATE_STYLE[task.state] ?? 'bg-gray-100 text-gray-500'}`}>
        {WORKFLOW_STATE_LABEL[task.state] ?? task.state}
      </span>
    </div>
  )
}

// ── Clickable title — opens the flow diagram, like the ad-hoc Task cards ──
function WorkflowTitle({ task, onViewFlow }: { task: WorkflowTask; onViewFlow: (t: WorkflowTask) => void }) {
  return (
    <button
      type="button"
      onClick={() => onViewFlow(task)}
      className="font-semibold text-gray-800 text-sm text-left hover:text-purple-600 hover:underline flex items-center gap-1 group"
      title="View task flow"
    >
      {task.title}
      <GitBranch size={12} className="text-gray-300 group-hover:text-purple-500 flex-shrink-0 transition-colors" />
    </button>
  )
}

// ── Main section ──────────────────────────────────────────────────
export default function WorkflowTaskSection({ canCreate, showCreate, onCreateClose, onOpenCreate }: {
  canCreate: boolean
  showCreate: boolean
  onCreateClose: () => void
  onOpenCreate: () => void
}) {
  const [data, setData] = useState<ListResponse | null>(null)
  const [assignableUsers, setAssignableUsers] = useState<AssignableUser[]>([])
  const [loading, setLoading] = useState(false)
  const [flowTask, setFlowTask] = useState<WorkflowTask | null>(null)
  const [assignPicks, setAssignPicks] = useState<Record<number, number | ''>>({})
  const [busyIds, setBusyIds] = useState<Record<number, boolean>>({})

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [listRes, usersRes] = await Promise.all([
        workflowTasksApi.list(),
        tasksApi.assignableUsers(),
      ])
      setData(listRes.data)
      setAssignableUsers(usersRes.data ?? [])
    } catch {
      toast.error('Failed to load workflow tasks')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const handleAssign = async (task: WorkflowTask) => {
    const developerId = assignPicks[task.id]
    if (!developerId) { toast.error('Select a developer'); return }
    setBusyIds(b => ({ ...b, [task.id]: true }))
    try {
      await workflowTasksApi.assignStage(task.id, { assigned_to: developerId })
      toast.success(`Assigned ${task.current_stage_name}`)
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to assign stage')
    } finally {
      setBusyIds(b => ({ ...b, [task.id]: false }))
    }
  }

  const handleClose = async (task: WorkflowTask) => {
    setBusyIds(b => ({ ...b, [task.id]: true }))
    try {
      await workflowTasksApi.close(task.id)
      toast.success('Workflow task closed')
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to close task')
    } finally {
      setBusyIds(b => ({ ...b, [task.id]: false }))
    }
  }

  const hasAnything = data && (
    data.awaiting_my_assignment.length > 0 ||
    data.my_active_rounds.length > 0 ||
    data.awaiting_my_close.length > 0 ||
    data.created_by_me.length > 0
  )

  if (loading) {
    return <div className="text-center py-12 text-gray-400 text-sm">Loading…</div>
  }

  return (
    <div className="space-y-5">
      {!hasAnything && (
        <div className="bg-white rounded-xl border border-gray-200 p-10 text-center text-gray-400 text-sm">
          No workflow tasks yet.
          {canCreate && (
            <div className="mt-3">
              <button onClick={onOpenCreate} className="btn-primary inline-flex items-center gap-1.5">
                <Plus size={14} /> Workflow Task
              </button>
            </div>
          )}
        </div>
      )}

      {/* Needs Your Assignment */}
      {data && data.awaiting_my_assignment.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-gray-700">Needs Your Assignment</h2>
          <div className="space-y-3">
            {data.awaiting_my_assignment.map(task => (
              <div key={task.id} className="bg-white rounded-xl border border-blue-100 p-4">
                <TaskSummaryRow task={task} />
                <WorkflowTitle task={task} onViewFlow={setFlowTask} />
                <div className="text-xs text-gray-500 mt-0.5">Client: {task.client_name}</div>
                <div className="text-xs text-blue-600 font-medium mt-1">Stage: {task.current_stage_name}</div>
                <div className="flex items-center gap-2 mt-2.5">
                  <select className="input flex-1" value={assignPicks[task.id] ?? ''}
                    onChange={e => setAssignPicks(p => ({ ...p, [task.id]: e.target.value ? Number(e.target.value) : '' }))}>
                    <option value="">— Select developer —</option>
                    {assignableUsers.map(u => (
                      <option key={u.id} value={u.id}>{u.full_name} ({u.department})</option>
                    ))}
                  </select>
                  <button onClick={() => handleAssign(task)} disabled={busyIds[task.id]}
                    className="flex items-center gap-1.5 px-3 py-2 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-semibold whitespace-nowrap disabled:opacity-50">
                    <Send size={12} /> Assign
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* My Active Stage */}
      {data && data.my_active_rounds.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-gray-700">My Active Stage</h2>
          <div className="space-y-3">
            {data.my_active_rounds.map(item => (
              <div key={item.round.id} className="bg-white rounded-xl border border-green-100 p-4">
                <TaskSummaryRow task={item.task} />
                <WorkflowTitle task={item.task} onViewFlow={setFlowTask} />
                <div className="text-xs text-gray-500 mt-0.5">Client: {item.task.client_name}</div>
                <div className="text-xs text-green-700 font-medium mt-1">Stage: {item.task.current_stage_name}</div>
                <div className="text-xs text-gray-400 mt-1">From: {item.round.assigned_by_name}</div>
                <div className="mt-2.5">
                  <TimerControls round={item.round} taskId={item.task.id} onRefresh={load} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Awaiting Your Close */}
      {data && data.awaiting_my_close.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-gray-700">Awaiting Your Close</h2>
          <div className="space-y-3">
            {data.awaiting_my_close.map(task => (
              <div key={task.id} className="bg-white rounded-xl border border-purple-100 p-4 flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <TaskSummaryRow task={task} />
                  <WorkflowTitle task={task} onViewFlow={setFlowTask} />
                  <div className="text-xs text-gray-500 mt-0.5">Client: {task.client_name}</div>
                  <div className="text-xs text-purple-600 font-medium mt-1">All stages completed</div>
                </div>
                <button onClick={() => handleClose(task)} disabled={busyIds[task.id]}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs bg-purple-600 text-white rounded-lg hover:bg-purple-700 font-semibold whitespace-nowrap disabled:opacity-50">
                  <CheckCircle size={13} /> Close Task
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* My Workflow Tasks (creator dashboard) */}
      {data && data.created_by_me.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-gray-700">My Workflow Tasks</h2>
          <div className="space-y-3">
            {data.created_by_me.map(task => (
              <div key={task.id} className={`bg-white rounded-xl border ${task.is_archived ? 'border-gray-200 opacity-60' : 'border-gray-200'} p-4`}>
                <TaskSummaryRow task={task} />
                <WorkflowTitle task={task} onViewFlow={setFlowTask} />
                <div className="text-xs text-gray-500 mt-0.5">Client: {task.client_name}</div>
                <div className="flex gap-4 mt-2 text-xs text-gray-400">
                  <span>Manager: <span className="text-gray-600">{task.manager_name}</span></span>
                  <span>Created: {fmtDate(task.created_at?.slice(0, 10))}</span>
                  {task.current_stage_name && !task.is_archived && (
                    <span>Current stage: <span className="text-gray-600">{task.current_stage_name}</span></span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {showCreate && (
        <CreateWorkflowModal assignableUsers={assignableUsers} onClose={onCreateClose} onCreated={load} />
      )}

      {flowTask && (
        <Modal
          title={
            <span className="flex items-center gap-2">
              <GitBranch size={15} className="text-purple-500" />
              Workflow Flow — {flowTask.code}
            </span>
          }
          onClose={() => setFlowTask(null)}
        >
          <WorkflowFlowChart task={flowTask} />
        </Modal>
      )}
    </div>
  )
}
