import { useState, useEffect, useCallback } from 'react'
import { eroyalApi } from '../../api'
import toast from 'react-hot-toast'
import { Plus, Pencil, Trash2, ChevronDown, ChevronUp } from 'lucide-react'
import { DraggableModal } from '../../components/ui/DraggableModal'
import DualScrollX from '../../components/DualScrollX'

type ERoyalMeeting = {
  id: number
  date: string
  time: string
  description?: string
  is_archived: boolean
  created_at: string
}

type ERoyalEntry = {
  id: number
  meeting_id: number
  date: string
  time: string
  description?: string
  created_at: string
}

const fmtDate = (d?: string) =>
  d ? new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

const Modal = DraggableModal

type MeetingFormProps = {
  initial?: Partial<ERoyalMeeting>
  onSave: (data: { date: string; time: string; description?: string }) => Promise<void>
  onClose: () => void
}

function MeetingFormModal({ initial, onSave, onClose }: MeetingFormProps) {
  const [form, setForm] = useState({
    date: initial?.date ?? '',
    time: initial?.time ?? '',
    description: initial?.description ?? '',
  })
  const [saving, setSaving] = useState(false)

  const handle = async () => {
    if (!form.date) { toast.error('Date is required'); return }
    if (!form.time) { toast.error('Time is required'); return }
    setSaving(true)
    const time = form.time.length === 5 ? form.time + ':00' : form.time
    try {
      await onSave({ date: form.date, time, description: form.description || undefined })
      onClose()
    } catch (err: any) {
      const detail = err?.response?.data?.detail
      const msg = Array.isArray(detail)
        ? detail.map((d: any) => d.msg || String(d)).join('; ')
        : (typeof detail === 'string' ? detail : 'Failed to save meeting')
      toast.error(msg)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={initial?.id ? 'Edit Meeting' : 'Add Meeting'} onClose={onClose}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Date *</label>
            <input type="date" className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Time *</label>
            <input type="time" className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={form.time} onChange={e => setForm(f => ({ ...f, time: e.target.value }))} />
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Description</label>
          <textarea className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y" rows={5}
            value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
          <button type="button" onClick={handle} disabled={saving}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

type EntriesModalProps = {
  meeting: ERoyalMeeting
  onClose: () => void
}

function EntriesModal({ meeting, onClose }: EntriesModalProps) {
  const [entries, setEntries] = useState<ERoyalEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [newEntry, setNewEntry] = useState({ date: '', time: '', description: '' })
  const [saving, setSaving] = useState(false)
  const [editId, setEditId] = useState<number | null>(null)
  const [editForm, setEditForm] = useState({ date: '', time: '', description: '' })
  const [editSaving, setEditSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await eroyalApi.entries(meeting.id)
      setEntries(res.data)
    } catch {
      toast.error('Failed to load entries')
    } finally {
      setLoading(false)
    }
  }, [meeting.id])

  useEffect(() => { load() }, [load])

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newEntry.date) { toast.error('Date is required'); return }
    if (!newEntry.time) { toast.error('Time is required'); return }
    setSaving(true)
    try {
      await eroyalApi.addEntry(meeting.id, {
        date: newEntry.date,
        time: newEntry.time,
        description: newEntry.description || undefined,
      })
      toast.success('Entry added')
      setNewEntry({ date: '', time: '', description: '' })
      setShowAdd(false)
      await load()
    } catch {
      toast.error('Failed to add entry')
    } finally {
      setSaving(false)
    }
  }

  const startEdit = (e: ERoyalEntry) => {
    setEditId(e.id)
    setEditForm({ date: e.date, time: e.time, description: e.description ?? '' })
  }

  const handleEdit = async (ev: React.FormEvent, entryId: number) => {
    ev.preventDefault()
    if (!editForm.date) { toast.error('Date is required'); return }
    if (!editForm.time) { toast.error('Time is required'); return }
    setEditSaving(true)
    try {
      await eroyalApi.updateEntry(meeting.id, entryId, {
        date: editForm.date,
        time: editForm.time,
        description: editForm.description || undefined,
      })
      toast.success('Entry updated')
      setEditId(null)
      await load()
    } catch {
      toast.error('Failed to update entry')
    } finally {
      setEditSaving(false)
    }
  }

  const handleDelete = async (entryId: number) => {
    if (!confirm('Delete this entry?')) return
    try {
      await eroyalApi.deleteEntry(meeting.id, entryId)
      toast.success('Entry deleted')
      await load()
    } catch {
      toast.error('Failed to delete entry')
    }
  }

  return (
    <Modal title={`Entries — ${fmtDate(meeting.date)} ${meeting.time}`} onClose={onClose}>
      <div className="space-y-4">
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
            <form onSubmit={handleAdd} className="mt-3 border rounded-lg p-3 bg-blue-50 space-y-2">
              <div className="flex justify-end gap-2 pb-2 border-b border-blue-200">
                <button type="button" onClick={() => setShowAdd(false)} className="text-xs text-gray-500 hover:text-gray-700 px-3 py-1">Cancel</button>
                <button type="submit" disabled={saving}
                  className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-60">
                  {saving ? 'Saving…' : 'Add'}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Date *</label>
                  <input type="date" className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    value={newEntry.date} onChange={e => setNewEntry(f => ({ ...f, date: e.target.value }))} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Time *</label>
                  <input type="time" className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    value={newEntry.time} onChange={e => setNewEntry(f => ({ ...f, time: e.target.value }))} />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Description</label>
                <textarea className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y" rows={4}
                  value={newEntry.description} onChange={e => setNewEntry(f => ({ ...f, description: e.target.value }))} />
              </div>
            </form>
          )}
        </div>

        <div>
          <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Meeting Entries</div>
          {loading ? (
            <p className="text-sm text-gray-400">Loading…</p>
          ) : entries.length === 0 ? (
            <p className="text-sm text-gray-400">No entries yet.</p>
          ) : (
            <div className="space-y-2">
              {entries.map((entry, i) => (
                <div key={entry.id} className={`border rounded-lg p-3 ${i === 0 ? 'border-blue-200 bg-blue-50' : 'bg-gray-50'}`}>
                  {editId === entry.id ? (
                    <form onSubmit={ev => handleEdit(ev, entry.id)} className="space-y-2">
                      <div className="flex justify-end gap-2 pb-2 border-b border-gray-200">
                        <button type="button" onClick={() => setEditId(null)} className="text-xs text-gray-500 hover:text-gray-700 px-3 py-1">Cancel</button>
                        <button type="submit" disabled={editSaving}
                          className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-60">
                          {editSaving ? 'Saving…' : 'Save'}
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Date *</label>
                          <input type="date" className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={editForm.date} onChange={e => setEditForm(f => ({ ...f, date: e.target.value }))} />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Time *</label>
                          <input type="time" className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={editForm.time} onChange={e => setEditForm(f => ({ ...f, time: e.target.value }))} />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-gray-600 mb-1">Description</label>
                        <textarea className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y" rows={4}
                          value={editForm.description} onChange={e => setEditForm(f => ({ ...f, description: e.target.value }))} />
                      </div>
                    </form>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        {i === 0 && <span className="text-xs text-blue-600 font-semibold">Latest</span>}
                        <div className="text-xs text-gray-500 mt-0.5">{fmtDate(entry.date)} at {entry.time}</div>
                        {entry.description && <div className="text-sm text-gray-700 mt-1">{entry.description}</div>}
                      </div>
                      <div className="flex-shrink-0 flex items-center gap-1.5">
                        <button
                          onClick={() => startEdit(entry)}
                          className="flex items-center gap-1 px-2 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50"
                        >
                          <Pencil size={11} /> Edit
                        </button>
                        <button
                          onClick={() => handleDelete(entry.id)}
                          className="flex items-center gap-1 px-2 py-1 text-xs text-red-600 border border-red-200 rounded hover:bg-red-50"
                        >
                          <Trash2 size={11} /> Delete
                        </button>
                      </div>
                    </div>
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

export default function ERoyalPage() {
  const [meetings, setMeetings] = useState<ERoyalMeeting[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editMeeting, setEditMeeting] = useState<ERoyalMeeting | null>(null)
  const [entriesMeeting, setEntriesMeeting] = useState<ERoyalMeeting | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await eroyalApi.meetings()
      setMeetings(res.data)
    } catch {
      toast.error('Failed to load eRoyal meetings')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const handleSave = async (data: { date: string; time: string; description?: string }) => {
    if (editMeeting) {
      await eroyalApi.updateMeeting(editMeeting.id, data)
      toast.success('Meeting updated')
    } else {
      await eroyalApi.createMeeting(data)
      toast.success('Meeting added')
    }
    await load()
  }

  const handleDelete = async (m: ERoyalMeeting) => {
    if (!confirm('Delete this meeting and all its entries?')) return
    try {
      await eroyalApi.deleteMeeting(m.id)
      toast.success('Meeting deleted')
      await load()
    } catch {
      toast.error('Failed to delete meeting')
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold text-gray-800">eRoyal Meetings</h2>
        <button
          onClick={() => { setEditMeeting(null); setShowForm(true) }}
          className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
        >
          <Plus size={14} /> Add Meeting
        </button>
      </div>

      <DualScrollX className="bg-white rounded-xl border border-gray-200">
        {loading ? (
          <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
        ) : meetings.length === 0 ? (
          <div className="p-8 text-center text-gray-400 text-sm">No meetings yet. Click "Add Meeting" to get started.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b text-xs text-gray-500 uppercase tracking-wide">
                <th className="px-4 py-3 text-left w-8">#</th>
                <th className="px-4 py-3 text-left">Date</th>
                <th className="px-4 py-3 text-left">Time</th>
                <th className="px-4 py-3 text-left">Description</th>
                <th className="px-4 py-3 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {meetings.map((m, i) => (
                <tr key={m.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 text-gray-400">{i + 1}</td>
                  <td className="px-4 py-3 text-gray-700 whitespace-nowrap">{fmtDate(m.date)}</td>
                  <td className="px-4 py-3 text-gray-700 whitespace-nowrap">{m.time}</td>
                  <td className="px-4 py-3 text-gray-500 max-w-xs truncate">{m.description ?? '—'}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-center gap-2">
                      <button
                        onClick={() => setEntriesMeeting(m)}
                        className="flex items-center gap-1 px-2 py-1 text-xs text-green-600 border border-green-200 rounded hover:bg-green-50"
                      >
                        <Plus size={11} /> Entries
                      </button>
                      <button
                        onClick={() => { setEditMeeting(m); setShowForm(true) }}
                        className="flex items-center gap-1 px-2 py-1 text-xs text-blue-600 border border-blue-200 rounded hover:bg-blue-50"
                      >
                        <Pencil size={11} /> Edit
                      </button>
                      <button
                        onClick={() => handleDelete(m)}
                        className="flex items-center gap-1 px-2 py-1 text-xs text-red-600 border border-red-200 rounded hover:bg-red-50"
                      >
                        <Trash2 size={11} /> Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </DualScrollX>

      {showForm && (
        <MeetingFormModal
          initial={editMeeting ?? undefined}
          onSave={handleSave}
          onClose={() => { setShowForm(false); setEditMeeting(null) }}
        />
      )}

      {entriesMeeting && (
        <EntriesModal
          meeting={entriesMeeting}
          onClose={() => setEntriesMeeting(null)}
        />
      )}
    </div>
  )
}
