import { useState, useEffect } from 'react'
import toast from 'react-hot-toast'
import { leaveApi, permissionApi, festivalHolidayApi } from '../../api'
import { useAuthStore, canManageHRMS } from '../../store/authStore'
import { WORKING_SECOND_SATURDAYS } from '../../utils/holidays'

interface LeaveTypeData { entitled: number; used: number; balance: number }
interface LeaveBalance {
  year: number
  cl: LeaveTypeData
  sl: LeaveTypeData
  pl: LeaveTypeData
}

interface LeaveRequest {
  id: number; user_id: number; leave_type: string; leave_session?: string
  from_date: string; to_date: string; days: number
  reason?: string; status: string; full_name?: string
  emp_id?: string; remark?: string
}

interface StaffBalance {
  user_id: number; emp_id: string; full_name: string; department: string; year: number
  cl: LeaveTypeData; sl: LeaveTypeData; pl: LeaveTypeData
}

interface FestivalHoliday {
  id: number; name: string; holiday_date: string; year: number; is_active: boolean
}

function isSecondSaturday(dateStr: string): boolean {
  if (!dateStr) return false
  if (WORKING_SECOND_SATURDAYS.has(dateStr)) return false
  const d = new Date(dateStr + 'T00:00:00')
  return d.getDay() === 6 && d.getDate() >= 8 && d.getDate() <= 14
}

function rangeHasSecondSaturday(from: string, to: string): boolean {
  if (!from || !to) return isSecondSaturday(from) || isSecondSaturday(to)
  const start = new Date(from + 'T00:00:00')
  const end = new Date(to + 'T00:00:00')
  const d = new Date(start)
  while (d <= end) {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    if (d.getDay() === 6 && d.getDate() >= 8 && d.getDate() <= 14 && !WORKING_SECOND_SATURDAYS.has(key)) return true
    d.setDate(d.getDate() + 1)
  }
  return false
}

