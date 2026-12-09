import { useState, useRef, useEffect } from 'react'
import { agentApi } from '../../api'
import { useAuthStore } from '../../store/authStore'
import { Send, Bot, User, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'

interface Message {
  role: 'user' | 'assistant'
  content: string
}

const SUGGESTIONS: Record<string, string[]> = {
  staff:    ['What is my leave balance?', 'My attendance today', 'My attendance this month'],
  fl:       ['What is my leave balance?', 'My attendance today', 'My attendance this month'],
  manager:  ['My leave balance', 'Total revenue', 'My attendance this month'],
  dm:       ['My leave balance', 'Total revenue', 'My attendance this month'],
  hr:       ['Who is present today?', 'Who is on leave today?', 'How many staff?'],
  accounts: ['Total revenue', 'Expenses this month', 'My leave balance'],
  admin:    ['Who is present today?', 'Total revenue', 'How many staff?'],
  director: ['Total revenue', 'How many staff?', 'My attendance today'],
}

export default function AgentPage() {
  const { user } = useAuthStore()
  const role      = (user?.role || 'staff').toLowerCase()
  const firstName = user?.full_name?.split(' ')[0] || 'there'

  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      content: `Hello ${firstName}! I'm your gudBro. Ask me anything — leave balance, attendance, or (if you have access) revenue and staff data.\n\nType "help" to see all available commands.`,
    },
  ])
  const [input, setInput]   = useState('')
  const [busy, setBusy]     = useState(false)
  const bottomRef           = useRef<HTMLDivElement>(null)
  const inputRef            = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const send = async (text?: string) => {
    const question = (text || input).trim()
    if (!question || busy) return

    setInput('')
    setBusy(true)

    const history = messages.map(m => ({ role: m.role, content: m.content }))
    setMessages(prev => [...prev, { role: 'user', content: question }])

    try {
      const res = await agentApi.chat(question, history)
      const reply = (res.data as { reply: string }).reply
      setMessages(prev => [...prev, { role: 'assistant', content: reply }])
    } catch (e: any) {
      const msg = e?.response?.data?.detail || 'Something went wrong. Please try again.'
      toast.error(msg)
      setMessages(prev => [...prev, { role: 'assistant', content: `⚠️ ${msg}` }])
    } finally {
      setBusy(false)
      setTimeout(() => inputRef.current?.focus(), 50)
    }
  }

  const handleKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send()
    }
  }

  const suggestions = SUGGESTIONS[role] || SUGGESTIONS['staff']

  return (
    <div className="w-full flex flex-col" style={{ height: 'calc(100vh - 80px)' }}>

      {/* Header */}
      <div className="mb-3 flex items-center gap-2">
        <div
          className="w-8 h-8 rounded-full flex items-center justify-center"
          style={{ background: 'var(--brand-accent)' }}
        >
          <Bot size={16} className="text-white" />
        </div>
        <div>
          <h1 className="text-lg font-bold text-gray-900">gudBro</h1>
          <p className="text-xs text-gray-400">Role: {role.toUpperCase()} · Answers from live portal data</p>
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto space-y-4 pr-1 pb-2">
        {messages.map((m, i) => (
          <div key={i} className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            {m.role === 'assistant' && (
              <div
                className="w-7 h-7 rounded-full flex-shrink-0 flex items-center justify-center mt-0.5"
                style={{ background: 'var(--brand-ink)' }}
              >
                <Bot size={13} className="text-white" />
              </div>
            )}

            <div
              className={`max-w-[78%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                m.role === 'user'
                  ? 'text-white rounded-tr-sm'
                  : 'bg-white border border-gray-200 text-gray-800 rounded-tl-sm shadow-sm'
              }`}
              style={m.role === 'user' ? { background: 'var(--brand-accent)' } : {}}
            >
              {m.content}
            </div>

            {m.role === 'user' && (
              <div className="w-7 h-7 rounded-full flex-shrink-0 flex items-center justify-center mt-0.5 bg-gray-200">
                <User size={13} className="text-gray-600" />
              </div>
            )}
          </div>
        ))}

        {/* Typing indicator while waiting */}
        {busy && (
          <div className="flex gap-3 justify-start">
            <div
              className="w-7 h-7 rounded-full flex-shrink-0 flex items-center justify-center mt-0.5"
              style={{ background: 'var(--brand-ink)' }}
            >
              <Bot size={13} className="text-white" />
            </div>
            <div className="bg-white border border-gray-200 rounded-2xl rounded-tl-sm px-4 py-2.5 shadow-sm flex items-center gap-2 text-gray-400 text-sm">
              <Loader2 size={13} className="animate-spin" /> Checking…
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Suggestion chips — only on fresh conversation */}
      {messages.length <= 1 && (
        <div className="flex flex-wrap gap-2 mb-3">
          {suggestions.map(s => (
            <button
              key={s}
              onClick={() => send(s)}
              className="text-xs px-3 py-1.5 rounded-full border border-gray-300 text-gray-600 hover:border-orange-400 hover:text-orange-600 transition-colors bg-white"
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {/* Input */}
      <div className="border-t border-gray-200 pt-3">
        <div className="flex items-end gap-2 bg-white border border-gray-300 rounded-xl px-3 py-2 focus-within:border-orange-400 transition-colors">
          <textarea
            ref={inputRef}
            className="flex-1 resize-none outline-none text-sm text-gray-800 placeholder-gray-400 max-h-32"
            rows={1}
            placeholder="Ask about your attendance, leave, revenue…"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKey}
            disabled={busy}
          />
          <button
            onClick={() => send()}
            disabled={!input.trim() || busy}
            className="mb-0.5 w-8 h-8 rounded-lg flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed transition-opacity"
            style={{ background: 'var(--brand-accent)' }}
          >
            <Send size={14} className="text-white" />
          </button>
        </div>
        <p className="text-xs text-gray-400 mt-1.5 text-center">
          Shift+Enter for new line · Enter to send
        </p>
      </div>
    </div>
  )
}
