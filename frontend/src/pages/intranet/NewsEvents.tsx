// NewsEvents.tsx
import { useState, useEffect, useRef } from 'react'
import { intranetApi } from '../../api'
import { useAuthStore, canManageContent } from '../../store/authStore'
import toast from 'react-hot-toast'
import { DraggableModal } from '../../components/ui/DraggableModal'
import { ImagePlus, X, Pencil, Trash2, ChevronLeft, ChevronRight } from 'lucide-react'

type EventForm = { event_type: string; title: string; description: string; event_date: string }
const BLANK: EventForm = { event_type: 'event', title: '', description: '', event_date: '' }

// Newest event date first; undated events sink to the bottom (newest created first among them)
const sortByEventDate = (list: any[]) =>
  [...list].sort((a, b) => {
    if (!a.event_date && !b.event_date) return (b.created_at || '').localeCompare(a.created_at || '')
    if (!a.event_date) return 1
    if (!b.event_date) return -1
    return b.event_date.localeCompare(a.event_date)
  })

function Lightbox({ photos, index, onClose, onIndexChange }: {
  photos: string[]
  index: number
  onClose: () => void
  onIndexChange: (i: number) => void
}) {
  const goPrev = () => onIndexChange((index - 1 + photos.length) % photos.length)
  const goNext = () => onIndexChange((index + 1) % photos.length)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft' && photos.length > 1) goPrev()
      else if (e.key === 'ArrowRight' && photos.length > 1) goNext()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/90 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <button
        onClick={onClose}
        className="absolute top-4 right-4 text-white/80 hover:text-white p-2"
        aria-label="Close"
      >
        <X size={26} />
      </button>

      {photos.length > 1 && (
        <button
          onClick={e => { e.stopPropagation(); goPrev() }}
          className="absolute left-2 sm:left-4 text-white/80 hover:text-white p-2"
          aria-label="Previous photo"
        >
          <ChevronLeft size={32} />
        </button>
      )}

      <img
        src={photos[index]}
        alt=""
        className="max-h-[85vh] max-w-[90vw] object-contain rounded-lg shadow-2xl"
        onClick={e => e.stopPropagation()}
      />

      {photos.length > 1 && (
        <button
          onClick={e => { e.stopPropagation(); goNext() }}
          className="absolute right-2 sm:right-4 text-white/80 hover:text-white p-2"
          aria-label="Next photo"
        >
          <ChevronRight size={32} />
        </button>
      )}

      {photos.length > 1 && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 text-white/80 text-sm font-medium bg-black/40 px-3 py-1 rounded-full">
          {index + 1} / {photos.length}
        </div>
      )}
    </div>
  )
}

const FIELD_LABEL = 'block text-xs font-semibold text-gray-600 uppercase mb-1'

function EventFormFields({ f, setF }: { f: EventForm; setF: (v: EventForm) => void }) {
  return (
    <>
      <div>
        <label className={FIELD_LABEL}>Type</label>
        <select className="input" value={f.event_type} onChange={e => setF({ ...f, event_type: e.target.value })}>
          <option value="event">Event</option>
          <option value="news">News</option>
          <option value="birthday">Birthday</option>
        </select>
      </div>
      <div>
        <label className={FIELD_LABEL}>Title</label>
        <input className="input" placeholder="Title" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} required />
      </div>
      <div>
        <label className={FIELD_LABEL}>Description</label>
        <textarea className="input" rows={5} placeholder="Description" value={f.description} onChange={e => setF({ ...f, description: e.target.value })} />
      </div>
      <div>
        <label className={FIELD_LABEL}>Event Date</label>
        <input
          className="input"
          type="date"
          value={f.event_date}
          onChange={e => setF({ ...f, event_date: e.target.value })}
        />
        <p className="text-[11px] text-gray-400 mt-1">Events are listed newest event date first.</p>
      </div>
    </>
  )
}

