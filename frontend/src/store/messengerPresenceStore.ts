import { create } from 'zustand'
import { messengerApi } from '../api'
import { useAuthStore } from './authStore'
import { useTaskBadgeStore } from './taskBadgeStore'
import { showDesktopNotification } from '../utils/desktopNotifications'

// Keeps a lightweight WebSocket connection alive for the whole app session
// (mounted once in PortalLayout, independent of whether the Messenger page
// itself is open) so the user shows as "online" from anywhere in the portal,
// and tracks unread message counts for the sidebar badge.

interface MessengerPresenceState {
  ws: WebSocket | null
  connected: boolean
  unreadByConv: Record<number, number>
  unreadTotal: number
  activeConvId: number | null
  connect: (token: string) => void
  disconnect: () => void
  setActiveConvId: (id: number | null) => void
  markConversationRead: (convId: number) => Promise<void>
  refreshUnreadCount: () => Promise<void>
}

let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let pingInterval: ReturnType<typeof setInterval> | null = null
let desiredToken: string | null = null

function computeTotal(byConv: Record<number, number>): number {
  return Object.values(byConv).reduce((a, b) => a + b, 0)
}

export const useMessengerPresenceStore = create<MessengerPresenceState>()((set, get) => ({
  ws: null,
  connected: false,
  unreadByConv: {},
  unreadTotal: 0,
  activeConvId: null,

  connect: (token: string) => {
    desiredToken = token
    const existing = get().ws
    if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) return

    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const wsUrl = `${proto}://${window.location.host}/api/v1/messenger/ws?token=${token}`
    const ws = new WebSocket(wsUrl)

    ws.onopen = () => {
      set({ connected: true })
      get().refreshUnreadCount()
    }

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data as string)
        if (data.type === 'message') {
          const myId = useAuthStore.getState().user?.id
          const convId = data.conversation_id as number
          if (data.sender_id !== myId && convId !== get().activeConvId) {
            set(state => {
              const nextByConv = { ...state.unreadByConv, [convId]: (state.unreadByConv[convId] || 0) + 1 }
              return { unreadByConv: nextByConv, unreadTotal: computeTotal(nextByConv) }
            })
            showDesktopNotification(`New message from ${data.sender_name || 'someone'}`, {
              body: data.content || '',
              tag: `msg-conv-${convId}`,
              onClick: () => { window.location.href = '/messenger' },
            })
          }
        } else if (data.type === 'task_assigned') {
          useTaskBadgeStore.getState().refresh()
          showDesktopNotification('New task assigned to you', {
            body: `${data.title || ''}${data.assigned_by_name ? ` — from ${data.assigned_by_name}` : ''}`,
            tag: `task-${data.task_id}`,
            onClick: () => { window.location.href = '/tasks' },
          })
        }
      } catch { /* ignore parse errors */ }
    }

    ws.onerror = () => {}
    ws.onclose = () => {
      set({ connected: false, ws: null })
      if (desiredToken) {
        reconnectTimer = setTimeout(() => {
          if (desiredToken) get().connect(desiredToken)
        }, 4000)
      }
    }

    if (pingInterval) clearInterval(pingInterval)
    pingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping' }))
    }, 25000)

    set({ ws })
  },

  disconnect: () => {
    desiredToken = null
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
    if (pingInterval) { clearInterval(pingInterval); pingInterval = null }
    const ws = get().ws
    if (ws) ws.close()
    set({ ws: null, connected: false, unreadByConv: {}, unreadTotal: 0, activeConvId: null })
  },

  setActiveConvId: (id) => set({ activeConvId: id }),

  markConversationRead: async (convId: number) => {
    set(state => {
      if (!(convId in state.unreadByConv)) return state
      const nextByConv = { ...state.unreadByConv }
      delete nextByConv[convId]
      return { unreadByConv: nextByConv, unreadTotal: computeTotal(nextByConv) }
    })
    try { await messengerApi.markRead(convId) } catch { /* ignore */ }
  },

  refreshUnreadCount: async () => {
    try {
      const res = await messengerApi.unreadCount()
      const byConv: Record<number, number> = {}
      for (const [k, v] of Object.entries((res.data.by_conversation || {}) as Record<string, number>)) {
        byConv[Number(k)] = v
      }
      set({ unreadByConv: byConv, unreadTotal: (res.data.total as number) || 0 })
    } catch { /* ignore */ }
  },
}))
