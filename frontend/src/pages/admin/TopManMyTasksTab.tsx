import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Plus, X, Trash2, Pencil, Check, ChevronLeft, ChevronRight, Clock, CalendarClock, Maximize2, Minimize2, Workflow, Table2 } from 'lucide-react'
import toast from 'react-hot-toast'
import {
  format, startOfMonth, endOfMonth, startOfWeek, endOfWeek, eachDayOfInterval,
  addDays, addWeeks, addMonths, subDays, subWeeks, subMonths, isSameDay, isSameMonth, isToday, parseISO,
} from 'date-fns'
import { topmanMyTasksApi } from '../../api'
import { RichTextEditor, RichDisplay, stripHtmlPreview } from '../../components/ui/RichText'
import { SerpentineFlow, useFlowColumns } from '../../components/ui/SerpentineFlow'

// Admin-only "My Tasks" tab inside Top-Man — a private per-admin planner.
// Every request is rejected server-side for non-admin roles, and every query
// is additionally scoped to the caller's own user_id (see /topman/my-tasks in
// topman.py), so even another admin never sees these tasks — the tab itself
// is also hidden from non-admins in TopManPage.tsx.

type ViewMode = 'day' | 'week' | 'month' | 'custom'

interface MyTask {
  id: number
  title: string
  description: string | null
  task_date: string | null
  start_time: string | null
  end_time: string | null
  status: 'pending' | 'completed'
  repeat_group_id: string | null
  repeat_freq: 'daily' | 'weekly' | 'monthly' | null
  repeat_until: string | null
  created_at: string
}

