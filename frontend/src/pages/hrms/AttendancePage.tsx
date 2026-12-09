import { useState, useEffect, useRef } from 'react'
import { format } from 'date-fns'
import toast from 'react-hot-toast'
import * as XLSX from 'xlsx'
import { attendanceApi, usersApi, festivalHolidayApi } from '../../api'
import { useAuthStore, canManageHRMS } from '../../store/authStore'
import { useAttendanceTodayStore } from '../../store/attendanceTodayStore'
import { SHIFT_TIMES, shiftEnd, SALES_SHIFTS, isSalesDepartment } from '../../constants/attendance'
import { isSecondSaturdayHoliday } from '../../utils/holidays'
import { Edit2, Upload, PlusCircle } from 'lucide-react'
import { DraggableModal } from '../../components/ui/DraggableModal'
import DualScrollX from '../../components/DualScrollX'

interface AttendanceRecord {
  id?: number
  date: string
  sign_in?: string
  sign_out?: string
  hours_worked?: number
  status: string
  custom_shift_start?: string
  late_minutes?: number
  breaks?: BreakRecord[]
  locked?: boolean
  locked_date?: string
  work_mode?: string
}

interface BioMetricRecord {
  date: string
  sign_in?: string
  sign_out?: string
  swipe_count?: number
}

interface BioMetricAdminRecord {
  id: number
  emp_id_raw: string
  emp_id: string
  full_name: string | null
  user_id: number | null
  date: string
  sign_in?: string
  sign_out?: string
  swipe_count?: number
}

interface MonthlyReportDay {
  date: string
  status: string | null
  sign_in?: string
  sign_out?: string
  hours_worked?: number
}

interface MonthlyReportStaff {
  user_id: number
  emp_id: string
  full_name: string
  department: string
  days: MonthlyReportDay[]
  summary: Record<string, number>
}

interface MonthlyReportResponse {
  year: number
  month: number
  days_in_month: number
  staff: MonthlyReportStaff[]
}

interface StaffUser {
  id: number
  emp_id: string
  full_name: string
  department: string
}

interface BreakRecord {
  id: number
  checkout_time: string
  checkin_time?: string
}

interface StaffAttendance {
  attendance_id?: number
  user_id: number
  emp_id: string
  full_name: string
  department: string
  status: string
  sign_in?: string
  sign_out?: string
  hours_worked?: number
  custom_shift_start?: string
  custom_shift_end?: string
  record_date?: string
  work_mode?: string | null
}

interface OpenRecord {
  attendance_id: number
  user_id: number
  emp_id: string
  full_name: string
  department: string
  date: string
  sign_in?: string
  status: string
  custom_shift_start?: string
}

const STATUS_COLORS: Record<string, string> = {
  present:    'bg-green-100 text-green-800',
  half_day:   'bg-yellow-100 text-yellow-800',
  absent:     'bg-red-100 text-red-800',
  leave:      'bg-blue-100 text-blue-800',
  permission: 'bg-purple-100 text-purple-800',
}

const REPORT_STATUS_LETTER: Record<string, string> = {
  present: 'P', half_day: 'H', absent: 'A', leave: 'L', permission: 'Pm', holiday: '—',
}
const REPORT_STATUS_COLOR: Record<string, string> = {
  present: 'text-green-700 bg-green-50', half_day: 'text-yellow-700 bg-yellow-50',
  absent: 'text-red-700 bg-red-50', leave: 'text-blue-700 bg-blue-50',
  permission: 'text-purple-700 bg-purple-50', holiday: 'text-gray-300',
}

const MONTHS = [
  'January','February','March','April','May','June',
  'July','August','September','October','November','December',
]

const YEARS = Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - i)

const toISTHHMM = (iso?: string): string => {
  if (!iso) return ''
  const utc = new Date(iso)
  const ist = new Date(utc.getTime() + 5.5 * 60 * 60 * 1000)
  return `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')}`
}

