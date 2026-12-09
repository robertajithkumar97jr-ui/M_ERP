import { create } from 'zustand'
import { rightsApi } from '../api/index'

export interface ModuleDef {
  key: string
  label: string
  group: string
  order: number
}

export type Level = 'write' | 'read' | 'none'

interface RightsState {
  modules: ModuleDef[]
  permissions: Record<string, Level>
  loaded: boolean
  fetchPermissions: () => Promise<void>
  hasAccess: (moduleKey: string, level?: 'read' | 'write') => boolean
  reset: () => void
}

const LEVEL_RANK: Record<Level, number> = { none: 0, read: 1, write: 2 }

export const useRightsStore = create<RightsState>()((set, get) => ({
  modules: [],
  permissions: {},
  loaded: false,

  fetchPermissions: async () => {
    try {
      const [modulesRes, permsRes] = await Promise.all([
        rightsApi.modules(),
        rightsApi.myPermissions(),
      ])
      set({ modules: modulesRes.data, permissions: permsRes.data, loaded: true })
    } catch {
      // Leave `loaded` false on failure so ModuleGuard doesn't flash "Access Denied"
      // before the app can retry (e.g. transient network error right after login).
    }
  },

  hasAccess: (moduleKey, level = 'read') => {
    const stored = get().permissions[moduleKey] ?? 'none'
    return LEVEL_RANK[stored] >= LEVEL_RANK[level]
  },

  reset: () => set({ modules: [], permissions: {}, loaded: false }),
}))
