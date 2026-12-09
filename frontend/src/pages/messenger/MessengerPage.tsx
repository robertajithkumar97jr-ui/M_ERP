import { useState, useEffect, useRef, useCallback } from 'react'
import { useAuthStore } from '../../store/authStore'
import { useMessengerPresenceStore } from '../../store/messengerPresenceStore'
import { messengerApi } from '../../api'
import toast from 'react-hot-toast'
import { Search, Plus, Users, X, Send, MessageSquare, Check, CheckCheck, ChevronLeft, Pencil, Smile, UserPlus, Bold, Italic } from 'lucide-react'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import DOMPurify from 'dompurify'

// ── Types ─────────────────────────────────────────────────────────

interface Participant { id: number; name: string; photo?: string | null; last_read_at?: string | null }

interface Reaction { emoji: string; user_id: number; user_name: string }

interface ConvMessage {
  id: number
  conversation_id: number
  sender_id: number
  sender_name: string
  sender_photo?: string | null
  content: string
  is_deleted: boolean
  created_at: string
  edited_at?: string | null
  reactions: Reaction[]
}

const EDIT_WINDOW_MS = 5 * 60 * 1000
const REACTION_EMOJIS = ['👍', '🙏', '😊', '👏', '😂', '🤔', '😢']

function aggregateReactions(reactions: Reaction[], myUserId?: number) {
  const map = new Map<string, { emoji: string; count: number; names: string[]; mine: boolean }>()
  for (const r of reactions) {
    const cur = map.get(r.emoji) || { emoji: r.emoji, count: 0, names: [], mine: false }
    cur.count += 1
    cur.names.push(r.user_name)
    if (r.user_id === myUserId) cur.mine = true
    map.set(r.emoji, cur)
  }
  return Array.from(map.values())
}

interface Conversation {
  id: number
  is_group: boolean
  group_name?: string
  created_by?: number
  display_name: string
  display_photo?: string | null
  participant_count: number
  participants: Participant[]
  last_message?: ConvMessage | null
  created_at: string
}

interface StaffUser { id: number; full_name: string; department: string; photo_url?: string | null }

// ── Helpers ───────────────────────────────────────────────────────

function Avatar({ name, photo, size = 36 }: { name: string; photo?: string | null; size?: number }) {
  if (photo) return (
    <img src={photo} alt={name} className="rounded-full object-cover flex-shrink-0"
      style={{ width: size, height: size }} />
  )
  const initials = name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()
  const colors = ['bg-blue-500', 'bg-purple-500', 'bg-green-500', 'bg-orange-500', 'bg-pink-500', 'bg-teal-500']
  const color = colors[name.charCodeAt(0) % colors.length]
  return (
    <div
      className={`${color} rounded-full flex items-center justify-center text-white font-semibold flex-shrink-0`}
      style={{ width: size, height: size, fontSize: size * 0.36 }}
    >
      {initials}
    </div>
  )
}

function fmtTime(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
}

function fmtMsgTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
}

function fmtDateLabel(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return 'Today'
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' })
}

// Messages sent before rich text was added are stored as plain text; new
// messages are stored as sanitized HTML from the TipTap editor. Detect which
// one we're looking at so old messages still render (with line breaks intact)
// instead of showing raw tags.
function isRichContent(content: string): boolean {
  return content.trimStart().startsWith('<')
}

function renderMessageContent(content: string) {
  if (isRichContent(content)) {
    return (
      <div
        className="rich-content"
        dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(content) }}
      />
    )
  }
  return <span className="whitespace-pre-wrap">{content}</span>
}

// Plain-text preview for the conversation list (last message snippet) — strips
// any HTML markup down to its text content.
function previewText(content: string): string {
  return isRichContent(content) ? DOMPurify.sanitize(content, { ALLOWED_TAGS: [] }).trim() : content
}

function htmlIsEmpty(html: string): boolean {
  return html.replace(/<[^>]*>/g, '').trim() === ''
}

// ── Message composer / inline editor (TipTap: Bold + Italic, Enter to submit) ──

