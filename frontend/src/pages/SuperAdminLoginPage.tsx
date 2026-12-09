import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { superAdminApi } from '../api'
import { useSuperAdminAuthStore } from '../store/superAdminAuthStore'

// Reached only by direct URL (/superadmin/login) — not linked from the
// public nav or the tenant LoginPage, since this is a single hardcoded
// portal-wide account, not something a customer ever signs into.
export default function SuperAdminLoginPage() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const setAuth = useSuperAdminAuthStore((s) => s.setAuth)
  const navigate = useNavigate()

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!username || !password) { toast.error('Enter username and password'); return }
    setLoading(true)
    try {
      const res = await superAdminApi.login(username, password)
      setAuth(res.data.access_token, res.data.admin)
      toast.success('Welcome back')
      navigate('/superadmin/registrations')
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Login failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-6 px-4 bg-gray-100">
      <div className="text-center">
        <div className="inline-block rounded-2xl px-6 py-3 mb-2" style={{ background: 'var(--brand-ink)' }}>
          <img src="/gudbro-merp-logo-white.png" alt="gudBro mERP" className="h-16 object-contain" />
        </div>
        <p className="text-black text-sm font-medium mt-1 tracking-wide">Super Admin</p>
      </div>

      <div className="bg-white rounded-2xl shadow-2xl p-8 w-full max-w-sm">
        <p className="text-center text-gray-400 text-xs mb-6">Portal-wide administration</p>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
              Username
            </label>
            <input
              className="input"
              type="text"
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
              Password
            </label>
            <input
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <button type="submit" className="btn-primary w-full py-2.5 mt-2" disabled={loading}>
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  )
}
