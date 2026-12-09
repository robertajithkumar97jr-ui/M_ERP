import { create } from 'zustand'
import { tasksApi } from '../api'

// Tracks the "Assigned to Me" pending-round count for the Task Manager
// sidebar badge. TaskPage pushes an instant update via setCount whenever it
// reloads its own data; PortalLayout polls the lightweight count endpoint
// so the badge stays fresh even when Task Manager isn't open.

interface TaskBadgeState {
  count: number
  setCount: (n: number) => void
  refresh: () => Promise<void>
}

export const useTaskBadgeStore = create<TaskBadgeState>()((set) => ({
  count: 0,
  setCount: (n: number) => set({ count: n }),
  refresh: async () => {
    try {
      const res = await tasksApi.assignedCount()
      set({ count: (res.data.count as number) || 0 })
    } catch { /* ignore */ }
  },
}))
