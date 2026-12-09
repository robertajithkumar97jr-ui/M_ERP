import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuthStore, canPostHRNews, canManageHRMS } from '../../store/authStore'
import { intranetApi, attendanceApi, leaveApi, permissionApi, topmanApi, festivalHolidayApi } from '../../api'
import { Plus, Edit2, CheckCircle, XCircle, CalendarClock, BellRing } from 'lucide-react'
import toast from 'react-hot-toast'
import { DraggableModal } from '../../components/ui/DraggableModal'

const RENEWAL_NOTICE_DAYS = 10

const NOTIF_TYPES = [
  { value: 'notification', label: 'Notification' },
  { value: 'news',         label: 'News' },
  { value: 'policy_update', label: 'Policy Update' },
]

const defaultNotifForm = { notif_type: 'notification', title: '', body: '' }

export default function Dashboard() {
  const { user } = useAuthStore()
  const navigate = useNavigate()
  const canManageNotif = canPostHRNews(user?.role)
  const isManager = canManageHRMS(user?.role)
  const canViewRenewals = user?.role === 'admin' || user?.role === 'director'

  const [notifications, setNotifications] = useState<any[]>([])
  const [events, setEvents] = useState<any[]>([])
  const [todayAtt, setTodayAtt] = useState<any>(null)
  const [leaveBalance, setLeaveBalance] = useState<any>(null)
  const [upcomingHoliday, setUpcomingHoliday] = useState<any>(null)
  const [pendingLeaves, setPendingLeaves] = useState<any[]>([])
  const [pendingPerms, setPendingPerms] = useState<any[]>([])
  const [myMeetings, setMyMeetings] = useState<any[]>([])
  const [renewalReminders, setRenewalReminders] = useState<any[]>([])

  // Expanded notifications
  const [expandedNotifs, setExpandedNotifs] = useState<Set<number>>(new Set())
  const toggleNotif = (id: number) =>
    setExpandedNotifs(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s })

  // Notification form state
  const [showNotifForm, setShowNotifForm] = useState(false)
  const [notifForm, setNotifForm] = useState(defaultNotifForm)
  const [editNotifId, setEditNotifId] = useState<number | null>(null)
  const [notifSaving, setNotifSaving] = useState(false)

  const loadNotifications = async () => {
    const n = await intranetApi.notifications()
    setNotifications(n.data.slice(0, 6))
  }

  useEffect(() => {
    Promise.all([
      intranetApi.notifications(),
      intranetApi.newsEvents(),
      attendanceApi.today(),
      leaveApi.balance(),
      festivalHolidayApi.upcoming(),
    ]).then(([n, e, a, l, h]) => {
      setNotifications(n.data.slice(0, 6))
      setEvents(e.data.slice(0, 5))
      setTodayAtt(a.data)
      setLeaveBalance(l.data)
      setUpcomingHoliday(h.data)
    }).catch(() => {})

    topmanApi.myMeetings().then(r => {
      const now = new Date()
      const sorted = [...r.data].sort((a: any, b: any) => {
        const ta = a.latest_date_time ? new Date(a.latest_date_time).getTime() : 0
        const tb = b.latest_date_time ? new Date(b.latest_date_time).getTime() : 0
        const aUp = ta >= now.getTime()
        const bUp = tb >= now.getTime()
        if (aUp && !bUp) return -1
        if (!aUp && bUp) return 1
        if (aUp && bUp) return ta - tb
        return tb - ta
      })
      setMyMeetings(sorted)
    }).catch(() => {})

    if (canViewRenewals) {
      topmanApi.renewals().then(r => {
        const due = r.data
          .filter((x: any) => !x.is_renewed && x.days_left !== null && x.days_left <= RENEWAL_NOTICE_DAYS)
          .sort((a: any, b: any) => a.days_left - b.days_left)
        setRenewalReminders(due)
      }).catch(() => {})
    }

    if (isManager) {
      Promise.all([leaveApi.pending(), permissionApi.pending()])
        .then(([lv, pm]) => { setPendingLeaves(lv.data); setPendingPerms(pm.data) })
        .catch(() => {})
    }
  }, [])

  const greeting = () => {
    const h = new Date().getHours()
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
  }

  const attStatus = todayAtt?.sign_in
    ? todayAtt?.sign_out ? '✓ Signed In & Out' : '✓ Signed In'
    : 'Not yet signed in'

  const openAdd = () => {
    setNotifForm(defaultNotifForm)
    setEditNotifId(null)
    setShowNotifForm(true)
  }

  const openEdit = (n: any) => {
    setNotifForm({ notif_type: n.notif_type, title: n.title, body: n.body })
    setEditNotifId(n.id)
    setShowNotifForm(true)
  }

  const handleNotifSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!notifForm.title || !notifForm.body) { toast.error('Title and body are required'); return }
    setNotifSaving(true)
    try {
      if (editNotifId) {
        await intranetApi.updateNotification(editNotifId, notifForm)
        toast.success('Notification updated')
      } else {
        await intranetApi.postNotification(notifForm)
        toast.success('Notification posted')
      }
      setShowNotifForm(false)
      await loadNotifications()
    } catch { toast.error('Failed to save') }
    finally { setNotifSaving(false) }
  }

  const notifBorderColor = (type: string) =>
    type === 'notification' ? '#E8620A' : type === 'news' ? '#1A3A5C' : '#22863A'

  const isNew = (dateStr: string) => {
    if (!dateStr) return false
    return Date.now() - new Date(dateStr).getTime() < 7 * 24 * 60 * 60 * 1000
  }

  const fmtDateTime = (d?: string) => {
    if (!d) return '—'
    const dt = new Date(d)
    const datePart = dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    const dayPart = dt.toLocaleDateString('en-IN', { weekday: 'short' })
    const timePart = dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    return `${datePart} (${dayPart}) ${timePart}`
  }

  const meetingDayLabel = (dateStr?: string): 'TODAY' | 'TOMORROW' | null => {
    if (!dateStr) return null
    const dt = new Date(dateStr)
    const now = new Date()
    const meetingDay = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate())
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000)
    if (meetingDay.getTime() === today.getTime()) return 'TODAY'
    if (meetingDay.getTime() === tomorrow.getTime()) return 'TOMORROW'
    return null
  }

  return (
    <div className="w-full">
      {/* Renewals & Reminders — most urgent first */}
      {renewalReminders.length > 0 && (
        <div
          onClick={() => navigate('/top-man', { state: { tab: 'renewals' } })}
          className={`rounded-xl px-4 py-3 mb-3 border cursor-pointer transition-colors ${
            renewalReminders.some((r: any) => r.days_left <= 2)
              ? 'renewal-flash-urgent border-red-300'
              : 'renewal-flash border-amber-300'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-semibold text-gray-800 flex items-center gap-2">
              <BellRing size={15} className="text-red-600" />
              Renewals &amp; Reminders
              <span className="bg-red-600 text-white rounded-full px-2 py-0.5 text-xs font-bold">{renewalReminders.length}</span>
            </h2>
            <span className="text-xs text-blue-600 font-medium hover:underline">View all →</span>
          </div>
          <div className="space-y-1.5">
            {renewalReminders.slice(0, 5).map((r: any) => (
              <div key={r.id} className="flex items-center justify-between gap-3 bg-white/70 rounded-lg px-3 py-1.5">
                <span className="text-sm text-gray-800 truncate">{r.description}</span>
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${
                  r.days_left < 0 || r.days_left <= 2 ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
                }`}>
                  {r.status}
                </span>
              </div>
            ))}
            {renewalReminders.length > 5 && (
              <p className="text-xs text-gray-500 pt-0.5">+ {renewalReminders.length - 5} more…</p>
            )}
          </div>
        </div>
      )}

      {/* Welcome banner */}
      <div className="rounded-xl px-5 py-3 mb-3 bg-white border border-gray-200 shadow-sm flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-gray-900">
            {greeting()}, {user?.full_name?.split(' ')[0]}!
          </h1>
          <p className="text-gray-500 text-xs mt-0.5">
            {user?.designation || user?.role} — {user?.department} Department
          </p>
        </div>
        <p className="text-gray-400 text-xs text-right">
          {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </p>
      </div>

      {/* Quick stats */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
        <div className="bg-white border border-gray-200 rounded-lg px-3 py-2 flex items-center justify-between shadow-sm">
          <div className="text-xs text-gray-500">Today Attendance</div>
          <div className={`text-xs font-semibold ${todayAtt?.sign_in ? 'text-green-600' : 'text-red-500'}`}>
            {attStatus}
          </div>
        </div>
        <div className="bg-white border border-gray-200 rounded-lg px-3 py-2 flex items-center justify-between shadow-sm">
          <div className="text-xs text-gray-500">CL Balance</div>
          <div className="text-sm font-bold text-gray-900">{leaveBalance?.cl?.balance ?? 0} <span className="text-xs font-normal text-gray-400">days</span></div>
        </div>
        <div className="bg-white border border-gray-200 rounded-lg px-3 py-2 flex items-center justify-between shadow-sm">
          <div className="text-xs text-gray-500">SL Balance</div>
          <div className="text-sm font-bold text-gray-900">{leaveBalance?.sl?.balance ?? 0} <span className="text-xs font-normal text-gray-400">days</span></div>
        </div>
        <div className="bg-white border border-gray-200 rounded-lg px-3 py-2 flex items-center justify-between shadow-sm">
          <div className="text-xs text-gray-500">PL Balance</div>
          <div className="text-sm font-bold text-gray-900">{leaveBalance?.pl?.balance ?? 0} <span className="text-xs font-normal text-gray-400">days</span></div>
        </div>
        <div className="bg-white border border-gray-200 rounded-lg px-3 py-2 flex items-center justify-between shadow-sm col-span-2 lg:col-span-1">
          <div className="text-xs text-gray-500">Festival Holiday (this month)</div>
          {upcomingHoliday ? (
            <div className="text-xs font-semibold text-gray-900 text-right">
              {upcomingHoliday.name}
              <div className="text-[10px] font-normal text-gray-400">
                {new Date(upcomingHoliday.holiday_date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
              </div>
            </div>
          ) : (
            <div className="text-xs text-gray-400">None</div>
          )}
        </div>
      </div>

      {/* Manager: Pending Approvals */}
      {isManager && (pendingLeaves.length > 0 || pendingPerms.length > 0) && (
        <div className="bg-orange-50 border border-orange-200 rounded-xl p-4 mb-4">
          <h2 className="text-sm font-semibold text-orange-800 mb-3 flex items-center gap-2">
            <span className="w-2 h-2 bg-orange-500 rounded-full animate-pulse" />
            Pending Approvals — {user?.department} Department
          </h2>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Leave approvals */}
            <div>
              <div className="text-xs font-semibold text-orange-700 uppercase tracking-wide mb-2">
                Leave Requests {pendingLeaves.length > 0 && <span className="ml-1 bg-orange-500 text-white rounded-full px-1.5 py-0.5">{pendingLeaves.length}</span>}
              </div>
              {pendingLeaves.length === 0 ? (
                <p className="text-xs text-gray-400">No pending leave requests.</p>
              ) : (
                <div className="space-y-2">
                  {pendingLeaves.slice(0, 5).map((r: any) => (
                    <div key={r.id} className="bg-white rounded-lg p-2.5 border border-orange-100 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-gray-800 truncate">{r.full_name}</div>
                        <div className="text-xs text-gray-500">{r.leave_type} · {r.from_date} → {r.to_date} ({r.days}d)</div>
                        {r.reason && <div className="text-xs text-gray-400 truncate">{r.reason}</div>}
                      </div>
                      <div className="flex gap-1 flex-shrink-0">
                        <button onClick={async () => {
                          await leaveApi.action(r.id, 'approve')
                          toast.success('Leave approved')
                          const res = await leaveApi.pending(); setPendingLeaves(res.data)
                        }} className="p-1 text-green-600 hover:bg-green-50 rounded" title="Approve">
                          <CheckCircle size={16} />
                        </button>
                        <button onClick={async () => {
                          await leaveApi.action(r.id, 'reject')
                          toast.success('Leave rejected')
                          const res = await leaveApi.pending(); setPendingLeaves(res.data)
                        }} className="p-1 text-red-500 hover:bg-red-50 rounded" title="Reject">
                          <XCircle size={16} />
                        </button>
                      </div>
                    </div>
                  ))}
                  {pendingLeaves.length > 5 && <p className="text-xs text-orange-600 font-medium">+{pendingLeaves.length - 5} more — go to Leave page</p>}
                </div>
              )}
            </div>

            {/* Permission approvals */}
            <div>
              <div className="text-xs font-semibold text-orange-700 uppercase tracking-wide mb-2">
                Permission Requests {pendingPerms.length > 0 && <span className="ml-1 bg-orange-500 text-white rounded-full px-1.5 py-0.5">{pendingPerms.length}</span>}
              </div>
              {pendingPerms.length === 0 ? (
                <p className="text-xs text-gray-400">No pending permission requests.</p>
              ) : (
                <div className="space-y-2">
                  {pendingPerms.slice(0, 5).map((r: any) => (
                    <div key={r.id} className="bg-white rounded-lg p-2.5 border border-orange-100 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-gray-800 truncate">{r.full_name}</div>
                        <div className="text-xs text-gray-500">{r.date} · {r.start_time}–{r.end_time} ({r.duration_mins}m)</div>
                        {r.reason && <div className="text-xs text-gray-400 truncate">{r.reason}</div>}
                      </div>
                      <div className="flex gap-1 flex-shrink-0">
                        <button onClick={async () => {
                          await permissionApi.action(r.id, 'approve')
                          toast.success('Permission approved')
                          const res = await permissionApi.pending(); setPendingPerms(res.data)
                        }} className="p-1 text-green-600 hover:bg-green-50 rounded" title="Approve">
                          <CheckCircle size={16} />
                        </button>
                        <button onClick={async () => {
                          await permissionApi.action(r.id, 'reject')
                          toast.success('Permission rejected')
                          const res = await permissionApi.pending(); setPendingPerms(res.data)
                        }} className="p-1 text-red-500 hover:bg-red-50 rounded" title="Reject">
                          <XCircle size={16} />
                        </button>
                      </div>
                    </div>
                  ))}
                  {pendingPerms.length > 5 && <p className="text-xs text-orange-600 font-medium">+{pendingPerms.length - 5} more — go to Permission page</p>}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {myMeetings.length > 0 ? (
        /* ── 3-col layout for meeting participants (1 : 2) ── */
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

          {/* Left 1/3 — My Meetings */}
          <div className="lg:col-span-1">
            <div className="card h-full">
              <h2 className="text-base font-semibold mb-3 flex items-center gap-2">
                <CalendarClock size={16} className="text-blue-600" />
                My Meetings
                <span className="ml-1 text-xs bg-blue-100 text-blue-700 rounded-full px-2 py-0.5 font-medium">{myMeetings.length}</span>
              </h2>
              <div className="space-y-2">
                {myMeetings.map((m: any) => {
                  const dayLabel = meetingDayLabel(m.latest_date_time)
                  const isUrgent = dayLabel !== null
                  return (
                    <div
                      key={m.id}
                      className={`border-l-4 pl-3 py-1.5${isUrgent ? ' meeting-flash' : ''}`}
                      style={{ borderColor: isUrgent ? '#E8620A' : '#1A3A5C' }}
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-gray-800">{m.meeting_with}</span>
                        {dayLabel === 'TODAY' && (
                          <span className="text-[9px] font-bold bg-red-600 text-yellow-300 px-1.5 py-0.5 rounded-full animate-pulse tracking-wide">TODAY</span>
                        )}
                        {dayLabel === 'TOMORROW' && (
                          <span className="text-[9px] font-bold bg-orange-500 text-white px-1.5 py-0.5 rounded-full animate-pulse tracking-wide">TOMORROW</span>
                        )}
                        <span className={`text-xs px-1.5 py-0.5 rounded-full font-medium ${m.status === 'active' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                          {m.status}
                        </span>
                      </div>
                      <div className="text-xs text-gray-500 mt-0.5">{fmtDateTime(m.latest_date_time)}</div>
                      {m.latest_details && (
                        <div className="text-xs text-gray-400 mt-0.5 truncate">{m.latest_details}</div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Right 2/3 — HR Notifications + News & Events stacked */}
          <div className="lg:col-span-2 space-y-6">

            {/* HR Notifications */}
            <div className="card">
              <div className="flex justify-between items-center mb-3">
                <h2 className="text-base font-semibold">HR Notifications</h2>
                {canManageNotif && (
                  <button
                    onClick={openAdd}
                    className="flex items-center gap-1 px-2.5 py-1 text-xs bg-orange-500 text-white rounded-lg hover:bg-orange-600 font-medium"
                  >
                    <Plus size={12} /> New
                  </button>
                )}
              </div>
              {notifications.length === 0 ? (
                <p className="text-gray-400 text-sm">No notifications.</p>
              ) : (
                <div className="space-y-2">
                  {notifications.map((n: any) => {
                    const paras = (n.body || '').split(/\n\n+/)
                    const firstPara = paras[0] || ''
                    const hasMore = paras.length > 1 || (n.body || '').includes('\n')
                    const isExpanded = expandedNotifs.has(n.id)
                    const fresh = isNew(n.created_at)
                    return (
                      <div key={n.id}
                        className={`border-l-4 pl-3 py-1.5 flex justify-between items-start gap-2${fresh ? ' new-flash' : ''}`}
                        style={{ borderColor: notifBorderColor(n.notif_type) }}>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium flex items-center gap-2">
                            {n.title}
                            {fresh && (
                              <span className="text-[9px] font-bold bg-red-600 text-yellow-300 px-1.5 py-0.5 rounded-full animate-pulse tracking-wide">NEW</span>
                            )}
                          </div>
                          <div className="text-xs text-gray-500 mt-0.5 whitespace-pre-wrap">
                            {isExpanded ? n.body : firstPara}
                          </div>
                          {hasMore && (
                            <button
                              onClick={() => toggleNotif(n.id)}
                              className="text-xs text-orange-600 hover:text-orange-700 font-medium mt-1"
                            >
                              {isExpanded ? 'Read Less' : 'Read More'}
                            </button>
                          )}
                        </div>
                        {canManageNotif && (
                          <button
                            onClick={() => openEdit(n)}
                            className="flex-shrink-0 p-1 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded"
                            title="Edit"
                          >
                            <Edit2 size={12} />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* News & Events */}
            <div className="card">
              <h2 className="text-base font-semibold mb-3">News & Events</h2>
              {events.length === 0 ? (
                <p className="text-gray-400 text-sm">No news or events.</p>
              ) : (
                <div className="space-y-3">
                  {events.map((e: any) => {
                    const badgeStyle =
                      e.event_type === 'event'    ? 'bg-blue-100 text-blue-700' :
                      e.event_type === 'birthday' ? 'bg-pink-100 text-pink-700' :
                                                    'bg-orange-100 text-orange-700'
                    const badgeLabel =
                      e.event_type === 'event'    ? 'Event' :
                      e.event_type === 'birthday' ? 'Birthday' : 'News'
                    const freshEvent = isNew(e.created_at)
                    return (
                      <div key={e.id} className={`flex gap-3 p-1 -mx-1${freshEvent ? ' new-flash' : ''}`}>
                        {e.photo_urls?.[0] ? (
                          <img src={e.photo_urls[0]} className="w-14 h-14 rounded-lg object-cover flex-shrink-0" alt="" />
                        ) : (
                          <div className="w-14 h-14 rounded-lg bg-gray-100 flex items-center justify-center text-gray-400 text-xs flex-shrink-0">No photo</div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 mb-0.5">
                            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${badgeStyle}`}>{badgeLabel}</span>
                            {freshEvent && (
                              <span className="text-[9px] font-bold bg-red-600 text-yellow-300 px-1.5 py-0.5 rounded-full animate-pulse tracking-wide">NEW</span>
                            )}
                            {e.event_date && <span className="text-xs text-gray-400">{e.event_date}</span>}
                          </div>
                          <div className="text-sm font-medium truncate">{e.title}</div>
                          {e.description && <div className="text-xs text-gray-500 mt-0.5 line-clamp-2">{e.description}</div>}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

          </div>

        </div>
      ) : (
        /* ── Original 2-col layout for non-participants ── */
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">

          {/* HR Notifications */}
          <div className="card">
            <div className="flex justify-between items-center mb-3">
              <h2 className="text-base font-semibold">HR Notifications</h2>
              {canManageNotif && (
                <button
                  onClick={openAdd}
                  className="flex items-center gap-1 px-2.5 py-1 text-xs bg-orange-500 text-white rounded-lg hover:bg-orange-600 font-medium"
                >
                  <Plus size={12} /> New
                </button>
              )}
            </div>
            {notifications.length === 0 ? (
              <p className="text-gray-400 text-sm">No notifications.</p>
            ) : (
              <div className="space-y-2">
                {notifications.map((n: any) => {
                  const paras = (n.body || '').split(/\n\n+/)
                  const firstPara = paras[0] || ''
                  const hasMore = paras.length > 1 || (n.body || '').includes('\n')
                  const isExpanded = expandedNotifs.has(n.id)
                  const fresh = isNew(n.created_at)
                  return (
                    <div key={n.id}
                      className={`border-l-4 pl-3 py-1.5 flex justify-between items-start gap-2${fresh ? ' new-flash' : ''}`}
                      style={{ borderColor: notifBorderColor(n.notif_type) }}>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium flex items-center gap-2">
                          {n.title}
                          {fresh && (
                            <span className="text-[9px] font-bold bg-red-600 text-yellow-300 px-1.5 py-0.5 rounded-full animate-pulse tracking-wide">NEW</span>
                          )}
                        </div>
                        <div className="text-xs text-gray-500 mt-0.5 whitespace-pre-wrap">
                          {isExpanded ? n.body : firstPara}
                        </div>
                        {hasMore && (
                          <button
                            onClick={() => toggleNotif(n.id)}
                            className="text-xs text-orange-600 hover:text-orange-700 font-medium mt-1"
                          >
                            {isExpanded ? 'Read Less' : 'Read More'}
                          </button>
                        )}
                      </div>
                      {canManageNotif && (
                        <button
                          onClick={() => openEdit(n)}
                          className="flex-shrink-0 p-1 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded"
                          title="Edit"
                        >
                          <Edit2 size={12} />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* News & Events */}
          <div className="card">
            <h2 className="text-base font-semibold mb-3">News & Events</h2>
            {events.length === 0 ? (
              <p className="text-gray-400 text-sm">No news or events.</p>
            ) : (
              <div className="space-y-3">
                {events.map((e: any) => {
                  const badgeStyle =
                    e.event_type === 'event'    ? 'bg-blue-100 text-blue-700' :
                    e.event_type === 'birthday' ? 'bg-pink-100 text-pink-700' :
                                                  'bg-orange-100 text-orange-700'
                  const badgeLabel =
                    e.event_type === 'event'    ? 'Event' :
                    e.event_type === 'birthday' ? 'Birthday' : 'News'
                  const freshEvent = isNew(e.created_at)
                  return (
                    <div key={e.id} className={`flex gap-3 p-1 -mx-1${freshEvent ? ' new-flash' : ''}`}>
                      {e.photo_urls?.[0] ? (
                        <img src={e.photo_urls[0]} className="w-14 h-14 rounded-lg object-cover flex-shrink-0" alt="" />
                      ) : (
                        <div className="w-14 h-14 rounded-lg bg-gray-100 flex items-center justify-center text-gray-400 text-xs flex-shrink-0">No photo</div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 mb-0.5">
                          <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${badgeStyle}`}>{badgeLabel}</span>
                          {freshEvent && (
                            <span className="text-[9px] font-bold bg-red-600 text-yellow-300 px-1.5 py-0.5 rounded-full animate-pulse tracking-wide">NEW</span>
                          )}
                          {e.event_date && <span className="text-xs text-gray-400">{e.event_date}</span>}
                        </div>
                        <div className="text-sm font-medium truncate">{e.title}</div>
                        {e.description && <div className="text-xs text-gray-500 mt-0.5 line-clamp-2">{e.description}</div>}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

        </div>
      )}

      {/* ── Notification create/edit modal ── */}
      {showNotifForm && (
        <DraggableModal
          title={editNotifId ? 'Edit Notification' : 'New HR Notification'}
          onClose={() => setShowNotifForm(false)}
          maxWidth="max-w-md"
        >
          <form onSubmit={handleNotifSubmit} className="space-y-3">
            <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
              <button type="button" onClick={() => setShowNotifForm(false)}
                className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
              <button type="submit" className="btn-primary" disabled={notifSaving}>
                {notifSaving ? 'Saving...' : editNotifId ? 'Update' : 'Post'}
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Type</label>
              <select
                className="input"
                value={notifForm.notif_type}
                onChange={e => setNotifForm({ ...notifForm, notif_type: e.target.value })}
              >
                {NOTIF_TYPES.map(t => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Title *</label>
              <input
                className="input"
                value={notifForm.title}
                onChange={e => setNotifForm({ ...notifForm, title: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Body *</label>
              <textarea
                className="input"
                rows={6}
                value={notifForm.body}
                onChange={e => setNotifForm({ ...notifForm, body: e.target.value })}
                required
              />
            </div>
          </form>
        </DraggableModal>
      )}
    </div>
  )
}