export default function LeavePage() {
  const { user } = useAuthStore()
  const isManager = canManageHRMS(user?.role)
  const isAdminOrHR = user?.role === 'admin' || user?.role === 'hr'
  const isContract = (user?.category || '').trim().toLowerCase() === 'contract'

  const [balance, setBalance] = useState<LeaveBalance | null>(null)
  const [myReqs, setMyReqs] = useState<LeaveRequest[]>([])
  const [pending, setPending] = useState<LeaveRequest[]>([])
  const [teamReqs, setTeamReqs] = useState<LeaveRequest[]>([])
  const [staffBalances, setStaffBalances] = useState<StaffBalance[]>([])
  const [accrualLoading, setAccrualLoading] = useState(false)
  const [festivalHolidays, setFestivalHolidays] = useState<FestivalHoliday[]>([])
  const [holidayForm, setHolidayForm] = useState<{ id: number | null; name: string; holiday_date: string }>(
    { id: null, name: '', holiday_date: '' }
  )
  const [holidaySaving, setHolidaySaving] = useState(false)

  const tabOptions = [
    'apply', 'history',
    ...(isManager ? ['team', 'approvals'] : []),
    ...(isAdminOrHR ? ['staff-balances'] : []),
    'festival-holidays',
  ] as const
  type Tab = typeof tabOptions[number]
  const [tab, setTab] = useState<Tab>('apply')

  const defaultForm = {
    leave_type: isContract ? 'LOP' : 'CL', leave_session: 'full',
    from_date: '', to_date: '', reason: '', start_time: '', end_time: '',
  }
  const [form, setForm] = useState(defaultForm)
  const [loading, setLoading] = useState(false)

  const load = async () => {
    const [balRes, myRes] = await Promise.all([leaveApi.balance(), leaveApi.myRequests()])
    setBalance(balRes.data)
    setMyReqs(myRes.data)
    if (isManager) {
      const [pendRes, teamRes] = await Promise.all([leaveApi.pending(), leaveApi.teamRequests()])
      setPending(pendRes.data)
      setTeamReqs(teamRes.data)
    }
  }

  const loadStaffBalances = async () => {
    if (!isAdminOrHR) return
    const res = await leaveApi.staffBalances()
    setStaffBalances(res.data)
  }

  const loadFestivalHolidays = async () => {
    const res = await festivalHolidayApi.list()
    setFestivalHolidays(res.data)
  }

  useEffect(() => { load() }, [])
  useEffect(() => { if (tab === 'staff-balances') loadStaffBalances() }, [tab])
  useEffect(() => { if (tab === 'festival-holidays') loadFestivalHolidays() }, [tab])

  const secondSatConflict = (() => {
    if (form.leave_session === 'permission') return isSecondSaturday(form.from_date)
    const toDate = form.leave_session !== 'full' ? form.from_date : form.to_date
    return rangeHasSecondSaturday(form.from_date, toDate)
  })()

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      if (form.leave_session === 'permission') {
        if (!form.from_date || !form.start_time || !form.end_time) {
          toast.error('Select date and times'); setLoading(false); return
        }
        await permissionApi.apply({
          date: form.from_date, start_time: form.start_time,
          end_time: form.end_time, reason: form.reason, perm_type: 'personal',
        })
        toast.success('Permission request submitted')
      } else {
        const isHalf = form.leave_session !== 'full'
        const toDate = isHalf ? form.from_date : form.to_date
        if (!form.from_date || !toDate) { toast.error('Select dates'); setLoading(false); return }
        await leaveApi.apply({ ...form, to_date: toDate })
        toast.success('Leave request submitted')
      }
      setForm(defaultForm)
      await load()
      setTab('history')
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to submit')
    } finally { setLoading(false) }
  }

  const handleAction = async (id: number, action: string) => {
    try {
      await leaveApi.action(id, action)
      toast.success(`Leave ${action}d`)
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Action failed')
    }
  }

  const handleRunAccrual = async () => {
    setAccrualLoading(true)
    try {
      const res = await leaveApi.runAccrual()
      toast.success(res.data.message || 'Accrual complete')
      await Promise.all([load(), loadStaffBalances()])
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Accrual failed')
    } finally { setAccrualLoading(false) }
  }

  const handleSaveHoliday = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!holidayForm.name.trim() || !holidayForm.holiday_date) {
      toast.error('Enter a name and date'); return
    }
    setHolidaySaving(true)
    try {
      if (holidayForm.id) {
        await festivalHolidayApi.update(holidayForm.id, { name: holidayForm.name, holiday_date: holidayForm.holiday_date })
        toast.success('Festival holiday updated')
      } else {
        await festivalHolidayApi.create({ name: holidayForm.name, holiday_date: holidayForm.holiday_date })
        toast.success('Festival holiday added')
      }
      setHolidayForm({ id: null, name: '', holiday_date: '' })
      await loadFestivalHolidays()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to save')
    } finally { setHolidaySaving(false) }
  }

  const handleDeleteHoliday = async (id: number) => {
    try {
      await festivalHolidayApi.remove(id)
      toast.success('Festival holiday removed')
      await loadFestivalHolidays()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to remove')
    }
  }

  const BCard = ({ label, data, note }: { label: string; data?: LeaveTypeData; note?: string }) => (
    <div className="card text-center">
      <div className="text-xs text-gray-500 uppercase tracking-wider mb-2">{label}</div>
      <div className="text-2xl font-bold text-gray-900">{(data?.balance ?? 0).toFixed(1)}</div>
      <div className="text-xs text-gray-400 mt-1">Available days</div>
      <div className="text-xs text-gray-400">({(data?.used ?? 0).toFixed(1)} used of {(data?.entitled ?? 0).toFixed(1)})</div>
      {note && <div className="text-xs text-orange-400 mt-1">{note}</div>}
    </div>
  )

  const StatusBadge = ({ s }: { s: string }) => {
    const cls = s === 'approved' ? 'badge-approved' : s === 'rejected' ? 'badge-rejected' : 'badge-pending'
    return <span className={cls}>{s.charAt(0).toUpperCase() + s.slice(1)}</span>
  }

  const tabLabel = (t: string) => {
    if (t === 'team') return 'My Team'
    if (t === 'approvals') return 'Approvals'
    if (t === 'staff-balances') return 'Staff Balances'
    if (t === 'festival-holidays') return 'Festival Holidays'
    return t.charAt(0).toUpperCase() + t.slice(1)
  }

  return (
    <div className="w-full">
      <h1 className="text-xl font-bold text-gray-900 mb-1">Leave Management</h1>
      <p className="text-sm text-gray-500 mb-6">Apply for leave, view history and manage approvals</p>

      {/* My balance cards */}
      {isContract ? (
        <div className="card mb-6 bg-amber-50 border border-amber-100 text-sm text-amber-700">
          CL / SL / PL leave is not applicable for Contract staff — only Loss of Pay (LOP) can be applied.
          These will become available once your category is changed to Permanent.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
          <BCard label="Casual Leave (CL)" data={balance?.cl} note="Expires Dec 31" />
          <BCard label="Sick Leave (SL)" data={balance?.sl} note="Expires Dec 31" />
          <BCard label="Privilege Leave (PL)" data={balance?.pl} note="Carries forward" />
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 mb-4 bg-gray-100 p-1 rounded-lg w-fit flex-wrap">
        {tabOptions.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
              tab === t ? 'bg-white shadow text-gray-900' : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            {tabLabel(t)}
            {t === 'approvals' && pending.length > 0 && (
              <span className="ml-2 bg-orange-500 text-white text-xs rounded-full px-1.5 py-0.5">
                {pending.length}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Apply */}
      {tab === 'apply' && (
        <div className="card max-w-lg">
          <h2 className="text-base font-semibold mb-1">Apply for Leave</h2>
          <p className="text-xs text-gray-500 mb-4">
            Second Saturday of every month is a declared holiday — leave cannot be applied on that date.
            {WORKING_SECOND_SATURDAYS.size > 0 && (
              <> This month, {[...WORKING_SECOND_SATURDAYS].map(d => d.split('-').reverse().join('/')).join(', ')} is a working day (comp-off for an earlier closure) — leave can be applied on it as usual.</>
            )}
          </p>
          <form onSubmit={handleApply} className="space-y-4">
            <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
              <button type="button" onClick={() => setForm(defaultForm)}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Reset</button>
              <button type="submit" className="btn-primary" disabled={loading || secondSatConflict}>
                {loading ? 'Submitting...' : 'Submit Leave Request'}
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Leave Type</label>
              <select className="input" value={form.leave_type} onChange={(e) => setForm({ ...form, leave_type: e.target.value })} disabled={isContract}>
                {!isContract && <option value="CL">Casual Leave (CL)</option>}
                {!isContract && <option value="SL">Sick Leave (SL)</option>}
                {!isContract && <option value="PL">Privilege Leave (PL)</option>}
                <option value="LOP">Loss of Pay (LOP)</option>
              </select>
              {isContract ? (
                <p className="text-xs text-amber-600 mt-1">
                  Contract staff can only apply Loss of Pay (LOP).
                </p>
              ) : form.leave_type === 'LOP' ? (
                <p className="text-xs text-orange-500 mt-1">
                  No balance required — these days will be deducted from pay.
                </p>
              ) : (() => {
                const bal = balance?.[form.leave_type.toLowerCase() as 'cl' | 'sl' | 'pl']
                if (!bal) return null
                return (
                  <p className="text-xs text-gray-400 mt-1">
                    {bal.balance.toFixed(1)} day(s) available.
                    {bal.balance <= 0 && ' Out of balance — apply Loss of Pay (LOP) instead.'}
                  </p>
                )
              })()}
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Duration</label>
              <select className="input" value={form.leave_session} onChange={(e) => setForm({ ...form, leave_session: e.target.value, start_time: '', end_time: '' })}>
                <option value="full">Full Day</option>
                <option value="first_half">First Half (Morning)</option>
                <option value="second_half">Second Half (Afternoon)</option>
                <option value="permission">Permission (Short Leave)</option>
              </select>
            </div>
            {form.leave_session === 'permission' ? (
              <>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Date</label>
                  <input className="input" type="date" value={form.from_date} onChange={(e) => setForm({ ...form, from_date: e.target.value })} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Start Time</label>
                    <input className="input" type="time" value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">End Time</label>
                    <input className="input" type="time" value={form.end_time} onChange={(e) => setForm({ ...form, end_time: e.target.value })} />
                  </div>
                </div>
              </>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">From Date</label>
                  <input className="input" type="date" value={form.from_date} onChange={(e) => setForm({ ...form, from_date: e.target.value })} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">
                    {form.leave_session !== 'full' ? 'Date (same as From)' : 'To Date'}
                  </label>
                  <input
                    className="input" type="date"
                    value={form.leave_session !== 'full' ? form.from_date : form.to_date}
                    disabled={form.leave_session !== 'full'}
                    onChange={(e) => setForm({ ...form, to_date: e.target.value })}
                  />
                </div>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Reason</label>
              <textarea className="input" rows={5} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Reason for leave (optional)" />
            </div>
            {secondSatConflict && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
                <span className="font-semibold">Second Saturday is a declared holiday.</span> Staff cannot apply leave on this date. Please select different dates.
              </div>
            )}
          </form>
        </div>
      )}

      {/* History */}
      {tab === 'history' && (
        <div className="card">
          <h2 className="text-base font-semibold mb-4">My Leave Requests</h2>
          {myReqs.length === 0 ? (
            <p className="text-gray-400 text-sm">No leave requests yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  {['Type', 'Duration', 'From', 'To', 'Days', 'Reason', 'Status'].map((h) => (
                    <th key={h} className="text-left py-2 pr-4 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {myReqs.map((r) => (
                  <tr key={r.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="py-2 pr-4 font-semibold">{r.leave_type}</td>
                    <td className="py-2 pr-4 text-xs capitalize">
                      {r.leave_session === 'first_half' ? 'First Half'
                        : r.leave_session === 'second_half' ? 'Second Half' : 'Full Day'}
                    </td>
                    <td className="py-2 pr-4">{r.from_date}</td>
                    <td className="py-2 pr-4">{r.to_date}</td>
                    <td className="py-2 pr-4">{r.days}</td>
                    <td className="py-2 pr-4 text-gray-500 max-w-[160px] truncate">{r.reason || '—'}</td>
                    <td className="py-2"><StatusBadge s={r.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Team */}
      {tab === 'team' && isManager && (
        <div className="card">
          <h2 className="text-base font-semibold mb-4">Team Leave Requests</h2>
          {teamReqs.length === 0 ? (
            <p className="text-gray-400 text-sm">No leave requests from your team.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  {['Staff', 'Type', 'Duration', 'From', 'To', 'Days', 'Reason', 'Status'].map((h) => (
                    <th key={h} className="text-left py-2 pr-4 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {teamReqs.map((r) => (
                  <tr key={r.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="py-2 pr-4">
                      <div className="font-medium">{r.full_name}</div>
                      <div className="text-xs text-gray-400">{r.emp_id}</div>
                    </td>
                    <td className="py-2 pr-4 font-semibold">{r.leave_type}</td>
                    <td className="py-2 pr-4 text-xs">
                      {r.leave_session === 'first_half' ? 'First Half'
                        : r.leave_session === 'second_half' ? 'Second Half' : 'Full Day'}
                    </td>
                    <td className="py-2 pr-4">{r.from_date}</td>
                    <td className="py-2 pr-4">{r.to_date}</td>
                    <td className="py-2 pr-4">{r.days}</td>
                    <td className="py-2 pr-4 text-gray-500 max-w-[140px] truncate">{r.reason || '—'}</td>
                    <td className="py-2"><StatusBadge s={r.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Approvals */}
      {tab === 'approvals' && isManager && (
        <div className="card">
          <h2 className="text-base font-semibold mb-4">Pending Approvals</h2>
          {pending.length === 0 ? (
            <p className="text-gray-400 text-sm">No pending requests.</p>
          ) : (
            <div className="space-y-3">
              {pending.map((r) => (
                <div key={r.id} className="border border-gray-200 rounded-lg p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-semibold text-gray-900">
                      {r.full_name} <span className="text-gray-400 font-normal text-xs">({r.emp_id})</span>
                    </div>
                    <div className="text-sm text-gray-600">{r.leave_type} — {r.from_date} to {r.to_date} ({r.days} days)</div>
                    {r.reason && <div className="text-xs text-gray-400 mt-0.5">{r.reason}</div>}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => handleAction(r.id, 'approve')} className="btn-primary py-1.5 text-xs">Approve</button>
                    <button onClick={() => handleAction(r.id, 'reject')} className="btn-danger py-1.5 text-xs">Reject</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Staff Balances (HR / Admin) */}
      {tab === 'staff-balances' && isAdminOrHR && (
        <div className="card">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold">Staff Leave Balances — {new Date().getFullYear()}</h2>
              <p className="text-xs text-gray-400 mt-0.5">
                CL &amp; SL: 0.5/month (expire Dec 31) · PL: 1/month after 1yr service (carries forward)
              </p>
            </div>
            <button
              onClick={handleRunAccrual}
              disabled={accrualLoading}
              className="btn-primary text-xs py-1.5 px-3"
            >
              {accrualLoading ? 'Running...' : 'Run Accrual'}
            </button>
          </div>
          {staffBalances.length === 0 ? (
            <p className="text-gray-400 text-sm">No staff records found.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="text-left py-2 pr-4 text-xs font-semibold text-gray-500 uppercase">Employee</th>
                  <th className="text-left py-2 pr-4 text-xs font-semibold text-gray-500 uppercase">Dept</th>
                  <th className="text-center py-2 pr-3 text-xs font-semibold text-gray-500 uppercase" colSpan={2}>Casual Leave</th>
                  <th className="text-center py-2 pr-3 text-xs font-semibold text-gray-500 uppercase" colSpan={2}>Sick Leave</th>
                  <th className="text-center py-2 pr-3 text-xs font-semibold text-gray-500 uppercase" colSpan={2}>Privilege Leave</th>
                </tr>
                <tr className="border-b border-gray-100">
                  <th className="py-1 pr-4" />
                  <th className="py-1 pr-4" />
                  <th className="py-1 pr-2 text-xs text-gray-400 font-normal text-center">Bal</th>
                  <th className="py-1 pr-4 text-xs text-gray-400 font-normal text-center">of {new Date().getFullYear()}</th>
                  <th className="py-1 pr-2 text-xs text-gray-400 font-normal text-center">Bal</th>
                  <th className="py-1 pr-4 text-xs text-gray-400 font-normal text-center">of {new Date().getFullYear()}</th>
                  <th className="py-1 pr-2 text-xs text-gray-400 font-normal text-center">Bal</th>
                  <th className="py-1 pr-4 text-xs text-gray-400 font-normal text-center">Accrued</th>
                </tr>
              </thead>
              <tbody>
                {staffBalances.map((s, i) => (
                  <tr key={s.user_id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50' : ''}`}>
                    <td className="py-2 pr-4">
                      <div className="font-medium text-gray-800">{s.full_name}</div>
                      <div className="text-xs text-gray-400">{s.emp_id}</div>
                    </td>
                    <td className="py-2 pr-4 text-gray-500 text-xs">{s.department}</td>
                    <td className="py-2 pr-2 text-center font-semibold">{s.cl.balance.toFixed(1)}</td>
                    <td className="py-2 pr-4 text-center text-xs text-gray-400">{s.cl.entitled.toFixed(1)}</td>
                    <td className="py-2 pr-2 text-center font-semibold">{s.sl.balance.toFixed(1)}</td>
                    <td className="py-2 pr-4 text-center text-xs text-gray-400">{s.sl.entitled.toFixed(1)}</td>
                    <td className="py-2 pr-2 text-center font-semibold">{s.pl.balance.toFixed(1)}</td>
                    <td className="py-2 pr-4 text-center text-xs text-gray-400">{s.pl.entitled.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Festival Holidays */}
      {tab === 'festival-holidays' && (
        <div className="card max-w-2xl">
          <h2 className="text-base font-semibold mb-1">Festival Holidays</h2>
          <p className="text-xs text-gray-400 mb-4">
            Company-declared festival holidays for the year. If a staff member is absent on both the working day
            before and the working day after a Sunday or a festival holiday, that off day is automatically
            counted as an extra unpaid (LOP) day in payroll — the "sandwich leave" rule.
          </p>

          {isAdminOrHR && (
            <form onSubmit={handleSaveHoliday} className="flex flex-wrap items-end gap-3 mb-4 pb-4 border-b border-gray-100">
              <div className="flex-1 min-w-[160px]">
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Holiday Name</label>
                <input className="input" value={holidayForm.name}
                  onChange={(e) => setHolidayForm({ ...holidayForm, name: e.target.value })}
                  placeholder="e.g. Deepavali" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Date</label>
                <input className="input" type="date" value={holidayForm.holiday_date}
                  onChange={(e) => setHolidayForm({ ...holidayForm, holiday_date: e.target.value })} />
              </div>
              <button type="submit" className="btn-primary py-2 text-sm" disabled={holidaySaving}>
                {holidaySaving ? 'Saving...' : holidayForm.id ? 'Update' : 'Add Holiday'}
              </button>
              {holidayForm.id && (
                <button type="button" className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50"
                  onClick={() => setHolidayForm({ id: null, name: '', holiday_date: '' })}>
                  Cancel
                </button>
              )}
            </form>
          )}

          {festivalHolidays.length === 0 ? (
            <p className="text-gray-400 text-sm">No festival holidays declared yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  {['Holiday', 'Date', 'Year', ...(isAdminOrHR ? ['Actions'] : [])].map((h) => (
                    <th key={h} className="text-left py-2 pr-4 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {festivalHolidays.map((h) => (
                  <tr key={h.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="py-2 pr-4 font-medium">{h.name}</td>
                    <td className="py-2 pr-4">{h.holiday_date}</td>
                    <td className="py-2 pr-4 text-gray-500">{h.year}</td>
                    {isAdminOrHR && (
                      <td className="py-2 pr-4">
                        <div className="flex gap-2">
                          <button
                            className="text-xs text-primary-600 hover:underline"
                            onClick={() => setHolidayForm({ id: h.id, name: h.name, holiday_date: h.holiday_date })}
                          >Edit</button>
                          <button
                            className="text-xs text-red-500 hover:underline"
                            onClick={() => handleDeleteHoliday(h.id)}
                          >Remove</button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )
}