export default function AttendancePage() {
  const { user } = useAuthStore()
  const isManager = canManageHRMS(user?.role)
  const isAdmin = user?.role === 'admin' || user?.role === 'hr'
  const now = new Date()

  const today = useAttendanceTodayStore(s => s.today)

  const [calYear, setCalYear] = useState(now.getFullYear())
  const [calMonth, setCalMonth] = useState(now.getMonth() + 1)
  const [calendar, setCalendar] = useState<AttendanceRecord[]>([])
  const [festivalNames, setFestivalNames] = useState<Record<string, string>>({})

  // Bio-metric calendar data (for monthly detail toggle)
  const [attSource, setAttSource] = useState<'intranet' | 'biometric'>('intranet')
  const [bioCalMap, setBioCalMap] = useState<Record<string, BioMetricRecord>>({})
  const [bioCalLoading, setBioCalLoading] = useState(false)

  const [filterDay, setFilterDay] = useState<string>('')
  const [filterStatus, setFilterStatus] = useState('all')
  const [staffList, setStaffList] = useState<StaffAttendance[] | null>(null)
  const [dayCounts, setDayCounts] = useState<Record<string, number> | null>(null)
  const [dayModeCounts, setDayModeCounts] = useState<{ office: number; wfh: number } | null>(null)
  const [listLoading, setListLoading] = useState(false)

  const [lateInfo, setLateInfo] = useState<{ total_late_minutes: number; lop_applicable: boolean } | null>(null)
  const [openRecords, setOpenRecords] = useState<OpenRecord[]>([])

  // Admin edit modal
  const [editTarget, setEditTarget] = useState<StaffAttendance | null>(null)
  const [editSignIn, setEditSignIn] = useState('')
  const [editSignOut, setEditSignOut] = useState('')
  const [editStatus, setEditStatus] = useState('')
  const [editShift, setEditShift] = useState('')
  const [editShiftEnd, setEditShiftEnd] = useState('')
  const [clearSignOut, setClearSignOut] = useState(false)
  const [editSaving, setEditSaving] = useState(false)

  // Break edit state
  const [editBreaks, setEditBreaks] = useState<BreakRecord[]>([])
  const [editBreakId, setEditBreakId] = useState<number | null>(null)
  const [editBreakOut, setEditBreakOut] = useState('')
  const [editBreakIn, setEditBreakIn] = useState('')
  const [clearBreakIn, setClearBreakIn] = useState(false)
  const [breakSaving, setBreakSaving] = useState(false)

  // Bio-metrics import (Admin/HR)
  const bioFileRef = useRef<HTMLInputElement>(null)
  const [bioImporting, setBioImporting] = useState(false)
  const [bioImportResult, setBioImportResult] = useState<string | null>(null)

  // Bio-metrics admin records management
  const [bioAdminDay, setBioAdminDay] = useState<string>('')
  const [bioAdminRecords, setBioAdminRecords] = useState<BioMetricAdminRecord[] | null>(null)
  const [bioAdminLoading, setBioAdminLoading] = useState(false)

  // Bio-metric edit modal
  const [bioEditTarget, setBioEditTarget] = useState<BioMetricAdminRecord | null>(null)
  const [bioEditSignIn, setBioEditSignIn] = useState('')
  const [bioEditSignOut, setBioEditSignOut] = useState('')
  const [bioEditClearOut, setBioEditClearOut] = useState(false)
  const [bioEditSaving, setBioEditSaving] = useState(false)

  // Staff monthly attendance view
  const [staffViewUserId, setStaffViewUserId] = useState<string>('')
  const [staffViewYear, setStaffViewYear] = useState(now.getFullYear())
  const [staffViewMonth, setStaffViewMonth] = useState(now.getMonth() + 1)
  const [staffViewData, setStaffViewData] = useState<AttendanceRecord[] | null>(null)
  const [staffViewLoading, setStaffViewLoading] = useState(false)

  // Full monthly report — every staff x every day
  const [reportYear, setReportYear] = useState(now.getFullYear())
  const [reportMonth, setReportMonth] = useState(now.getMonth() + 1)
  const [reportData, setReportData] = useState<MonthlyReportResponse | null>(null)
  const [reportLoading, setReportLoading] = useState(false)
  const [reportView, setReportView] = useState<'status' | 'timings'>('status')

  // Bio-metric manual create modal
  const [bioCreateOpen, setBioCreateOpen] = useState(false)
  const [bioCreateUserId, setBioCreateUserId] = useState<string>('')
  const [bioCreateDate, setBioCreateDate] = useState('')
  const [bioCreateSignIn, setBioCreateSignIn] = useState('')
  const [bioCreateSignOut, setBioCreateSignOut] = useState('')
  const [bioCreateSaving, setBioCreateSaving] = useState(false)
  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([])

  const loadToday = () => useAttendanceTodayStore.getState().refresh()

  const loadCalendar = async (year: number, month: number) => {
    try {
      const res = await attendanceApi.myCalendar(year, month)
      setCalendar(res.data)
    } catch {}
  }

  const loadFestivalHolidays = async (year: number) => {
    try {
      const res = await festivalHolidayApi.list(year)
      setFestivalNames(prev => {
        const next = { ...prev }
        ;(res.data as { holiday_date: string; name: string }[]).forEach(h => { next[h.holiday_date] = h.name })
        return next
      })
    } catch {}
  }

  const loadBioCalendar = async (year: number, month: number) => {
    setBioCalLoading(true)
    try {
      const res = await attendanceApi.myBiometricCalendar(year, month)
      const map: Record<string, BioMetricRecord> = {}
      ;(res.data as BioMetricRecord[]).forEach(r => { map[r.date] = r })
      setBioCalMap(map)
    } catch {
      setBioCalMap({})
    } finally {
      setBioCalLoading(false)
    }
  }

  useEffect(() => {
    loadToday()
    if (isAdmin || isManager) {
      attendanceApi.adminOpenRecords()
        .then(r => setOpenRecords(r.data))
        .catch(() => {})
      usersApi.list({ is_active: true })
        .then(res => setStaffUsers(res.data.filter((u: StaffUser) => u.id)))
        .catch(() => {})
    }
  }, [isAdmin, isManager])

  useEffect(() => {
    loadCalendar(calYear, calMonth)
    loadFestivalHolidays(calYear)
    setStaffList(null)
    setDayCounts(null)
    setDayModeCounts(null)
    setFilterDay('')
    attendanceApi.monthlyLate(calYear, calMonth)
      .then(r => setLateInfo(r.data))
      .catch(() => {})
    if (attSource === 'biometric') {
      loadBioCalendar(calYear, calMonth)
    }
  }, [calYear, calMonth])

  useEffect(() => {
    if (attSource === 'biometric') {
      loadBioCalendar(calYear, calMonth)
    } else {
      setBioCalMap({})
    }
  }, [attSource])

  useEffect(() => {
    if (!isManager || !staffViewUserId) { setStaffViewData(null); return }
    setStaffViewLoading(true)
    loadFestivalHolidays(staffViewYear)
    attendanceApi.staffCalendar(Number(staffViewUserId), staffViewYear, staffViewMonth)
      .then(res => setStaffViewData(res.data))
      .catch(() => toast.error('Failed to load staff attendance'))
      .finally(() => setStaffViewLoading(false))
  }, [isManager, staffViewUserId, staffViewYear, staffViewMonth])

  useEffect(() => {
    if (!isManager || !filterDay) { setStaffList(null); setDayCounts(null); setDayModeCounts(null); return }
    setListLoading(true)
    attendanceApi.dateList(calYear, calMonth, Number(filterDay), filterStatus)
      .then((res) => { setStaffList(res.data.rows); setDayCounts(res.data.summary); setDayModeCounts(res.data.mode_summary) })
      .catch(() => toast.error('Failed to load attendance list'))
      .finally(() => setListLoading(false))
  }, [calYear, calMonth, filterDay, filterStatus])

const handleBioImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setBioImporting(true)
    setBioImportResult(null)
    try {
      const res = await attendanceApi.biometricImport(file)
      setBioImportResult(res.data.message)
      toast.success('Bio-metrics data imported')
      if (attSource === 'biometric') loadBioCalendar(calYear, calMonth)
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Import failed')
    } finally {
      setBioImporting(false)
      if (bioFileRef.current) bioFileRef.current.value = ''
    }
  }

  const loadBioAdminRecords = async (day: string) => {
    if (!day) { setBioAdminRecords(null); return }
    setBioAdminLoading(true)
    try {
      const res = await attendanceApi.biometricAdminRecords(calYear, calMonth, Number(day))
      setBioAdminRecords(res.data)
    } catch {
      toast.error('Failed to load bio-metric records')
    } finally {
      setBioAdminLoading(false)
    }
  }

  const openBioEdit = (r: BioMetricAdminRecord) => {
    setBioEditTarget(r)
    setBioEditSignIn(toISTHHMM(r.sign_in))
    setBioEditSignOut(toISTHHMM(r.sign_out))
    setBioEditClearOut(false)
  }

  const handleBioEditSave = async () => {
    if (!bioEditTarget) return
    setBioEditSaving(true)
    try {
      await attendanceApi.biometricEditRecord(bioEditTarget.id, {
        sign_in: bioEditSignIn || undefined,
        sign_out: bioEditClearOut ? undefined : (bioEditSignOut || undefined),
        clear_sign_out: bioEditClearOut,
      })
      toast.success('Bio-metric record updated')
      setBioEditTarget(null)
      await loadBioAdminRecords(bioAdminDay)
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Save failed')
    } finally {
      setBioEditSaving(false)
    }
  }

  const openBioCreate = async () => {
    if (staffUsers.length === 0) {
      try {
        const res = await usersApi.list({ is_active: true })
        setStaffUsers(res.data.filter((u: StaffUser) => u.id))
      } catch {}
    }
    setBioCreateUserId('')
    setBioCreateDate(
      bioAdminDay
        ? `${calYear}-${String(calMonth).padStart(2, '0')}-${String(bioAdminDay).padStart(2, '0')}`
        : ''
    )
    setBioCreateSignIn('')
    setBioCreateSignOut('')
    setBioCreateOpen(true)
  }

  const handleBioCreateSave = async () => {
    if (!bioCreateUserId || !bioCreateDate) {
      toast.error('Select employee and date')
      return
    }
    setBioCreateSaving(true)
    try {
      await attendanceApi.biometricCreateManual({
        user_id: Number(bioCreateUserId),
        date: bioCreateDate,
        sign_in: bioCreateSignIn || undefined,
        sign_out: bioCreateSignOut || undefined,
      })
      toast.success('Bio-metric record created')
      setBioCreateOpen(false)
      await loadBioAdminRecords(bioAdminDay)
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Create failed')
    } finally {
      setBioCreateSaving(false)
    }
  }

