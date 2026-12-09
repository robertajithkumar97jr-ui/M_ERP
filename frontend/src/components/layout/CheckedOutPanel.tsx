import { useState } from 'react'
import { Lock } from 'lucide-react'
import { attendanceApi } from '../../api'
import { useAttendanceLockStore } from '../../store/attendanceLockStore'

// Replaces the routed page content (see PortalLayout's <main>) with a grey,
// inactive placeholder while the user is Checked-Out — the sidebar stays
// visible with only the Attendance link enabled (see SideItem), and this
// panel's Check-In button is the other way out, for whichever page they
// happened to be on when they Checked-Out.
export default function CheckedOutPanel() {
  const setCheckedOut = useAttendanceLockStore(s => s.setCheckedOut)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const checkIn = async () => {
    setBusy(true)
    setError(null)
    try {
      await attendanceApi.breakIn()
      setCheckedOut(false)
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Failed to Check-In')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="h-full min-h-[400px] flex items-center justify-center">
      <div className="text-center max-w-sm bg-gray-100 border border-gray-200 rounded-2xl px-8 py-10">
        <div className="w-12 h-12 mx-auto mb-4 rounded-full bg-gray-300 flex items-center justify-center text-gray-500">
          <Lock size={22} />
        </div>
        <h2 className="text-base font-semibold text-gray-500">You're Checked-Out</h2>
        <p className="text-sm text-gray-400 mt-2 mb-6">
          This page is inactive while you're on a break. Check-In to continue, or use Attendance in the sidebar.
        </p>

        {error && (
          <div className="mb-4 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {error}
          </div>
        )}

        <button onClick={checkIn} disabled={busy} className="btn-primary px-6 py-2 disabled:opacity-60">
          {busy ? 'Checking In…' : 'Check-In'}
        </button>
      </div>
    </div>
  )
}