function MessageEditor({
  content, onChange, onEnter, onEscape, placeholder, autoFocus, className = '',
}: {
  content: string
  onChange: (html: string) => void
  onEnter: () => void
  onEscape?: () => void
  placeholder?: string
  autoFocus?: boolean
  className?: string
}) {
  const onEnterRef = useRef(onEnter)
  onEnterRef.current = onEnter
  const onEscapeRef = useRef(onEscape)
  onEscapeRef.current = onEscape

  const editor = useEditor({
    extensions: [StarterKit],
    content: content || '',
    autofocus: autoFocus ? 'end' : false,
    editorProps: {
      attributes: { class: 'rich-content text-sm outline-none' },
      handleKeyDown: (_view, event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault()
          onEnterRef.current()
          return true
        }
        if (event.key === 'Escape' && onEscapeRef.current) {
          onEscapeRef.current()
          return true
        }
        return false
      },
    },
    onUpdate: ({ editor }) => onChange(editor.isEmpty ? '' : editor.getHTML()),
  })

  useEffect(() => {
    if (editor && !editor.isDestroyed && content !== editor.getHTML() && !(content === '' && editor.isEmpty)) {
      editor.commands.setContent(content || '')
    }
  }, [content, editor])

  if (!editor) return null

  const btn = (active: boolean, onClick: () => void, icon: React.ReactNode, title: string) => (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`p-1 rounded transition-colors ${active ? 'bg-blue-100 text-blue-700' : 'text-gray-400 hover:bg-gray-200 hover:text-gray-700'}`}
    >
      {icon}
    </button>
  )

  return (
    <div className={`msg-editor ${className}`}>
      <div className="relative">
        {editor.isEmpty && placeholder && (
          <span className="pointer-events-none absolute left-0 top-0 text-sm text-gray-400 select-none">{placeholder}</span>
        )}
        <EditorContent editor={editor} />
      </div>
      <div className="flex items-center gap-0.5 mt-1">
        {btn(editor.isActive('bold'), () => editor.chain().focus().toggleBold().run(), <Bold size={12} />, 'Bold')}
        {btn(editor.isActive('italic'), () => editor.chain().focus().toggleItalic().run(), <Italic size={12} />, 'Italic')}
      </div>
    </div>
  )
}

// ── New DM Modal ──────────────────────────────────────────────────

function NewDMModal({ staff, onClose, onSelect }: {
  staff: StaffUser[]
  onClose: () => void
  onSelect: (user: StaffUser) => void
}) {
  const [search, setSearch] = useState('')
  const filtered = staff.filter(u =>
    u.full_name.toLowerCase().includes(search.toLowerCase()) ||
    u.department.toLowerCase().includes(search.toLowerCase())
  )
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-80 max-h-[480px] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <span className="font-semibold text-gray-800">New Message</span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>
        <div className="px-3 py-2 border-b">
          <div className="flex items-center gap-2 bg-gray-100 rounded-lg px-3 py-2">
            <Search size={14} className="text-gray-400" />
            <input
              autoFocus
              className="bg-transparent flex-1 text-sm outline-none"
              placeholder="Search staff…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {filtered.map(u => (
            <button key={u.id} onClick={() => onSelect(u)}
              className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50 transition-colors text-left">
              <Avatar name={u.full_name} photo={u.photo_url} size={38} />
              <div>
                <div className="text-sm font-medium text-gray-800">{u.full_name}</div>
                <div className="text-xs text-gray-500">{u.department}</div>
              </div>
            </button>
          ))}
          {filtered.length === 0 && (
            <p className="text-center text-sm text-gray-400 py-8">No staff found</p>
          )}
        </div>
      </div>
    </div>
  )
}

// ── New Group Modal ────────────────────────────────────────────────