const fmtTime = (iso?: string) => {
    if (!iso) return '--:--'
    return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
  }

  const loadBreaks = async (attId: number) => {
    try {
      const res = await attendanceApi.adminGetBreaks(attId)
      setEditBreaks(res.data)
    } catch {}
  }

  const openEdit = (s: StaffAttendance) => {
    setEditTarget(s)
    setEditSignIn(toISTHHMM(s.sign_in))
    setEditSignOut(toISTHHMM(s.sign_out))
    setEditStatus(s.status)
    setEditShift(s.custom_shift_start || '')
    setEditShiftEnd(s.custom_shift_end || '')
    setClearSignOut(false)
    setEditBreaks([])
    setEditBreakId(null)
    if (isAdmin && s.attendance_id) loadBreaks(s.attendance_id)
  }

  const openBreakEdit = (b: BreakRecord) => {
    setEditBreakId(b.id)
    setEditBreakOut(toISTHHMM(b.checkout_time))
    setEditBreakIn(b.checkin_time ? toISTHHMM(b.checkin_time) : '')
    setClearBreakIn(false)
  }

  const handleBreakSave = async () => {
    if (!editBreakId) return
    setBreakSaving(true)
    try {
      await attendanceApi.adminEditBreak(editBreakId, {
        checkout_time: editBreakOut || undefined,
        checkin_time: clearBreakIn ? undefined : (editBreakIn || undefined),
        clear_checkin: clearBreakIn,
      })
      toast.success('Break updated')
      setEditBreakId(null)
      if (editTarget?.attendance_id) await loadBreaks(editTarget.attendance_id)
      if (filterDay) {
        const res = await attendanceApi.dateList(calYear, calMonth, Number(filterDay), filterStatus)
        setStaffList(res.data.rows)
        setDayCounts(res.data.summary)
        setDayModeCounts(res.data.mode_summary)
      }
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed')
    } finally { setBreakSaving(false) }
  }

  const handleBreakDelete = async (breakId: number) => {
    if (!window.confirm('Delete this break record?')) return
    try {
      await attendanceApi.adminDeleteBreak(breakId)
      toast.success('Break deleted')
      if (editTarget?.attendance_id) await loadBreaks(editTarget.attendance_id)
      if (filterDay) {
        const res = await attendanceApi.dateList(calYear, calMonth, Number(filterDay), filterStatus)
        setStaffList(res.data.rows)
        setDayCounts(res.data.summary)
        setDayModeCounts(res.data.mode_summary)
      }
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed')
    }
  }

  const handleEditSave = async () => {
    if (!editTarget) return
    setEditSaving(true)
    try {
      if (editTarget.attendance_id) {
        await attendanceApi.adminEdit(editTarget.attendance_id, {
          sign_in: editSignIn || undefined,
          sign_out: clearSignOut ? undefined : (editSignOut || undefined),
          clear_sign_out: clearSignOut,
          status: editStatus || undefined,
          shift_start_time: editShift || undefined,
          shift_end_time: editShift ? (editShiftEnd || undefined) : undefined,
        })
      } else {
        const recDate = editTarget.record_date ||
          `${calYear}-${String(calMonth).padStart(2, '0')}-${String(filterDay).padStart(2, '0')}`
        await attendanceApi.adminCreate({
          user_id: editTarget.user_id,
          date: recDate,
          sign_in: editSignIn || undefined,
          sign_out: editSignOut || undefined,
          status: editStatus || 'present',
          shift_start_time: editShift || undefined,
          shift_end_time: editShift ? (editShiftEnd || undefined) : undefined,
        })
      }
      toast.success('Attendance saved')
      setEditTarget(null)
      if (isAdmin || isManager) {
        attendanceApi.adminOpenRecords().then(r => setOpenRecords(r.data)).catch(() => {})
      }
      if (filterDay) {
        const res = await attendanceApi.dateList(calYear, calMonth, Number(filterDay), filterStatus)
        setStaffList(res.data.rows)
        setDayCounts(res.data.summary)
        setDayModeCounts(res.data.mode_summary)
      }
      if (staffViewUserId) {
        const res = await attendanceApi.staffCalendar(Number(staffViewUserId), staffViewYear, staffViewMonth)
        setStaffViewData(res.data)
      }
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Save failed')
    } finally { setEditSaving(false) }
  }

  const loadMonthlyReport = async () => {
    setReportLoading(true)
    try {
      const res = await attendanceApi.monthlyReport(reportYear, reportMonth)
      setReportData(res.data)
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed to load report')
    } finally { setReportLoading(false) }
  }

  const exportMonthlyReport = () => {
    if (!reportData) return
    const monthName = MONTHS[reportData.month - 1]
    const wb = XLSX.utils.book_new()

    if (reportView === 'status') {
      const headers = ['Emp ID', 'Name', 'Department',
        ...Array.from({ length: reportData.days_in_month }, (_, i) => String(i + 1)),
        'Present', 'Half Day', 'Absent', 'Leave', 'Permission']
      const rows = reportData.staff.map(s => [
        s.emp_id, s.full_name, s.department,
        ...s.days.map(d => d.status ? (REPORT_STATUS_LETTER[d.status] || d.status) : ''),
        s.summary.present || 0, s.summary.half_day || 0, s.summary.absent || 0,
        s.summary.leave || 0, s.summary.permission || 0,
      ])
      const wsData = [
        [`Monthly Attendance Report — ${monthName} ${reportData.year}`],
        ['P = Present · H = Half Day · A = Absent · L = Leave · Pm = Permission · — = Holiday'],
        [], headers, ...rows,
      ]
      const ws = XLSX.utils.aoa_to_sheet(wsData)
      ws['!cols'] = [
        { wch: 14 }, { wch: 24 }, { wch: 16 },
        ...Array.from({ length: reportData.days_in_month }, () => ({ wch: 4 })),
        { wch: 9 }, { wch: 9 }, { wch: 9 }, { wch: 9 }, { wch: 9 },
      ]
      XLSX.utils.book_append_sheet(wb, ws, `${monthName}-${reportData.year}`)
    } else {
      const headers = ['Emp ID', 'Name', 'Department',
        ...Array.from({ length: reportData.days_in_month }, (_, i) => [`${i + 1} In`, `${i + 1} Out`, `${i + 1} Hrs`]).flat()]
      const rows = reportData.staff.map(s => [
        s.emp_id, s.full_name, s.department,
        ...s.days.map(d => [fmtTime(d.sign_in), fmtTime(d.sign_out), d.hours_worked ? `${d.hours_worked}h` : '']).flat(),
      ])
      const wsData = [
        [`Monthly Sign-In / Sign-Out Report — ${monthName} ${reportData.year}`],
        [], headers, ...rows,
      ]
      const ws = XLSX.utils.aoa_to_sheet(wsData)
      ws['!cols'] = [
        { wch: 14 }, { wch: 24 }, { wch: 16 },
        ...Array.from({ length: reportData.days_in_month * 3 }, () => ({ wch: 8 })),
      ]
      XLSX.utils.book_append_sheet(wb, ws, `${monthName}-${reportData.year}`)
    }

    XLSX.writeFile(wb, `Attendance_${reportView}_${monthName}_${reportData.year}.xlsx`)
  }

  const isOnBreak = today?.breaks?.some((b) => !b.checkin_time) ?? false
  const breakCount = today?.breaks?.length ?? 0

  const holidayLabel = (dateStr: string, isSun: boolean, isSat2: boolean): string => {
    if (festivalNames[dateStr]) return festivalNames[dateStr]
    if (isSun) return 'Sunday'
    if (isSat2) return '2nd Saturday'
    return 'Holiday'
  }

  const daysInMonth = new Date(calYear, calMonth, 0).getDate()
  const firstDay = new Date(calYear, calMonth - 1, 1).getDay()
  const calMap: Record<string, AttendanceRecord> = {}
  calendar.forEach((r) => { calMap[r.date] = r })

  const calMonthCounts: Record<string, number> = {}
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${calYear}-${String(calMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    const dayDate = new Date(calYear, calMonth - 1, day)
    const isHoliday = dayDate.getDay() === 0 || isSecondSaturdayHoliday(calYear, calMonth, day) || !!festivalNames[dateStr]
    if (isHoliday || dayDate > now) continue
    const rec = calMap[dateStr]
    const status = rec?.status && rec.status !== 'not_signed_in' ? rec.status : 'absent'
    calMonthCounts[status] = (calMonthCounts[status] || 0) + 1
  }

  const dayOptions = Array.from({ length: daysInMonth }, (_, i) => i + 1)

  return (
    <div className="w-full">
      <h1 className="text-xl font-bold text-gray-900 mb-1">Attendance</h1>
      <p className="text-sm text-gray-500 mb-6">
        {format(now, 'EEEE, d MMMM yyyy')} — {user?.full_name}
      </p>

      {/* Today's Attendance — read only; Sign In/Out, Shift and Mode are set from the top bar */}
      <div
        className="rounded-xl p-5 mb-6 text-white"
        style={{ background: 'var(--brand-ink)' }}
      >
        <div className="text-xs text-gray-400 uppercase tracking-wider mb-3">Today's Attendance</div>

        {today?.locked && (
          <div className="mb-4 flex items-start gap-2 bg-red-900/40 border border-red-500/50 rounded-lg px-3 py-2 text-sm text-red-200">
            <span className="text-red-400 mt-0.5">🔒</span>
            <div>
              <div className="font-semibold">Sign-in locked</div>
              <div className="text-xs text-red-300">Unresolved attendance on {today.locked_date}. Please contact Admin to unlock.</div>
            </div>
          </div>
        )}

        {!today?.sign_in ? (
          <div className="text-sm text-gray-400">Not signed in yet today — use Sign In in the top bar.</div>
        ) : (
          <DualScrollX>
            <table className="text-sm min-w-[480px]">
              <tbody>
                <tr className="border-b border-white/10">
                  <td className="py-1.5 pr-4 text-gray-400 text-xs uppercase whitespace-nowrap">Sign-In</td>
                  <td className="py-1.5 pr-8 font-semibold text-green-400 whitespace-nowrap">{fmtTime(today.sign_in)}</td>
                  <td className="py-1.5 pr-4 text-gray-400 text-xs uppercase whitespace-nowrap">Sign-Out</td>
                  <td className="py-1.5 font-semibold text-orange-400 whitespace-nowrap">{fmtTime(today.sign_out)}</td>
                </tr>
                <tr className="border-b border-white/10">
                  <td className="py-1.5 pr-4 text-gray-400 text-xs uppercase whitespace-nowrap">Shift</td>
                  <td className="py-1.5 pr-8 whitespace-nowrap">
                    {today.custom_shift_start || '09:30'} → {today.custom_shift_end || shiftEnd(today.custom_shift_start || '09:30')}
                  </td>
                  <td className="py-1.5 pr-4 text-gray-400 text-xs uppercase whitespace-nowrap">Mode</td>
                  <td className="py-1.5 whitespace-nowrap">
                    {(today.work_mode || 'office') === 'wfh' ? 'WFH' : 'Office'}
                  </td>
                </tr>
                <tr className="border-b border-white/10">
                  <td className="py-1.5 pr-4 text-gray-400 text-xs uppercase whitespace-nowrap">Net Hours</td>
                  <td className="py-1.5 pr-8 font-semibold text-blue-400 whitespace-nowrap">
                    {today.hours_worked ? `${today.hours_worked}h` : '--'}
                  </td>
                  <td className="py-1.5 pr-4 text-gray-400 text-xs uppercase whitespace-nowrap">Status</td>
                  <td className="py-1.5 capitalize font-semibold whitespace-nowrap">
                    {isOnBreak ? <span className="text-yellow-400">On Break</span> : today.status?.replace('_', ' ') || 'Not marked'}
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 pr-4 text-gray-400 text-xs uppercase whitespace-nowrap">Breaks</td>
                  <td className="py-1.5 pr-8 font-semibold text-yellow-400 whitespace-nowrap">{breakCount}</td>
                  <td colSpan={2} />
                </tr>
              </tbody>
            </table>
          </DualScrollX>
        )}

        {/* Break timing — captured automatically from Log Out / Log In (top bar), not a manual button */}
        {today?.breaks && today.breaks.length > 0 && (
          <div className="mt-4 pt-3 border-t border-white/10">
            <div className="text-xs text-gray-400 mb-2">Break Timing (from Log Out / Log In)</div>
            <DualScrollX>
              <table className="text-xs min-w-[280px]">
                <thead>
                  <tr className="text-gray-400">
                    <th className="text-left py-1 pr-4 font-medium">#</th>
                    <th className="text-left py-1 pr-4 font-medium">Break Start</th>
                    <th className="text-left py-1 font-medium">Break End</th>
                  </tr>
                </thead>
                <tbody>
                  {today.breaks.map((b, i) => (
                    <tr key={b.id} className="border-t border-white/5">
                      <td className="py-1 pr-4 text-gray-300">{i + 1}</td>
                      <td className="py-1 pr-4 text-gray-300">{fmtTime(b.checkout_time)}</td>
                      <td className="py-1 text-gray-300">
                        {b.checkin_time ? fmtTime(b.checkin_time) : <span className="text-yellow-400">ongoing</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DualScrollX>
          </div>
        )}
      </div>

      {/* Calendar Card */}
      <div className="card">
        <div className="flex items-center gap-3 mb-4 flex-wrap">
          <select className="input w-auto" value={calYear} onChange={(e) => setCalYear(Number(e.target.value))}>
            {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <select className="input w-auto" value={calMonth} onChange={(e) => setCalMonth(Number(e.target.value))}>
            {MONTHS.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
          </select>
          <span className="text-sm text-gray-500 font-medium">— Monthly Calendar</span>
        </div>

        <div className="flex flex-wrap gap-2 mb-4">
          <span className="text-xs font-semibold px-3 py-1 rounded-full bg-green-100 text-green-800">
            Present: {calMonthCounts.present || 0}
          </span>
          <span className="text-xs font-semibold px-3 py-1 rounded-full bg-red-100 text-red-800">
            Absent: {calMonthCounts.absent || 0}
          </span>
          {Object.entries(calMonthCounts)
            .filter(([k]) => k !== 'present' && k !== 'absent')
            .map(([k, v]) => (
              <span key={k} className={`text-xs font-semibold px-3 py-1 rounded-full capitalize ${STATUS_COLORS[k] || 'bg-gray-100 text-gray-600'}`}>
                {k.replace('_', ' ')}: {v}
              </span>
            ))}
        </div>

        <div className="grid grid-cols-7 gap-1 mb-1">
          {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((d) => (
            <div key={d} className="text-center text-xs font-semibold text-gray-500 py-1">{d}</div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: firstDay }).map((_, i) => <div key={`empty-${i}`} />)}
          {Array.from({ length: daysInMonth }, (_, i) => {
            const day = i + 1
            const dateStr = `${calYear}-${String(calMonth).padStart(2,'0')}-${String(day).padStart(2,'0')}`
            const rec = calMap[dateStr]
            const isToday = calYear === now.getFullYear() && calMonth === now.getMonth() + 1 && day === now.getDate()
            const isSun = new Date(calYear, calMonth - 1, day).getDay() === 0
            const isSat2 = isSecondSaturdayHoliday(calYear, calMonth, day)
            const isHoliday = isSun || isSat2 || !!festivalNames[dateStr]
            const isPast = new Date(calYear, calMonth - 1, day) <= now
            const displayStatus = rec?.status && rec.status !== 'not_signed_in'
              ? rec.status
              : (!isManager && isPast && !isHoliday) ? 'absent' : null

            return (
              <div
                key={day}
                title={isHoliday ? holidayLabel(dateStr, isSun, isSat2) : undefined}
                className={`rounded-lg p-1.5 min-h-[52px] text-xs flex flex-col
                  ${isToday ? 'ring-2 ring-orange-400' : ''}
                  ${isHoliday ? 'bg-red-50 border border-red-100' : 'bg-white border border-gray-100'}
                `}
              >
                <span className={`font-semibold ${isToday ? 'text-orange-500' : isHoliday ? 'text-red-500' : 'text-gray-700'}`}>{day}</span>
                {isHoliday ? (
                  <span className="mt-auto text-center text-[10px] leading-tight text-red-400 truncate">{holidayLabel(dateStr, isSun, isSat2)}</span>
                ) : displayStatus && (
                  <span className={`mt-auto text-center px-1 py-0.5 rounded text-xs font-medium capitalize ${STATUS_COLORS[displayStatus] || 'bg-gray-100 text-gray-600'}`}>
                    {displayStatus === 'half_day' ? 'Half Day'
                      : displayStatus === 'first_half' ? '½ Day I'
                      : displayStatus === 'second_half' ? '½ Day II'
                      : displayStatus.replace('_', ' ')}
                  </span>
                )}
              </div>
            )
          })}
        </div>

        <div className="flex flex-wrap gap-3 mt-4 pt-3 border-t border-gray-100">
          {Object.entries({ present: 'Present', half_day: 'Half Day', absent: 'Absent', leave: 'Leave', permission: 'Permission' }).map(([k,v]) => (
            <span key={k} className={`text-xs px-2 py-0.5 rounded-full ${STATUS_COLORS[k]}`}>{v}</span>
          ))}
        </div>

        {/* Monthly Attendance Detail — shown for ALL roles */}
        <div className="mt-5 pt-4 border-t border-gray-100">
          <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
            <h3 className="text-sm font-semibold text-gray-700">Monthly Attendance Detail</h3>
            <div className="flex items-center gap-2">
              <span className="text-xs text-gray-400">Data Source:</span>
              <div className="flex items-center bg-gray-100 rounded-lg p-0.5">
                <button
                  onClick={() => setAttSource('intranet')}
                  className={`px-3 py-1 rounded text-xs font-medium transition
                    ${attSource === 'intranet' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                >
                  Intranet
                </button>
                <button
                  onClick={() => setAttSource('biometric')}
                  className={`px-3 py-1 rounded text-xs font-medium transition
                    ${attSource === 'biometric' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                >
                  {bioCalLoading ? 'Loading…' : 'Bio-Metrics'}
                </button>
              </div>
              {attSource === 'biometric' && (
                <span className="text-xs text-blue-600 bg-blue-50 px-2 py-0.5 rounded">
                  Shows device sign-in / sign-out times
                </span>
              )}
            </div>
          </div>
          <DualScrollX>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  {['Date','Day','Status','Sign In','Sign Out','Worked Hrs','Late (mins)', ...(attSource === 'biometric' ? ['Swipes'] : [])].map((h) => (
                    <th key={h} className="text-left py-1.5 pr-4 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: daysInMonth }, (_, i) => {
                  const day = i + 1
                  const dateStr = `${calYear}-${String(calMonth).padStart(2,'0')}-${String(day).padStart(2,'0')}`
                  const dayDate = new Date(calYear, calMonth - 1, day)
                  const isSun = dayDate.getDay() === 0
                  const isSat2 = isSecondSaturdayHoliday(calYear, calMonth, day)
                  const isHoliday = isSun || isSat2 || !!festivalNames[dateStr]
                  const isPast = dayDate <= now
                  const rec = calMap[dateStr]

                  if (isHoliday) return (
                    <tr key={day} className="border-b border-red-50 bg-red-50/40">
                      <td className="py-1.5 pr-4 text-red-400 text-xs">{dateStr}</td>
                      <td className="py-1.5 pr-4 text-red-400 text-xs">{dayDate.toLocaleDateString('en-IN', { weekday: 'short' })}</td>
                      <td colSpan={5} className="py-1.5 text-xs text-red-300">{holidayLabel(dateStr, isSun, isSat2)}</td>
                    </tr>
                  )

                  if (!isPast) return (
                    <tr key={day} className="border-b border-gray-50">
                      <td className="py-1.5 pr-4 text-gray-400 text-xs">{dateStr}</td>
                      <td className="py-1.5 pr-4 text-gray-400 text-xs">{dayDate.toLocaleDateString('en-IN', { weekday: 'short' })}</td>
                      <td colSpan={5} className="py-1.5 text-xs text-gray-300">—</td>
                    </tr>
                  )

                  const displayStatus = rec?.status && rec.status !== 'not_signed_in' ? rec.status : 'absent'

                  const bioRec = bioCalMap[dateStr]
                  const showBio = attSource === 'biometric'
                  const srcSignIn = showBio ? bioRec?.sign_in : rec?.sign_in
                  const srcSignOut = showBio ? bioRec?.sign_out : rec?.sign_out
                  const workedHrs = showBio && bioRec?.sign_in && bioRec?.sign_out
                    ? Math.round(((new Date(bioRec.sign_out).getTime() - new Date(bioRec.sign_in).getTime()) / 3600000) * 10) / 10
                    : rec?.hours_worked
                  const wfh = (rec?.work_mode || 'office') === 'wfh'

                  return (
                    <tr key={day} className={`border-b border-gray-50 ${day === now.getDate() && calYear === now.getFullYear() && calMonth === now.getMonth() + 1 ? 'bg-orange-50' : ''}`}>
                      <td className="py-1.5 pr-4 text-xs font-medium">{dateStr}</td>
                      <td className="py-1.5 pr-4 text-xs text-gray-500">{dayDate.toLocaleDateString('en-IN', { weekday: 'short' })}</td>
                      <td className="py-1.5 pr-4">
                        <div className="flex items-center gap-1.5">
                          <span className={`text-xs px-2 py-0.5 rounded-full capitalize ${STATUS_COLORS[displayStatus] || 'bg-gray-100 text-gray-600'}`}>
                            {displayStatus === 'half_day' ? 'Half Day'
                              : displayStatus === 'first_half' ? 'Half Day I'
                              : displayStatus === 'second_half' ? 'Half Day II'
                              : displayStatus.replace('_', ' ')}
                          </span>
                          {rec && wfh && (
                            <span className="text-xs px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 font-medium">WFH</span>
                          )}
                        </div>
                      </td>
                      <td className="py-1.5 pr-4 text-xs text-gray-600">
                        {showBio && !bioRec ? <span className="text-gray-300">—</span> : fmtTime(srcSignIn)}
                      </td>
                      <td className="py-1.5 pr-4 text-xs text-gray-600">
                        {showBio && !bioRec ? <span className="text-gray-300">—</span> : fmtTime(srcSignOut)}
                      </td>
                      <td className="py-1.5 pr-4 text-xs text-gray-600">
                        {workedHrs ? `${workedHrs}h` : '—'}
                      </td>
                      <td className="py-1.5 text-xs">
                        {!showBio && rec?.late_minutes
                          ? <span className="text-red-600 font-medium">{rec.late_minutes} min</span>
                          : <span className="text-gray-400">—</span>}
                      </td>
                      {showBio && (
                        <td className="py-1.5 text-xs text-gray-500">
                          {bioRec ? bioRec.swipe_count : '—'}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </DualScrollX>
        </div>

        {/* Monthly late summary */}
        {lateInfo && (
          <div className={`mt-4 rounded-lg px-4 py-3 text-sm flex items-center gap-3 ${lateInfo.lop_applicable ? 'bg-red-50 border border-red-200' : 'bg-green-50 border border-green-200'}`}>
            <div className={`font-semibold ${lateInfo.lop_applicable ? 'text-red-700' : 'text-green-700'}`}>
              Total Late this month: {lateInfo.total_late_minutes} min
            </div>
            <div className="text-gray-500 text-xs">/ 60 min allowed</div>
            {lateInfo.lop_applicable
              ? <span className="ml-auto text-xs font-semibold text-red-700 bg-red-100 px-2 py-1 rounded">⚠ 0.5 Day LOP applicable in payroll</span>
              : <span className="ml-auto text-xs text-green-700">{60 - lateInfo.total_late_minutes} min remaining</span>}
          </div>
        )}
      </div>

      {/* Admin / HR / Manager — Daily Staff List */}
      {/* Admin Edit Modal */}
      {editTarget && (
        <DraggableModal title="Edit Attendance" onClose={() => setEditTarget(null)} maxWidth="max-w-md">
              <div className="flex justify-end gap-2 pb-3 border-b border-gray-100 mb-4">
                <button onClick={() => setEditTarget(null)} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
                <button onClick={handleEditSave} disabled={editSaving} className="btn-primary">
                  {editSaving ? 'Saving...' : 'Save'}
                </button>
              </div>
              <div className="text-sm text-gray-600 mb-4">
                <span className="font-semibold">{editTarget.full_name}</span>
                <span className="text-gray-400 ml-2">({editTarget.emp_id})</span>
                <div className="text-xs text-gray-400 mt-0.5">
                  {editTarget.record_date || `${calYear}-${String(calMonth).padStart(2,'0')}-${String(filterDay).padStart(2,'0')}`}
                </div>
              </div>
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Sign In (IST)</label>
                    <input className="input" type="time" value={editSignIn} onChange={e => setEditSignIn(e.target.value)} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Sign Out (IST)</label>
                    <input className="input" type="time" value={editSignOut} onChange={e => setEditSignOut(e.target.value)} disabled={clearSignOut} />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
                  <input type="checkbox" checked={clearSignOut} onChange={e => setClearSignOut(e.target.checked)} className="rounded" />
                  <span className="text-orange-700 font-medium">Clear Sign-Out</span>
                  <span className="text-xs text-gray-400">(undo accidental sign-out)</span>
                </label>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Status</label>
                  <select className="input" value={editStatus} onChange={e => setEditStatus(e.target.value)}>
                    <option value="present">Present</option>
                    <option value="half_day">Half Day</option>
                    <option value="absent">Absent</option>
                    <option value="leave">Leave</option>
                    <option value="permission">Permission</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Shift</label>
                  {isSalesDepartment(editTarget.department) ? (
                    <select
                      className="input"
                      value={editShift && editShiftEnd ? `${editShift}|${editShiftEnd}` : ''}
                      onChange={e => {
                        const [s, en] = e.target.value.split('|')
                        setEditShift(s || '')
                        setEditShiftEnd(en || '')
                      }}
                    >
                      <option value="">— No change —</option>
                      {SALES_SHIFTS.map(opt => (
                        <option key={opt.no} value={`${opt.start}|${opt.end}`}>{opt.label}</option>
                      ))}
                    </select>
                  ) : (
                    <select
                      className="input"
                      value={editShift}
                      onChange={e => { setEditShift(e.target.value); setEditShiftEnd(e.target.value ? shiftEnd(e.target.value) : '') }}
                    >
                      <option value="">— No change —</option>
                      {SHIFT_TIMES.map(t => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  )}
                  {editShift && editShiftEnd && (
                    <div className="text-xs text-gray-400 mt-1">
                      Shift end: {editShiftEnd} · Late minutes will be recalculated
                    </div>
                  )}
                </div>
              </div>

              {/* Breaks Section */}
              {editBreaks.length > 0 && (
                <div className="border-t border-gray-100 pt-4 mt-4">
                  <div className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">Breaks</div>
                  <div className="space-y-2">
                    {editBreaks.map((b, i) => (
                      <div key={b.id}>
                        {editBreakId === b.id ? (
                          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-xs text-gray-500 mb-1">Check-Out (IST)</label>
                                <input className="input text-sm" type="time" value={editBreakOut}
                                  onChange={e => setEditBreakOut(e.target.value)} />
                              </div>
                              <div>
                                <label className="block text-xs text-gray-500 mb-1">Check-In (IST)</label>
                                <input className="input text-sm" type="time" value={editBreakIn}
                                  onChange={e => setEditBreakIn(e.target.value)}
                                  disabled={clearBreakIn} />
                              </div>
                            </div>
                            <label className="flex items-center gap-2 text-xs cursor-pointer select-none">
                              <input type="checkbox" checked={clearBreakIn}
                                onChange={e => setClearBreakIn(e.target.checked)} className="rounded" />
                              <span className="text-orange-700 font-medium">Clear Check-In</span>
                            </label>
                            <div className="flex gap-2">
                              <button onClick={handleBreakSave} disabled={breakSaving}
                                className="px-3 py-1 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium disabled:opacity-50">
                                {breakSaving ? 'Saving...' : 'Save'}
                              </button>
                              <button onClick={() => setEditBreakId(null)}
                                className="px-3 py-1 text-xs border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50">
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 text-xs bg-gray-50 rounded-lg px-3 py-2">
                            <span className="text-gray-400 font-medium w-6">#{i + 1}</span>
                            <span className="text-gray-700 font-medium">{fmtTime(b.checkout_time)}</span>
                            <span className="text-gray-400">→</span>
                            <span className={b.checkin_time ? 'text-gray-700 font-medium' : 'text-amber-600 font-medium'}>
                              {b.checkin_time ? fmtTime(b.checkin_time) : 'ongoing'}
                            </span>
                            <div className="ml-auto flex gap-1.5">
                              <button onClick={() => openBreakEdit(b)}
                                className="px-2 py-1 bg-blue-50 text-blue-700 rounded hover:bg-blue-100 font-medium">
                                Edit
                              </button>
                              <button onClick={() => handleBreakDelete(b.id)}
                                className="px-2 py-1 bg-red-50 text-red-700 rounded hover:bg-red-100 font-medium">
                                Delete
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

        </DraggableModal>
      )}

      {/* Admin/Manager — Open Records (locked staff) */}
      {(isAdmin || isManager) && openRecords.length > 0 && (
        <div className="card mt-5 border-l-4 border-red-400">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-base">🔒</span>
            <h2 className="text-base font-semibold text-red-700">Sign-in Locked Staff ({openRecords.length})</h2>
            <span className="text-xs text-gray-400 ml-1">— missed sign-out from a previous day</span>
          </div>
          <DualScrollX>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  {['EMP ID','Name','Department','Date','Signed In',''].map(h => (
                    <th key={h} className="text-left py-2 pr-4 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {openRecords.map(r => (
                  <tr key={r.attendance_id} className="border-b border-gray-100 bg-red-50/40">
                    <td className="py-2 pr-4 font-mono text-xs">{r.emp_id}</td>
                    <td className="py-2 pr-4 font-medium text-red-800">{r.full_name}</td>
                    <td className="py-2 pr-4 text-gray-500">{r.department}</td>
                    <td className="py-2 pr-4 text-xs font-medium text-red-700">{r.date}</td>
                    <td className="py-2 pr-4 text-xs">{fmtTime(r.sign_in)}</td>
                    <td className="py-2">
                      <button
                        onClick={() => openEdit({
                          attendance_id: r.attendance_id,
                          user_id: r.user_id,
                          emp_id: r.emp_id,
                          full_name: r.full_name,
                          department: r.department,
                          status: r.status,
                          sign_in: r.sign_in,
                          sign_out: undefined,
                          custom_shift_start: r.custom_shift_start,
                          record_date: r.date,
                        })}
                        className="flex items-center gap-1 px-3 py-1 text-xs bg-red-600 text-white rounded-lg hover:bg-red-700 font-medium"
                      >
                        <Edit2 size={11} /> Fix
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DualScrollX>
        </div>
      )}

      {isManager && (
        <div className="card mt-5">
          <h2 className="text-base font-semibold mb-3">Daily Attendance List</h2>
          <div className="flex flex-wrap gap-3 items-end mb-4">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Date</label>
              <select
                className="input w-auto"
                value={filterDay}
                onChange={(e) => { setFilterDay(e.target.value); setStaffList(null) }}
              >
                <option value="">— Select —</option>
                {dayOptions.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Status</label>
              <select
                className="input w-auto"
                value={filterStatus}
                onChange={(e) => { setFilterStatus(e.target.value); setStaffList(null) }}
              >
                <option value="all">All</option>
                <option value="present">Present</option>
                <option value="half_day">Half Day</option>
                <option value="absent">Absent</option>
                <option value="leave">Leave</option>
                <option value="permission">Permission</option>
              </select>
            </div>
            {listLoading && <span className="text-xs text-gray-400">Loading...</span>}
            {staffList !== null && (
              <button
                onClick={() => { setStaffList(null); setDayCounts(null); setDayModeCounts(null); setFilterDay('') }}
                className="px-4 py-2 text-sm border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50"
              >
                Clear
              </button>
            )}
          </div>

          {dayCounts !== null && (
            <div className="flex flex-wrap gap-2 mb-4">
              <span className="text-xs font-semibold px-3 py-1 rounded-full bg-green-100 text-green-800">
                Present: {dayCounts.present || 0}
              </span>
              <span className="text-xs font-semibold px-3 py-1 rounded-full bg-red-100 text-red-800">
                Absent: {dayCounts.absent || 0}
              </span>
              {Object.entries(dayCounts)
                .filter(([k]) => k !== 'present' && k !== 'absent')
                .map(([k, v]) => (
                  <span key={k} className={`text-xs font-semibold px-3 py-1 rounded-full capitalize ${STATUS_COLORS[k] || 'bg-gray-100 text-gray-600'}`}>
                    {k.replace('_', ' ')}: {v}
                  </span>
                ))}
              {dayModeCounts && (
                <>
                  <span className="text-xs font-semibold px-3 py-1 rounded-full bg-slate-100 text-slate-700">
                    Office: {dayModeCounts.office}
                  </span>
                  <span className="text-xs font-semibold px-3 py-1 rounded-full bg-blue-100 text-blue-700">
                    WFH: {dayModeCounts.wfh}
                  </span>
                </>
              )}
            </div>
          )}

          {staffList !== null && (
            staffList.length === 0 ? (
              <p className="text-gray-400 text-sm">No records found.</p>
            ) : (
              <DualScrollX>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200">
                      {['EMP ID','Name','Department','Status','Mode','Sign In','Sign Out','Hours', ...(isAdmin ? [''] : [])].map((h) => (
                        <th key={h} className="text-left py-2 pr-4 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {staffList.map((s, i) => (
                      <tr key={s.user_id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50' : ''}`}>
                        <td className="py-2 pr-4 font-mono text-xs">{s.emp_id}</td>
                        <td className="py-2 pr-4 font-medium">{s.full_name}</td>
                        <td className="py-2 pr-4 text-gray-500">{s.department}</td>
                        <td className="py-2 pr-4">
                          <span className={`text-xs px-2 py-0.5 rounded-full capitalize ${STATUS_COLORS[s.status] || 'bg-gray-100 text-gray-600'}`}>
                            {s.status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="py-2 pr-4">
                          {s.work_mode ? (
                            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${s.work_mode === 'wfh' ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-700'}`}>
                              {s.work_mode === 'wfh' ? 'WFH' : 'Office'}
                            </span>
                          ) : <span className="text-gray-300">—</span>}
                        </td>
                        <td className="py-2 pr-4">{fmtTime(s.sign_in)}</td>
                        <td className="py-2 pr-4">{fmtTime(s.sign_out)}</td>
                        <td className="py-2 pr-4">{s.hours_worked ? `${s.hours_worked}h` : '—'}</td>
                        {isAdmin && (
                          <td className="py-2">
                            <button
                              onClick={() => openEdit(s)}
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-blue-50 text-blue-700 rounded hover:bg-blue-100 font-medium"
                            >
                              <Edit2 size={11} /> Edit
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-2 text-xs text-gray-400">{staffList.length} record(s)</div>
              </DualScrollX>
            )
          )}
        </div>
      )}
      {/* Full Monthly Report — every staff x every day */}
      {isManager && (
        <div className="card mt-5">
          <div className="flex items-center justify-between flex-wrap gap-3 mb-3">
            <h2 className="text-base font-semibold">Full Monthly Report</h2>
            <div className="flex flex-wrap gap-2 items-end">
              <select className="input w-auto" value={reportYear} onChange={e => setReportYear(Number(e.target.value))}>
                {YEARS.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
              <select className="input w-auto" value={reportMonth} onChange={e => setReportMonth(Number(e.target.value))}>
                {MONTHS.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
              </select>
              <button onClick={loadMonthlyReport} disabled={reportLoading} className="btn-primary text-sm py-2 px-4 disabled:opacity-50">
                {reportLoading ? 'Loading...' : 'Generate Report'}
              </button>
              {reportData && (
                <button onClick={exportMonthlyReport}
                  className="px-4 py-2 text-sm border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50">
                  Export to Excel
                </button>
              )}
            </div>
          </div>

          {reportData && (
            <>
              <div className="flex gap-1 mb-3 bg-gray-100 p-1 rounded-lg w-fit">
                {(['status', 'timings'] as const).map(v => (
                  <button
                    key={v}
                    onClick={() => setReportView(v)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                      reportView === v ? 'bg-white shadow text-gray-900' : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    {v === 'status' ? 'Present / Absent / Holiday' : 'Sign In / Sign Out'}
                  </button>
                ))}
              </div>

              {reportView === 'status' ? (
                <>
                  <div className="flex flex-wrap gap-2 mb-3">
                    <span className="text-xs font-semibold px-3 py-1 rounded-full bg-green-100 text-green-800">
                      Present: {reportData.staff.reduce((sum, s) => sum + (s.summary.present || 0), 0)}
                    </span>
                    <span className="text-xs font-semibold px-3 py-1 rounded-full bg-red-100 text-red-800">
                      Absent: {reportData.staff.reduce((sum, s) => sum + (s.summary.absent || 0), 0)}
                    </span>
                  </div>
                  <div className="text-xs text-gray-400 mb-2">
                    P = Present · H = Half Day · A = Absent · L = Leave · Pm = Permission · — = Holiday
                  </div>
                  <DualScrollX>
                    <table className="text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-gray-200">
                          <th className="text-left py-2 pr-3 font-semibold text-gray-500 uppercase sticky left-0 bg-white">Staff</th>
                          {Array.from({ length: reportData.days_in_month }, (_, i) => (
                            <th key={i} className="text-center px-1 py-2 font-semibold text-gray-400 min-w-[24px]">{i + 1}</th>
                          ))}
                          <th className="text-center px-2 py-2 font-semibold text-gray-500 uppercase">P</th>
                          <th className="text-center px-2 py-2 font-semibold text-gray-500 uppercase">H</th>
                          <th className="text-center px-2 py-2 font-semibold text-gray-500 uppercase">A</th>
                          <th className="text-center px-2 py-2 font-semibold text-gray-500 uppercase">L</th>
                          <th className="text-center px-2 py-2 font-semibold text-gray-500 uppercase">Pm</th>
                        </tr>
                      </thead>
                      <tbody>
                        {reportData.staff.map((s, i) => (
                          <tr key={s.user_id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50' : ''}`}>
                            <td className="py-1.5 pr-3 whitespace-nowrap sticky left-0 bg-inherit">
                              <div className="font-medium">{s.full_name}</div>
                              <div className="text-gray-400 font-mono">{s.emp_id}</div>
                            </td>
                            {s.days.map(d => (
                              <td key={d.date} className={`text-center px-1 py-1.5 font-semibold ${d.status ? REPORT_STATUS_COLOR[d.status] || '' : ''}`}>
                                {d.status ? (REPORT_STATUS_LETTER[d.status] || d.status) : ''}
                              </td>
                            ))}
                            <td className="text-center px-2 font-semibold text-green-700">{s.summary.present || 0}</td>
                            <td className="text-center px-2 font-semibold text-yellow-700">{s.summary.half_day || 0}</td>
                            <td className="text-center px-2 font-semibold text-red-700">{s.summary.absent || 0}</td>
                            <td className="text-center px-2 font-semibold text-blue-700">{s.summary.leave || 0}</td>
                            <td className="text-center px-2 font-semibold text-purple-700">{s.summary.permission || 0}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </DualScrollX>
                </>
              ) : (
                <DualScrollX>
                  <table className="text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-gray-200">
                        <th className="text-left py-2 pr-3 font-semibold text-gray-500 uppercase sticky left-0 bg-white">Staff</th>
                        {Array.from({ length: reportData.days_in_month }, (_, i) => (
                          <th key={i} className="text-center px-1.5 py-2 font-semibold text-gray-400 min-w-[80px]">{i + 1}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {reportData.staff.map((s, i) => (
                        <tr key={s.user_id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50' : ''}`}>
                          <td className="py-1.5 pr-3 whitespace-nowrap sticky left-0 bg-inherit">
                            <div className="font-medium">{s.full_name}</div>
                            <div className="text-gray-400 font-mono">{s.emp_id}</div>
                          </td>
                          {s.days.map(d => (
                            <td key={d.date} className={`text-center px-1.5 py-1.5 whitespace-nowrap ${d.status === 'holiday' ? 'text-gray-300' : 'text-gray-600'}`}>
                              {d.status === 'holiday' ? (
                                '—'
                              ) : d.sign_in || d.sign_out ? (
                                <>
                                  <div>{fmtTime(d.sign_in)}</div>
                                  <div className="text-gray-400">{fmtTime(d.sign_out)}</div>
                                  <div className="text-blue-600 font-semibold">{d.hours_worked ? `${d.hours_worked}h` : '—'}</div>
                                </>
                              ) : '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </DualScrollX>
              )}
            </>
          )}
        </div>
      )}
      {/* Staff Monthly Attendance */}
      {isManager && (
        <div className="card mt-5">
          <h2 className="text-base font-semibold mb-3">Staff Monthly Attendance</h2>
          <div className="flex flex-wrap gap-3 items-end mb-4">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Staff</label>
              <select
                className="input w-auto"
                value={staffViewUserId}
                onChange={e => setStaffViewUserId(e.target.value)}
              >
                <option value="">— Select Staff —</option>
                {staffUsers
                  .slice()
                  .sort((a, b) => a.full_name.localeCompare(b.full_name))
                  .map(u => (
                    <option key={u.id} value={u.id}>{u.full_name} ({u.emp_id})</option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Year</label>
              <select className="input w-auto" value={staffViewYear} onChange={e => setStaffViewYear(Number(e.target.value))}>
                {YEARS.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Month</label>
              <select className="input w-auto" value={staffViewMonth} onChange={e => setStaffViewMonth(Number(e.target.value))}>
                {MONTHS.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
              </select>
            </div>
            {staffViewLoading && <span className="text-xs text-gray-400">Loading...</span>}
            {staffViewUserId && staffViewData !== null && !staffViewLoading && (
              <button
                onClick={() => { setStaffViewUserId(''); setStaffViewData(null) }}
                className="px-4 py-2 text-sm border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50"
              >
                Clear
              </button>
            )}
          </div>

          {staffViewData !== null && !staffViewLoading && (() => {
            const svDaysInMonth = new Date(staffViewYear, staffViewMonth, 0).getDate()
            const svMap: Record<string, AttendanceRecord> = {}
            staffViewData.forEach(r => { svMap[r.date] = r })
            const counts: Record<string, number> = { present: 0, half_day: 0, absent: 0, leave: 0, permission: 0 }

            return (
              <>
                <DualScrollX>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-200">
                        {['Date','Day','Status','Sign In','Sign Out','Worked Hrs','Late (mins)', ...(isAdmin ? [''] : [])].map((h, i) => (
                          <th key={i} className="text-left py-1.5 pr-4 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: svDaysInMonth }, (_, i) => {
                        const day = i + 1
                        const dateStr = `${staffViewYear}-${String(staffViewMonth).padStart(2,'0')}-${String(day).padStart(2,'0')}`
                        const dayDate = new Date(staffViewYear, staffViewMonth - 1, day)
                        const isSun = dayDate.getDay() === 0
                        const isSat2 = isSecondSaturdayHoliday(staffViewYear, staffViewMonth, day)
                        const isHoliday = isSun || isSat2 || !!festivalNames[dateStr]
                        const isPast = dayDate <= now
                        const rec = svMap[dateStr]
                        const displayStatus = rec?.status && rec.status !== 'not_signed_in' ? rec.status : (isPast && !isHoliday ? 'absent' : null)

                        if (displayStatus && counts[displayStatus] !== undefined) counts[displayStatus]++

                        if (isHoliday) return (
                          <tr key={day} className="border-b border-red-50 bg-red-50/40">
                            <td className="py-1.5 pr-4 text-red-400 text-xs">{dateStr}</td>
                            <td className="py-1.5 pr-4 text-red-400 text-xs">{dayDate.toLocaleDateString('en-IN', { weekday: 'short' })}</td>
                            <td colSpan={isAdmin ? 6 : 5} className="py-1.5 text-xs text-red-300">{holidayLabel(dateStr, isSun, isSat2)}</td>
                          </tr>
                        )

                        if (!isPast) return (
                          <tr key={day} className="border-b border-gray-50">
                            <td className="py-1.5 pr-4 text-gray-400 text-xs">{dateStr}</td>
                            <td className="py-1.5 pr-4 text-gray-400 text-xs">{dayDate.toLocaleDateString('en-IN', { weekday: 'short' })}</td>
                            <td colSpan={isAdmin ? 6 : 5} className="py-1.5 text-xs text-gray-300">—</td>
                          </tr>
                        )

                        const wfh = (rec?.work_mode || 'office') === 'wfh'
                        return (
                          <tr key={day} className="border-b border-gray-50">
                            <td className="py-1.5 pr-4 text-xs font-medium">{dateStr}</td>
                            <td className="py-1.5 pr-4 text-xs text-gray-500">{dayDate.toLocaleDateString('en-IN', { weekday: 'short' })}</td>
                            <td className="py-1.5 pr-4">
                              <div className="flex items-center gap-1.5">
                                <span className={`text-xs px-2 py-0.5 rounded-full capitalize ${displayStatus ? (STATUS_COLORS[displayStatus] || 'bg-gray-100 text-gray-600') : 'bg-gray-100 text-gray-400'}`}>
                                  {displayStatus === 'half_day' ? 'Half Day'
                                    : displayStatus === 'first_half' ? 'Half Day I'
                                    : displayStatus === 'second_half' ? 'Half Day II'
                                    : (displayStatus || '—').replace('_', ' ')}
                                </span>
                                {wfh && rec && <span className="text-xs px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 font-medium">WFH</span>}
                              </div>
                            </td>
                            <td className="py-1.5 pr-4 text-xs text-gray-600">{fmtTime(rec?.sign_in)}</td>
                            <td className="py-1.5 pr-4 text-xs text-gray-600">{fmtTime(rec?.sign_out)}</td>
                            <td className="py-1.5 pr-4 text-xs text-gray-600">{rec?.hours_worked ? `${rec.hours_worked}h` : '—'}</td>
                            <td className="py-1.5 pr-4 text-xs">
                              {rec?.late_minutes
                                ? <span className="text-red-600 font-medium">{rec.late_minutes} min</span>
                                : <span className="text-gray-400">—</span>}
                            </td>
                            {isAdmin && (
                              <td className="py-1.5 text-xs">
                                <button
                                  onClick={() => {
                                    const staffObj = staffUsers.find(u => String(u.id) === staffViewUserId)
                                    if (!staffObj) return
                                    openEdit({
                                      attendance_id: rec?.id,
                                      user_id: Number(staffViewUserId),
                                      emp_id: staffObj.emp_id,
                                      full_name: staffObj.full_name,
                                      department: staffObj.department,
                                      status: rec?.status || 'present',
                                      sign_in: rec?.sign_in,
                                      sign_out: rec?.sign_out,
                                      custom_shift_start: rec?.custom_shift_start,
                                      record_date: dateStr,
                                    })
                                  }}
                                  className="flex items-center gap-1 px-2 py-0.5 bg-blue-50 text-blue-700 rounded hover:bg-blue-100 font-medium"
                                >
                                  <Edit2 size={10} /> Edit
                                </button>
                              </td>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </DualScrollX>
                <div className="flex flex-wrap gap-2 mt-4 pt-3 border-t border-gray-100">
                  {Object.entries({ present: 'Present', half_day: 'Half Day', absent: 'Absent', leave: 'Leave', permission: 'Permission' }).map(([k, v]) => (
                    <span key={k} className={`text-xs px-2 py-1 rounded-full font-medium ${STATUS_COLORS[k]}`}>
                      {v}: <strong>{counts[k]}</strong>
                    </span>
                  ))}
                </div>
              </>
            )
          })()}
        </div>
      )}

      {/* Bio-Metrics Import + Records Management — Admin / HR only */}
      {isAdmin && (
        <div className="card mt-5">
          <h2 className="text-base font-semibold mb-1">Bio-Metrics Attendance Import</h2>
          <p className="text-xs text-gray-500 mb-4">
            Upload the Excel export from the bio-metric device (sheet: <span className="font-mono bg-gray-100 px-1 rounded">Att.log report</span>).
            Earliest swipe → Sign-In, latest swipe → Sign-Out per Emp ID per day.
            Available after 12:00 noon IST.
          </p>
          <div className="flex items-center gap-3 flex-wrap">
            <input type="file" accept=".xlsx,.xls" ref={bioFileRef} onChange={handleBioImport} className="hidden" />
            <button
              onClick={() => bioFileRef.current?.click()}
              disabled={bioImporting}
              className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-50 disabled:cursor-not-allowed transition"
              style={{ background: 'var(--brand-ink)' }}
            >
              <Upload size={14} />
              {bioImporting ? 'Importing…' : 'Upload Bio-Metrics Excel'}
            </button>
            {bioImportResult && (
              <div className="text-sm text-green-800 bg-green-50 border border-green-200 px-3 py-2 rounded-lg">
                {bioImportResult}
              </div>
            )}
          </div>
          <p className="text-xs text-gray-400 mt-3">
            Payroll rule: Bio-metrics data is used for office attendance. WFH days use intranet sign-in/sign-out.
          </p>

          {/* Bio-Metrics Records — view & edit by day */}
          <div className="border-t border-gray-100 mt-5 pt-4">
            <div className="flex items-center justify-between flex-wrap gap-3 mb-3">
              <h3 className="text-sm font-semibold text-gray-700">Bio-Metrics Records</h3>
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  className="input w-auto text-sm"
                  value={bioAdminDay}
                  onChange={(e) => {
                    setBioAdminDay(e.target.value)
                    loadBioAdminRecords(e.target.value)
                  }}
                >
                  <option value="">— Select Day —</option>
                  {Array.from({ length: new Date(calYear, calMonth, 0).getDate() }, (_, i) => i + 1).map(d => (
                    <option key={d} value={d}>{d} {MONTHS[calMonth - 1]} {calYear}</option>
                  ))}
                </select>
                <button
                  onClick={openBioCreate}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                >
                  <PlusCircle size={13} /> Add Manual Record
                </button>
              </div>
            </div>

            {bioAdminLoading && <p className="text-xs text-gray-400">Loading…</p>}

            {!bioAdminLoading && bioAdminRecords !== null && (
              bioAdminRecords.length === 0 ? (
                <p className="text-xs text-gray-400">No bio-metric records for this day.</p>
              ) : (
                <DualScrollX>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-200">
                        {['EMP ID', 'Name', 'Sign In', 'Sign Out', 'Swipes', ''].map(h => (
                          <th key={h} className="text-left py-1.5 pr-4 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {bioAdminRecords.map(r => (
                        <tr key={r.id} className="border-b border-gray-50 hover:bg-gray-50">
                          <td className="py-2 pr-4 font-mono text-xs">{r.emp_id}</td>
                          <td className="py-2 pr-4 font-medium text-sm">{r.full_name ?? <span className="text-gray-400 italic">Unmatched</span>}</td>
                          <td className="py-2 pr-4 text-xs text-gray-700">
                            {r.sign_in ? fmtTime(r.sign_in) : <span className="text-gray-300">—</span>}
                          </td>
                          <td className="py-2 pr-4 text-xs text-gray-700">
                            {r.sign_out ? fmtTime(r.sign_out) : <span className="text-orange-400">Missing</span>}
                          </td>
                          <td className="py-2 pr-4 text-xs text-gray-500">{r.swipe_count ?? '—'}</td>
                          <td className="py-2">
                            <button
                              onClick={() => openBioEdit(r)}
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-blue-50 text-blue-700 rounded hover:bg-blue-100 font-medium"
                            >
                              <Edit2 size={11} /> Edit
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="mt-1 text-xs text-gray-400">{bioAdminRecords.length} record(s)</div>
                </DualScrollX>
              )
            )}
          </div>
        </div>
      )}

      {/* Bio-Metric Edit Modal */}
      {bioEditTarget && (
        <DraggableModal title="Edit Bio-Metric Record" onClose={() => setBioEditTarget(null)} maxWidth="max-w-sm">
          <div className="flex justify-end gap-2 pb-3 border-b border-gray-100 mb-4">
            <button onClick={() => setBioEditTarget(null)} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
            <button onClick={handleBioEditSave} disabled={bioEditSaving} className="btn-primary">
              {bioEditSaving ? 'Saving…' : 'Save'}
            </button>
          </div>
          <div className="text-sm text-gray-600 mb-4">
            <span className="font-semibold">{bioEditTarget.full_name ?? bioEditTarget.emp_id_raw}</span>
            <span className="text-gray-400 ml-2">({bioEditTarget.emp_id})</span>
            <div className="text-xs text-gray-400 mt-0.5">{bioEditTarget.date}</div>
          </div>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Sign In (IST)</label>
                <input className="input" type="time" value={bioEditSignIn} onChange={e => setBioEditSignIn(e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Sign Out (IST)</label>
                <input className="input" type="time" value={bioEditSignOut} onChange={e => setBioEditSignOut(e.target.value)} disabled={bioEditClearOut} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
              <input type="checkbox" checked={bioEditClearOut} onChange={e => setBioEditClearOut(e.target.checked)} className="rounded" />
              <span className="text-orange-700 font-medium">Clear Sign-Out</span>
              <span className="text-xs text-gray-400">(remove sign-out time)</span>
            </label>
          </div>
        </DraggableModal>
      )}

      {/* Bio-Metric Manual Create Modal */}
      {bioCreateOpen && (
        <DraggableModal title="Add Manual Bio-Metric Record" onClose={() => setBioCreateOpen(false)} maxWidth="max-w-sm">
          <div className="flex justify-end gap-2 pb-3 border-b border-gray-100 mb-4">
            <button onClick={() => setBioCreateOpen(false)} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
            <button onClick={handleBioCreateSave} disabled={bioCreateSaving} className="btn-primary">
              {bioCreateSaving ? 'Saving…' : 'Create Record'}
            </button>
          </div>
          <p className="text-xs text-gray-500 mb-4">
            Use this when the bio-metric device had a power failure or technical issue and the staff's swipe was not recorded.
          </p>
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Employee</label>
              <select className="input" value={bioCreateUserId} onChange={e => setBioCreateUserId(e.target.value)}>
                <option value="">— Select Employee —</option>
                {staffUsers
                  .slice()
                  .sort((a, b) => a.full_name.localeCompare(b.full_name))
                  .map(u => (
                    <option key={u.id} value={u.id}>{u.full_name} ({u.emp_id})</option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Date</label>
              <input className="input" type="date" value={bioCreateDate} onChange={e => setBioCreateDate(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Sign In (IST)</label>
                <input className="input" type="time" value={bioCreateSignIn} onChange={e => setBioCreateSignIn(e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Sign Out (IST)</label>
                <input className="input" type="time" value={bioCreateSignOut} onChange={e => setBioCreateSignOut(e.target.value)} />
              </div>
            </div>
            <p className="text-xs text-gray-400">Both sign-in and sign-out are optional — enter what's available.</p>
          </div>
        </DraggableModal>
      )}
    </div>
  )
}
