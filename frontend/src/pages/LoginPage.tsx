import { useState, useEffect } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import toast from 'react-hot-toast'
import { authApi } from '../api'
import { useAuthStore } from '../store/authStore'
import { useRightsStore } from '../store/rightsStore'
import { useAttendanceTodayStore } from '../store/attendanceTodayStore'

export default function LoginPage() {
  const [companySlug, setCompanySlug] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  // "Sign In" for a genuinely fresh day, "Log In" once this account has an
  // open sign-in (mid-break today, or a forgotten previous day awaiting
  // Admin/HR) — looked up from company + username alone, before any password.
  const [mode, setMode] = useState<'sign_in' | 'log_in'>('sign_in')
  // Set when the backend reports the account is already logged in on
  // another device (409 session_conflict). Shows a Yes/No prompt instead
  // of the form — Yes resubmits with force=true, which logs the other
  // device out and continues here; No just dismisses it.
  const [conflictMessage, setConflictMessage] = useState<string | null>(null)
  const setAuth = useAuthStore((s) => s.setAuth)
  const navigate = useNavigate()

  useEffect(() => {
    const c = companySlug.trim()
    const u = username.trim()
    if (!c || !u) { setMode('sign_in'); return }
    const id = setTimeout(() => {
      authApi.loginMode(c, u)
        .then(res => setMode(res.data.mode === 'log_in' ? 'log_in' : 'sign_in'))
        .catch(() => {})
    }, 400)
    return () => clearTimeout(id)
  }, [companySlug, username])

  const doLogin = async (force: boolean) => {
    setLoading(true)
    try {
      const res = await authApi.login(companySlug.trim(), username, password, force)
      setAuth(res.data.access_token, res.data.user)
      useRightsStore.getState().fetchPermissions()
      // If the last session ended with a Log Out (recorded as a break-out),
      // this Log In closes that break automatically.
      useAttendanceTodayStore.getState().closeOpenBreakIfAny()
      toast.success(`Welcome, ${res.data.user.full_name.split(' ')[0]}!`)
      navigate('/')
    } catch (err: any) {
      const detail = err.response?.data?.detail
      if (err.response?.status === 409 && detail?.code === 'session_conflict') {
        setConflictMessage(detail.message)
      } else {
        toast.error((typeof detail === 'string' ? detail : detail?.message) || 'Login failed')
      }
    } finally {
      setLoading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!companySlug.trim() || !username || !password) {
      toast.error('Enter your Company ID, username and password')
      return
    }
    await doLogin(false)
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-6 px-4 bg-gray-100">
      {/* Logo */}
      <div className="text-center">
        <div className="inline-block rounded-2xl px-6 py-3 mb-2" style={{ background: 'var(--brand-ink)' }}>
          <img src="/gudbro-merp-logo-white.png" alt="gudBro mERP" className="h-16 object-contain" />
        </div>
        <p className="text-black text-sm font-medium mt-1 tracking-wide">gudBro mERP</p>
      </div>

      {/* Login card */}
      <div className="bg-white rounded-2xl shadow-2xl p-8 w-full max-w-sm">
        {conflictMessage ? (
          <div className="space-y-5">
            <p className="text-center text-sm text-gray-700">{conflictMessage}</p>
            <div className="flex gap-3">
              <button
                type="button"
                className="flex-1 py-2.5 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50"
                disabled={loading}
                onClick={() => setConflictMessage(null)}
              >
                No
              </button>
              <button
                type="button"
                className="btn-primary flex-1 py-2.5"
                disabled={loading}
                onClick={() => { setConflictMessage(null); doLogin(true) }}
              >
                {loading ? 'Please wait...' : 'Yes, continue here'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-center text-gray-400 text-xs mb-6">Sign in to continue</p>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
                  Company ID
                </label>
                <input
                  className="input"
                  type="text"
                  autoFocus
                  placeholder="e.g. iat-technologies"
                  value={companySlug}
                  onChange={(e) => setCompanySlug(e.target.value)}
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  Your company's login ID — you received this when your account was approved.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
                  Username
                </label>
                <input
                  className="input"
                  type="text"
                  placeholder="Enter your username"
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
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <button
                type="submit"
                className="btn-primary w-full py-2.5 mt-2"
                disabled={loading}
              >
                {loading
                  ? (mode === 'log_in' ? 'Logging in...' : 'Signing in...')
                  : (mode === 'log_in' ? 'Log In' : 'Sign In')}
              </button>
            </form>

            <p className="text-center text-xs text-gray-500 mt-5">
              New here?{' '}
              <Link to="/signup" className="font-semibold" style={{ color: 'var(--brand-accent)' }}>
                Subscribe your company →
              </Link>
            </p>
          </>
        )}

        <p className="text-center text-xs text-gray-400 mt-6">
          gudBro mERP — powered by Ibhan Agile Talent Technologies
        </p>
      </div>
    </div>
  )
}