const fmtTime = (hhmm: string | null) => {
  if (!hhmm) return null
  const [h, m] = hhmm.split(':').map(Number)
  const period = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${period}`
}

const timeRange = (t: MyTask) => {
  if (!t.start_time) return 'All day'
  const s = fmtTime(t.start_time)
  const e = t.end_time ? fmtTime(t.end_time) : null
  return e ? `${s} – ${e}` : s
}

// A native <input type="date"> always displays its closed-state text (and,
// in current Chromium, its calendar-icon color too) in the browser's own
// locale/rendering, which the page can't reliably override — two attempts
// at layering something over/under the native control (an invisible input
// stacked on a fake label, then hiding the native text via CSS) both broke
// in practice. So this is a fully custom control instead: a plain button
// showing dd/mm/yyyy, opening our own small calendar popover to pick a day.
// No native date input is involved at all, so there's nothing for browser
// locale/theme quirks to interfere with. The popover renders through a
// portal into <body> (position: fixed, positioned from the button's own
// bounding rect) so it isn't clipped by the task modal's scrollable body.
function DateField({ value, onChange, min, className, fullWidth, placeholder = 'dd/mm/yyyy' }: {
  value: string
  onChange: (v: string) => void
  min?: string
  className?: string
  fullWidth?: boolean
  placeholder?: string
}) {
  const [open, setOpen] = useState(false)
  const [viewMonth, setViewMonth] = useState<Date>(() => (value ? parseISO(value) : new Date()))
  const [panelPos, setPanelPos] = useState<{ top: number; left: number } | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const togglePicker = () => {
    if (!open) {
      setViewMonth(value ? parseISO(value) : new Date())
      const r = btnRef.current?.getBoundingClientRect()
      if (r) setPanelPos({ top: r.bottom + 4, left: r.left })
    }
    setOpen(o => !o)
  }

  useEffect(() => {
    if (!open) return
    const onDocDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (btnRef.current?.contains(t) || panelRef.current?.contains(t)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDocDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const display = value ? format(parseISO(value), 'dd/MM/yyyy') : ''
  const minDate = min ? parseISO(min) : null

  const gridStart = startOfWeek(startOfMonth(viewMonth), { weekStartsOn: 1 })
  const gridEnd = endOfWeek(endOfMonth(viewMonth), { weekStartsOn: 1 })
  const gridDays = eachDayOfInterval({ start: gridStart, end: gridEnd })

  const pick = (d: Date) => {
    onChange(format(d, 'yyyy-MM-dd'))
    setOpen(false)
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={togglePicker}
        className={`bg-white flex items-center justify-between gap-2 text-left ${fullWidth ? 'w-full' : ''} ${className || ''} ${display ? 'text-gray-800' : 'text-gray-400'}`}
      >
        <span className="truncate">{display || placeholder}</span>
        <CalendarClock size={14} className="text-gray-400 flex-shrink-0" />
      </button>
      {open && panelPos && createPortal(
        <div
          ref={panelRef}
          className="fixed z-[9999] bg-white border border-gray-200 rounded-lg shadow-xl p-2 w-64"
          style={{ top: panelPos.top, left: panelPos.left }}
        >
          <div className="flex items-center justify-between mb-2">
            <button type="button" onClick={() => setViewMonth(m => subMonths(m, 1))} className="p-1 text-gray-400 hover:text-gray-700">
              <ChevronLeft size={14} />
            </button>
            <div className="text-xs font-semibold text-gray-700">{format(viewMonth, 'MMMM yyyy')}</div>
            <button type="button" onClick={() => setViewMonth(m => addMonths(m, 1))} className="p-1 text-gray-400 hover:text-gray-700">
              <ChevronRight size={14} />
            </button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] text-gray-400 mb-1">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <div key={i}>{d}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {gridDays.map(d => {
              const key = format(d, 'yyyy-MM-dd')
              const disabled = !!minDate && d < minDate && !isSameDay(d, minDate)
              const selected = value === key
              const inMonth = isSameMonth(d, viewMonth)
              return (
                <button
                  key={key}
                  type="button"
                  disabled={disabled}
                  onClick={() => pick(d)}
                  className={`text-xs py-1 rounded ${
                    selected ? 'text-white' : disabled ? 'text-gray-200 cursor-not-allowed' : inMonth ? 'text-gray-700 hover:bg-gray-100' : 'text-gray-300 hover:bg-gray-50'
                  } ${isToday(d) && !selected ? 'font-bold' : ''}`}
                  style={selected ? { background: 'var(--brand-orange)' } : undefined}
                >
                  {format(d, 'd')}
                </button>
              )
            })}
          </div>
          {value && (
            <button type="button" onClick={() => { onChange(''); setOpen(false) }} className="mt-2 text-[11px] text-gray-400 hover:text-red-500">
              Clear date
            </button>
          )}
        </div>,
        document.body
      )}
    </>
  )
}

// ── Task Form Modal ─────────────────────────────────────────────────

type RepeatFreq = 'none' | 'daily' | 'weekly' | 'monthly'

type ApplyToSeries = 'this' | 'following' | 'all'

interface FormState {
  title: string
  task_date: string
  noDate: boolean
  start_time: string
  end_time: string
  description: string
  status: 'pending' | 'completed'
  repeat: RepeatFreq
  repeat_until: string
  apply_to_series: ApplyToSeries
}

interface TaskModalProps {
  task: MyTask | null
  defaultDate: string
  defaultNoDate?: boolean
  onClose: () => void
  // keepOpen: true for an in-place save (Notes field's Save button / Ctrl+S)
  // that should refresh the underlying list without closing the modal.
  onSaved: (keepOpen?: boolean) => void
  onDeleteRequest: (t: MyTask) => void
}

const MODAL_DEFAULT_SIZE = { width: 480, height: 640 }
const MODAL_MIN_SIZE = { width: 360, height: 320 }

function TaskModal({ task, defaultDate, defaultNoDate, onClose, onSaved, onDeleteRequest }: TaskModalProps) {
  // Movable + resizable modal: dragging the header offsets `pos` from the
  // centered starting position, and the corner handle resizes `size`. Both
  // reset per-open since the modal unmounts on close.
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const [size, setSize] = useState(MODAL_DEFAULT_SIZE)
  const [maximized, setMaximized] = useState(false)
  const dragState = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)
  const resizeState = useRef<{ startX: number; startY: number; startW: number; startH: number } | null>(null)

  // Pointer Events (not mouse-only) so drag-to-move/resize also works with
  // touch on mobile, not just a mouse.
  const handleHeaderPointerDown = (e: React.PointerEvent) => {
    if (maximized) return
    dragState.current = { startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y }
    const onMove = (ev: PointerEvent) => {
      if (!dragState.current) return
      setPos({
        x: dragState.current.origX + (ev.clientX - dragState.current.startX),
        y: dragState.current.origY + (ev.clientY - dragState.current.startY),
      })
    }
    const onUp = () => {
      dragState.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const handleResizePointerDown = (e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    if (maximized) return
    resizeState.current = { startX: e.clientX, startY: e.clientY, startW: size.width, startH: size.height }
    const onMove = (ev: PointerEvent) => {
      if (!resizeState.current) return
      setSize({
        width: Math.max(MODAL_MIN_SIZE.width, resizeState.current.startW + (ev.clientX - resizeState.current.startX)),
        height: Math.max(MODAL_MIN_SIZE.height, resizeState.current.startH + (ev.clientY - resizeState.current.startY)),
      })
    }
    const onUp = () => {
      resizeState.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const toggleMaximize = () => {
    if (!maximized) setPos({ x: 0, y: 0 })
    setMaximized(m => !m)
  }

  const [form, setForm] = useState<FormState>(
    task
      ? {
          title: task.title,
          task_date: task.task_date ?? '',
          noDate: !task.task_date,
          start_time: task.start_time ?? '',
          end_time: task.end_time ?? '',
          description: task.description ?? '',
          status: task.status,
          repeat: 'none',
          repeat_until: '',
          apply_to_series: 'this',
        }
      : {
          title: '', task_date: defaultDate, noDate: !!defaultNoDate, start_time: '', end_time: '',
          description: '', status: 'pending', repeat: 'none', repeat_until: '', apply_to_series: 'this',
        }
  )
  const [saving, setSaving] = useState(false)
  // Tracks which row we're editing. Starts as the `task` prop, but a
  // keepOpen save on a brand-new task (see handleSave) promotes it to the
  // just-created row so the modal keeps behaving like an edit, not a
  // re-create, on every subsequent save.
  const [currentTask, setCurrentTask] = useState<MyTask | null>(task)
  const isRecurring = !!currentTask?.repeat_group_id

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm(f => ({ ...f, [k]: v }))

  const handleSave = async (opts?: { keepOpen?: boolean }) => {
    const wantKeepOpen = !!opts?.keepOpen
    if (!form.title.trim()) { toast.error('Title is required'); return }
    if (!form.noDate && !form.task_date) { toast.error('Date is required (or mark as a standing reminder)'); return }
    setSaving(true)
    try {
      const payload = {
        title: form.title.trim(),
        task_date: form.noDate ? null : form.task_date,
        start_time: form.start_time || null,
        end_time: form.end_time || null,
        description: form.description || null,
        status: form.status,
        repeat: !currentTask && !form.noDate && form.repeat !== 'none' ? form.repeat : null,
        repeat_until: !currentTask && !form.noDate && form.repeat !== 'none' ? (form.repeat_until || null) : null,
        ...(currentTask ? { apply_to_series: form.apply_to_series } : {}),
      }
      let keptOpen = false
      if (currentTask) {
        const res = await topmanMyTasksApi.update(currentTask.id, payload)
        const count = res.data?.count
        toast.success(count ? `${count} tasks updated` : 'Task updated')
        setCurrentTask(res.data?.task ?? res.data)
        keptOpen = wantKeepOpen
      } else {
        const res = await topmanMyTasksApi.create(payload)
        const count = res.data?.count
        toast.success(count > 1 ? `${count} tasks added` : 'Task added')
        // A repeat batch creates several rows with no single one to keep
        // editing in place, so only a plain single-task create can stay open.
        if (wantKeepOpen && count === undefined && res.data?.id) {
          setCurrentTask(res.data)
          keptOpen = true
        }
      }
      onSaved(keptOpen)
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } }
      toast.error(err?.response?.data?.detail || 'Save failed')
    } finally {
      setSaving(false)
    }
  }


  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        className="bg-white rounded-2xl shadow-2xl flex flex-col relative"
        style={
          maximized
            ? { width: '95vw', height: '95vh' }
            : { width: size.width, height: size.height, maxWidth: '95vw', maxHeight: '95vh', transform: `translate(${pos.x}px, ${pos.y}px)` }
        }
      >
        <div
          onPointerDown={handleHeaderPointerDown}
          style={maximized ? undefined : { touchAction: 'none' }}
          className={`flex items-center justify-between px-6 py-4 border-b border-gray-200 flex-shrink-0 select-none ${maximized ? '' : 'cursor-move'}`}
        >
          <h2 className="text-lg font-bold text-gray-800">{currentTask ? 'Edit Task' : 'Add Task'}</h2>
          <div className="flex items-center gap-3" onPointerDown={e => e.stopPropagation()}>
            <button onClick={toggleMaximize} title={maximized ? 'Restore' : 'Expand'} className="text-gray-400 hover:text-gray-600">
              {maximized ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
            </button>
            <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={20} /></button>
          </div>
        </div>

        <div className="overflow-y-auto flex-1 px-6 py-4 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Title <span className="text-red-500">*</span></label>
            <input value={form.title} onChange={e => set('title', e.target.value)} placeholder="What do you need to do?"
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-semibold text-gray-500">Date {!form.noDate && <span className="text-red-500">*</span>}</label>
              <label className="flex items-center gap-1.5 text-xs text-gray-500 cursor-pointer select-none">
                <input type="checkbox" checked={form.noDate} onChange={e => set('noDate', e.target.checked)}
                  className="rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
                No date (standing reminder)
              </label>
            </div>
            {form.noDate ? (
              <p className="text-xs text-gray-400 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
                📌 This will stay visible in every view until you assign a date or delete it.
              </p>
            ) : (
              <DateField value={form.task_date} onChange={v => set('task_date', v)} fullWidth
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">Start Time <span className="text-gray-400 font-normal">(optional)</span></label>
              <input type="time" value={form.start_time} onChange={e => set('start_time', e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">End Time <span className="text-gray-400 font-normal">(optional)</span></label>
              <input type="time" value={form.end_time} onChange={e => set('end_time', e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          </div>

          {!currentTask && !form.noDate && (
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">Repeat</label>
              <div className="flex gap-2 flex-wrap">
                {(['none', 'daily', 'weekly', 'monthly'] as RepeatFreq[]).map(freq => (
                  <button key={freq} type="button" onClick={() => set('repeat', freq)}
                    className={`px-3 py-1.5 text-sm rounded-lg border capitalize ${form.repeat === freq ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}>
                    {freq === 'none' ? 'Does not repeat' : freq}
                  </button>
                ))}
              </div>
              {form.repeat !== 'none' && (
                <div className="mt-2">
                  <label className="block text-xs text-gray-500 mb-1">Repeat until <span className="text-gray-400">(optional — defaults to a few months out)</span></label>
                  <DateField value={form.repeat_until} onChange={v => set('repeat_until', v)}
                    min={form.task_date} fullWidth
                    className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
              )}
            </div>
          )}

          {isRecurring && currentTask && (
            <div className="border border-blue-100 bg-blue-50 rounded-lg p-3">
              <div className="text-xs font-semibold text-blue-800 capitalize">
                🔁 Repeats {currentTask.repeat_freq}{currentTask.repeat_until ? ` until ${format(parseISO(currentTask.repeat_until), 'dd/MM/yyyy')}` : ''}
              </div>
              <div className="mt-2">
                <label className="block text-xs text-gray-500 mb-1">Apply changes to</label>
                <div className="flex gap-1.5 flex-wrap">
                  {([
                    ['this', 'Only this task'],
                    ['following', 'This and following'],
                    ['all', 'All in series'],
                  ] as [ApplyToSeries, string][]).map(([val, label]) => (
                    <button key={val} type="button" onClick={() => set('apply_to_series', val)}
                      className={`px-2.5 py-1 text-xs rounded-lg border ${form.apply_to_series === val ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600 bg-white hover:bg-gray-50'}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Notes</label>
            <RichTextEditor content={form.description} onChange={html => set('description', html)} placeholder="Optional details…" minHeight={80} resizable enableTable
              onSave={() => handleSave({ keepOpen: true })} saveDisabled={saving} />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Status</label>
            <div className="flex gap-2">
              <button type="button" onClick={() => set('status', 'pending')}
                className={`px-3 py-1.5 text-sm rounded-lg border ${form.status === 'pending' ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}>
                Pending
              </button>
              <button type="button" onClick={() => set('status', 'completed')}
                className={`px-3 py-1.5 text-sm rounded-lg border ${form.status === 'completed' ? 'bg-green-600 text-white border-green-600' : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}>
                Completed
              </button>
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-gray-200 flex justify-between items-center flex-shrink-0">
          {currentTask ? (
            <button onClick={() => onDeleteRequest(currentTask)} className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-red-300 rounded-lg hover:bg-red-50 text-red-600">
              <Trash2 size={14} /> Delete
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
            <button
              onClick={() => handleSave()}
              disabled={saving}
              className="px-5 py-2 text-sm text-white rounded-lg font-semibold disabled:opacity-50"
              style={{ background: 'var(--brand-orange)' }}
            >
              {saving ? 'Saving…' : currentTask ? 'Save Changes' : 'Add Task'}
            </button>
          </div>
        </div>

        {!maximized && (
          <div
            onPointerDown={handleResizePointerDown}
            title="Drag to resize"
            style={{ touchAction: 'none' }}
            className="absolute bottom-0 right-0 w-6 h-6 cursor-nwse-resize flex items-end justify-end p-1 text-gray-300 hover:text-gray-500"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <path d="M9 1 1 9M9 5 5 9M9 9 9 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Delete confirmation (asks this/following/all when part of a series) ──

function DeleteConfirmModal({ task, onCancel, onConfirm }: {
  task: MyTask; onCancel: () => void; onConfirm: (mode: ApplyToSeries) => void
}) {
  const isRecurring = !!task.repeat_group_id

  if (!isRecurring) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm">
          <div className="px-6 py-4 border-b border-gray-200">
            <h2 className="text-lg font-bold text-gray-800">Delete task</h2>
          </div>
          <div className="px-6 py-4 text-sm text-gray-600">
            Delete "{task.title}"? This cannot be undone.
          </div>
          <div className="px-6 py-4 border-t border-gray-200 flex justify-end gap-2">
            <button onClick={onCancel} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
            <button onClick={() => onConfirm('this')} className="px-4 py-2 text-sm text-white rounded-lg font-semibold bg-red-600 hover:bg-red-700">Delete</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-bold text-gray-800">Delete recurring task</h2>
        </div>
        <div className="px-6 py-4 text-sm text-gray-600">
          "{task.title}" repeats {task.repeat_freq}. What would you like to delete?
        </div>
        <div className="px-6 pb-2 flex flex-col gap-2">
          <button onClick={() => onConfirm('this')}
            className="w-full text-left px-3 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 text-gray-700">
            Only this task{task.task_date ? ` (${format(parseISO(task.task_date), 'dd/MM/yyyy')})` : ''}
          </button>
          <button onClick={() => onConfirm('following')}
            className="w-full text-left px-3 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 text-gray-700">
            This and all following tasks
          </button>
          <button onClick={() => onConfirm('all')}
            className="w-full text-left px-3 py-2 text-sm border border-red-300 rounded-lg hover:bg-red-50 text-red-600">
            All tasks in the series
          </button>
        </div>
        <div className="px-6 py-4 border-t border-gray-200 flex justify-end">
          <button onClick={onCancel} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
        </div>
      </div>
    </div>
  )
}

// ── Task row (used in Day / Week / Custom agenda views) ─────────────

function TaskRow({ task, compact, onEdit, onToggle, onDelete }: {
  task: MyTask; compact?: boolean; onEdit: (t: MyTask) => void; onToggle: (t: MyTask) => void; onDelete: (t: MyTask) => void
}) {
  const done = task.status === 'completed'
  return (
    <div
      onClick={() => onEdit(task)}
      className={`group flex items-start gap-2 rounded-lg border-l-4 pl-2.5 pr-1.5 py-1.5 cursor-pointer hover:bg-gray-50 ${done ? 'opacity-60' : ''}`}
      style={{ borderColor: done ? '#22c55e' : '#1A3A5C' }}
    >
      <button
        onClick={e => { e.stopPropagation(); onToggle(task) }}
        title={done ? 'Mark pending' : 'Mark completed'}
        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center flex-shrink-0 ${done ? 'bg-green-500 border-green-500 text-white' : 'border-gray-300 text-transparent hover:border-green-500'}`}
      >
        <Check size={11} strokeWidth={3} />
      </button>
      <div className="min-w-0 flex-1">
        <div className={`text-sm font-medium text-gray-800 truncate ${done ? 'line-through' : ''}`}>{task.title}</div>
        {!compact && (
          <div className="text-xs text-gray-400 flex items-center gap-1 mt-0.5"><Clock size={11} />{timeRange(task)}</div>
        )}
        {!compact && task.description && <div className="text-xs text-gray-400 mt-0.5 truncate">{stripHtmlPreview(task.description)}</div>}
      </div>
      <button
        onClick={e => { e.stopPropagation(); onDelete(task) }}
        className="opacity-0 group-hover:opacity-100 p-1 text-gray-300 hover:text-red-600 flex-shrink-0"
        title="Delete"
      >
        <Trash2 size={13} />
      </button>
    </div>
  )
}

// ── Flow-diagram task node (Day view) ───────────────────────────────

// Hover delay before the full-detail popup appears/disappears — long enough
// that skimming across several cards doesn't flash a popup per card, short
// enough that pausing on one still feels immediate.
const HOVER_SHOW_DELAY = 350
const PREVIEW_WIDTH = 288 // matches the w-72 popup below

function FlowTaskCard({ task, step, isNext, dayColor, onEdit, onToggle, onDelete }: {
  task: MyTask; step: number; isNext?: boolean; dayColor?: string; onEdit: (t: MyTask) => void; onToggle: (t: MyTask) => void; onDelete: (t: MyTask) => void
}) {
  const done = task.status === 'completed'
  const [previewPos, setPreviewPos] = useState<{ top: number; left: number } | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearHoverTimer = () => {
    if (hoverTimer.current) { clearTimeout(hoverTimer.current); hoverTimer.current = null }
  }
  const handleMouseEnter = () => {
    clearHoverTimer()
    hoverTimer.current = setTimeout(() => {
      const r = cardRef.current?.getBoundingClientRect()
      if (!r) return
      setPreviewPos({
        top: r.bottom + 6,
        left: Math.min(Math.max(8, r.left), window.innerWidth - PREVIEW_WIDTH - 8),
      })
    }, HOVER_SHOW_DELAY)
  }
  const handleMouseLeave = () => {
    clearHoverTimer()
    setPreviewPos(null)
  }
  useEffect(() => clearHoverTimer, [])

  return (
    <div
      ref={cardRef}
      onClick={() => onEdit(task)}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={`group relative h-full min-h-[104px] flex flex-col rounded-xl border px-3 pt-3 pb-2 shadow-sm cursor-pointer transition hover:shadow-md ${
        dayColor ? 'border-gray-200 hover:border-blue-300' : done ? 'bg-green-50 border-green-200' : isNext ? 'bg-orange-50 border-orange-300' : 'bg-white border-gray-200 hover:border-blue-300'
      }`}
      style={dayColor ? { background: dayColor } : undefined}
    >
      {previewPos && createPortal(
        <div
          className="fixed z-[9999] bg-white border border-gray-200 rounded-xl shadow-xl p-3 pointer-events-none"
          style={{ top: previewPos.top, left: previewPos.left, width: PREVIEW_WIDTH }}
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-700">
            <Clock size={12} /> {timeRange(task)}
          </div>
          {task.task_date && (
            <div className="mt-0.5 text-[11px] text-gray-400">{format(parseISO(task.task_date), 'EEEE, dd/MM/yyyy')}</div>
          )}
          <div className={`mt-1.5 text-sm font-semibold text-gray-800 ${done ? 'line-through opacity-60' : ''}`}>{task.title}</div>
          {task.description && <RichDisplay content={task.description} className="mt-1.5" />}
          <div
            className={`mt-2 inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full ${done ? 'bg-green-50 text-green-700' : 'bg-orange-50 text-orange-700'}`}
          >
            {done ? 'Completed' : 'Pending'}
          </div>
        </div>,
        document.body
      )}
      {isNext && !done && (
        <span
          className="absolute -top-2.5 right-2 px-1.5 py-0.5 rounded-full text-[9px] font-bold text-white shadow-sm uppercase tracking-wide"
          style={{ background: 'var(--brand-orange)' }}
        >
          Next up
        </span>
      )}
      <span
        className="absolute -top-2.5 -left-2.5 w-5 h-5 rounded-full text-[10px] font-bold text-white flex items-center justify-center shadow-sm"
        style={{ background: done ? '#22c55e' : isNext ? 'var(--brand-orange)' : '#ef4444' }}
      >
        {step}
      </span>
      <div className={`flex items-center gap-1 text-[11px] font-semibold ${done ? 'text-green-700' : 'text-blue-700'}`}>
        <Clock size={11} /> {timeRange(task)}
      </div>
      <div className={`mt-1 text-sm font-semibold text-gray-800 line-clamp-2 ${done ? 'line-through opacity-60' : ''}`}>{task.title}</div>
      {task.description && (
        <div className="mt-0.5 text-[11px] text-gray-400 line-clamp-2">{stripHtmlPreview(task.description)}</div>
      )}
      <div className="mt-auto pt-2 flex items-center gap-1">
        <button
          onClick={e => { e.stopPropagation(); onToggle(task) }}
          title={done ? 'Mark pending' : 'Mark completed'}
          className={`flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${done ? 'bg-green-50 border-green-200 text-green-700' : 'border-gray-200 text-gray-400 hover:border-green-400 hover:text-green-600'}`}
        >
          <Check size={10} strokeWidth={3} /> {done ? 'Done' : 'Mark done'}
        </button>
        <button
          onClick={e => { e.stopPropagation(); onDelete(task) }}
          className="ml-auto opacity-0 group-hover:opacity-100 p-1 text-gray-300 hover:text-red-600"
          title="Delete"
        >
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  )
}

// Terminal "+" node so the flow visibly ends on an action.
function FlowAddCard({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="h-full w-full min-h-[104px] rounded-xl border-2 border-dashed border-gray-200 text-gray-400 hover:border-blue-300 hover:text-blue-600 flex flex-col items-center justify-center gap-1 text-xs font-medium"
    >
      <Plus size={16} /> {label}
    </button>
  )
}

// Width of the slim day-divider slot — wide enough for "dd/MM/yyyy" plus the
// weekday name, but far narrower than a task card, so consecutive days'
// cards stay packed together with just a thin gap between them instead of
// a blank card-sized hole.
const FLOW_DIVIDER_W = 84

// Day/date divider between two days' tasks — a slim strip (not a task-box)
// with the date/weekday above a short red rule. Rendered via SerpentineFlow's
// `isThin`, so it sits in the gutter alongside the real cards instead of
// taking up a card-width slot of its own.
function FlowDayDivider({ day }: { day: Date }) {
  return (
    <div className="h-full flex flex-col items-center justify-center gap-1 px-1 select-none" style={{ width: FLOW_DIVIDER_W }}>
      <div className="text-[10px] font-bold text-red-600 text-center leading-tight whitespace-nowrap">{format(day, 'dd/MM/yyyy')}</div>
      <div className="text-[9px] font-semibold text-red-400 text-center leading-tight">{format(day, 'EEEE')}</div>
      <div className="w-0.5 flex-1 min-h-[16px] bg-red-500 rounded-full my-1" />
      {isToday(day) && (
        <div className="text-[8px] font-bold uppercase tracking-wide px-1 py-0.5 rounded-full text-white whitespace-nowrap" style={{ background: 'var(--brand-orange)' }}>
          Today
        </div>
      )}
    </div>
  )
}

// One continuous node list for a set of days: a slim day-divider node ahead
// of each day's tasks, a single "Add task" node closing out the whole flow,
// and task step numbers running continuously across the whole list (not
// resetting per day) — fed into a single SerpentineFlow so the diagram
// never breaks into separate per-day flows. Shared by Week/Month/Custom.
type FlowNode =
  | { kind: 'divider'; day: Date }
  | { kind: 'task'; task: MyTask; step: number; dayIndex: number }
  | { kind: 'add'; day: Date }

// Task-box fill alternates pink / light blue across consecutive days with
// tasks, so the flow visibly groups each day apart from its neighbours.
export const FLOW_DAY_BORDER_COLORS = ['#fce7f3', '#dbeafe']

function buildFlowNodes(days: Date[], tasksByDate: Map<string, MyTask[]>): FlowNode[] {
  const nodes: FlowNode[] = []
  let step = 0
  let dayIndex = 0
  for (const day of days) {
    const key = format(day, 'yyyy-MM-dd')
    const dayTasks = tasksByDate.get(key) || []
    if (dayTasks.length === 0) continue
    nodes.push({ kind: 'divider', day })
    for (const t of dayTasks) {
      step += 1
      nodes.push({ kind: 'task', task: t, step, dayIndex })
    }
    dayIndex += 1
  }
  // A single "Add task" node closes out the whole flow (anchored to the last
  // day of the selected period), instead of one repeating after every day.
  if (days.length > 0) nodes.push({ kind: 'add', day: days[days.length - 1] })
  return nodes
}

// ── Main Tab ───────────────────────────────────────────────────────

export default function TopManMyTasksTab() {
  const [viewMode, setViewMode] = useState<ViewMode>('month')
  const [displayMode, setDisplayMode] = useState<'flow' | 'table'>('flow')
  const [anchorDate, setAnchorDate] = useState(new Date())
  const [customFrom, setCustomFrom] = useState(format(new Date(), 'yyyy-MM-dd'))
  const [customTo, setCustomTo] = useState(format(addDays(new Date(), 6), 'yyyy-MM-dd'))
  const [tasks, setTasks] = useState<MyTask[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [editingTask, setEditingTask] = useState<MyTask | null>(null)
  const [modalDefaultDate, setModalDefaultDate] = useState(format(new Date(), 'yyyy-MM-dd'))
  const [modalDefaultNoDate, setModalDefaultNoDate] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<MyTask | null>(null)

  // Serpentine flow layout — column count is measured from the container so
  // the snake re-flows on resize (capped so a wide screen still wraps).
  const [dayFlowEl, setDayFlowEl] = useState<HTMLDivElement | null>(null)
  const [weekFlowEl, setWeekFlowEl] = useState<HTMLDivElement | null>(null)
  const [customFlowEl, setCustomFlowEl] = useState<HTMLDivElement | null>(null)
  const dayCols = useFlowColumns(dayFlowEl, 210, 4)
  const weekCols = useFlowColumns(weekFlowEl, 190, 4)
  const customCols = useFlowColumns(customFlowEl, 210, 4)

  // Separate measured containers for Week/Month's continuous flow-mode
  // diagrams (task-card width) — distinct from weekCols above, which sizes
  // week's table-mode day-card grid (a different card width).
  const [weekFlowDiagramEl, setWeekFlowDiagramEl] = useState<HTMLDivElement | null>(null)
  const [monthFlowDiagramEl, setMonthFlowDiagramEl] = useState<HTMLDivElement | null>(null)
  const weekFlowDiagramCols = useFlowColumns(weekFlowDiagramEl, 210, 4)
  const monthFlowDiagramCols = useFlowColumns(monthFlowDiagramEl, 210, 4)

  const range = useMemo(() => {
    if (viewMode === 'day') {
      const d = format(anchorDate, 'yyyy-MM-dd')
      return { from: d, to: d }
    }
    if (viewMode === 'week') {
      return {
        from: format(startOfWeek(anchorDate, { weekStartsOn: 1 }), 'yyyy-MM-dd'),
        to: format(endOfWeek(anchorDate, { weekStartsOn: 1 }), 'yyyy-MM-dd'),
      }
    }
    if (viewMode === 'month') {
      return {
        from: format(startOfWeek(startOfMonth(anchorDate), { weekStartsOn: 1 }), 'yyyy-MM-dd'),
        to: format(endOfWeek(endOfMonth(anchorDate), { weekStartsOn: 1 }), 'yyyy-MM-dd'),
      }
    }
    return { from: customFrom, to: customTo }
  }, [viewMode, anchorDate, customFrom, customTo])

  const fetchTasks = useCallback(async () => {
    if (viewMode === 'custom' && (!customFrom || !customTo || customFrom > customTo)) return
    setLoading(true)
    try {
      const res = await topmanMyTasksApi.list({ date_from: range.from, date_to: range.to })
      setTasks(res.data)
    } catch {
      toast.error('Failed to load tasks')
    } finally {
      setLoading(false)
    }
  }, [range.from, range.to, viewMode, customFrom, customTo])

  useEffect(() => { fetchTasks() }, [fetchTasks])

  const tasksByDate = useMemo(() => {
    const map = new Map<string, MyTask[]>()
    for (const t of tasks) {
      if (!t.task_date) continue
      const arr = map.get(t.task_date) || []
      arr.push(t)
      map.set(t.task_date, arr)
    }
    for (const arr of map.values()) arr.sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''))
    return map
  }, [tasks])

  const [reminderSort, setReminderSort] = useState<'created_asc' | 'created_desc' | 'title_asc' | 'title_desc'>('created_asc')

  const reminders = useMemo(() => {
    const list = tasks.filter(t => !t.task_date)
    const sorted = [...list]
    switch (reminderSort) {
      case 'title_asc':
        sorted.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))
        break
      case 'title_desc':
        sorted.sort((a, b) => b.title.localeCompare(a.title, undefined, { sensitivity: 'base' }))
        break
      case 'created_desc':
        sorted.sort((a, b) => b.created_at.localeCompare(a.created_at))
        break
      case 'created_asc':
      default:
        sorted.sort((a, b) => a.created_at.localeCompare(b.created_at))
        break
    }
    return sorted
  }, [tasks, reminderSort])

  const goPrev = () => {
    if (viewMode === 'day') setAnchorDate(d => subDays(d, 1))
    else if (viewMode === 'week') setAnchorDate(d => subWeeks(d, 1))
    else if (viewMode === 'month') setAnchorDate(d => subMonths(d, 1))
  }
  const goNext = () => {
    if (viewMode === 'day') setAnchorDate(d => addDays(d, 1))
    else if (viewMode === 'week') setAnchorDate(d => addWeeks(d, 1))
    else if (viewMode === 'month') setAnchorDate(d => addMonths(d, 1))
  }
  const goToday = () => setAnchorDate(new Date())

  const openAdd = (dateStr?: string, noDate = false) => {
    setEditingTask(null)
    setModalDefaultDate(dateStr || format(anchorDate, 'yyyy-MM-dd'))
    setModalDefaultNoDate(noDate)
    setShowModal(true)
  }
  const openEdit = (t: MyTask) => {
    setEditingTask(t)
    setModalDefaultDate(t.task_date || format(new Date(), 'yyyy-MM-dd'))
    setModalDefaultNoDate(false)
    setShowModal(true)
  }
  const closeModal = () => setShowModal(false)
  const onSaved = (keepOpen?: boolean) => { if (!keepOpen) closeModal(); fetchTasks() }

  const handleToggle = async (t: MyTask) => {
    try {
      await topmanMyTasksApi.update(t.id, {
        title: t.title,
        task_date: t.task_date,
        start_time: t.start_time,
        end_time: t.end_time,
        description: t.description,
        status: t.status === 'completed' ? 'pending' : 'completed',
      })
      fetchTasks()
    } catch {
      toast.error('Update failed')
    }
  }

  const requestDelete = (t: MyTask) => { setShowModal(false); setDeleteTarget(t) }

  const performDelete = async (mode: ApplyToSeries) => {
    if (!deleteTarget) return
    try {
      const res = await topmanMyTasksApi.remove(deleteTarget.id, mode)
      const count = res.data?.count
      toast.success(count > 1 ? `${count} tasks deleted` : 'Task deleted')
      setDeleteTarget(null)
      closeModal()
      fetchTasks()
    } catch {
      toast.error('Delete failed')
    }
  }

  const monthWeeks = useMemo(() => {
    if (viewMode !== 'month') return []
    const start = startOfWeek(startOfMonth(anchorDate), { weekStartsOn: 1 })
    const end = endOfWeek(endOfMonth(anchorDate), { weekStartsOn: 1 })
    const days = eachDayOfInterval({ start, end })
    const weeks: Date[][] = []
    for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7))
    return weeks
  }, [viewMode, anchorDate])

  const weekDays = useMemo(() => {
    if (viewMode !== 'week') return []
    return eachDayOfInterval({ start: startOfWeek(anchorDate, { weekStartsOn: 1 }), end: endOfWeek(anchorDate, { weekStartsOn: 1 }) })
  }, [viewMode, anchorDate])

  const customRangeValid = viewMode === 'custom' && !!customFrom && !!customTo && customFrom <= customTo

  // The agenda days are derived from the tasks themselves rather than by
  // expanding every day between From/To: a long range (e.g. a year out) used
  // to be truncated to the first 62 days, which silently hid every task after
  // that. Empty days are skipped when rendering anyway, so nothing is lost.
  const customDays = useMemo(() => {
    if (!customRangeValid) return []
    return [...tasksByDate.keys()]
      .filter(k => k >= customFrom && k <= customTo)
      .sort()
      .map(k => parseISO(k))
  }, [customRangeValid, customFrom, customTo, tasksByDate])

  const customFlowNodes = useMemo(() => buildFlowNodes(customDays, tasksByDate), [customDays, tasksByDate])

  // Same day-with-tasks derivation as customDays, scoped to the visible week.
  const weekFlowDays = useMemo(() => {
    if (viewMode !== 'week') return []
    const from = format(startOfWeek(anchorDate, { weekStartsOn: 1 }), 'yyyy-MM-dd')
    const to = format(endOfWeek(anchorDate, { weekStartsOn: 1 }), 'yyyy-MM-dd')
    return [...tasksByDate.keys()].filter(k => k >= from && k <= to).sort().map(k => parseISO(k))
  }, [viewMode, anchorDate, tasksByDate])

  const weekFlowNodes = useMemo(() => buildFlowNodes(weekFlowDays, tasksByDate), [weekFlowDays, tasksByDate])

  // Same derivation, scoped to the visible month's calendar grid (including
  // the leading/trailing days from adjacent months shown to fill the grid).
  const monthFlowDays = useMemo(() => {
    if (viewMode !== 'month') return []
    const from = format(startOfWeek(startOfMonth(anchorDate), { weekStartsOn: 1 }), 'yyyy-MM-dd')
    const to = format(endOfWeek(endOfMonth(anchorDate), { weekStartsOn: 1 }), 'yyyy-MM-dd')
    return [...tasksByDate.keys()].filter(k => k >= from && k <= to).sort().map(k => parseISO(k))
  }, [viewMode, anchorDate, tasksByDate])

  const monthFlowNodes = useMemo(() => buildFlowNodes(monthFlowDays, tasksByDate), [monthFlowDays, tasksByDate])

  // The next actionable task among whatever's currently loaded (`tasks` is
  // always scoped to the active view's date range): the earliest pending
  // task at/after now, or — if every pending task in range is already
  // overdue — the earliest pending task overall, so something is always
  // highlighted whichever period/mode is on screen.
  const nextUpcomingTaskId = useMemo(() => {
    const now = new Date()
    const nowDate = format(now, 'yyyy-MM-dd')
    const nowTime = format(now, 'HH:mm')
    const pending = tasks
      .filter((t): t is MyTask & { task_date: string } => !!t.task_date && t.status !== 'completed')
      .sort((a, b) => (a.task_date + (a.start_time || '')).localeCompare(b.task_date + (b.start_time || '')))
    const upcoming = pending.find(t => {
      const d = t.task_date
      if (d > nowDate) return true
      if (d === nowDate) return !t.start_time || t.start_time >= nowTime
      return false
    })
    return (upcoming ?? pending[0])?.id ?? null
  }, [tasks])

  const periodLabel = viewMode === 'day'
    ? format(anchorDate, 'EEEE, dd/MM/yyyy')
    : viewMode === 'week'
    ? `${format(startOfWeek(anchorDate, { weekStartsOn: 1 }), 'dd/MM')} – ${format(endOfWeek(anchorDate, { weekStartsOn: 1 }), 'dd/MM/yyyy')}`
    : viewMode === 'month'
    ? format(anchorDate, 'MMMM yyyy')
    : ''

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <CalendarClock size={22} className="text-blue-600" />
          <h2 className="text-xl font-bold text-gray-800">My Tasks</h2>
          <span className="ml-1 bg-gray-100 text-gray-500 text-xs font-semibold px-2 py-0.5 rounded-full">{tasks.length}</span>
          <span className="ml-2 text-xs text-gray-400">Private · Admin only</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => openAdd(undefined, true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 text-gray-600"
          >
            <Plus size={14} /> Add Reminder
          </button>
          <button
            onClick={() => openAdd()}
            className="flex items-center gap-1.5 px-4 py-1.5 text-sm text-white rounded-lg font-semibold"
            style={{ background: 'var(--brand-orange)' }}
          >
            <Plus size={14} /> Add Task
          </button>
        </div>
      </div>

      {/* Reminders — standing items with no date, always visible regardless of view */}
      {reminders.length > 0 && (
        <div className="card">
          <h3 className="text-sm font-semibold text-gray-700 mb-2 flex items-center gap-1.5">
            📌 Reminders
            <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full font-medium">{reminders.length}</span>
            <select
              value={reminderSort}
              onChange={e => setReminderSort(e.target.value as typeof reminderSort)}
              className="ml-auto text-xs border border-gray-200 rounded-lg px-2 py-1 text-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="created_asc">Date created (oldest first)</option>
              <option value="created_desc">Date created (newest first)</option>
              <option value="title_asc">Title (A → Z)</option>
              <option value="title_desc">Title (Z → A)</option>
            </select>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-x-3 gap-y-1.5">
            {reminders.map(t => (
              <TaskRow key={t.id} task={t} onEdit={openEdit} onToggle={handleToggle} onDelete={requestDelete} />
            ))}
          </div>
        </div>
      )}

      {/* View mode + navigation */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex border border-gray-200 rounded-lg overflow-hidden">
          {(['day', 'week', 'month', 'custom'] as ViewMode[]).map(mode => (
            <button
              key={mode}
              onClick={() => setViewMode(mode)}
              className={`px-3.5 py-1.5 text-sm font-medium capitalize ${viewMode === mode ? 'text-white' : 'text-gray-600 hover:bg-gray-50'}`}
              style={viewMode === mode ? { background: 'var(--brand-orange)' } : undefined}
            >
              {mode}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex border border-gray-200 rounded-lg overflow-hidden">
            <button
              onClick={() => setDisplayMode('flow')}
              title="Flow diagram view"
              className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium ${displayMode === 'flow' ? 'text-white' : 'text-gray-600 hover:bg-gray-50'}`}
              style={displayMode === 'flow' ? { background: 'var(--brand-orange)' } : undefined}
            >
              <Workflow size={14} /> Flow
            </button>
            <button
              onClick={() => setDisplayMode('table')}
              title="Table view"
              className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium ${displayMode === 'table' ? 'text-white' : 'text-gray-600 hover:bg-gray-50'}`}
              style={displayMode === 'table' ? { background: 'var(--brand-orange)' } : undefined}
            >
              <Table2 size={14} /> Table
            </button>
          </div>

          {viewMode === 'custom' ? (
            <div className="flex items-center gap-2 text-sm">
              <DateField value={customFrom} onChange={setCustomFrom}
                className="border rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              <span className="text-gray-400">to</span>
              <DateField value={customTo} onChange={setCustomTo}
                className="border rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button onClick={goPrev} className="p-1.5 border border-gray-200 rounded-lg text-gray-500 hover:bg-gray-50"><ChevronLeft size={16} /></button>
              <button onClick={goToday} className="px-3 py-1.5 text-sm border border-gray-200 rounded-lg text-gray-600 hover:bg-gray-50">Today</button>
              <button onClick={goNext} className="p-1.5 border border-gray-200 rounded-lg text-gray-500 hover:bg-gray-50"><ChevronRight size={16} /></button>
              <span className="ml-2 text-sm font-semibold text-gray-700">{periodLabel}</span>
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <div className="text-center py-16 text-gray-400 text-sm">Loading…</div>
      ) : (
        <>
          {/* Day view — serpentine flow diagram (or a plain task list in Table mode), ordered by time */}
          {viewMode === 'day' && (() => {
            const dayKey = format(anchorDate, 'yyyy-MM-dd')
            const dayTasks = tasksByDate.get(dayKey) || []

            if (dayTasks.length === 0) {
              return (
                <div className="card text-center py-10 text-gray-400 text-sm">
                  No tasks for this day.{' '}
                  <button onClick={() => openAdd(dayKey)} className="text-blue-600 hover:underline">Add one?</button>
                </div>
              )
            }

            if (displayMode === 'table') {
              return (
                <div className="card divide-y divide-gray-100">
                  {dayTasks.map(t => (
                    <div key={t.id} className="py-1 first:pt-0 last:pb-0">
                      <TaskRow task={t} onEdit={openEdit} onToggle={handleToggle} onDelete={requestDelete} />
                    </div>
                  ))}
                </div>
              )
            }

            type DayNode = { kind: 'task'; task: MyTask } | { kind: 'add' }
            const nodes: DayNode[] = [
              ...dayTasks.map(t => ({ kind: 'task', task: t }) as DayNode),
              { kind: 'add' },
            ]
            return (
              <div ref={setDayFlowEl}>
                <div className="flex items-center gap-2 mb-3 text-xs">
                  <span className="font-semibold text-gray-500 uppercase tracking-wide">Timeline</span>
                  <span className="h-px flex-1 bg-gray-200" />
                  <span className="text-gray-400">
                    {dayTasks.length} task{dayTasks.length === 1 ? '' : 's'} · earliest → latest
                  </span>
                </div>
                <SerpentineFlow
                  items={nodes}
                  cols={dayCols}
                  keyOf={(n, i) => (n.kind === 'task' ? `task-${n.task.id}` : `add-${i}`)}
                  render={(n, i) => n.kind === 'task'
                    ? <FlowTaskCard task={n.task} step={i + 1} isNext={n.task.id === nextUpcomingTaskId} onEdit={openEdit} onToggle={handleToggle} onDelete={requestDelete} />
                    : <FlowAddCard label="Add task" onClick={() => openAdd(dayKey)} />}
                />
              </div>
            )
          })()}

          {/* Week view — continuous flow diagram in Flow mode, or the compact
              day-card grid (Table mode) */}
          {viewMode === 'week' && (
            displayMode === 'flow' ? (
              weekFlowNodes.length === 0 ? (
                <div className="text-center py-16 text-gray-400 text-sm">
                  No tasks this week.{' '}
                  <button onClick={() => openAdd(format(anchorDate, 'yyyy-MM-dd'))} className="text-blue-600 hover:underline">Add one?</button>
                </div>
              ) : (
                <div ref={setWeekFlowDiagramEl}>
                  <SerpentineFlow
                    items={weekFlowNodes}
                    cols={weekFlowDiagramCols}
                    isThin={n => n.kind === 'divider'}
                    keyOf={(n, i) => n.kind === 'task'
                      ? `task-${n.task.id}`
                      : n.kind === 'divider'
                      ? `divider-${format(n.day, 'yyyy-MM-dd')}`
                      : `add-${format(n.day, 'yyyy-MM-dd')}-${i}`}
                    render={n => n.kind === 'divider'
                      ? <FlowDayDivider day={n.day} />
                      : n.kind === 'add'
                      ? <FlowAddCard label="Add task" onClick={() => openAdd(format(n.day, 'yyyy-MM-dd'))} />
                      : (
                        <FlowTaskCard
                          task={n.task}
                          step={n.step}
                          isNext={n.task.id === nextUpcomingTaskId}
                          dayColor={FLOW_DAY_BORDER_COLORS[n.dayIndex % FLOW_DAY_BORDER_COLORS.length]}
                          onEdit={openEdit}
                          onToggle={handleToggle}
                          onDelete={requestDelete}
                        />
                      )}
                  />
                </div>
              )
            ) : (
              <div ref={setWeekFlowEl}>
                <SerpentineFlow
                  items={weekDays}
                  cols={weekCols}
                  keyOf={day => format(day, 'yyyy-MM-dd')}
                  render={day => {
                    const key = format(day, 'yyyy-MM-dd')
                    const dayTasks = tasksByDate.get(key) || []
                    return (
                      <div className={`card !p-3 h-full flex flex-col ${isToday(day) ? 'ring-2 ring-blue-400' : ''}`}>
                        <div className="flex items-center justify-between mb-2">
                          <div>
                            <div className="text-xs font-semibold text-gray-500">{format(day, 'EEE')}</div>
                            <div className={`text-sm font-bold ${isToday(day) ? 'text-blue-600' : 'text-gray-800'}`}>{format(day, 'dd/MM')}</div>
                          </div>
                          <button onClick={() => openAdd(key)} className="p-1 text-gray-300 hover:text-blue-600"><Plus size={14} /></button>
                        </div>
                        <div className="space-y-1.5">
                          {dayTasks.length === 0 ? (
                            <div className="text-xs text-gray-300">—</div>
                          ) : (
                            dayTasks.map(t => <TaskRow key={t.id} task={t} compact onEdit={openEdit} onToggle={handleToggle} onDelete={requestDelete} />)
                          )}
                        </div>
                      </div>
                    )
                  }}
                />
              </div>
            )
          )}

          {/* Month view — continuous flow diagram in Flow mode, or the
              calendar grid (Table mode) */}
          {viewMode === 'month' && (
            displayMode === 'flow' ? (
              monthFlowNodes.length === 0 ? (
                <div className="text-center py-16 text-gray-400 text-sm">No tasks this month.</div>
              ) : (
                <div ref={setMonthFlowDiagramEl}>
                  <SerpentineFlow
                    items={monthFlowNodes}
                    cols={monthFlowDiagramCols}
                    isThin={n => n.kind === 'divider'}
                    keyOf={(n, i) => n.kind === 'task'
                      ? `task-${n.task.id}`
                      : n.kind === 'divider'
                      ? `divider-${format(n.day, 'yyyy-MM-dd')}`
                      : `add-${format(n.day, 'yyyy-MM-dd')}-${i}`}
                    render={n => n.kind === 'divider'
                      ? <FlowDayDivider day={n.day} />
                      : n.kind === 'add'
                      ? <FlowAddCard label="Add task" onClick={() => openAdd(format(n.day, 'yyyy-MM-dd'))} />
                      : (
                        <FlowTaskCard
                          task={n.task}
                          step={n.step}
                          isNext={n.task.id === nextUpcomingTaskId}
                          dayColor={FLOW_DAY_BORDER_COLORS[n.dayIndex % FLOW_DAY_BORDER_COLORS.length]}
                          onEdit={openEdit}
                          onToggle={handleToggle}
                          onDelete={requestDelete}
                        />
                      )}
                  />
                </div>
              )
            ) : (
              <div className="card !p-0 overflow-hidden">
                <div className="grid grid-cols-7 bg-gray-50 border-b border-gray-200">
                  {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => (
                    <div key={d} className="px-2 py-2 text-xs font-semibold text-gray-500 text-center">{d}</div>
                  ))}
                </div>
                {monthWeeks.map((week, wi) => (
                  <div key={wi} className="grid grid-cols-7 border-b border-gray-100 last:border-b-0">
                    {week.map(day => {
                      const key = format(day, 'yyyy-MM-dd')
                      const dayTasks = tasksByDate.get(key) || []
                      const inMonth = isSameMonth(day, anchorDate)
                      const shown = dayTasks.slice(0, 3)
                      const overflow = dayTasks.length - shown.length
                      return (
                        <div
                          key={key}
                          onClick={() => openAdd(key)}
                          className={`min-h-[92px] border-r border-gray-100 last:border-r-0 p-1.5 cursor-pointer hover:bg-gray-50 ${!inMonth ? 'bg-gray-50/50' : ''}`}
                        >
                          <div className={`text-xs font-semibold mb-1 ${isToday(day) ? 'inline-flex items-center justify-center w-5 h-5 rounded-full text-white' : (inMonth ? 'text-gray-600' : 'text-gray-300')}`}
                            style={isToday(day) ? { background: 'var(--brand-orange)' } : undefined}>
                            {format(day, 'd')}
                          </div>
                          <div className="space-y-1">
                            {shown.map(t => (
                              <div
                                key={t.id}
                                onClick={e => { e.stopPropagation(); openEdit(t) }}
                                className={`text-[11px] truncate px-1.5 py-0.5 rounded ${t.status === 'completed' ? 'bg-green-50 text-green-700 line-through' : 'bg-blue-50 text-blue-700'}`}
                              >
                                {t.start_time ? `${fmtTime(t.start_time)} ` : ''}{t.title}
                              </div>
                            ))}
                            {overflow > 0 && <div className="text-[10px] text-gray-400 px-1.5">+{overflow} more</div>}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ))}
              </div>
            )
          )}

          {/* Custom range view — one continuous flow diagram spanning the whole
              range in Flow mode (days separated inline by a red divider node
              instead of being broken into separate per-day flows), or a
              plain per-day agenda list in Table mode. */}
          {viewMode === 'custom' && (
            !customRangeValid ? (
              <div className="text-center py-16 text-gray-400 text-sm">Pick a valid From/To range above.</div>
            ) : displayMode === 'table' ? (
              customDays.length === 0 ? (
                <div className="text-center py-16 text-gray-400 text-sm">
                  No tasks in this range.{' '}
                  <button onClick={() => openAdd(customFrom)} className="text-blue-600 hover:underline">Add one?</button>
                </div>
              ) : (
                <div className="space-y-4">
                  {customDays.map(day => {
                    const key = format(day, 'yyyy-MM-dd')
                    const dayTasks = tasksByDate.get(key) || []
                    if (dayTasks.length === 0) return null
                    return (
                      <div key={key} className="card">
                        <div className={`mb-2 pb-2 border-b border-gray-100 flex items-center gap-2 ${isToday(day) ? 'text-orange-600' : 'text-gray-700'}`}>
                          <span className="text-sm font-semibold">{format(day, 'EEEE, dd/MM/yyyy')}</span>
                          {isToday(day) && (
                            <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-full text-white" style={{ background: 'var(--brand-orange)' }}>
                              Today
                            </span>
                          )}
                        </div>
                        <div className="space-y-1">
                          {dayTasks.map(t => <TaskRow key={t.id} task={t} onEdit={openEdit} onToggle={handleToggle} onDelete={requestDelete} />)}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )
            ) : (
              <div className="space-y-3">
                {customFlowNodes.length === 0 ? (
                  <div className="text-center py-16 text-gray-400 text-sm">
                    No tasks in this range.{' '}
                    <button onClick={() => openAdd(customFrom)} className="text-blue-600 hover:underline">Add one?</button>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-gray-500 uppercase tracking-wide">Timeline</span>
                      <span className="h-px flex-1 bg-gray-200" />
                      <span className="text-gray-400">
                        {tasks.filter(t => t.task_date).length} task{tasks.filter(t => t.task_date).length === 1 ? '' : 's'} across {customDays.length} day{customDays.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div ref={setCustomFlowEl}>
                      <SerpentineFlow
                        items={customFlowNodes}
                        cols={customCols}
                        isThin={n => n.kind === 'divider'}
                        keyOf={(n, i) => n.kind === 'task'
                          ? `task-${n.task.id}`
                          : n.kind === 'divider'
                          ? `divider-${format(n.day, 'yyyy-MM-dd')}`
                          : `add-${format(n.day, 'yyyy-MM-dd')}-${i}`}
                        render={n => n.kind === 'divider'
                          ? <FlowDayDivider day={n.day} />
                          : n.kind === 'add'
                          ? <FlowAddCard label="Add task" onClick={() => openAdd(format(n.day, 'yyyy-MM-dd'))} />
                          : (
                            <FlowTaskCard
                              task={n.task}
                              step={n.step}
                              isNext={n.task.id === nextUpcomingTaskId}
                              dayColor={FLOW_DAY_BORDER_COLORS[n.dayIndex % FLOW_DAY_BORDER_COLORS.length]}
                              onEdit={openEdit}
                              onToggle={handleToggle}
                              onDelete={requestDelete}
                            />
                          )}
                      />
                    </div>
                  </>
                )}
              </div>
            )
          )}
        </>
      )}

      {showModal && (
        <TaskModal
          task={editingTask}
          defaultDate={modalDefaultDate}
          defaultNoDate={modalDefaultNoDate}
          onClose={closeModal}
          onSaved={onSaved}
          onDeleteRequest={requestDelete}
        />
      )}

      {deleteTarget && (
        <DeleteConfirmModal
          task={deleteTarget}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={performDelete}
        />
      )}
    </div>
  )
}