function NewGroupModal({ staff, onClose, onCreate }: {
  staff: StaffUser[]
  onClose: () => void
  onCreate: (name: string, ids: number[]) => void
}) {
  const [name, setName] = useState('')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<StaffUser[]>([])

  const filtered = staff.filter(u =>
    (u.full_name.toLowerCase().includes(search.toLowerCase()) ||
      u.department.toLowerCase().includes(search.toLowerCase())) &&
    !selected.find(s => s.id === u.id)
  )

  const toggle = (u: StaffUser) =>
    setSelected(prev =>
      prev.find(s => s.id === u.id) ? prev.filter(s => s.id !== u.id) : [...prev, u]
    )

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-96 max-h-[560px] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <span className="font-semibold text-gray-800 flex items-center gap-2">
            <Users size={16} /> New Group
          </span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>
        <div className="px-4 py-3 border-b space-y-2">
          <input
            className="input w-full"
            placeholder="Group name…"
            value={name}
            onChange={e => setName(e.target.value)}
          />
          <div className="flex items-center gap-2 bg-gray-100 rounded-lg px-3 py-2">
            <Search size={14} className="text-gray-400" />
            <input
              className="bg-transparent flex-1 text-sm outline-none"
              placeholder="Add members…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          {selected.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {selected.map(u => (
                <span key={u.id} className="flex items-center gap-1 bg-blue-100 text-blue-700 text-xs rounded-full px-2 py-0.5">
                  {u.full_name.split(' ')[0]}
                  <button onClick={() => toggle(u)}><X size={10} /></button>
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="flex-1 overflow-y-auto">
          {filtered.map(u => (
            <button key={u.id} onClick={() => toggle(u)}
              className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50 transition-colors text-left">
              <Avatar name={u.full_name} photo={u.photo_url} size={36} />
              <div className="flex-1">
                <div className="text-sm font-medium text-gray-800">{u.full_name}</div>
                <div className="text-xs text-gray-500">{u.department}</div>
              </div>
              {selected.find(s => s.id === u.id) && <Check size={16} className="text-blue-600" />}
            </button>
          ))}
        </div>
        <div className="px-4 py-3 border-t">
          <button
            disabled={!name.trim() || selected.length === 0}
            onClick={() => onCreate(name.trim(), selected.map(u => u.id))}
            className="btn-primary w-full disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Create Group ({selected.length} member{selected.length !== 1 ? 's' : ''})
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Edit Group (add members) Modal ──────────────────────────────────

function EditGroupModal({ groupName, existingParticipants, staff, onClose, onAdd }: {
  groupName: string
  existingParticipants: Participant[]
  staff: StaffUser[]
  onClose: () => void
  onAdd: (ids: number[]) => void
}) {
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<StaffUser[]>([])

  const existingIds = new Set(existingParticipants.map(p => p.id))
  const eligible = staff.filter(u => !existingIds.has(u.id))
  const filtered = eligible.filter(u =>
    (u.full_name.toLowerCase().includes(search.toLowerCase()) ||
      u.department.toLowerCase().includes(search.toLowerCase())) &&
    !selected.find(s => s.id === u.id)
  )

  const toggle = (u: StaffUser) =>
    setSelected(prev =>
      prev.find(s => s.id === u.id) ? prev.filter(s => s.id !== u.id) : [...prev, u]
    )

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-96 max-h-[560px] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <span className="font-semibold text-gray-800 flex items-center gap-2">
            <UserPlus size={16} /> Add Members — {groupName}
          </span>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>

        <div className="px-4 py-3 border-b">
          <div className="text-xs font-medium text-gray-500 mb-1.5">
            Already in group ({existingParticipants.length})
          </div>
          <div className="flex flex-wrap gap-1">
            {existingParticipants.map(p => (
              <span key={p.id} className="flex items-center gap-1 bg-gray-100 text-gray-600 text-xs rounded-full px-2 py-0.5">
                {p.name.split(' ')[0]}
              </span>
            ))}
          </div>
        </div>

        <div className="px-4 py-3 border-b space-y-2">
          <div className="flex items-center gap-2 bg-gray-100 rounded-lg px-3 py-2">
            <Search size={14} className="text-gray-400" />
            <input
              autoFocus
              className="bg-transparent flex-1 text-sm outline-none"
              placeholder="Search staff to add…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          {selected.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {selected.map(u => (
                <span key={u.id} className="flex items-center gap-1 bg-blue-100 text-blue-700 text-xs rounded-full px-2 py-0.5">
                  {u.full_name.split(' ')[0]}
                  <button onClick={() => toggle(u)}><X size={10} /></button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto">
          {filtered.map(u => (
            <button key={u.id} onClick={() => toggle(u)}
              className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50 transition-colors text-left">
              <Avatar name={u.full_name} photo={u.photo_url} size={36} />
              <div className="flex-1">
                <div className="text-sm font-medium text-gray-800">{u.full_name}</div>
                <div className="text-xs text-gray-500">{u.department}</div>
              </div>
              {selected.find(s => s.id === u.id) && <Check size={16} className="text-blue-600" />}
            </button>
          ))}
          {eligible.length === 0 && (
            <p className="text-center text-sm text-gray-400 py-8">Everyone is already in this group</p>
          )}
        </div>

        <div className="px-4 py-3 border-t">
          <button
            disabled={selected.length === 0}
            onClick={() => onAdd(selected.map(u => u.id))}
            className="btn-primary w-full disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Add {selected.length} member{selected.length !== 1 ? 's' : ''}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Main Page ─────────────────────────────────────────────────────

export default function MessengerPage() {
  const { user, token } = useAuthStore()
  const unreadByConv = useMessengerPresenceStore(state => state.unreadByConv)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeConv, setActiveConv] = useState<Conversation | null>(null)
  const [messages, setMessages] = useState<ConvMessage[]>([])
  const [inputHtml, setInputHtml] = useState('')
  const [staff, setStaff] = useState<StaffUser[]>([])
  const [convSearch, setConvSearch] = useState('')
  const [showDM, setShowDM] = useState(false)
  const [showGroup, setShowGroup] = useState(false)
  const [showEditGroup, setShowEditGroup] = useState(false)
  const [typing, setTyping] = useState<Record<number, number[]>>({})
  const [onlineUsers, setOnlineUsers] = useState<number[]>([])
  const [mobileView, setMobileView] = useState<'list' | 'chat'>('list')
  const [loadingMsgs, setLoadingMsgs] = useState(false)
  const [sending, setSending] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editHtml, setEditHtml] = useState('')
  const [reactionPickerId, setReactionPickerId] = useState<number | null>(null)
  const [, forceTick] = useState(0)

  const wsRef = useRef<WebSocket | null>(null)
  const msgEndRef = useRef<HTMLDivElement>(null)
  const typingTimers = useRef<Record<number, ReturnType<typeof setTimeout>>>({})
  const activeConvRef = useRef<Conversation | null>(null)
  activeConvRef.current = activeConv

  const loadConversations = useCallback(async () => {
    try {
      const [convRes, staffRes, onlineRes] = await Promise.all([
        messengerApi.listConversations(),
        messengerApi.staff(),
        messengerApi.onlineUsers(),
      ])
      setConversations(convRes.data)
      setStaff((staffRes.data as StaffUser[]).filter(s => s.id !== user?.id))
      setOnlineUsers((onlineRes.data as { online: number[] }).online || [])
    } catch { /* silent */ }
  }, [user?.id])

  useEffect(() => { loadConversations() }, [loadConversations])

  // Re-render periodically so the edit option disappears once the 5-minute window lapses
  useEffect(() => {
    const id = setInterval(() => forceTick(t => t + 1), 15000)
    return () => clearInterval(id)
  }, [])

  // WebSocket
  useEffect(() => {
    if (!token) return
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const wsUrl = `${proto}://${window.location.host}/api/v1/messenger/ws?token=${token}`
    const ws = new WebSocket(wsUrl)
    wsRef.current = ws

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data as string)

        if (data.type === 'message') {
          const msg = data as ConvMessage
          if (activeConvRef.current?.id === msg.conversation_id) {
            setMessages(prev => prev.find(m => m.id === msg.id) ? prev : [...prev, msg])
          }
          setConversations(prev =>
            prev.map(c => c.id === msg.conversation_id ? { ...c, last_message: msg } : c)
          )
          setTyping(prev => {
            const cur = prev[msg.conversation_id] || []
            return { ...prev, [msg.conversation_id]: cur.filter(id => id !== msg.sender_id) }
          })
        }

        if (data.type === 'message_edited') {
          const msg = data as ConvMessage
          setMessages(prev => prev.map(m => m.id === msg.id ? msg : m))
          setConversations(prev =>
            prev.map(c => c.last_message?.id === msg.id ? { ...c, last_message: msg } : c)
          )
        }

        if (data.type === 'reaction') {
          const msg = data as ConvMessage
          setMessages(prev => prev.map(m => m.id === msg.id ? msg : m))
        }

        if (data.type === 'member_added') {
          const conv = data as Conversation
          setConversations(prev =>
            prev.find(c => c.id === conv.id) ? prev.map(c => c.id === conv.id ? conv : c) : [conv, ...prev]
          )
          setActiveConv(prev => prev?.id === conv.id ? conv : prev)
        }

        if (data.type === 'presence') {
          const { user_id, online } = data as { user_id: number; online: boolean }
          setOnlineUsers(prev => {
            if (online) return prev.includes(user_id) ? prev : [...prev, user_id]
            return prev.filter(id => id !== user_id)
          })
        }

        if (data.type === 'read') {
          const { conversation_id, user_id, read_at } = data as { conversation_id: number; user_id: number; read_at: string }
          const applyRead = (c: Conversation) => c.id === conversation_id
            ? { ...c, participants: c.participants.map(p => p.id === user_id ? { ...p, last_read_at: read_at } : p) }
            : c
          setConversations(prev => prev.map(applyRead))
          setActiveConv(prev => prev ? applyRead(prev) : prev)
        }

        if (data.type === 'typing') {
          const { conversation_id, user_id } = data as { conversation_id: number; user_id: number }
          setTyping(prev => {
            const cur = prev[conversation_id] || []
            if (cur.includes(user_id)) return prev
            return { ...prev, [conversation_id]: [...cur, user_id] }
          })
          const key = conversation_id * 100000 + user_id
          clearTimeout(typingTimers.current[key])
          typingTimers.current[key] = setTimeout(() => {
            setTyping(prev => {
              const cur = prev[conversation_id] || []
              return { ...prev, [conversation_id]: cur.filter(id => id !== user_id) }
            })
          }, 3000)
        }
      } catch { /* ignore parse errors */ }
    }

    ws.onerror = () => {}
    ws.onclose = () => { wsRef.current = null }

    const pingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping' }))
    }, 25000)

    return () => {
      clearInterval(pingInterval)
      ws.close()
    }
  }, [token])

  useEffect(() => {
    useMessengerPresenceStore.getState().setActiveConvId(activeConv?.id ?? null)
    if (!activeConv) return
    setMessages([])
    setLoadingMsgs(true)
    setEditingId(null)
    setReactionPickerId(null)
    messengerApi.getMessages(activeConv.id)
      .then(r => setMessages(r.data as ConvMessage[]))
      .catch(() => {})
      .finally(() => setLoadingMsgs(false))
    useMessengerPresenceStore.getState().markConversationRead(activeConv.id)
  }, [activeConv?.id])

  useEffect(() => {
    return () => { useMessengerPresenceStore.getState().setActiveConvId(null) }
  }, [])

  const prevMsgCountRef = useRef(0)
  useEffect(() => {
    // Only auto-scroll when a message was actually added (new message / conversation
    // load) — not when an existing message's array reference changes because it was
    // edited or reacted to, which would otherwise yank the view to the bottom.
    if (messages.length > prevMsgCountRef.current) {
      msgEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
    prevMsgCountRef.current = messages.length
  }, [messages])

  const sendMessage = async () => {
    if (htmlIsEmpty(inputHtml) || !activeConv || sending) return
    const content = inputHtml
    setInputHtml('')
    setSending(true)
    try {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'send', conversation_id: activeConv.id, content }))
      } else {
        await messengerApi.sendMessage(activeConv.id, content)
      }
    } catch {
      toast.error('Failed to send message')
      setInputHtml(content)
    } finally {
      setSending(false)
    }
  }

  const handleTyping = () => {
    if (wsRef.current?.readyState === WebSocket.OPEN && activeConv) {
      wsRef.current.send(JSON.stringify({ type: 'typing', conversation_id: activeConv.id }))
    }
  }

  const canEditMessage = (msg: ConvMessage) =>
    msg.sender_id === user?.id &&
    !msg.is_deleted &&
    Date.now() - new Date(msg.created_at).getTime() < EDIT_WINDOW_MS

  const getTickStatus = (msg: ConvMessage, conv: Conversation): 'sent' | 'delivered' | 'read' => {
    const others = conv.participants.filter(p => p.id !== user?.id)
    if (others.length === 0) return 'sent'
    if (others.every(p => p.last_read_at && p.last_read_at >= msg.created_at)) return 'read'
    return others.some(p => onlineUsers.includes(p.id)) ? 'delivered' : 'sent'
  }

  const startEdit = (msg: ConvMessage) => {
    setReactionPickerId(null)
    setEditingId(msg.id)
    setEditHtml(msg.content)
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditHtml('')
  }

  const saveEdit = async () => {
    if (!activeConv || editingId == null) return
    if (htmlIsEmpty(editHtml)) return
    const content = editHtml
    try {
      const res = await messengerApi.editMessage(activeConv.id, editingId, content)
      const updated = res.data as ConvMessage
      setMessages(prev => prev.map(m => m.id === updated.id ? updated : m))
      setConversations(prev =>
        prev.map(c => c.last_message?.id === updated.id ? { ...c, last_message: updated } : c)
      )
      cancelEdit()
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      toast.error(detail || 'Could not edit message — the 5-minute edit window may have expired')
    }
  }

  const toggleReaction = async (msg: ConvMessage, emoji: string) => {
    setReactionPickerId(null)
    try {
      const res = await messengerApi.reactToMessage(msg.id, emoji)
      const updated = res.data as ConvMessage
      setMessages(prev => prev.map(m => m.id === updated.id ? updated : m))
    } catch {
      toast.error('Could not react to message')
    }
  }

  const openDM = async (u: StaffUser) => {
    setShowDM(false)
    try {
      const res = await messengerApi.openDM(u.id)
      const conv = res.data as Conversation
      setConversations(prev => prev.find(c => c.id === conv.id) ? prev : [conv, ...prev])
      setActiveConv(conv)
      setMobileView('chat')
    } catch { toast.error('Could not open chat') }
  }

  const createGroup = async (name: string, ids: number[]) => {
    setShowGroup(false)
    try {
      const res = await messengerApi.createGroup(name, ids)
      setConversations(prev => [res.data as Conversation, ...prev])
      setActiveConv(res.data as Conversation)
      setMobileView('chat')
      toast.success(`Group "${name}" created`)
    } catch { toast.error('Could not create group') }
  }

  const addMembersToGroup = async (ids: number[]) => {
    if (!activeConv) return
    setShowEditGroup(false)
    try {
      let updated: Conversation | null = null
      for (const id of ids) {
        const res = await messengerApi.addMember(activeConv.id, id)
        updated = res.data as Conversation
      }
      if (updated) {
        const finalConv = updated
        setConversations(prev => prev.map(c => c.id === finalConv.id ? finalConv : c))
        setActiveConv(finalConv)
      }
      toast.success(`Added ${ids.length} member${ids.length !== 1 ? 's' : ''}`)
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      toast.error(detail || 'Could not add members')
    }
  }

  const selectConv = (conv: Conversation) => {
    setActiveConv(conv)
    setMobileView('chat')
  }

  const filteredConvs = conversations
    .filter(c => c.display_name.toLowerCase().includes(convSearch.toLowerCase()))
    .sort((a, b) => {
      const ta = a.last_message?.created_at || a.created_at
      const tb = b.last_message?.created_at || b.created_at
      return tb.localeCompare(ta)
    })

  const getTypingText = (conv: Conversation): string => {
    if (activeConv?.id !== conv.id) return ''
    const ids = typing[conv.id] || []
    if (!ids.length) return ''
    const names = ids.map(id => {
      const p = conv.participants.find(p => p.id === id)
      return p ? p.name.split(' ')[0] : 'Someone'
    })
    return names.join(', ') + (names.length === 1 ? ' is typing…' : ' are typing…')
  }

  // ── Conversation list panel ──────────────────────────────────────

  const ConvList = (
    <div className="w-full md:w-80 flex-shrink-0 border-r border-gray-200 flex flex-col bg-white h-full min-h-0">
      <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
        <h2 className="font-bold text-gray-900 text-base">Messenger</h2>
        <div className="flex gap-1">
          <button
            onClick={() => setShowGroup(true)}
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500 hover:text-gray-700 transition-colors"
            title="New Group"
          >
            <Users size={18} />
          </button>
          <button
            onClick={() => setShowDM(true)}
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500 hover:text-gray-700 transition-colors"
            title="New Message"
          >
            <Plus size={18} />
          </button>
        </div>
      </div>

      <div className="px-3 py-2 border-b border-gray-100">
        <div className="flex items-center gap-2 bg-gray-100 rounded-lg px-3 py-2">
          <Search size={14} className="text-gray-400" />
          <input
            className="bg-transparent flex-1 text-sm outline-none"
            placeholder="Search conversations…"
            value={convSearch}
            onChange={e => setConvSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto min-h-0">
        {filteredConvs.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center py-12 px-6">
            <MessageSquare size={40} className="text-gray-300 mb-3" />
            <p className="text-gray-400 text-sm">No conversations yet.</p>
            <p className="text-gray-400 text-xs mt-1">Tap <strong>+</strong> to start chatting.</p>
          </div>
        )}
        {filteredConvs.map(conv => {
          const isActive = activeConv?.id === conv.id
          const typingText = getTypingText(conv)
          const isOnline = !conv.is_group &&
            conv.participants.filter(p => p.id !== user?.id).some(p => onlineUsers.includes(p.id))
          const isUnread = (unreadByConv[conv.id] || 0) > 0

          return (
            <button
              key={conv.id}
              onClick={() => selectConv(conv)}
              className={`w-full flex items-center gap-3 px-4 py-3 hover:bg-gray-50 transition-colors text-left border-b border-gray-50 ${isActive ? 'bg-blue-50 border-l-4 border-l-blue-500' : ''}`}
            >
              <div className="relative flex-shrink-0">
                {conv.is_group ? (
                  <div className="w-10 h-10 rounded-full bg-purple-100 flex items-center justify-center">
                    <Users size={18} className="text-purple-600" />
                  </div>
                ) : (
                  <Avatar name={conv.display_name} photo={conv.display_photo} size={40} />
                )}
                {isOnline && (
                  <span className="absolute bottom-0 right-0 w-3 h-3 bg-green-400 rounded-full border-2 border-white" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <span className={`text-sm truncate ${isUnread ? 'font-bold text-gray-900' : 'font-normal text-gray-800'}`}>{conv.display_name}</span>
                  {conv.last_message && (
                    <span className={`text-[10px] flex-shrink-0 ml-1 ${isUnread ? 'font-bold text-gray-700' : 'text-gray-400'}`}>
                      {fmtTime(conv.last_message.created_at)}
                    </span>
                  )}
                </div>
                <div className={`text-xs truncate mt-0.5 ${isUnread ? 'font-bold text-gray-900' : 'text-gray-500'}`}>
                  {typingText ? (
                    <span className="text-green-600 italic font-normal">{typingText}</span>
                  ) : conv.last_message ? (
                    <span>
                      {conv.last_message.sender_id === user?.id ? 'You: ' : ''}
                      {previewText(conv.last_message.content)}
                    </span>
                  ) : (
                    <span className="text-gray-400 font-normal">No messages yet</span>
                  )}
                </div>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )

  // ── Chat panel ───────────────────────────────────────────────────

  const ChatPanel = (
    <div className="flex-1 flex flex-col bg-gray-50 min-w-0 h-full min-h-0">
      {!activeConv ? (
        <div className="flex flex-col items-center justify-center h-full text-center p-8">
          <MessageSquare size={56} className="text-gray-200 mb-4" />
          <h3 className="text-gray-400 text-lg font-medium">Select a conversation</h3>
          <p className="text-gray-400 text-sm mt-1">Choose from the list or start a new chat.</p>
        </div>
      ) : (
        <>
          {/* Header */}
          <div className="bg-white border-b border-gray-200 px-4 py-3 flex items-center gap-3 flex-shrink-0 shadow-sm">
            <button className="md:hidden text-gray-500 mr-1" onClick={() => setMobileView('list')}>
              <ChevronLeft size={22} />
            </button>
            {activeConv.is_group ? (
              <div className="w-9 h-9 rounded-full bg-purple-100 flex items-center justify-center">
                <Users size={16} className="text-purple-600" />
              </div>
            ) : (
              <Avatar name={activeConv.display_name} photo={activeConv.display_photo} size={36} />
            )}
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-gray-900 text-sm truncate">{activeConv.display_name}</div>
              <div className="text-xs text-gray-500 truncate">
                {activeConv.is_group ? (
                  `${activeConv.participant_count} members · ${activeConv.participants.map(p => p.name.split(' ')[0]).join(', ')}`
                ) : (() => {
                  const other = activeConv.participants.find(p => p.id !== user?.id)
                  return other && onlineUsers.includes(other.id)
                    ? <span className="text-green-600">Online</span>
                    : 'Offline'
                })()}
              </div>
            </div>
            {activeConv.is_group && activeConv.created_by === user?.id && (
              <button
                onClick={() => setShowEditGroup(true)}
                className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500 hover:text-gray-700 transition-colors flex-shrink-0"
                title="Add members"
              >
                <UserPlus size={18} />
              </button>
            )}
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto min-h-0 px-4 py-4 space-y-2">
            {loadingMsgs && (
              <div className="text-center py-8 text-gray-400 text-sm">Loading…</div>
            )}
            {messages.map((msg, idx) => {
              const isMe = msg.sender_id === user?.id
              const showName = activeConv.is_group && !isMe &&
                (idx === 0 || messages[idx - 1]?.sender_id !== msg.sender_id)
              const showDateSeparator = idx === 0 ||
                new Date(messages[idx - 1].created_at).toDateString() !== new Date(msg.created_at).toDateString()
              const isEditing = editingId === msg.id
              const pickerOpen = reactionPickerId === msg.id
              const reactionGroups = aggregateReactions(msg.reactions, user?.id)
              return (
                <div key={msg.id}>
                {showDateSeparator && (
                  <div className="flex justify-center my-3">
                    <span className="text-[11px] font-medium text-gray-500 bg-gray-200 rounded-full px-3 py-1">
                      {fmtDateLabel(msg.created_at)}
                    </span>
                  </div>
                )}
                <div className={`group flex ${isMe ? 'justify-end' : 'justify-start'} items-end gap-2`}>
                  {!isMe && <Avatar name={msg.sender_name} photo={msg.sender_photo} size={28} />}
                  <div className={`max-w-[70%] flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                    {showName && (
                      <span className="text-xs text-gray-500 mb-0.5 ml-1">{msg.sender_name}</span>
                    )}

                    <div className="flex items-center gap-1">
                      {isMe && !isEditing && canEditMessage(msg) && (
                        <button
                          onClick={() => startEdit(msg)}
                          className="opacity-0 group-hover:opacity-100 transition-opacity text-gray-400 hover:text-gray-600 p-1"
                          title="Edit message (within 5 minutes of sending)"
                        >
                          <Pencil size={12} />
                        </button>
                      )}

                      {isEditing ? (
                        <div className="flex flex-col gap-1 w-64">
                          <MessageEditor
                            content={editHtml}
                            onChange={setEditHtml}
                            onEnter={saveEdit}
                            onEscape={cancelEdit}
                            autoFocus
                            className="rounded-xl border border-blue-300 px-3 py-2"
                          />
                          <div className="flex gap-2 justify-end">
                            <button onClick={cancelEdit} className="text-xs text-gray-500 hover:text-gray-700">
                              Cancel
                            </button>
                            <button onClick={saveEdit} className="text-xs text-blue-600 font-semibold hover:text-blue-700">
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className={`px-3 py-2 rounded-2xl text-sm leading-relaxed shadow-sm ${
                          isMe
                            ? 'bg-blue-600 text-white rounded-br-sm'
                            : 'bg-white text-gray-800 rounded-bl-sm border border-gray-100'
                        } ${msg.is_deleted ? 'italic opacity-60' : ''}`}>
                          {msg.is_deleted ? msg.content : renderMessageContent(msg.content)}
                        </div>
                      )}

                      {!isMe && !msg.is_deleted && (
                        <div className="relative">
                          <button
                            onClick={() => setReactionPickerId(pickerOpen ? null : msg.id)}
                            className="opacity-0 group-hover:opacity-100 transition-opacity text-gray-400 hover:text-gray-600 p-1"
                            title="React"
                          >
                            <Smile size={14} />
                          </button>
                          {pickerOpen && (
                            <div className="absolute z-10 bottom-full left-0 mb-1 flex items-center gap-1 bg-white border border-gray-200 rounded-full shadow-lg px-2 py-1">
                              {REACTION_EMOJIS.map(e => (
                                <button
                                  key={e}
                                  onClick={() => toggleReaction(msg, e)}
                                  className="text-lg hover:scale-125 transition-transform"
                                >
                                  {e}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {reactionGroups.length > 0 && (
                      <div className={`flex flex-wrap gap-1 mt-1 ${isMe ? 'justify-end' : 'justify-start'}`}>
                        {reactionGroups.map(g => isMe ? (
                          <span
                            key={g.emoji}
                            title={g.names.join(', ')}
                            className="flex items-center gap-0.5 text-xs rounded-full px-1.5 py-0.5 border bg-gray-50 border-gray-200"
                          >
                            <span>{g.emoji}</span>
                            <span className="text-gray-500">{g.count}</span>
                          </span>
                        ) : (
                          <button
                            key={g.emoji}
                            onClick={() => toggleReaction(msg, g.emoji)}
                            title={g.names.join(', ')}
                            className={`flex items-center gap-0.5 text-xs rounded-full px-1.5 py-0.5 border transition-colors ${
                              g.mine ? 'bg-blue-50 border-blue-300' : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
                            }`}
                          >
                            <span>{g.emoji}</span>
                            <span className="text-gray-500">{g.count}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    <span className="text-[10px] text-gray-400 mt-0.5 mx-1 flex items-center gap-0.5">
                      {fmtMsgTime(msg.created_at)}{msg.edited_at ? ' · edited' : ''}
                      {isMe && !msg.is_deleted && (() => {
                        const status = getTickStatus(msg, activeConv)
                        return status === 'sent'
                          ? <Check size={12} className="text-gray-400" />
                          : <CheckCheck size={12} className={status === 'read' ? 'text-blue-500' : 'text-gray-400'} />
                      })()}
                    </span>
                  </div>
                </div>
                </div>
              )
            })}

            {/* Typing indicator */}
            {(typing[activeConv.id] || []).length > 0 && (
              <div className="flex items-end gap-2">
                <div className="bg-white border border-gray-100 rounded-2xl rounded-bl-sm px-3 py-2 shadow-sm">
                  <div className="flex gap-1 items-center h-4">
                    <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                    <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                    <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                  </div>
                </div>
              </div>
            )}
            <div ref={msgEndRef} />
          </div>

          {/* Input */}
          <div className="bg-white border-t border-gray-200 px-3 py-3 flex items-end gap-2 flex-shrink-0">
            <MessageEditor
              content={inputHtml}
              onChange={html => { setInputHtml(html); handleTyping() }}
              onEnter={sendMessage}
              placeholder="Type a message…"
              className="flex-1 bg-gray-100 rounded-2xl px-4 py-2.5 max-h-32 overflow-y-auto"
            />
            <button
              onClick={sendMessage}
              disabled={htmlIsEmpty(inputHtml) || sending}
              className="w-10 h-10 rounded-full bg-blue-600 hover:bg-blue-700 disabled:bg-gray-300 flex items-center justify-center transition-colors flex-shrink-0"
            >
              <Send size={16} className="text-white" />
            </button>
          </div>
        </>
      )}
    </div>
  )

  // ── Root render ──────────────────────────────────────────────────

  return (
    <div
      className="flex overflow-hidden rounded-lg border border-gray-200 shadow-sm h-full min-h-0"
    >
      {/* List — always visible on desktop, toggle on mobile */}
      <div className={`${mobileView === 'list' ? 'flex' : 'hidden'} md:flex flex-col w-full md:w-80 h-full min-h-0`}>
        {ConvList}
      </div>

      {/* Chat — always visible on desktop, toggle on mobile */}
      <div className={`${mobileView === 'chat' ? 'flex' : 'hidden'} md:flex flex-1 flex-col min-w-0 h-full min-h-0`}>
        {ChatPanel}
      </div>

      {/* Modals */}
      {showDM && <NewDMModal staff={staff} onClose={() => setShowDM(false)} onSelect={openDM} />}
      {showGroup && <NewGroupModal staff={staff} onClose={() => setShowGroup(false)} onCreate={createGroup} />}
      {showEditGroup && activeConv && (
        <EditGroupModal
          groupName={activeConv.display_name}
          existingParticipants={activeConv.participants}
          staff={staff}
          onClose={() => setShowEditGroup(false)}
          onAdd={addMembersToGroup}
        />
      )}
    </div>
  )
}
