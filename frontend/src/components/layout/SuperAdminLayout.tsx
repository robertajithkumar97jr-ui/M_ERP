import { Outlet, useNavigate } from 'react-router-dom'
import { useSuperAdminAuthStore } from '../../store/superAdminAuthStore'

export default function SuperAdminLayout() {
  const admin = useSuperAdminAuthStore((s) => s.admin)
  const logout = useSuperAdminAuthStore((s) => s.logout)
  const navigate = useNavigate()

  return (
    <div className="min-h-screen bg-brand-paper">
      <header className="flex items-center gap-4 border-b border-brand-line bg-white px-5 py-3">
        <img src="/gudbro-merp-logo.png" alt="gudBro mERP" className="h-6 w-auto" />
        <span className="font-heading text-sm font-bold uppercase tracking-wide text-brand-ink">Super Admin</span>
        <div className="ml-auto flex items-center gap-4">
          {admin && <span className="text-sm text-[#5A5580]">{admin.full_name || admin.username}</span>}
          <button
            type="button"
            onClick={() => {
              logout()
              navigate('/superadmin/login')
            }}
            className="rounded-lg border border-brand-line px-3 py-1.5 font-heading text-xs font-bold text-brand-ink hover:border-brand-ink"
          >
            Logout
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-5 py-8">
        <Outlet />
      </main>
    </div>
  )
}