export default function NewsEvents() {
  const { user } = useAuthStore()
  const isAdmin = canManageContent(user?.role)

  const [events, setEvents] = useState<any[]>([])
  const [showAdd, setShowAdd] = useState(false)
  const [form, setForm] = useState<EventForm>(BLANK)
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [uploadingFor, setUploadingFor] = useState<number | null>(null)

  const [editEvent, setEditEvent] = useState<any | null>(null)
  const [editForm, setEditForm] = useState<EventForm>(BLANK)
  const [editSaving, setEditSaving] = useState(false)
  const [editUploading, setEditUploading] = useState(false)

  const [confirmDelete, setConfirmDelete] = useState<any | null>(null)
  const [deleting, setDeleting] = useState(false)

  const [viewEvent, setViewEvent] = useState<any | null>(null)
  const [lightbox, setLightbox] = useState<{ photos: string[]; index: number } | null>(null)
  const openLightbox = (photos: string[], index: number) => setLightbox({ photos, index })

  const fileInputRef = useRef<HTMLInputElement>(null)
  const editPhotoRef = useRef<HTMLInputElement>(null)
  const addPhotoRefs = useRef<Record<number, HTMLInputElement | null>>({})

  const load = () => intranetApi.newsEvents().then(r => setEvents(sortByEventDate(r.data))).catch(() => {})
  useEffect(() => { load() }, [])

  /* ── Create ─────────────────────────────────────────────────── */
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) setSelectedFiles(Array.from(e.target.files))
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    try {
      const res = await intranetApi.createNewsEvent(form)
      const eventId = res.data.id
      if (selectedFiles.length > 0) {
        try {
          await intranetApi.uploadEventPhotos(eventId, selectedFiles)
          toast.success('Event created with photos')
        } catch {
          toast.error('Event created but photo upload failed — try adding photos from the card')
        }
      } else {
        toast.success('Event created')
      }
      setShowAdd(false)
      setForm(BLANK)
      setSelectedFiles([])
      await load()
    } catch {
      toast.error('Failed to create event')
    } finally {
      setSubmitting(false)
    }
  }

  /* ── Edit ───────────────────────────────────────────────────── */
  const openEdit = (ev: any) => {
    setEditEvent(ev)
    setEditForm({
      event_type: ev.event_type,
      title: ev.title,
      description: ev.description || '',
      // input[type=date] only accepts YYYY-MM-DD — trim any time part, else it renders blank
      event_date: (ev.event_date || '').slice(0, 10),
    })
  }

  const handleEditPhotos = async (files: FileList | null) => {
    if (!editEvent || !files || files.length === 0) return
    setEditUploading(true)
    try {
      const res = await intranetApi.uploadEventPhotos(editEvent.id, Array.from(files))
      setEditEvent({ ...editEvent, photo_urls: res.data.photo_urls })
      toast.success('Photos uploaded')
      await load()
    } catch {
      toast.error('Upload failed')
    } finally {
      setEditUploading(false)
      if (editPhotoRef.current) editPhotoRef.current.value = ''
    }
  }

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editEvent) return
    setEditSaving(true)
    try {
      await intranetApi.updateNewsEvent(editEvent.id, editForm)
      toast.success('Event updated')
      setEditEvent(null)
      await load()
    } catch {
      toast.error('Failed to update')
    } finally {
      setEditSaving(false)
    }
  }

  /* ── Delete ─────────────────────────────────────────────────── */
  const handleDelete = async () => {
    if (!confirmDelete) return
    setDeleting(true)
    try {
      await intranetApi.deleteNewsEvent(confirmDelete.id)
      toast.success('Event deleted')
      setConfirmDelete(null)
      await load()
    } catch {
      toast.error('Failed to delete')
    } finally {
      setDeleting(false)
    }
  }

  /* ── Add photos to existing event ───────────────────────────── */
  const handleAddPhotos = async (eventId: number, files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploadingFor(eventId)
    try {
      await intranetApi.uploadEventPhotos(eventId, Array.from(files))
      toast.success('Photos uploaded')
      await load()
    } catch {
      toast.error('Upload failed')
    } finally {
      setUploadingFor(null)
      if (addPhotoRefs.current[eventId]) addPhotoRefs.current[eventId]!.value = ''
    }
  }



  return (
    <div className="w-full">
      <div className="flex justify-between items-center mb-5">
        <div>
          <h1 className="text-xl font-bold">News & Events</h1>
          <p className="text-sm text-gray-500">Company announcements and events</p>
        </div>
        {isAdmin && (
          <button onClick={() => setShowAdd(!showAdd)} className="btn-primary">
            {showAdd ? 'Cancel' : '+ Add Event'}
          </button>
        )}
      </div>

      {/* Create form */}
      {showAdd && (
        <div className="card mb-5 max-w-lg">
          <h2 className="text-base font-semibold mb-3">New Event / News</h2>
          <form onSubmit={handleCreate} className="space-y-3">
            <div className="flex justify-end pb-3 border-b border-gray-100">
              <button type="submit" className="btn-primary" disabled={submitting}>
                {submitting ? 'Creating...' : 'Create'}
              </button>
            </div>
            <EventFormFields f={form} setF={setForm} />

            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase mb-1">Photos (optional)</label>
              <div
                className="border-2 border-dashed border-gray-200 rounded-lg p-4 text-center cursor-pointer hover:border-orange-300 transition-colors"
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus size={20} className="mx-auto text-gray-400 mb-1" />
                <p className="text-xs text-gray-500">
                  {selectedFiles.length > 0 ? `${selectedFiles.length} file(s) selected` : 'Click to select images (JPG, PNG, WEBP)'}
                </p>
              </div>
              <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={handleFileChange} />
              {selectedFiles.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-2">
                  {selectedFiles.map((f, i) => (
                    <div key={i} className="flex items-center gap-1 bg-gray-100 rounded px-2 py-1 text-xs text-gray-700">
                      {f.name}
                      <button type="button" onClick={() => setSelectedFiles(prev => prev.filter((_, j) => j !== i))} className="text-gray-400 hover:text-red-500">
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

          </form>
        </div>
      )}

      {/* Event cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {events.map(ev => (
          <div key={ev.id} className="card hover:shadow-md transition-shadow flex flex-col">
            {/* Photo */}
            {ev.photo_urls?.length > 0 ? (
              <div
                className="relative mb-3 cursor-pointer group"
                onClick={() => openLightbox(ev.photo_urls, 0)}
              >
                <img src={ev.photo_urls[0]} className="w-full h-36 object-cover rounded-lg group-hover:opacity-90 transition-opacity" alt="" />
                {ev.photo_urls.length > 1 && (
                  <span className="absolute bottom-1 right-1 bg-black/60 text-white text-xs px-1.5 py-0.5 rounded">
                    +{ev.photo_urls.length - 1} more
                  </span>
                )}
              </div>
            ) : (
              <div className="w-full h-36 bg-gray-100 rounded-lg mb-3 flex items-center justify-center text-gray-400 text-sm">
                No photo
              </div>
            )}

            <div className="text-xs text-orange-500 font-semibold uppercase mb-1">{ev.event_type}</div>
            <div className="font-semibold text-gray-900">{ev.title}</div>
            <div className="text-xs text-gray-500 mt-1">
              {ev.description?.slice(0, 100)}{ev.description?.length > 100 ? '...' : ''}
            </div>
            {ev.event_date && <div className="text-xs text-gray-400 mt-2">{ev.event_date}</div>}
            <button
              onClick={() => setViewEvent(ev)}
              className="mt-2 text-xs text-orange-600 hover:text-orange-800 font-medium text-left"
            >
              Read more →
            </button>

            {/* Admin actions */}
            {isAdmin && (
              <div className="mt-auto pt-3 border-t border-gray-100 flex items-center justify-between mt-3">
                <label className={`flex items-center gap-1 text-xs font-medium cursor-pointer ${uploadingFor === ev.id ? 'text-gray-400' : 'text-orange-600 hover:text-orange-700'}`}>
                  <ImagePlus size={13} />
                  {uploadingFor === ev.id ? 'Uploading...' : 'Add Photos'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    className="hidden"
                    disabled={uploadingFor === ev.id}
                    ref={el => { addPhotoRefs.current[ev.id] = el }}
                    onChange={e => handleAddPhotos(ev.id, e.target.files)}
                  />
                </label>
                <div className="flex gap-2">
                  <button
                    onClick={() => openEdit(ev)}
                    className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 font-medium"
                  >
                    <Pencil size={12} /> Edit
                  </button>
                  <button
                    onClick={() => setConfirmDelete(ev)}
                    className="flex items-center gap-1 text-xs text-red-500 hover:text-red-700 font-medium"
                  >
                    <Trash2 size={12} /> Delete
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
        {events.length === 0 && <p className="text-gray-400 text-sm col-span-3">No events yet.</p>}
      </div>

      {/* View / Read-full modal */}
      {viewEvent && (
        <DraggableModal
          title={
            <div>
              <span className="text-xs text-orange-500 font-semibold uppercase">{viewEvent.event_type}</span>
              <div className="text-base font-bold text-gray-900 mt-0.5">{viewEvent.title}</div>
              {viewEvent.event_date && <div className="text-xs text-gray-400 mt-0.5">{viewEvent.event_date}</div>}
            </div>
          }
          onClose={() => setViewEvent(null)}
          maxWidth="max-w-2xl"
        >
          <div className="space-y-4">
            {viewEvent.photo_urls?.length > 0 && (
              <div className={`grid gap-2 ${viewEvent.photo_urls.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
                {viewEvent.photo_urls.map((url: string, i: number) => (
                  <img
                    key={i}
                    src={url}
                    className="w-full rounded-lg object-cover max-h-64 cursor-pointer hover:opacity-90 transition-opacity"
                    alt=""
                    onClick={() => openLightbox(viewEvent.photo_urls, i)}
                  />
                ))}
              </div>
            )}
            {viewEvent.description && (
              <p className="text-sm text-gray-700 whitespace-pre-wrap leading-relaxed">{viewEvent.description}</p>
            )}
            <div className="flex justify-end pt-2 border-t border-gray-100">
              <button onClick={() => setViewEvent(null)} className="btn-secondary">Close</button>
            </div>
          </div>
        </DraggableModal>
      )}

      {/* Edit modal */}
      {editEvent && (
        <DraggableModal title="Edit Event" onClose={() => setEditEvent(null)} maxWidth="max-w-md">
          <form onSubmit={handleEditSave} className="space-y-3">
            <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
              <button type="button" onClick={() => setEditEvent(null)} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
              <button type="submit" className="btn-primary" disabled={editSaving}>
                {editSaving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
            <EventFormFields f={editForm} setF={setEditForm} />

            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase mb-1">Photos</label>
              {editEvent.photo_urls?.length > 0 && (
                <div className="flex flex-wrap gap-2 mb-2">
                  {editEvent.photo_urls.map((url: string, i: number) => (
                    <img
                      key={i}
                      src={url}
                      className="w-16 h-16 object-cover rounded border border-gray-200 cursor-pointer hover:opacity-90 transition-opacity"
                      alt=""
                      onClick={() => openLightbox(editEvent.photo_urls, i)}
                    />
                  ))}
                </div>
              )}
              <div
                className={`border-2 border-dashed border-gray-200 rounded-lg p-4 text-center transition-colors ${editUploading ? 'opacity-60' : 'cursor-pointer hover:border-orange-300'}`}
                onClick={() => { if (!editUploading) editPhotoRef.current?.click() }}
              >
                <ImagePlus size={20} className="mx-auto text-gray-400 mb-1" />
                <p className="text-xs text-gray-500">
                  {editUploading ? 'Uploading...' : 'Click to add images (JPG, PNG, WEBP)'}
                </p>
              </div>
              <input
                ref={editPhotoRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                disabled={editUploading}
                onChange={e => handleEditPhotos(e.target.files)}
              />
            </div>
          </form>
        </DraggableModal>
      )}

      {/* Delete confirmation */}
      {confirmDelete && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-5">
            <h3 className="text-base font-semibold mb-2">Delete Event?</h3>
            <p className="text-sm text-gray-600 mb-5">
              "<span className="font-medium">{confirmDelete.title}</span>" will be permanently removed.
            </p>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setConfirmDelete(null)} className="btn-secondary">Cancel</button>
              <button onClick={handleDelete} disabled={deleting} className="btn-danger">
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Photo lightbox — enlarged, browsable view of all photos in an event */}
      {lightbox && (
        <Lightbox
          photos={lightbox.photos}
          index={lightbox.index}
          onClose={() => setLightbox(null)}
          onIndexChange={i => setLightbox(prev => prev && { ...prev, index: i })}
        />
      )}
    </div>
  )
}
