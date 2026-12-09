import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface User {
  id: number
  emp_id: string
  username: string
  full_name: string
  role: 'admin' | 'hr' | 'accounts' | 'manager' | 'staff' | 'dm' | 'director' | 'fl' | 'student'
  department: string
  designation?: string
  category?: string
  photo_url?: string
  doj?: string
  sales_shift_no?: number | null
  // Multi-tenant additions — every tenant user belongs to exactly one
  // company; company_slug is what they type on the Login page alongside
  // their username (usernames are unique per-company, not globally).
  company_id: number
  company_slug: string
}

interface AuthState {
  token: string | null
  user: User | null
  setAuth: (token: string, user: User) => void
  logout: () => void
  isAuthenticated: boolean
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      token: null,
      user: null,
      isAuthenticated: false,
      setAuth: (token, user) => set({ token, user, isAuthenticated: true }),
      logout: () => set({ token: null, user: null, isAuthenticated: false }),
    }),
    { name: 'merp-auth' }
  )
)

// Role helpers — all comparisons are case-insensitive
const r = (role?: string) => (role || '').toLowerCase()

export const canManageContent = (role?: string) =>
  ['admin', 'hr', 'dm'].includes(r(role))

export const canPostHRNews = (role?: string) =>
  ['admin', 'hr'].includes(r(role))

export const canViewAccounts = (role?: string) =>
  ['admin', 'hr', 'accounts', 'manager', 'director'].includes(r(role))

export const canManageHRMS = (role?: string) =>
  ['admin', 'hr', 'manager'].includes(r(role))

export const getRoleBadgeClass = (role: string) => {
  const map: Record<string, string> = {
    admin: 'badge-admin',
    hr: 'badge-hr',
    accounts: 'badge-accounts',
    manager: 'badge-manager',
    dm: 'badge-dm',
    staff: 'badge-staff',
    fl: 'badge-fl',
  }
  return map[role] || 'badge-staff'
}
