import { useState, useEffect } from 'react'
import { intranetApi } from '../../api'
import { useAuthStore, canManageContent } from '../../store/authStore'
import toast from 'react-hot-toast'
import { Edit2, X, Check } from 'lucide-react'
import { RichTextEditor, RichDisplay } from '../../components/ui/RichText'

export default function PoliciesPage() {
  const { user } = useAuthStore()
  const isAdmin = canManageContent(user?.role)
  const [policies, setPolicies] = useState<any[]>([])
  const [selected, setSelected] = useState<any>(null)
  const [showAdd, setShowAdd] = useState(false)
  const [form, setForm] = useState({ title: '', content: '' })

  const [editMode, setEditMode] = useState(false)
  const [editForm, setEditForm] = useState({ title: '', content: '' })
  const [editSaving, setEditSaving] = useState(false)

  const reload = async () => {
    const r = await intranetApi.policies()
    setPolicies(r.data)
    return r.data as any[]
  }

  useEffect(() => {
    reload().then(data => { if (data.length > 0) setSelected(data[0]) })
  }, [])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await intranetApi.createPolicy(form)
      toast.success('Policy created')
      setForm({ title: '', content: '' })
      setShowAdd(false)
      await reload()
    } catch { toast.error('Failed to create policy') }
  }

  const openEdit = () => {
    setEditForm({ title: selected.title, content: selected.content || '' })
    setEditMode(true)
  }

  const cancelEdit = () => setEditMode(false)

  const handleEditSave = async () => {
    setEditSaving(true)
    try {
      const res = await intranetApi.updatePolicy(selected.id, editForm)
      const updated = res.data
      setSelected(updated)
      setPolicies(prev => prev.map(p => p.id === updated.id ? { ...p, ...updated } : p))
      toast.success('Policy updated')
      setEditMode(false)
    } catch { toast.error('Failed to update policy') }
    finally { setEditSaving(false) }
  }

  const handleSelect = (p: any) => {
    setSelected(p)
    setEditMode(false)
  }

  return (
    <div className="max-w-5xl flex gap-4">
      {/* Sidebar */}
      <div className="w-64 flex-shrink-0">
        <div className="flex justify-between items-center mb-3">
          <h2 className="text-sm font-semibold text-gray-700">Policies</h2>
          {isAdmin && (
            <button onClick={() => setShowAdd(!showAdd)} className="text-xs btn-primary py-1 px-2">+ Add</button>
          )}
        </div>
        {showAdd && (
          <form onSubmit={handleCreate} className="card mb-3 space-y-2">
            <div className="flex justify-end pb-2 border-b border-gray-100">
              <button type="submit" className="btn-primary py-1 text-xs">Create</button>
            </div>
            <input className="input text-xs" placeholder="Policy title" value={form.title} onChange={e => setForm({...form, title: e.target.value})} required />
            <RichTextEditor content={form.content} onChange={html => setForm({...form, content: html})} placeholder="Content" minHeight={100} />
          </form>
        )}
        <div className="space-y-1">
          {policies.map(p => (
            <button key={p.id} onClick={() => handleSelect(p)}
              className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${selected?.id === p.id ? 'bg-orange-500 text-white' : 'hover:bg-gray-100'}`}>
              <div className="font-mono text-xs opacity-70">{p.code}</div>
              <div className="font-medium truncate">{p.title}</div>
            </button>
          ))}
          {policies.length === 0 && <p className="text-xs text-gray-400 px-2">No policies yet.</p>}
        </div>
      </div>

      {/* Detail panel */}
      <div className="flex-1 card min-h-[400px]">
        {selected ? (
          editMode ? (
            /* ── Edit mode ── */
            <div className="space-y-3">
              <div className="flex justify-between items-center mb-2">
                <span className="font-mono text-xs text-gray-500">{selected.code}</span>
                <div className="flex gap-2">
                  <button
                    onClick={handleEditSave}
                    disabled={editSaving}
                    className="flex items-center gap-1 px-3 py-1.5 text-xs bg-green-600 text-white rounded-lg hover:bg-green-700 font-medium disabled:opacity-60"
                  >
                    <Check size={12} /> {editSaving ? 'Saving...' : 'Save'}
                  </button>
                  <button
                    onClick={cancelEdit}
                    className="flex items-center gap-1 px-3 py-1.5 text-xs border border-gray-300 text-gray-600 rounded-lg hover:bg-gray-50"
                  >
                    <X size={12} /> Cancel
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Title</label>
                <input
                  className="input font-semibold"
                  value={editForm.title}
                  onChange={e => setEditForm({ ...editForm, title: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Content</label>
                <RichTextEditor
                  content={editForm.content}
                  onChange={html => setEditForm({ ...editForm, content: html })}
                  minHeight={300}
                  resizable
                />
              </div>
            </div>
          ) : (
            /* ── View mode ── */
            <>
              <div className="flex justify-between items-start mb-4">
                <div>
                  <span className="font-mono text-xs text-gray-500">{selected.code}</span>
                  <h1 className="text-lg font-bold mt-1">{selected.title}</h1>
                </div>
                <div className="flex gap-2">
                  {isAdmin && (
                    <button
                      onClick={openEdit}
                      className="flex items-center gap-1 px-3 py-1.5 text-xs bg-blue-50 text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-100 font-medium"
                    >
                      <Edit2 size={12} /> Edit
                    </button>
                  )}
                  {selected.file_url && (
                    <a href={selected.file_url} download className="btn-secondary text-xs py-1">Download DOCX</a>
                  )}
                </div>
              </div>
              {selected.content ? (
                <RichDisplay content={selected.content} />
              ) : (
                <div className="text-sm text-gray-700">No content.</div>
              )}
            </>
          )
        ) : (
          <div className="flex items-center justify-center h-full text-gray-400 text-sm">
            Select a policy to view
          </div>
        )}
      </div>
    </div>
  )
}
