import { create } from 'zustand'
import { persist } from 'zustand/middleware'

// Structurally separate from useAuthStore (tenant users) — the Super Admin
// is a portal-wide account (see backend app/models/tenancy.py SuperAdmin)
// that never has a company_id and never appears in any tenant's data.
export interface SuperAdmin {
  id: number
  username: string
  full_name?: string
}

interface SuperAdminAuthState {
  token: string | null
  admin: SuperAdmin | null
  isAuthenticated: boolean
  setAuth: (token: string, admin: SuperAdmin) => void
  logout: () => void
}

export const useSuperAdminAuthStore = create<SuperAdminAuthState>()(
  persist(
    (set) => ({
      token: null,
      admin: null,
      isAuthenticated: false,
      setAuth: (token, admin) => set({ token, admin, isAuthenticated: true }),
      logout: () => set({ token: null, admin: null, isAuthenticated: false }),
    }),
    { name: 'merp-superadmin-auth' }
  )
)
