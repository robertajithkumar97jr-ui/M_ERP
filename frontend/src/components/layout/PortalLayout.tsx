import { useEffect, useState } from 'react'
import { Outlet, NavLink, useLocation, useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useAuthStore, getRoleBadgeClass } from '../../store/authStore'
import { useRightsStore } from '../../store/rightsStore'
import { useSkillmapModulesStore } from '../../store/skillmapModulesStore'
import { useThemeStore } from '../../store/themeStore'
import { useMessengerPresenceStore } from '../../store/messengerPresenceStore'
import { useTaskBadgeStore } from '../../store/taskBadgeStore'
import { useAttendanceLockStore } from '../../store/attendanceLockStore'
import { useAttendanceTodayStore } from '../../store/attendanceTodayStore'
import { SHIFT_TIMES, shiftEnd } from '../../constants/attendance'
import { attendanceApi, authApi } from '../../api'
import { ensureNotificationPermission } from '../../utils/desktopNotifications'
import CheckedOutPanel from './CheckedOutPanel'
import {
  LayoutDashboard, FileText, Calendar, Users, Clock, LogOut, LogIn,
  Briefcase, BarChart2, DollarSign, Globe, ShieldCheck,
  UserCheck, CreditCard, Crown, LayoutGrid, ClipboardList, ClipboardCheck, TrendingUp,
  Menu, ListTodo, ChevronDown, Bot, Settings, Shield, MessageSquare, BookUser,
  GraduationCap, BookOpen, CalendarCheck, Award, Wallet, UserCog,
  Moon, Sun, ShieldAlert, Target, Lock,
  Building2, Layers, Network, ScrollText, GitBranch, FolderOpen,
  Package, AlertTriangle, ThumbsUp, RefreshCw, Plug, Megaphone, Library,
} from 'lucide-react'

