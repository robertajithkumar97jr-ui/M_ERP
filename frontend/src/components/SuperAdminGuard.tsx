import { Navigate } from 'react-router-dom'
import { useSuperAdminAuthStore } from '../store/superAdminAuthStore'

// Mirrors the tenant app's PrivateRoute contract, but checks the separate
// super-admin identity (see store/superAdminAuthStore.ts) — a signed-in
// tenant user is NOT a signed-in super admin, and vice versa.
export default function SuperAdminGuard({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useSuperAdminAuthStore((s) => s.isAuthenticated)
  return isAuthenticated ? <>{children}</> : <Navigate to="/superadmin/login" replace />
}
