import { create } from 'zustand'
import { intranetApi } from '../api/index'

export interface SkillmapModule {
  key: string
  label: string
  route: string
}

interface SkillmapModulesState {
  modules: SkillmapModule[]
  loaded: boolean
  fetchModules: () => Promise<void>
  reset: () => void
}

// Fetched once per session from /intranet/skillmap-modules, which proxies
// SkillMaP's own page registry. Lets PortalLayout's sidebar and LMSPage's
// iframe routing pick up a new SkillMaP page (e.g. Course Master) without an
// intranet code change — see backend/app/services/skillmap_modules.py.
// SkillMaP is only actually configured for the IAT Technologies tenant (see
// the platform plan) — for every other company this simply returns an empty
// list, which is exactly what the `catch` branch already does.
export const useSkillmapModulesStore = create<SkillmapModulesState>()((set, get) => ({
  modules: [],
  loaded: false,

  fetchModules: async () => {
    if (get().loaded) return
    try {
      const res = await intranetApi.skillmapModules()
      set({ modules: res.data.modules ?? [], loaded: true })
    } catch {
      // Leave unloaded — callers fall back to their static defaults.
    }
  },

  reset: () => set({ modules: [], loaded: false }),
}))