function SideItem({
  to, icon: Icon, label, end = false, onNavigate, badge,
}: {
  to: string; icon: React.ElementType; label: string; end?: boolean; onNavigate?: () => void; badge?: number
}) {
  const checkedOut = useAttendanceLockStore(s => s.checkedOut)
  const role = (useAuthStore(s => s.user?.role) || '').toLowerCase()
  // Only the Attendance link stays usable while Checked-Out — everything
  // else greys out and stops navigating, matching the backend's
  // checkout_lock middleware (which exempts only the Attendance module).
  const locked = checkedOut && role !== 'admin' && to !== '/attendance'

  if (locked) {
    return (
      <div
        className="flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-gray-500 opacity-50 cursor-not-allowed select-none"
        title="Check-In to access"
      >
        <Icon size={16} />
        <span className="flex-1">{label}</span>
        <Lock size={12} />
      </div>
    )
  }

  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
          isActive
            ? 'bg-brand-accent text-white font-semibold'
            : 'text-gray-300 hover:bg-white/10 hover:text-white'
        }`
      }
    >
      <Icon size={16} />
      <span className="flex-1">{label}</span>
      {!!badge && (
        <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center leading-none">
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </NavLink>
  )
}

function Logo() {
  return (
    <div className="relative w-full max-w-[160px] h-12">
      <img
        src="/gudbro-merp-logo-white.png"
        alt="gudBro mERP Logo"
        className="absolute inset-0 w-full h-12 object-contain"
      />
    </div>
  )
}

function SideDivider() {
  return <hr className="w-3/4 mx-auto my-2 border-t border-white/25" />
}

function SideLabel({ label }: { label: string }) {
  return (
    <div className="px-3 pt-4 pb-1 text-xs font-semibold text-gray-500 uppercase tracking-wider">
      {label}
    </div>
  )
}

function SideSection({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <div>
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-3 pt-4 pb-1 text-xs font-semibold text-gray-500 uppercase tracking-wider hover:text-gray-300 transition-colors"
      >
        <span>{label}</span>
        <ChevronDown
          size={12}
          className={`flex-shrink-0 transition-transform duration-200 ${open ? 'rotate-0' : '-rotate-90'}`}
        />
      </button>
      <div className={`overflow-hidden transition-all duration-200 ${open ? 'max-h-[600px]' : 'max-h-0'}`}>
        <div className="space-y-0.5">
          {children}
        </div>
      </div>
    </div>
  )
}

function NestedSideSection({
  label, icon: Icon, children,
}: {
  label: string; icon: React.ElementType; children: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm text-gray-300 hover:bg-white/10 hover:text-white transition-colors"
      >
        <span className="flex items-center gap-3">
          <Icon size={16} />
          <span>{label}</span>
        </span>
        <ChevronDown
          size={12}
          className={`flex-shrink-0 transition-transform duration-200 ${open ? 'rotate-0' : '-rotate-90'}`}
        />
      </button>
      <div className={`overflow-hidden transition-all duration-200 ${open ? 'max-h-[1400px]' : 'max-h-0'}`}>
        <div className="pl-4 space-y-0.5 pt-0.5">
          {children}
        </div>
      </div>
    </div>
  )
}

const fmtHM = (iso?: string): string => {
  if (!iso) return '--:--'
  return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })
}

// Compact sign-in/out widget for the top bar. Check-Out/Check-In (breaks)
// aren't manual here — they're derived from Log Out / Log In instead (see
// PortalLayout's handleLogout and LoginPage's post-login flow).
function AttendanceStrip() {
  const today = useAttendanceTodayStore(s => s.today)
  const [shift, setShift] = useState(SHIFT_TIMES[0])
  const [mode, setMode] = useState<'office' | 'wfh'>('office')
  const [busy, setBusy] = useState(false)
  const isOnBreak = !!today?.breaks?.some(b => !b.checkin_time)
  const policy = today?.shift_policy
  const isFixedShift = policy?.type === 'fixed'

  const doSignIn = async () => {
    setBusy(true)
    try {
      // Fixed-shift (Sales) staff have no choice — the server assigns their
      // HR-configured shift regardless of what's sent here.
      const res = await useAttendanceTodayStore.getState().signIn(isFixedShift ? '' : shift, mode)
      toast.success(res.message)
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Sign-in failed')
    } finally { setBusy(false) }
  }

  const doSignOut = async () => {
    setBusy(true)
    try {
      const res = await useAttendanceTodayStore.getState().signOut()
      toast.success(res.message)
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Sign-out failed')
    } finally { setBusy(false) }
  }

  if (!today?.sign_in) {
    const shiftNotAssigned = isFixedShift && !policy?.assigned
    return (
      <div className="hidden md:flex items-center gap-2 text-xs flex-shrink-0">
        {isFixedShift ? (
          <span className="bg-white/10 text-white rounded-lg px-2 py-1 border border-white/20 text-xs whitespace-nowrap">
            {policy?.assigned ? `Shift ${policy.start}→${policy.end}` : 'Shift not set'}
          </span>
        ) : (
          <>
            <select
              className="bg-white/10 text-white rounded-lg pl-2 pr-1 py-1 border border-white/20 focus:outline-none text-xs"
              value={shift}
              onChange={(e) => setShift(e.target.value)}
              disabled={!!today?.locked}
            >
              {SHIFT_TIMES.map((t) => (
                <option key={t} value={t} className="text-gray-900">{t}</option>
              ))}
            </select>
            <span className="text-gray-400 hidden lg:inline">→ {shiftEnd(shift)}</span>
          </>
        )}
        <select
          className="bg-white/10 text-white rounded-lg px-1.5 py-1 border border-white/20 focus:outline-none text-xs"
          value={mode}
          onChange={(e) => setMode(e.target.value as 'office' | 'wfh')}
          disabled={!!today?.locked}
          title="Work mode"
        >
          <option value="office" className="text-gray-900">Office</option>
          <option value="wfh" className="text-gray-900">WFH</option>
        </select>
        <button
          onClick={doSignIn}
          disabled={busy || !!today?.locked || shiftNotAssigned}
          title={today?.locked ? 'Sign-in locked — contact Admin' : shiftNotAssigned ? 'Your shift has not been set — contact HR' : undefined}
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold bg-green-500 hover:bg-green-600 disabled:opacity-50 disabled:cursor-not-allowed transition text-white"
        >
          <LogIn size={13} /> {today?.locked ? 'Locked' : shiftNotAssigned ? 'Shift not set' : 'Sign In'}
        </button>
      </div>
    )
  }

  return (
    <div className="hidden md:flex items-center gap-3 text-xs flex-shrink-0">
      <span className="text-gray-400">
        In <span className="text-green-400 font-semibold">{fmtHM(today.sign_in)}</span>
        <span className="hidden lg:inline">
          {' · Shift '}
          <span className="text-white font-medium">
            {today.custom_shift_start || '09:30'}–{today.custom_shift_end || shiftEnd(today.custom_shift_start || '09:30')}
          </span>
          {' · '}
          <span className="text-white font-medium">
            {(today.work_mode || 'office') === 'wfh' ? 'WFH' : 'Office'}
          </span>
        </span>
      </span>
      {isOnBreak && <span className="text-yellow-400 font-medium">On Break</span>}
      {today.sign_out ? (
        <span className="text-orange-400 font-semibold">Out {fmtHM(today.sign_out)}</span>
      ) : (
        <button
          onClick={doSignOut}
          disabled={busy || isOnBreak}
          title={isOnBreak ? 'On a break — log in again before signing out' : undefined}
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold bg-orange-500 hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed transition text-white"
        >
          <LogOut size={13} /> Sign Out
        </button>
      )}
    </div>
  )
}

export default function PortalLayout() {
  const { user, token, logout } = useAuthStore()
  const { dark, toggleDark } = useThemeStore()
  const navigate = useNavigate()
  const location = useLocation()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const unreadMessages = useMessengerPresenceStore(s => s.unreadTotal)
  const assignedTaskCount = useTaskBadgeStore(s => s.count)
  const checkedOut = useAttendanceLockStore(s => s.checkedOut)
  // Subscribing to `permissions` (not just `hasAccess`, a stable function
  // reference) is what makes the sidebar re-render once the async
  // fetchPermissions() call resolves after login/page-load.
  useRightsStore(s => s.permissions)
  const hasAccess = useRightsStore(s => s.hasAccess)

  const role = (user?.role || '').toLowerCase()
  const isAdmin = role === 'admin'

  useEffect(() => {
    if (!token) return
    ensureNotificationPermission()
    useMessengerPresenceStore.getState().connect(token)
    return () => { useMessengerPresenceStore.getState().disconnect() }
  }, [token])

  useEffect(() => {
    if (!token) return
    useTaskBadgeStore.getState().refresh()
    const id = setInterval(() => useTaskBadgeStore.getState().refresh(), 60000)
    return () => clearInterval(id)
  }, [token])

  useEffect(() => {
    if (!token) return
    useRightsStore.getState().fetchPermissions()
    useSkillmapModulesStore.getState().fetchModules()
  }, [token])

  // /attendance/today is exempt from the backend's checkout_lock
  // middleware, so this always resolves and tells us up front whether this
  // session should start Checked-Out — covers the case where the user
  // Checked-Out on another device/tab, or refreshed this tab while already
  // Checked-Out. Also feeds the top bar's AttendanceStrip.
  useEffect(() => {
    if (!token) return
    useAttendanceTodayStore.getState().refresh()
  }, [token])

  // Sections already hand-wired below with a curated icon/label/order. A page
  // added to SkillMaP after this deploy shows up as `extraSmModules` instead —
  // no intranet code change needed (see skillmapModulesStore.ts). SkillMaP
  // itself is only configured for the IAT Technologies tenant for now — every
  // other company simply has no sm_* modules granted, so this section never
  // renders for them (see anySmAccess below).
  const KNOWN_SM_KEYS = new Set([
    'dashboard', 'task_manager', 'messenger', 'courses', 'course_master', 'lms', 'students',
    'fees', 'attendance', 'assessments', 'certificates', 'job_openings', 'placement', 'settings', 'manage_resource',
  ])
  const skillmapModules = useSkillmapModulesStore(s => s.modules)
  const extraSmModules = skillmapModules.filter(m => !KNOWN_SM_KEYS.has(m.key))

  const smKeys = [
    'sm_dashboard', 'sm_courses', 'sm_course_master', 'sm_lms', 'sm_students', 'sm_fees', 'sm_attendance',
    'sm_assessments', 'sm_certificates', 'sm_job_openings', 'sm_placement', 'sm_settings', 'sm_manage_resource',
    ...extraSmModules.map(m => `sm_${m.key}`),
  ]
  const anySmAccess = smKeys.some(k => hasAccess(k))

  const handleLogout = async () => {
    // Only one sign-in/sign-out is allowed per day, but Log Out/Log In can
    // happen several times a day — each Log Out while signed in (and not
    // already on a break) opens a break, closed by the next Log In (see
    // LoginPage). Break history stays in the Attendance module.
    const today = useAttendanceTodayStore.getState().today
    const isOnBreak = !!today?.breaks?.some(b => !b.checkin_time)
    if (today?.sign_in && !today?.sign_out && !isOnBreak) {
      try { await attendanceApi.breakOut() } catch {}
    }
    // Frees the single-session lock (see auth.py /login) so this account
    // can log in on another device right away.
    try { await authApi.logout() } catch {}
    useRightsStore.getState().reset()
    logout()
    navigate('/login')
  }

  const closeSidebar = () => setSidebarOpen(false)

  const greeting = () => {
    const h = new Date().getHours()
    if (h < 12) return 'Good morning'
    if (h < 17) return 'Good afternoon'
    return 'Good evening'
  }

  return (
    <div className="flex h-screen w-full overflow-hidden">

      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50"
          style={{ display: 'block' }}
          onClick={closeSidebar}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`z-40 w-56 flex-col overflow-y-auto flex-shrink-0
          ${sidebarOpen
            ? 'fixed inset-y-0 left-0 flex'
            : 'hidden md:flex md:relative'
          }`}
        style={{ background: 'var(--brand-ink)' }}
      >
        {/* Logo */}
        <div className="px-4 py-4 border-b border-white/10">
          <div className="flex flex-col items-center gap-1">
            <Logo />
            <div className="text-gray-400 text-xs tracking-wider">Staff Portal</div>
          </div>
        </div>

        {/* Nav */}
        <nav className="flex-1 px-2 py-3 space-y-0.5">
          <SideLabel label="Main" />
          <SideItem to="/app"           icon={LayoutDashboard} label="Dashboard"      end onNavigate={closeSidebar} />
          {hasAccess('task_manager') && <SideItem to="/app/tasks" icon={ListTodo} label="Task Manager" onNavigate={closeSidebar} badge={assignedTaskCount} />}
          {hasAccess('messenger') && <SideItem to="/app/messenger" icon={MessageSquare} label="Messenger" onNavigate={closeSidebar} badge={unreadMessages} />}
          {hasAccess('policies') && <SideItem to="/app/policies" icon={FileText} label="Policies" onNavigate={closeSidebar} />}
          {hasAccess('news_events') && <SideItem to="/app/news" icon={Globe} label="News & Events" onNavigate={closeSidebar} />}
          {hasAccess('org_chart') && <SideItem to="/app/org-chart" icon={Users} label="Org Chart" onNavigate={closeSidebar} />}

          {hasAccess('iso9001') && (
          <NestedSideSection label="ISO 9001" icon={Award}>
            <SideItem to="/app/iso9001"                         icon={LayoutDashboard} label="Overview"               end onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=ncr"                 icon={ClipboardList}   label="NCR"                     onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=audits"              icon={ClipboardCheck}  label="Internal Audits"         onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=objectives"          icon={Target}          label="Quality Objectives"      onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=risks"               icon={ShieldAlert}     label="Risk Register"           onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=context"             icon={Building2}       label="Context Issues"          onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=interested-parties"  icon={Users}           label="Interested Parties"      onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=scope"               icon={Layers}          label="QMS Scope"               onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=processes"           icon={Network}         label="Process Register"        onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=quality-policy"      icon={ScrollText}      label="Quality Policy"          onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=roles"               icon={UserCog}         label="Roles & Resp."           onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=changes"             icon={GitBranch}       label="Change Log"              onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=competence"          icon={GraduationCap}   label="Competence"              onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=documents"           icon={FolderOpen}      label="Document Control"        onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=customer-reviews"    icon={ClipboardCheck}  label="Customer Reviews"        onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=suppliers"           icon={Package}         label="Supplier Evaluation"     onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=nco"                 icon={AlertTriangle}   label="NCO Register"            onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=csat"                icon={ThumbsUp}        label="Customer Satisfaction"   onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=mgmt-review"         icon={BarChart2}       label="Mgmt. Review"            onNavigate={closeSidebar} />
            <SideItem to="/app/iso9001?tab=improvements"        icon={RefreshCw}       label="Continual Improvement"   onNavigate={closeSidebar} />
          </NestedSideSection>
          )}
          {hasAccess('agent') && (
            <SideItem to="/app/agent" icon={Bot} label="Ask gudBro" onNavigate={closeSidebar} />
          )}

          {(hasAccess('attendance') || hasAccess('leave') || hasAccess('permission')) && (
            <>
            <SideDivider />
            <SideSection label="My HRMS">
              {hasAccess('attendance') && <SideItem to="/app/attendance" icon={Clock}       label="Attendance" onNavigate={closeSidebar} />}
              {hasAccess('leave') && <SideItem to="/app/leave"      icon={Calendar}    label="Leave"      onNavigate={closeSidebar} />}
              {hasAccess('permission') && <SideItem to="/app/permission" icon={ShieldCheck} label="Permission" onNavigate={closeSidebar} />}
            </SideSection>
            </>
          )}

          {(hasAccess('recruitment') || hasAccess('manage_staff') || hasAccess('payroll')) && (
            <>
            <SideDivider />
            <SideSection label="HR Management">
              {hasAccess('recruitment') && <SideItem to="/app/recruitment" icon={UserCheck}  label="Recruitment"  onNavigate={closeSidebar} />}
              {hasAccess('manage_staff') && (
                <SideItem to="/app/users" icon={Briefcase} label="Manage Staff" onNavigate={closeSidebar} />
              )}
              {hasAccess('payroll') && <SideItem to="/app/payroll"     icon={CreditCard} label="Payroll"      onNavigate={closeSidebar} />}
            </SideSection>
            </>
          )}

          {(hasAccess('accounts') || hasAccess('reports')) && (
            <>
            <SideDivider />
            <SideSection label="Business">
              {hasAccess('accounts') && <SideItem to="/app/accounts"      icon={DollarSign} label="Sales & Accounts" onNavigate={closeSidebar} />}
              {hasAccess('reports') && <SideItem to="/app/reports"       icon={BarChart2}  label="Reports"          onNavigate={closeSidebar} />}
            </SideSection>
            </>
          )}

          {hasAccess('contacts') && (
            <>
            <SideDivider />
            <SideSection label="Marketing">
              <SideItem to="/app/contacts" icon={BookUser} label="Contacts" onNavigate={closeSidebar} />
            </SideSection>
            </>
          )}

          {anySmAccess && (
            <>
            <SideDivider />
            <NestedSideSection label="SkillMaP" icon={GraduationCap}>
              {hasAccess('sm_dashboard') && <SideItem to="/app/lms"                         icon={LayoutDashboard} label="Dashboard"       end onNavigate={closeSidebar} />}
              {hasAccess('sm_dashboard') && <SideItem to="/app/lms?section=tasks"           icon={ListTodo}        label="Task Manager"     onNavigate={closeSidebar} />}
              {hasAccess('sm_dashboard') && <SideItem to="/app/lms?section=messenger"       icon={MessageSquare}   label="Messenger"        onNavigate={closeSidebar} />}
              {hasAccess('sm_courses') && <SideItem to="/app/lms?section=courses"           icon={BookOpen}        label="Courses"          onNavigate={closeSidebar} />}
              {hasAccess('sm_course_master') && <SideItem to="/app/lms?section=course-master" icon={Library}       label="Course Master"    onNavigate={closeSidebar} />}
              {hasAccess('sm_lms') && <SideItem to="/app/lms?section=lms"                   icon={GraduationCap}   label="Learning (LMS)"   onNavigate={closeSidebar} />}
              {hasAccess('sm_students') && <SideItem to="/app/lms?section=students"         icon={Users}           label="Student Master"   onNavigate={closeSidebar} />}
              {hasAccess('sm_fees') && <SideItem to="/app/lms?section=fees"                 icon={Wallet}          label="Fees Collection"  onNavigate={closeSidebar} />}
              {hasAccess('sm_attendance') && <SideItem to="/app/lms?section=attendance"     icon={CalendarCheck}   label="Attendance"       onNavigate={closeSidebar} />}
              {hasAccess('sm_assessments') && <SideItem to="/app/lms?section=assessments"   icon={ClipboardList}   label="Assessments"      onNavigate={closeSidebar} />}
              {hasAccess('sm_certificates') && <SideItem to="/app/lms?section=certificates" icon={Award}           label="Certificates"     onNavigate={closeSidebar} />}
              {hasAccess('sm_job_openings') && <SideItem to="/app/lms?section=job-openings" icon={Megaphone}       label="Job Openings"     onNavigate={closeSidebar} />}
              {hasAccess('sm_placement') && <SideItem to="/app/lms?section=placement"       icon={Briefcase}       label="Placement"        onNavigate={closeSidebar} />}
              {hasAccess('sm_settings') && <SideItem to="/app/lms?section=settings"         icon={Settings}        label="Settings"         onNavigate={closeSidebar} />}
              {hasAccess('sm_manage_resource') && <SideItem to="/app/lms?section=manage-resource" icon={UserCog}   label="Manage Resource"  onNavigate={closeSidebar} />}
              {extraSmModules.map(m => (
                hasAccess(`sm_${m.key}`) && (
                  <SideItem key={m.key} to={`/lms?section=${m.route.replace(/^\//, '')}`}
                            icon={Package} label={m.label} onNavigate={closeSidebar} />
                )
              ))}
            </NestedSideSection>
            </>
          )}

          {(hasAccess('topman') || hasAccess('projection') || hasAccess('notes_appointments') || isAdmin) && (
            <>
            <SideDivider />
            <SideSection label="Admin">
              {hasAccess('topman') && (
                <SideItem to="/app/top-man"    icon={Crown}      label="Top-Man"    onNavigate={closeSidebar} />
              )}
              {hasAccess('projection') && (
                <SideItem to="/app/projection" icon={TrendingUp} label="Projection" onNavigate={closeSidebar} />
              )}
              {hasAccess('notes_appointments') && (
                <SideItem to="/app/new-requirements" icon={ClipboardCheck} label="Notes and Appointments" onNavigate={closeSidebar} />
              )}
            </SideSection>
            </>
          )}
        </nav>

        {/* Settings footer */}
        {isAdmin && (
          <div className="px-3 py-3 border-t border-white/10">
            <NestedSideSection label="Settings" icon={Settings}>
              {hasAccess('rights') && <SideItem to="/app/settings/rights" icon={Shield} label="Rights" onNavigate={closeSidebar} />}
              <SideItem to="/app/settings/skillmap-integration" icon={Plug} label="SkillMap Integration" onNavigate={closeSidebar} />
            </NestedSideSection>
          </div>
        )}
      </aside>

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        {/* Top bar */}
        <header
          className="border-b border-white/10 px-4 py-3 flex items-center gap-3 flex-shrink-0"
          style={{ background: 'var(--brand-ink)' }}
        >
          {/* Hamburger — mobile only */}
          <button
            className="md:hidden flex-shrink-0 p-1 rounded text-gray-300 hover:text-white"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open menu"
          >
            <Menu size={22} />
          </button>

          {/* Attendance — Shift, sign-in/out; breaks are captured via Log Out/Log In, not here */}
          <AttendanceStrip />

          <div className="flex-1 min-w-0" />

          {/* This tenant's own company name — orients staff at a company that
              was likely reached via a shared /login URL, not just IAT's own
              staff, since this same portal now serves many companies. */}
          {user?.company_slug && (
            <div className="hidden xl:block text-xs text-gray-400 flex-shrink-0">
              {user.company_slug}
            </div>
          )}

          <div className="hidden lg:block text-xs text-gray-500 flex-shrink-0">
            {new Date().toLocaleDateString('en-IN', {
              day: 'numeric', month: 'short', year: 'numeric',
            })}
          </div>

          {/* Greeting + user info */}
          <div className="hidden sm:flex items-center gap-2 flex-shrink-0 pl-3 ml-1 border-l border-white/10">
            {user?.photo_url ? (
              <img src={user.photo_url} className="w-8 h-8 rounded-full object-cover" alt="" />
            ) : (
              <div
                className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-white"
                style={{ background: 'var(--brand-accent)' }}
              >
                {user?.full_name?.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-white text-xs font-semibold truncate max-w-[180px]">
                {greeting()}, {user?.full_name}
              </div>
              <span className={`text-xs ${getRoleBadgeClass(role)}`}>{role.toUpperCase()}</span>
            </div>
          </div>

          {/* Log out */}
          <button
            onClick={handleLogout}
            title="Log out"
            className="flex-shrink-0 flex items-center gap-1.5 text-gray-300 hover:text-white text-xs transition-colors px-2 py-1.5 rounded-lg hover:bg-white/10"
          >
            <LogOut size={14} />
            <span className="hidden sm:inline">Log out</span>
          </button>

          {/* Dark / Light toggle */}
          <button
            onClick={toggleDark}
            title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="flex-shrink-0 p-1.5 rounded-lg text-gray-300 hover:text-white hover:bg-white/10 transition-colors"
          >
            {dark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </header>

        {/* Page content */}
        <main className="flex-1 overflow-y-auto p-4 md:p-6">
          {checkedOut && !isAdmin && location.pathname !== '/attendance' ? <CheckedOutPanel /> : <Outlet />}
        </main>
      </div>
    </div>
  )
}
