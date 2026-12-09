import { useState, useEffect, useMemo, useRef } from 'react'
import toast from 'react-hot-toast'
import { accountsApi, usersApi } from '../../api'
import { useAuthStore } from '../../store/authStore'
import { Plus, Edit2, X, Printer, Archive, Settings2, ChevronRight, RotateCcw, Trash2, UserPlus, Copy, CheckCircle2, Mail, Eye } from 'lucide-react'
import { DraggableModal } from '../../components/ui/DraggableModal'
import DualScrollX from '../../components/DualScrollX'

interface StaffMember {
  id: number; emp_id: string; full_name: string; department: string; designation?: string
}

interface RevRecord {
  id: number; code: string; rev_head: string; name: string; detail?: string
  doj?: string; amt_committed: number; bid_amount?: number
  inst1?: number; inst1_date?: string; inst2?: number; inst2_date?: string
  inst3?: number; inst3_date?: string; inst4?: number; inst4_date?: string
  bid_inst1?: number; bid_inst1_date?: string; bid_inst2?: number; bid_inst2_date?: string
  bid_inst3?: number; bid_inst3_date?: string; bid_inst4?: number; bid_inst4_date?: string
  total_received: number; bid_total_received: number; ytr: number; bid_ytr?: number
  revenue: number; is_archived: boolean; email?: string; mobile?: string
  lead_owner_id?: number; lead_owner_name?: string; lead_owner_department?: string
  created_at?: string; student_user_id?: number | null
}

interface ExpRecord {
  id: number; code: string; exp_head: string; details?: string
  exp_date: string; amount: number; is_archived: boolean
}

interface CashflowRecord {
  id: number; date: string; description: string; remarks?: string
  amount: number; due_date: string; status: 'Due' | 'Paid'
  flow_type: 'Outflow' | 'Inflow'; is_archived: boolean
}

interface LoanInstallment {
  id: number; returned_date: string; returned_amount: number
}

interface LoanRecord {
  id: number; code: string; loan_type: 'Long Term' | 'Short Term'; details?: string
  in_date: string; loan_amount: number; installments: LoanInstallment[]; total_returned: number
  is_archived: boolean
}

interface RevHead {
  id: number; prefix: string; name: string; is_active: boolean
}

interface ExpHeadChild {
  id: number; code: string; name: string; parent_id: number; is_active: boolean
}
interface ExpHead {
  id: number; code: string; name: string; parent_id: null; is_active: boolean
  children: ExpHeadChild[]
}
interface ExpHeadFlat {
  id: number; code: string; name: string; parent_id: number | null
  is_active: boolean; parent_name: string | null
}

const defaultRevForm = {
  rev_head: '', name: '', detail: '', doj: '',
  amt_committed: '', bid_amount: '',
  inst1_date: '', inst1: '', inst2_date: '', inst2: '',
  inst3_date: '', inst3: '', inst4_date: '', inst4: '',
  bid_inst1_date: '', bid_inst1: '', bid_inst2_date: '', bid_inst2: '',
  bid_inst3_date: '', bid_inst3: '', bid_inst4_date: '', bid_inst4: '',
  email: '', mobile: '',
  lead_owner_id: '',
}

const defaultExpForm = { exp_head: '', details: '', exp_date: '', amount: '' }

const todayISO = () => new Date().toISOString().slice(0, 10)

const defaultCashflowForm = () => ({
  date: todayISO(), description: '', remarks: '', amount: '', due_date: '', status: 'Due' as 'Due' | 'Paid',
  flow_type: 'Outflow' as 'Outflow' | 'Inflow',
})

const defaultLoanForm = () => ({
  loan_type: 'Long Term' as 'Long Term' | 'Short Term', details: '', in_date: todayISO(), loan_amount: '',
})

const defaultLoanInstallmentForm = () => ({ returned_date: todayISO(), returned_amount: '' })

const STUDENT_HEADS = new Set([
  'Training', 'Internship Development', 'College Internship',
  'Interview Support', 'Job Support', 'Placement Support', 'Software Testing',
])

type Period = 'all' | 'daily' | 'week1' | 'week2' | 'week3' | 'week4' | 'monthly' | 'custom'

// Returns true when the record's enrollment date falls within the given range.
// Confirmed Sale (amt_committed) is only shown in the enrollment month, never in a subsequent instalment month.
function isEnrolledInPeriod(r: RevRecord, range: { from: string; to: string } | null): boolean {
  if (!range) return true
  const effectiveDate = r.doj || r.created_at?.slice(0, 10)
  return !!(effectiveDate && effectiveDate >= range.from && effectiveDate <= range.to)
}

function getRevPeriodAmounts(r: RevRecord, range: { from: string; to: string } | null): { received: number; bidReceived: number } {
  if (!range) return { received: r.total_received, bidReceived: r.bid_total_received }
  let received = 0, bidReceived = 0
  const instPairs: [string | undefined, number | undefined][] = [
    [r.inst1_date, r.inst1], [r.inst2_date, r.inst2],
    [r.inst3_date, r.inst3], [r.inst4_date, r.inst4],
  ]
  const bidPairs: [string | undefined, number | undefined][] = [
    [r.bid_inst1_date, r.bid_inst1], [r.bid_inst2_date, r.bid_inst2],
    [r.bid_inst3_date, r.bid_inst3], [r.bid_inst4_date, r.bid_inst4],
  ]
  instPairs.forEach(([d, a]) => { if (d && a && d >= range.from && d <= range.to) received += a })
  bidPairs.forEach(([d, a]) => { if (d && a && d >= range.from && d <= range.to) bidReceived += a })
  return { received, bidReceived }
}

// Loan principal received (In Date) within the period — the "Loan Inflow" side of a loan.
function loanInflowInPeriod(loans: LoanRecord[], range: { from: string; to: string } | null): number {
  return loans.reduce((s, l) => {
    if (range && !(l.in_date >= range.from && l.in_date <= range.to)) return s
    return s + (l.loan_amount || 0)
  }, 0)
}

// Repayment instalments returned within the period — the "Loan Returns" side of a loan.
function loanReturnsInPeriod(loans: LoanRecord[], range: { from: string; to: string } | null): number {
  return loans.reduce((s, l) => s + l.installments.reduce((s2, inst) => {
    if (range && !(inst.returned_date >= range.from && inst.returned_date <= range.to)) return s2
    return s2 + inst.returned_amount
  }, 0), 0)
}

function currentYm(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

// Financial year runs April → March. Returns the 12 months of the FY containing today.
function getFYMonths(): { ym: string; label: string }[] {
  const now = new Date()
  const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1
  const months: { ym: string; label: string }[] = []
  for (let i = 0; i < 12; i++) {
    const d = new Date(fyStartYear, 3 + i, 1)
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    months.push({ ym, label: d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }) })
  }
  return months
}

function getPeriodRange(period: Period, from: string, to: string, monthYm?: string): { from: string; to: string } | null {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const today = fmt(now)
  if (period === 'daily') return { from: today, to: today }
  if (period === 'week1' || period === 'week2' || period === 'week3' || period === 'week4') {
    const y = now.getFullYear()
    const m = now.getMonth() + 1
    const lastDay = new Date(y, now.getMonth() + 1, 0).getDate()
    const ranges: Record<string, [number, number]> = {
      week1: [1, 7],
      week2: [8, 14],
      week3: [15, 21],
      week4: [22, lastDay],
    }
    const [s, e] = ranges[period]
    return {
      from: `${y}-${pad(m)}-${pad(s)}`,
      to: `${y}-${pad(m)}-${pad(Math.min(e, lastDay))}`,
    }
  }
  if (period === 'monthly') {
    const [yy, mm] = (monthYm || currentYm()).split('-').map(Number)
    const from = `${yy}-${pad(mm)}-01`
    const last = new Date(yy, mm, 0)
    return { from, to: fmt(last) }
  }
  if (period === 'custom' && from) return { from, to: to || today }
  return null
}

export default function AccountsPage() {
  const { user } = useAuthStore()
  const role = (user?.role ?? '').toLowerCase()
  const canViewExpenses = ['admin', 'accounts', 'director'].includes(role)
  const canAddRevenue = ['admin', 'manager'].includes(role)
  const canAddExpense = ['admin', 'accounts'].includes(role)
  const canEdit       = ['admin', 'accounts', 'manager'].includes(role)
  const canProvision  = ['admin', 'hr', 'manager'].includes(role)
  const canActions    = canEdit || canProvision

  const [tab, setTab] = useState<'revenue' | 'expenses' | 'loans' | 'cashflow'>('revenue')
  const [revenue, setRevenue] = useState<RevRecord[]>([])
  const [expenses, setExpenses] = useState<ExpRecord[]>([])
  const [loans, setLoans] = useState<LoanRecord[]>([])
  const [cashflow, setCashflow] = useState<CashflowRecord[]>([])
  const [summary, setSummary] = useState<any>(null)
  const [staffList, setStaffList] = useState<StaffMember[]>([])

  // Revenue filters
  const [revPeriod, setRevPeriod] = useState<Period>('all')
  const [revPeriodFrom, setRevPeriodFrom] = useState('')
  const [revPeriodTo, setRevPeriodTo] = useState('')
  const [revMonth, setRevMonth] = useState(currentYm())
  const [revFHead, setRevFHead] = useState('')
  const [revFName, setRevFName] = useState('')
  const [revFDetail, setRevFDetail] = useState('')

  // Expense filters
  const [expPeriod, setExpPeriod] = useState<Period>('all')
  const [expPeriodFrom, setExpPeriodFrom] = useState('')
  const [expPeriodTo, setExpPeriodTo] = useState('')
  const [expMonth, setExpMonth] = useState(currentYm())
  const [expFHead, setExpFHead] = useState('')
  const [expFDetails, setExpFDetails] = useState('')

  // Revenue modal
  const [showRevForm, setShowRevForm] = useState(false)
  const [revForm, setRevForm] = useState(defaultRevForm)
  const [editRevId, setEditRevId] = useState<number | null>(null)
  const [editRevRecord, setEditRevRecord] = useState<RevRecord | null>(null)
  const [revLoading, setRevLoading] = useState(false)

  // Expense modal
  const [showExpForm, setShowExpForm] = useState(false)
  const [expForm, setExpForm] = useState(defaultExpForm)
  const [editExpId, setEditExpId] = useState<number | null>(null)
  const [expLoading, setExpLoading] = useState(false)

  // Cashflow modal
  const [showCashflowForm, setShowCashflowForm] = useState(false)
  const [cashflowForm, setCashflowForm] = useState(defaultCashflowForm())
  const [editCashflowId, setEditCashflowId] = useState<number | null>(null)
  const [cashflowLoading, setCashflowLoading] = useState(false)
  const [showArchivedCashflow, setShowArchivedCashflow] = useState(false)
  const [archivedCashflow, setArchivedCashflow] = useState<CashflowRecord[]>([])
  const [archivedCashflowLoading, setArchivedCashflowLoading] = useState(false)

  // Loans modal
  const [showLoanForm, setShowLoanForm] = useState(false)
  const [loanForm, setLoanForm] = useState(defaultLoanForm())
  const [editLoanId, setEditLoanId] = useState<number | null>(null)
  const [loanLoading, setLoanLoading] = useState(false)
  const [showArchivedLoans, setShowArchivedLoans] = useState(false)
  const [archivedLoans, setArchivedLoans] = useState<LoanRecord[]>([])
  const [archivedLoansLoading, setArchivedLoansLoading] = useState(false)

  // Loan installment modal
  const [showInstallmentForm, setShowInstallmentForm] = useState(false)
  const [installmentForm, setInstallmentForm] = useState(defaultLoanInstallmentForm())
  const [installmentLoanId, setInstallmentLoanId] = useState<number | null>(null)
  const [installmentLoading, setInstallmentLoading] = useState(false)

  // Revenue head dropdown + master state
  const [revHeads, setRevHeads] = useState<RevHead[]>([])
  const [showRevHeadMaster, setShowRevHeadMaster] = useState(false)
  const [allRevHeads, setAllRevHeads] = useState<RevHead[]>([])
  const [allRevHeadsLoading, setAllRevHeadsLoading] = useState(false)
  const [revHeadForm, setRevHeadForm] = useState({ prefix: '', name: '' })
  const [editRevHeadId, setEditRevHeadId] = useState<number | null>(null)
  const [revHeadLoading, setRevHeadLoading] = useState(false)
  const [showRevHeadForm, setShowRevHeadForm] = useState(false)

  // Expense head dropdown state
  const [expHeads, setExpHeads] = useState<ExpHead[]>([])
  const [selParent, setSelParent] = useState('')
  const [selSub, setSelSub] = useState('')

  // Expense Head Master modal state
  const [showHeadMaster, setShowHeadMaster] = useState(false)
  const [allExpHeads, setAllExpHeads] = useState<ExpHeadFlat[]>([])
  const [allHeadsLoading, setAllHeadsLoading] = useState(false)
  const [headForm, setHeadForm] = useState({ name: '', parent_id: '' })
  const [editHeadId, setEditHeadId] = useState<number | null>(null)
  const [headLoading, setHeadLoading] = useState(false)
  const [showHeadForm, setShowHeadForm] = useState(false)

  // Archive panels
  const [showArchivedRev, setShowArchivedRev] = useState(false)
  const [archivedRev, setArchivedRev] = useState<RevRecord[]>([])
  const [archivedRevLoading, setArchivedRevLoading] = useState(false)
  const [showArchivedExp, setShowArchivedExp] = useState(false)
  const [archivedExp, setArchivedExp] = useState<ExpRecord[]>([])
  const [archivedExpLoading, setArchivedExpLoading] = useState(false)

  // Outstanding records modal
  const [showOutstandingModal, setShowOutstandingModal] = useState(false)
  const [outPeriod, setOutPeriod] = useState<Period>('all')
  const [outPeriodFrom, setOutPeriodFrom] = useState('')
  const [outPeriodTo, setOutPeriodTo] = useState('')
  const [outMonth, setOutMonth] = useState(currentYm())
  const [outFHead, setOutFHead] = useState('')
  const [outFName, setOutFName] = useState('')
  const [outFDetail, setOutFDetail] = useState('')

  // Provision student login
  const [showProvisionModal, setShowProvisionModal] = useState(false)
  const [provisionRev, setProvisionRev] = useState<RevRecord | null>(null)
  const [provisionLoading, setProvisionLoading] = useState(false)
  const [provisionResult, setProvisionResult] = useState<{ username: string; password?: string; portal_url?: string } | null>(null)
  const [provisionCopied, setProvisionCopied] = useState(false)

  const load = async () => {
    try {
      const [eRes, rRes, sRes, staffRes, ehRes, rhRes, cfRes, lnRes] = await Promise.all([
        accountsApi.expenses(), accountsApi.revenue(), accountsApi.summary(),
        usersApi.staffList(), accountsApi.expenseHeads(), accountsApi.revenueHeads(),
        accountsApi.cashflow(), accountsApi.loans(),
      ])
      setExpenses(eRes.data)
      setRevenue(rRes.data)
      setSummary(sRes.data)
      setStaffList(staffRes.data)
      setExpHeads(ehRes.data ?? [])
      setRevHeads(rhRes.data ?? [])
      setCashflow(cfRes.data ?? [])
      setLoans(lnRes.data ?? [])
    } catch (err: any) {
      toast.error(err?.response?.data?.detail ?? 'Failed to load accounts data')
    }
  }

  const loadAllRevHeads = async () => {
    setAllRevHeadsLoading(true)
    try {
      const res = await accountsApi.revenueHeadsAll()
      setAllRevHeads(res.data ?? [])
    } catch { /* silent */ } finally { setAllRevHeadsLoading(false) }
  }

  const loadAllHeads = async () => {
    setAllHeadsLoading(true)
    try {
      const res = await accountsApi.expenseHeadsAll()
      setAllExpHeads(res.data ?? [])
    } catch { /* silent */ } finally { setAllHeadsLoading(false) }
  }

  useEffect(() => { load() }, [])

  const fmtINR = (n: number) =>
    'Rs ' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n || 0)

  const daysUntil = (dueDate: string): number => {
    const due = new Date(dueDate + 'T00:00:00')
    const today = new Date(); today.setHours(0, 0, 0, 0)
    return Math.round((due.getTime() - today.getTime()) / 86400000)
  }

  const dueInLabel = (rec: CashflowRecord): string => {
    if (rec.status === 'Paid') return '—'
    const d = daysUntil(rec.due_date)
    if (d < 0) return `Overdue by ${Math.abs(d)}d`
    if (d === 0) return 'Today'
    return `${d}d`
  }

  // ── Filtered Revenue ────────────────────────────────────────────
  const revRange = useMemo(
    () => getPeriodRange(revPeriod, revPeriodFrom, revPeriodTo, revMonth),
    [revPeriod, revPeriodFrom, revPeriodTo, revMonth]
  )

  const filteredRevenue = useMemo(() => {
    let data = revenue

    // When period is active: include records enrolled in period OR that had any instalment received in period.
    // This ensures a June-enrolled student's July instalment shows in the July view.
    if (revRange) {
      data = data.filter(r => {
        const effectiveDate = r.doj || r.created_at?.slice(0, 10)
        if (effectiveDate && effectiveDate >= revRange.from && effectiveDate <= revRange.to) return true
        const allInstDates = [
          r.inst1_date, r.inst2_date, r.inst3_date, r.inst4_date,
          r.bid_inst1_date, r.bid_inst2_date, r.bid_inst3_date, r.bid_inst4_date,
        ]
        return allInstDates.some(d => d && d >= revRange.from && d <= revRange.to)
      })
    }

    // Separate field filters
    if (revFHead.trim())
      data = data.filter(r => r.rev_head.toLowerCase().includes(revFHead.toLowerCase().trim()))
    if (revFName.trim())
      data = data.filter(r => r.name.toLowerCase().includes(revFName.toLowerCase().trim()))
    if (revFDetail.trim())
      data = data.filter(r => (r.detail || '').toLowerCase().includes(revFDetail.toLowerCase().trim()))

    return data
  }, [revenue, revRange, revFHead, revFName, revFDetail])

  const revTotals = useMemo(() => ({
    // amt_committed counts only records enrolled in the period — not records that merely had an instalment in the period
    amt_committed:      filteredRevenue.reduce((s, r) => isEnrolledInPeriod(r, revRange) ? s + r.amt_committed : s, 0),
    // Receipt: only instalments whose payment date falls within the selected period
    total_received:     filteredRevenue.reduce((s, r) => s + getRevPeriodAmounts(r, revRange).received, 0),
    ytr:                filteredRevenue.reduce((s, r) => s + r.ytr, 0),
    bid_amount:         filteredRevenue.reduce((s, r) => isEnrolledInPeriod(r, revRange) ? s + (r.bid_amount || 0) : s, 0),
    bid_total_received: filteredRevenue.reduce((s, r) => s + getRevPeriodAmounts(r, revRange).bidReceived, 0),
    bid_ytr:            filteredRevenue.reduce((s, r) => s + (r.bid_ytr || 0), 0),
    revenue:            filteredRevenue.reduce((s, r) => {
      if (!revRange) return s + (r.revenue || 0)
      const { received, bidReceived } = getRevPeriodAmounts(r, revRange)
      return s + received + bidReceived
    }, 0),
  }), [filteredRevenue, revRange])

  const allRevTotals = useMemo(() => ({
    amt_committed:      revenue.reduce((s, r) => s + r.amt_committed, 0),
    total_received:     revenue.reduce((s, r) => s + r.total_received, 0),
    ytr:                revenue.reduce((s, r) => s + r.ytr, 0),
    bid_amount:         revenue.reduce((s, r) => s + (r.bid_amount || 0), 0),
    bid_total_received: revenue.reduce((s, r) => s + (r.bid_total_received || 0), 0),
    bid_ytr:            revenue.reduce((s, r) => s + (r.bid_ytr || 0), 0),
    revenue:            revenue.reduce((s, r) => s + (r.revenue || 0), 0),
  }), [revenue])

  // Outstanding = Total Confirmed Sales − Total Revenue
  const outstandingTotal = allRevTotals.amt_committed - (summary?.total_revenue || 0)

  const outRange = useMemo(
    () => getPeriodRange(outPeriod, outPeriodFrom, outPeriodTo, outMonth),
    [outPeriod, outPeriodFrom, outPeriodTo, outMonth]
  )

  const outstandingRecords = useMemo(() => {
    let data = revenue.filter(r => Math.round(r.amt_committed - r.total_received) > 0)

    if (outRange) {
      data = data.filter(r => {
        const effectiveDate = r.doj || r.created_at?.slice(0, 10)
        if (effectiveDate && effectiveDate >= outRange.from && effectiveDate <= outRange.to) return true
        const allInstDates = [
          r.inst1_date, r.inst2_date, r.inst3_date, r.inst4_date,
          r.bid_inst1_date, r.bid_inst2_date, r.bid_inst3_date, r.bid_inst4_date,
        ]
        return allInstDates.some(d => d && d >= outRange.from && d <= outRange.to)
      })
    }

    if (outFHead.trim())
      data = data.filter(r => r.rev_head.toLowerCase().includes(outFHead.toLowerCase().trim()))
    if (outFName.trim())
      data = data.filter(r => r.name.toLowerCase().includes(outFName.toLowerCase().trim()))
    if (outFDetail.trim())
      data = data.filter(r => (r.detail || '').toLowerCase().includes(outFDetail.toLowerCase().trim()))

    return data.sort((a, b) => (b.amt_committed - b.total_received) - (a.amt_committed - a.total_received))
  }, [revenue, outRange, outFHead, outFName, outFDetail])

  const hasOutFilters = outPeriod !== 'all' || outFHead || outFName || outFDetail
  const clearOutFilters = () => {
    setOutPeriod('all'); setOutPeriodFrom(''); setOutPeriodTo(''); setOutMonth(currentYm())
    setOutFHead(''); setOutFName(''); setOutFDetail('')
  }

  // ── Filtered Expenses ───────────────────────────────────────────
  const filteredExpenses = useMemo(() => {
    let data = expenses

    const range = getPeriodRange(expPeriod, expPeriodFrom, expPeriodTo, expMonth)
    if (range) {
      data = data.filter(e => e.exp_date >= range.from && e.exp_date <= range.to)
    }

    if (expFHead.trim())
      data = data.filter(e => e.exp_head.toLowerCase().includes(expFHead.toLowerCase().trim()))
    if (expFDetails.trim())
      data = data.filter(e => (e.details || '').toLowerCase().includes(expFDetails.toLowerCase().trim()))
    return data
  }, [expenses, expPeriod, expPeriodFrom, expPeriodTo, expMonth, expFHead, expFDetails])

  const expTotal = useMemo(() =>
    filteredExpenses.reduce((s, e) => s + e.amount, 0), [filteredExpenses])

  const allExpTotal = useMemo(() =>
    expenses.reduce((s, e) => s + e.amount, 0), [expenses])

  // Period-filtered expense total (for summary card sub-line)
  const expPeriodTotal = useMemo(() => {
    const range = getPeriodRange(revPeriod, revPeriodFrom, revPeriodTo, revMonth)
    if (!range) return null
    return expenses
      .filter(e => e.exp_date >= range.from && e.exp_date <= range.to)
      .reduce((s, e) => s + e.amount, 0)
  }, [expenses, revPeriod, revPeriodFrom, revPeriodTo, revMonth])

  const periodNetValue = expPeriodTotal !== null
    ? revTotals.revenue - expPeriodTotal
    : null

  const periodLabel = useMemo(() => {
    if (revPeriod === 'all') return ''
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const fmt = (d: string) => {
      const dt = new Date(d + 'T00:00:00')
      return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    }
    if (revPeriod === 'daily') {
      const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
      return `Today · ${fmt(today)}`
    }
    if (revPeriod === 'week1' || revPeriod === 'week2' || revPeriod === 'week3' || revPeriod === 'week4') {
      const weekNum = revPeriod.replace('week', '')
      const range = getPeriodRange(revPeriod, '', '')!
      return `Week ${weekNum} · ${fmt(range.from)} – ${fmt(range.to)}`
    }
    if (revPeriod === 'monthly') {
      const [yy, mm] = revMonth.split('-').map(Number)
      return new Date(yy, mm - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
    }
    if (revPeriod === 'custom' && revPeriodFrom) {
      const to = revPeriodTo || `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
      return `${fmt(revPeriodFrom)} – ${fmt(to)}`
    }
    return ''
  }, [revPeriod, revPeriodFrom, revPeriodTo, revMonth])

  const expPeriodLabel = useMemo(() => {
    if (expPeriod === 'all') return ''
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const fmt = (d: string) => {
      const dt = new Date(d + 'T00:00:00')
      return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    }
    if (expPeriod === 'daily') {
      const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
      return `Today · ${fmt(today)}`
    }
    if (expPeriod === 'week1' || expPeriod === 'week2' || expPeriod === 'week3' || expPeriod === 'week4') {
      const weekNum = expPeriod.replace('week', '')
      const range = getPeriodRange(expPeriod, '', '')!
      return `Week ${weekNum} · ${fmt(range.from)} – ${fmt(range.to)}`
    }
    if (expPeriod === 'monthly') {
      const [yy, mm] = expMonth.split('-').map(Number)
      return new Date(yy, mm - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
    }
    if (expPeriod === 'custom' && expPeriodFrom) {
      const to = expPeriodTo || `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
      return `${fmt(expPeriodFrom)} – ${fmt(to)}`
    }
    return ''
  }, [expPeriod, expPeriodFrom, expPeriodTo, expMonth])

  // Revenue received in the expense period (for Net card driven by expPeriod)
  const expPeriodRevReceived = useMemo(() => {
    const range = getPeriodRange(expPeriod, expPeriodFrom, expPeriodTo, expMonth)
    if (!range) return null
    return revenue
      .filter(r => {
        const d = r.doj || r.created_at?.slice(0, 10)
        return d && d >= range.from && d <= range.to
      })
      .reduce((s, r) => s + (r.revenue || 0), 0)
  }, [revenue, expPeriod, expPeriodFrom, expPeriodTo, expMonth])

  const expPeriodNetValue = expPeriodRevReceived !== null ? expPeriodRevReceived - expTotal : null

  // ── Loans totals (for the Inflow / Outflow / Net Profit dashboard cards) ──
  const expRange = useMemo(
    () => getPeriodRange(expPeriod, expPeriodFrom, expPeriodTo, expMonth),
    [expPeriod, expPeriodFrom, expPeriodTo, expMonth]
  )

  const allLoanTotals = useMemo(() => ({
    inflow: loans.reduce((s, l) => s + (l.loan_amount || 0), 0),
    returns: loans.reduce((s, l) => s + l.total_returned, 0),
  }), [loans])

  // Dashboard cards follow whichever period filter is active — Revenue tab's takes
  // precedence, then Expenses tab's — same precedence the Net/Gross Profit card uses.
  const loanInflowPeriod = useMemo(() => {
    if (periodLabel) return loanInflowInPeriod(loans, revRange)
    if (expPeriodLabel) return loanInflowInPeriod(loans, expRange)
    return null
  }, [loans, periodLabel, expPeriodLabel, revRange, expRange])

  const loanReturnsPeriod = useMemo(() => {
    if (periodLabel) return loanReturnsInPeriod(loans, revRange)
    if (expPeriodLabel) return loanReturnsInPeriod(loans, expRange)
    return null
  }, [loans, periodLabel, expPeriodLabel, revRange, expRange])

  const dashRevenuePeriod = periodLabel ? revTotals.revenue : (expPeriodLabel ? expPeriodRevReceived : null)
  const dashExpensePeriod = periodLabel ? expPeriodTotal : (expPeriodLabel ? expTotal : null)
  const dashGrossProfitPeriod = periodLabel ? periodNetValue : (expPeriodLabel ? expPeriodNetValue : null)
  const dashPeriodLabel = periodLabel || expPeriodLabel

  const inflowPeriodValue = (dashRevenuePeriod !== null && loanInflowPeriod !== null) ? dashRevenuePeriod + loanInflowPeriod : null
  const outflowPeriodValue = (dashExpensePeriod !== null && loanReturnsPeriod !== null) ? dashExpensePeriod + loanReturnsPeriod : null
  const netProfitPeriodValue = (dashGrossProfitPeriod !== null && loanReturnsPeriod !== null) ? dashGrossProfitPeriod - loanReturnsPeriod : null

  const hasRevFilters = revPeriod !== 'all' || revFHead || revFName || revFDetail
  const hasExpFilters = expPeriod !== 'all' || expFHead || expFDetails

  // ── Synced horizontal scroll bar ────────────────────────────────
  const revTableRef = useRef<HTMLDivElement>(null)
  const expTableRef = useRef<HTMLDivElement>(null)
  const topScrollRef = useRef<HTMLDivElement>(null)
  const bottomScrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const topEl = topScrollRef.current
    const bottomEl = bottomScrollRef.current
    const tableEl = tab === 'revenue' ? revTableRef.current : expTableRef.current
    if (!topEl || !tableEl || !bottomEl) return
    let syncing = false
    const onTop = () => { if (!syncing) { syncing = true; tableEl.scrollLeft = topEl.scrollLeft; bottomEl.scrollLeft = topEl.scrollLeft; syncing = false } }
    const onBottom = () => { if (!syncing) { syncing = true; tableEl.scrollLeft = bottomEl.scrollLeft; topEl.scrollLeft = bottomEl.scrollLeft; syncing = false } }
    const onTable = () => { if (!syncing) { syncing = true; topEl.scrollLeft = tableEl.scrollLeft; bottomEl.scrollLeft = tableEl.scrollLeft; syncing = false } }
    topEl.addEventListener('scroll', onTop)
    bottomEl.addEventListener('scroll', onBottom)
    tableEl.addEventListener('scroll', onTable)
    return () => {
      topEl.removeEventListener('scroll', onTop)
      bottomEl.removeEventListener('scroll', onBottom)
      tableEl.removeEventListener('scroll', onTable)
    }
  }, [tab])

  const clearRevFilters = () => {
    setRevPeriod('all'); setRevPeriodFrom(''); setRevPeriodTo(''); setRevMonth(currentYm())
    setRevFHead(''); setRevFName(''); setRevFDetail('')
  }
  const clearExpFilters = () => {
    setExpPeriod('all'); setExpPeriodFrom(''); setExpPeriodTo(''); setExpMonth(currentYm())
    setExpFHead(''); setExpFDetails('')
  }

  // ── Archive helpers ──────────────────────────────────────────────
  const loadArchivedRev = async () => {
    setArchivedRevLoading(true)
    try {
      const res = await accountsApi.revenue({ include_archived: true })
      setArchivedRev(res.data.filter((r: RevRecord) => r.is_archived))
    } catch { /* silent */ } finally { setArchivedRevLoading(false) }
  }

  const loadArchivedExp = async () => {
    setArchivedExpLoading(true)
    try {
      const res = await accountsApi.expenses({ include_archived: true })
      setArchivedExp(res.data.filter((e: ExpRecord) => e.is_archived))
    } catch { /* silent */ } finally { setArchivedExpLoading(false) }
  }

  const loadArchivedCashflow = async () => {
    setArchivedCashflowLoading(true)
    try {
      const res = await accountsApi.cashflow({ include_archived: true })
      setArchivedCashflow(res.data.filter((c: CashflowRecord) => c.is_archived))
    } catch { /* silent */ } finally { setArchivedCashflowLoading(false) }
  }

  const toggleArchivedCashflow = () => {
    const next = !showArchivedCashflow
    setShowArchivedCashflow(next)
    if (next) loadArchivedCashflow()
  }

  const loadArchivedLoans = async () => {
    setArchivedLoansLoading(true)
    try {
      const res = await accountsApi.loans({ include_archived: true })
      setArchivedLoans(res.data.filter((l: LoanRecord) => l.is_archived))
    } catch { /* silent */ } finally { setArchivedLoansLoading(false) }
  }

  const toggleArchivedLoans = () => {
    const next = !showArchivedLoans
    setShowArchivedLoans(next)
    if (next) loadArchivedLoans()
  }

  const toggleArchivedRev = () => {
    const next = !showArchivedRev
    setShowArchivedRev(next)
    if (next) loadArchivedRev()
  }

  const toggleArchivedExp = () => {
    const next = !showArchivedExp
    setShowArchivedExp(next)
    if (next) loadArchivedExp()
  }

  const handleArchiveRev = async (r: RevRecord) => {
    try {
      await accountsApi.archiveRevenue(r.id)
      toast.success('Revenue record archived')
      await load()
      if (showArchivedRev) loadArchivedRev()
    } catch { toast.error('Failed to archive') }
  }

  const handleRestoreRev = async (r: RevRecord) => {
    try {
      await accountsApi.restoreRevenue(r.id)
      toast.success('Revenue record restored')
      await load()
      loadArchivedRev()
    } catch { toast.error('Failed to restore') }
  }

  const handleDeleteRev = async (r: RevRecord) => {
    if (!confirm(`Permanently delete "${r.name}"? This cannot be undone.`)) return
    try {
      await accountsApi.deleteRevenue(r.id)
      toast.success('Revenue record deleted')
      loadArchivedRev()
    } catch { toast.error('Failed to delete') }
  }

  const handleArchiveExp = async (e: ExpRecord) => {
    try {
      await accountsApi.archiveExpense(e.id)
      toast.success('Expense archived')
      await load()
      if (showArchivedExp) loadArchivedExp()
    } catch { toast.error('Failed to archive') }
  }

  const handleRestoreExp = async (e: ExpRecord) => {
    try {
      await accountsApi.restoreExpense(e.id)
      toast.success('Expense restored')
      await load()
      loadArchivedExp()
    } catch { toast.error('Failed to restore') }
  }

  const handleDeleteExp = async (e: ExpRecord) => {
    if (!confirm(`Permanently delete expense "${e.code}"? This cannot be undone.`)) return
    try {
      await accountsApi.deleteExpense(e.id)
      toast.success('Expense deleted')
      loadArchivedExp()
    } catch { toast.error('Failed to delete') }
  }

  const handleArchiveCashflow = async (c: CashflowRecord) => {
    try {
      await accountsApi.archiveCashflow(c.id)
      toast.success('Cashflow item archived')
      await load()
      if (showArchivedCashflow) loadArchivedCashflow()
    } catch { toast.error('Failed to archive') }
  }

  const handleRestoreCashflow = async (c: CashflowRecord) => {
    try {
      await accountsApi.restoreCashflow(c.id)
      toast.success('Cashflow item restored')
      await load()
      loadArchivedCashflow()
    } catch { toast.error('Failed to restore') }
  }

  const handleDeleteCashflow = async (c: CashflowRecord) => {
    if (!confirm(`Permanently delete "${c.description}"? This cannot be undone.`)) return
    try {
      await accountsApi.deleteCashflow(c.id)
      toast.success('Cashflow item deleted')
      loadArchivedCashflow()
    } catch { toast.error('Failed to delete') }
  }

  const handleArchiveLoan = async (l: LoanRecord) => {
    try {
      await accountsApi.archiveLoan(l.id)
      toast.success('Loan archived')
      await load()
      if (showArchivedLoans) loadArchivedLoans()
    } catch { toast.error('Failed to archive') }
  }

  const handleRestoreLoan = async (l: LoanRecord) => {
    try {
      await accountsApi.restoreLoan(l.id)
      toast.success('Loan restored')
      await load()
      loadArchivedLoans()
    } catch { toast.error('Failed to restore') }
  }

  const handleDeleteLoan = async (l: LoanRecord) => {
    if (!confirm(`Permanently delete loan "${l.code}"? This cannot be undone.`)) return
    try {
      await accountsApi.deleteLoan(l.id)
      toast.success('Loan deleted')
      loadArchivedLoans()
    } catch { toast.error('Failed to delete') }
  }

  // ── Revenue CRUD ────────────────────────────────────────────────
  const openAddRev = () => { setRevForm(defaultRevForm); setEditRevId(null); setEditRevRecord(null); setShowRevForm(true) }

  const openEditRev = (r: RevRecord) => {
    setRevForm({
      rev_head: r.rev_head, name: r.name, detail: r.detail || '', doj: r.doj || '',
      amt_committed: String(r.amt_committed || ''),
      bid_amount:    r.bid_amount != null ? String(r.bid_amount) : '',
      inst1_date: r.inst1_date || '', inst1: r.inst1 != null ? String(r.inst1) : '',
      inst2_date: r.inst2_date || '', inst2: r.inst2 != null ? String(r.inst2) : '',
      inst3_date: r.inst3_date || '', inst3: r.inst3 != null ? String(r.inst3) : '',
      inst4_date: r.inst4_date || '', inst4: r.inst4 != null ? String(r.inst4) : '',
      bid_inst1_date: r.bid_inst1_date || '', bid_inst1: r.bid_inst1 != null ? String(r.bid_inst1) : '',
      bid_inst2_date: r.bid_inst2_date || '', bid_inst2: r.bid_inst2 != null ? String(r.bid_inst2) : '',
      bid_inst3_date: r.bid_inst3_date || '', bid_inst3: r.bid_inst3 != null ? String(r.bid_inst3) : '',
      bid_inst4_date: r.bid_inst4_date || '', bid_inst4: r.bid_inst4 != null ? String(r.bid_inst4) : '',
      email: r.email || '', mobile: r.mobile || '',
      lead_owner_id: r.lead_owner_id != null ? String(r.lead_owner_id) : '',
    })
    setEditRevId(r.id)
    setEditRevRecord(r)
    setShowRevForm(true)
  }

  const handlePrintBill = async (r: RevRecord, instNo: 1 | 2 | 3 | 4) => {
    const instAmt = r[`inst${instNo}` as keyof RevRecord] as number | undefined
    const instDate = r[`inst${instNo}_date` as keyof RevRecord] as string | undefined
    if (!instAmt) return
    try {
      const res = await accountsApi.getOrCreateReceipt(r.id, instNo)
      const receiptNo = res.data.receipt_no
      const logoUrl = window.location.origin + '/gudbro-merp-logo-white.png'
      const fmt = (n: number) =>
        'Rs ' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n || 0)
      const fmtDate = (d?: string) => d
        ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
        : '—'
      const amtPending = r.amt_committed - r.total_received

      const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8"/>
<title>Receipt ${receiptNo}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, sans-serif; font-size: 13px; color: #222; background: #fff; }
  .page { width: 720px; margin: 0 auto; padding: 0; }
  .header { display: flex; align-items: stretch; border-bottom: 2px solid #1a237e; }
  .header-logo { background: #1a237e; padding: 16px 24px; display: flex; align-items: center; }
  .header-logo img { height: 52px; object-fit: contain; }
  .header-title { flex: 1; display: flex; align-items: center; justify-content: center; font-size: 28px; font-weight: bold; letter-spacing: 6px; text-transform: uppercase; color: #000; padding: 16px 24px; }
  .body { padding: 28px 36px; }
  .meta { display: flex; justify-content: space-between; margin-bottom: 20px; padding-bottom: 12px; border-bottom: 1.5px solid #e0e0e0; }
  .meta span { font-size: 13px; }
  .meta .label { font-weight: bold; color: #555; }
  .field { margin-bottom: 10px; }
  .field-row { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 10px; }
  .field-row .label { font-weight: bold; color: #555; }
  .field-center { text-align: center; color: #333; }
  .name { font-size: 16px; font-weight: bold; margin-bottom: 14px; padding-bottom: 10px; border-bottom: 1px dashed #ccc; }
  .revrow { display: flex; justify-content: space-between; margin-bottom: 14px; padding-bottom: 10px; border-bottom: 1px dashed #ccc; font-size: 14px; }
  .revrow .rev-head { font-weight: bold; color: #1a237e; }
  .revrow .detail { color: #555; font-style: italic; }
  .amounts { background: #f5f7ff; border-radius: 8px; padding: 16px 20px; margin-bottom: 18px; }
  .amt-row { display: flex; justify-content: space-between; padding: 5px 0; font-size: 13px; }
  .amt-row.bill { font-size: 15px; font-weight: bold; color: #1a237e; border-top: 1px solid #c5cae9; margin-top: 6px; padding-top: 10px; }
  .amt-row.pending { color: #c62828; }
  .note { font-size: 11.5px; color: #888; font-style: italic; padding: 10px 0; border-top: 1px dashed #ddd; margin-bottom: 20px; }
  .footer { border-top: 2px solid #1a237e; padding-top: 14px; text-align: center; color: #444; font-size: 12px; line-height: 1.8; }
  .footer .company { font-weight: bold; font-size: 13px; color: #1a237e; }
  @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style>
</head>
<body>
<div class="page">
  <div class="header">
    <div class="header-logo"><img src="${logoUrl}" alt="gudBro mERP" /></div>
    <div class="header-title">Receipt</div>
  </div>
  <div class="body">
    <div class="meta">
      <span><span class="label">Receipt No:</span> ${receiptNo}</span>
      <span><span class="label">Date:</span> ${fmtDate(instDate)}</span>
    </div>
    <div style="font-size:12px;color:#555;margin-bottom:6px;">IAT Reference: <span style="font-weight:bold;color:#1a237e;font-family:monospace;">${r.code}</span></div>
    <div class="name" style="display:flex;justify-content:space-between;align-items:baseline;">
      <span>Name: ${r.name}</span>
      ${r.mobile ? `<span style="font-size:12px;font-weight:normal;color:#555;">Mobile: ${r.mobile}</span>` : ''}
    </div>
    <div class="revrow">
      <span class="rev-head">${r.rev_head}</span>
      ${r.detail ? `<span class="detail">${r.detail}</span>` : ''}
    </div>
    <div class="amounts">
      <div class="amt-row">
        <span>Confirmed Sale:</span>
        <span>${fmt(r.amt_committed)}</span>
      </div>
      <div class="amt-row bill">
        <span>Bill Amount (Inst ${instNo}):</span>
        <span>${fmt(instAmt)}</span>
      </div>
      <div class="amt-row pending">
        <span>Amount Pending:</span>
        <span>${fmt(amtPending)}</span>
      </div>
    </div>
    <div class="note">Note: Amount paid will not be refunded</div>
    <div class="footer">
      <div class="company">Ibhan Agile Talent Technologies Pvt. Ltd.</div>
      <div>RV Tower, 10, GST Road, Guindy Industrial Estate, Chennai 600032</div>
    </div>
  </div>
</div>
</body>
</html>`

      const win = window.open('', '_blank', 'width=820,height=900,scrollbars=yes')
      if (!win) { toast.error('Allow pop-ups to print bills'); return }
      win.document.write(html)
      win.document.close()
      win.focus()
      setTimeout(() => win.print(), 600)
    } catch {
      toast.error('Failed to generate receipt')
    }
  }

  const handleRevSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!revForm.rev_head || !revForm.name) { toast.error('Rev Head and Name are required'); return }
    setRevLoading(true)
    const f = revForm
    const payload = {
      rev_head: f.rev_head, name: f.name,
      detail:         f.detail || undefined,
      doj:            f.doj || undefined,
      amt_committed:  parseFloat(f.amt_committed) || 0,
      bid_amount:     f.bid_amount ? parseFloat(f.bid_amount) : undefined,
      inst1:          f.inst1 ? parseFloat(f.inst1) : undefined,
      inst1_date:     f.inst1_date || undefined,
      inst2:          f.inst2 ? parseFloat(f.inst2) : undefined,
      inst2_date:     f.inst2_date || undefined,
      inst3:          f.inst3 ? parseFloat(f.inst3) : undefined,
      inst3_date:     f.inst3_date || undefined,
      inst4:          f.inst4 ? parseFloat(f.inst4) : undefined,
      inst4_date:     f.inst4_date || undefined,
      bid_inst1:      f.bid_inst1 ? parseFloat(f.bid_inst1) : undefined,
      bid_inst1_date: f.bid_inst1_date || undefined,
      bid_inst2:      f.bid_inst2 ? parseFloat(f.bid_inst2) : undefined,
      bid_inst2_date: f.bid_inst2_date || undefined,
      bid_inst3:      f.bid_inst3 ? parseFloat(f.bid_inst3) : undefined,
      bid_inst3_date: f.bid_inst3_date || undefined,
      bid_inst4:      f.bid_inst4 ? parseFloat(f.bid_inst4) : undefined,
      bid_inst4_date: f.bid_inst4_date || undefined,
      email:          f.email || undefined,
      mobile:         f.mobile || undefined,
      lead_owner_id:  f.lead_owner_id ? parseInt(f.lead_owner_id) : undefined,
    }
    try {
      if (editRevId) {
        await accountsApi.updateRevenue(editRevId, payload)
        toast.success('Revenue record updated')
      } else {
        await accountsApi.createRevenue(payload)
        toast.success('Revenue record created')
      }
      setShowRevForm(false)
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed')
    } finally { setRevLoading(false) }
  }

  // ── Expense CRUD ────────────────────────────────────────────────
  const openAddExp = () => {
    setExpForm({ ...defaultExpForm })
    setSelParent('')
    setSelSub('')
    setEditExpId(null)
    setShowExpForm(true)
  }

  const openEditExp = (rec: ExpRecord) => {
    setExpForm({
      exp_head: rec.exp_head, details: rec.details || '', exp_date: rec.exp_date,
      amount: String(rec.amount),
    })
    setEditExpId(rec.id)
    // Try to pre-select from stored exp_head value
    if (rec.exp_head.includes(' > ')) {
      const [parentName, subName] = rec.exp_head.split(' > ')
      const parent = expHeads.find(h => h.name === parentName)
      if (parent) {
        setSelParent(String(parent.id))
        const sub = parent.children.find(c => c.name === subName)
        setSelSub(sub ? String(sub.id) : '')
      } else { setSelParent(''); setSelSub('') }
    } else {
      const parent = expHeads.find(h => h.name === rec.exp_head)
      setSelParent(parent ? String(parent.id) : '')
      setSelSub('')
    }
    setShowExpForm(true)
  }

  const handleExpSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!expForm.exp_date) { toast.error('Date is required'); return }
    const parentHead = expHeads.find(h => h.id === parseInt(selParent))
    if (!parentHead) { toast.error('Select an expense head'); return }
    const hasChildren = parentHead.children.length > 0
    if (hasChildren && !selSub) { toast.error('Select a sub-category'); return }
    const subHead = hasChildren ? parentHead.children.find(c => c.id === parseInt(selSub)) : null
    const exp_head = subHead ? `${parentHead.name} > ${subHead.name}` : parentHead.name
    setExpLoading(true)
    try {
      const payload = {
        exp_head,
        details:  expForm.details || undefined,
        exp_date: expForm.exp_date,
        amount:   parseFloat(expForm.amount) || 0,
      }
      if (editExpId) {
        await accountsApi.updateExpense(editExpId, payload)
        toast.success('Expense updated')
      } else {
        await accountsApi.createExpense(payload)
        toast.success('Expense created')
      }
      setShowExpForm(false)
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed')
    } finally { setExpLoading(false) }
  }

  // ── Cashflow CRUD ────────────────────────────────────────────────
  const openEditCashflow = (rec: CashflowRecord) => {
    setCashflowForm({
      date: rec.date, description: rec.description, remarks: rec.remarks || '',
      amount: String(rec.amount), due_date: rec.due_date, status: rec.status,
      flow_type: rec.flow_type,
    })
    setEditCashflowId(rec.id)
    setShowCashflowForm(true)
  }

  const openAddCashflowType = (flowType: 'Outflow' | 'Inflow') => {
    setCashflowForm({ ...defaultCashflowForm(), flow_type: flowType })
    setEditCashflowId(null)
    setShowCashflowForm(true)
  }

  const handleCashflowSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!cashflowForm.date) { toast.error('Date is required'); return }
    if (!cashflowForm.description.trim()) { toast.error('Description is required'); return }
    if (!cashflowForm.due_date) { toast.error('Due Date is required'); return }
    setCashflowLoading(true)
    try {
      const payload = {
        date: cashflowForm.date,
        description: cashflowForm.description.trim(),
        remarks: cashflowForm.remarks || undefined,
        amount: parseFloat(cashflowForm.amount) || 0,
        due_date: cashflowForm.due_date,
        status: cashflowForm.status,
        flow_type: cashflowForm.flow_type,
      }
      if (editCashflowId) {
        await accountsApi.updateCashflow(editCashflowId, payload)
        toast.success('Cashflow item updated')
      } else {
        await accountsApi.createCashflow(payload)
        toast.success('Cashflow item created')
      }
      setShowCashflowForm(false)
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed')
    } finally { setCashflowLoading(false) }
  }

  // ── Loans CRUD ────────────────────────────────────────────────────
  const openAddLoan = () => { setLoanForm(defaultLoanForm()); setEditLoanId(null); setShowLoanForm(true) }

  const openEditLoan = (l: LoanRecord) => {
    setLoanForm({ loan_type: l.loan_type, details: l.details || '', in_date: l.in_date, loan_amount: String(l.loan_amount) })
    setEditLoanId(l.id)
    setShowLoanForm(true)
  }

  const handleLoanSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!loanForm.in_date) { toast.error('In Date is required'); return }
    setLoanLoading(true)
    try {
      const payload = {
        loan_type: loanForm.loan_type,
        details: loanForm.details || undefined,
        in_date: loanForm.in_date,
        loan_amount: parseFloat(loanForm.loan_amount) || 0,
      }
      if (editLoanId) {
        await accountsApi.updateLoan(editLoanId, payload)
        toast.success('Loan updated')
      } else {
        await accountsApi.createLoan(payload)
        toast.success('Loan created')
      }
      setShowLoanForm(false)
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed')
    } finally { setLoanLoading(false) }
  }

  const openAddInstallment = (loanId: number) => {
    setInstallmentForm(defaultLoanInstallmentForm())
    setInstallmentLoanId(loanId)
    setShowInstallmentForm(true)
  }

  const handleInstallmentSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!installmentLoanId) return
    if (!installmentForm.returned_date) { toast.error('Returned Date is required'); return }
    if (!installmentForm.returned_amount) { toast.error('Returned Amount is required'); return }
    setInstallmentLoading(true)
    try {
      await accountsApi.addLoanInstallment(installmentLoanId, {
        returned_date: installmentForm.returned_date,
        returned_amount: parseFloat(installmentForm.returned_amount) || 0,
      })
      toast.success('Instalment added')
      setShowInstallmentForm(false)
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed')
    } finally { setInstallmentLoading(false) }
  }

  const handleDeleteInstallment = async (loanId: number, instId: number) => {
    if (!confirm('Remove this instalment? This cannot be undone.')) return
    try {
      await accountsApi.deleteLoanInstallment(loanId, instId)
      toast.success('Instalment removed')
      await load()
    } catch { toast.error('Failed to remove instalment') }
  }

  // ── Expense Head Master CRUD ─────────────────────────────────────
  const openAddHead = () => { setHeadForm({ name: '', parent_id: '' }); setEditHeadId(null); setShowHeadForm(true) }
  const openEditHead = (h: ExpHeadFlat) => { setHeadForm({ name: h.name, parent_id: h.parent_id ? String(h.parent_id) : '' }); setEditHeadId(h.id); setShowHeadForm(true) }

  const handleHeadSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!headForm.name.trim()) { toast.error('Name is required'); return }
    setHeadLoading(true)
    try {
      const payload = { name: headForm.name.trim(), parent_id: headForm.parent_id ? parseInt(headForm.parent_id) : null }
      if (editHeadId) {
        await accountsApi.updateExpenseHead(editHeadId, payload)
        toast.success('Expense head updated')
      } else {
        await accountsApi.createExpenseHead(payload)
        toast.success('Expense head added')
      }
      setShowHeadForm(false)
      await Promise.all([loadAllHeads(), load()])
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed')
    } finally { setHeadLoading(false) }
  }

  const handleToggleHead = async (h: ExpHeadFlat) => {
    try {
      await accountsApi.updateExpenseHead(h.id, { is_active: !h.is_active })
      toast.success(h.is_active ? 'Head deactivated' : 'Head activated')
      await Promise.all([loadAllHeads(), load()])
    } catch { toast.error('Failed to update') }
  }

  // ── Revenue Head Master CRUD ─────────────────────────────────────
  const openAddRevHead = () => { setRevHeadForm({ prefix: '', name: '' }); setEditRevHeadId(null); setShowRevHeadForm(true) }
  const openEditRevHead = (h: RevHead) => { setRevHeadForm({ prefix: h.prefix, name: h.name }); setEditRevHeadId(h.id); setShowRevHeadForm(true) }

  const handleRevHeadSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!revHeadForm.prefix.trim() || !revHeadForm.name.trim()) { toast.error('Prefix and Name are required'); return }
    setRevHeadLoading(true)
    try {
      if (editRevHeadId) {
        await accountsApi.updateRevenueHead(editRevHeadId, { prefix: revHeadForm.prefix.trim().toUpperCase(), name: revHeadForm.name.trim() })
        toast.success('Revenue head updated')
      } else {
        await accountsApi.createRevenueHead({ prefix: revHeadForm.prefix.trim().toUpperCase(), name: revHeadForm.name.trim() })
        toast.success('Revenue head added')
      }
      setShowRevHeadForm(false)
      await Promise.all([loadAllRevHeads(), load()])
    } catch (err: unknown) {
      const e = err as { response?: { data?: { detail?: string } } }
      toast.error(e.response?.data?.detail || 'Failed')
    } finally { setRevHeadLoading(false) }
  }

  const handleToggleRevHead = async (h: RevHead) => {
    try {
      await accountsApi.updateRevenueHead(h.id, { is_active: !h.is_active })
      toast.success(h.is_active ? 'Head deactivated' : 'Head activated')
      await Promise.all([loadAllRevHeads(), load()])
    } catch { toast.error('Failed to update') }
  }

  // ── Provision Student Login ──────────────────────────────────────
  const handleProvision = async (sendEmail: boolean) => {
    if (!provisionRev) return
    setProvisionLoading(true)
    try {
      const res = await accountsApi.provisionStudent(provisionRev.id, sendEmail)
      if (sendEmail) {
        toast.success('Credentials sent to student by email')
        await load()
        setShowProvisionModal(false)
      } else {
        setProvisionResult(res.data)
        await load()
      }
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to provision login')
    } finally {
      setProvisionLoading(false)
    }
  }

  const copyCredentials = (text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setProvisionCopied(true)
      setTimeout(() => setProvisionCopied(false), 2000)
    })
  }

  // ── Totals row helpers ───────────────────────────────────────────
  type RevTotals = { amt_committed: number; total_received: number; ytr: number; bid_amount: number; bid_total_received: number; bid_ytr: number; revenue: number }
  const RevTotalsRow = ({ label, count, totals }: { label: string; count: number; totals: RevTotals }) => (
    <tr className="bg-blue-50 font-semibold text-xs text-blue-900 border-t-2 border-blue-200">
      <td colSpan={6} className="px-3 py-2 text-gray-500 italic">{label} ({count})</td>
      <td className="px-3 py-2">{fmtINR(totals.amt_committed)}</td>
      <td className="px-3 py-2">{fmtINR(totals.total_received)}</td>
      <td className="px-3 py-2">{fmtINR(totals.ytr)}</td>
      <td className="px-3 py-2">{fmtINR(totals.bid_amount)}</td>
      <td className="px-3 py-2">{fmtINR(totals.bid_total_received)}</td>
      <td className="px-3 py-2">{fmtINR(totals.bid_ytr)}</td>
      <td className="px-3 py-2 text-green-800">{fmtINR(totals.revenue)}</td>
      {canActions && <td />}
    </tr>
  )

  const ExpTotalsRow = ({ label, count, total }: { label: string; count: number; total: number }) => (
    <tr className="bg-red-50 font-semibold text-xs text-red-900 border-t-2 border-red-200">
      <td colSpan={4} className="px-3 py-2 text-gray-500 italic">{label} ({count})</td>
      <td className="px-3 py-2">{fmtINR(total)}</td>
      {canEdit && <td />}
    </tr>
  )

  const PERIODS: { key: Period; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'daily', label: 'Daily' },
    { key: 'week1', label: 'Week 1' },
    { key: 'week2', label: 'Week 2' },
    { key: 'week3', label: 'Week 3' },
    { key: 'week4', label: 'Week 4' },
    { key: 'monthly', label: 'Monthly' },
    { key: 'custom', label: 'Custom' },
  ]

  return (
    <div className="w-full">
      <h1 className="text-xl font-bold mb-1">Sales & Accounts</h1>
      <p className="text-sm text-gray-500 mb-5">Revenue tracking and expense management</p>

      {/* Summary cards */}
      {summary && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-6">
          <div className="card border-l-4 border-purple-500">
            <div className="text-xs text-gray-500 font-semibold uppercase mb-1">Total Confirmed Sales</div>
            <div className="text-xl font-bold text-purple-600 whitespace-nowrap">{fmtINR(allRevTotals.amt_committed)}</div>
            {periodLabel && (
              <div className="mt-2 pt-2 border-t border-gray-100">
                <div className="text-xs text-gray-400 mb-1.5">{periodLabel}</div>
                <div className="flex justify-between items-baseline">
                  <span className="text-xs text-gray-400">Confirmed Sale</span>
                  <span className="text-sm font-bold text-purple-500">{fmtINR(revTotals.amt_committed)}</span>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-4">
            <div className="card border-l-4 border-green-500">
              <div className="text-xs text-gray-500 font-semibold uppercase mb-1">Total Revenue</div>
              <div className="text-xl font-bold text-green-600 whitespace-nowrap">{fmtINR(summary.total_revenue)}</div>
              {periodLabel && (
                <div className="mt-2 pt-2 border-t border-gray-100">
                  <div className="text-xs text-gray-400 mb-1.5">{periodLabel}</div>
                  <div className="flex justify-between items-baseline">
                    <span className="text-xs text-gray-400">Revenue</span>
                    <span className="text-sm font-bold text-green-500">{fmtINR(revTotals.revenue)}</span>
                  </div>
                </div>
              )}
            </div>
            <div className="card border-l-4 border-emerald-500">
              <div className="text-xs text-gray-500 font-semibold uppercase mb-1">Inflow</div>
              <div className="text-xl font-bold text-emerald-600 whitespace-nowrap">
                {fmtINR(summary.total_revenue + allLoanTotals.inflow)}
              </div>
              <div className="mt-2 pt-2 border-t border-gray-100 text-xs text-gray-400">Loan Inflow + Revenue</div>
              {dashPeriodLabel && inflowPeriodValue !== null && (
                <div className="mt-2 pt-2 border-t border-gray-100">
                  <div className="text-xs text-gray-400 mb-0.5">{dashPeriodLabel}</div>
                  <div className="text-base font-semibold text-emerald-500">{fmtINR(inflowPeriodValue)}</div>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <div className="card border-l-4 border-red-400">
              <div className="text-xs text-gray-500 font-semibold uppercase mb-1">Total Expenses</div>
              <div className="text-xl font-bold text-red-500 whitespace-nowrap">{fmtINR(summary.total_expense)}</div>
              {expPeriodLabel && (
                <div className="mt-2 pt-2 border-t border-gray-100">
                  <div className="text-xs text-gray-400 mb-0.5">{expPeriodLabel}</div>
                  <div className="text-base font-semibold text-red-400">{fmtINR(expTotal)}</div>
                </div>
              )}
              {!expPeriodLabel && periodLabel && expPeriodTotal !== null && (
                <div className="mt-2 pt-2 border-t border-gray-100">
                  <div className="text-xs text-gray-400 mb-0.5">{periodLabel}</div>
                  <div className="text-base font-semibold text-red-400">{fmtINR(expPeriodTotal)}</div>
                </div>
              )}
            </div>
            <div className="card border-l-4 border-rose-500">
              <div className="text-xs text-gray-500 font-semibold uppercase mb-1">Outflow</div>
              <div className="text-xl font-bold text-rose-600 whitespace-nowrap">
                {fmtINR(summary.total_expense + allLoanTotals.returns)}
              </div>
              <div className="mt-2 pt-2 border-t border-gray-100 text-xs text-gray-400">Expenses + Loan Returns</div>
              {dashPeriodLabel && outflowPeriodValue !== null && (
                <div className="mt-2 pt-2 border-t border-gray-100">
                  <div className="text-xs text-gray-400 mb-0.5">{dashPeriodLabel}</div>
                  <div className="text-base font-semibold text-rose-500">{fmtINR(outflowPeriodValue)}</div>
                </div>
              )}
            </div>
          </div>

          <div className="card border-l-4 border-orange-400">
            <div className="text-xs text-gray-500 font-semibold uppercase mb-1">Outstanding</div>
            <button
              type="button"
              onClick={() => setShowOutstandingModal(true)}
              className="text-xl font-bold text-orange-500 hover:text-orange-600 hover:underline cursor-pointer whitespace-nowrap"
              title="View all outstanding records"
            >
              {fmtINR(outstandingTotal)}
            </button>
            {periodLabel ? (
              <div className="mt-2 pt-2 border-t border-gray-100">
                <div className="text-xs text-gray-400 mb-1.5">{periodLabel}</div>
                <div className="flex justify-between items-baseline">
                  <span className="text-xs text-gray-400">Outstanding</span>
                  <span className="text-sm font-bold text-orange-500">{fmtINR(revTotals.amt_committed - revTotals.revenue)}</span>
                </div>
              </div>
            ) : (
              <div className="mt-2 pt-2 border-t border-gray-100">
                <div className="text-xs text-gray-400">Confirmed Sales − Revenue</div>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-4">
            <div className="card border-l-4 border-blue-500">
              <div className="text-xs text-gray-500 font-semibold uppercase mb-1">Profit</div>
              <div className={`text-xl font-bold whitespace-nowrap ${summary.net >= 0 ? 'text-blue-600' : 'text-red-600'}`}>
                {fmtINR(summary.net)}
              </div>
              {periodLabel && periodNetValue !== null && (
                <div className="mt-2 pt-2 border-t border-gray-100">
                  <div className="text-xs text-gray-400 mb-0.5">{periodLabel}</div>
                  <div className={`text-base font-semibold ${periodNetValue >= 0 ? 'text-blue-500' : 'text-red-500'}`}>
                    {fmtINR(periodNetValue)}
                  </div>
                </div>
              )}
              {!periodLabel && expPeriodLabel && expPeriodNetValue !== null && (
                <div className="mt-2 pt-2 border-t border-gray-100">
                  <div className="text-xs text-gray-400 mb-0.5">{expPeriodLabel}</div>
                  <div className={`text-base font-semibold ${expPeriodNetValue >= 0 ? 'text-blue-500' : 'text-red-500'}`}>
                    {fmtINR(expPeriodNetValue)}
                  </div>
                </div>
              )}
            </div>
            <div className="card border-l-4 border-indigo-500">
              <div className="text-xs text-gray-500 font-semibold uppercase mb-1">EBITDA</div>
              <div className={`text-xl font-bold whitespace-nowrap ${(summary.net - allLoanTotals.returns) >= 0 ? 'text-indigo-600' : 'text-red-600'}`}>
                {fmtINR(summary.net - allLoanTotals.returns)}
              </div>
              <div className="mt-2 pt-2 border-t border-gray-100 text-xs text-gray-400">Profit − Loan Returns</div>
              {dashPeriodLabel && netProfitPeriodValue !== null && (
                <div className="mt-2 pt-2 border-t border-gray-100">
                  <div className="text-xs text-gray-400 mb-0.5">{dashPeriodLabel}</div>
                  <div className={`text-base font-semibold ${netProfitPeriodValue >= 0 ? 'text-indigo-500' : 'text-red-500'}`}>
                    {fmtINR(netProfitPeriodValue)}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 mb-2 bg-gray-100 p-1 rounded-lg w-fit">
        {(['revenue', ...(canViewExpenses ? ['expenses', 'loans', 'cashflow'] : [])] as const).map(t => (
          <button key={t} onClick={() => setTab(t as 'revenue' | 'expenses' | 'loans' | 'cashflow')}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
              tab === t ? 'bg-white shadow text-gray-900' : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            {t === 'revenue' ? 'Revenue' : t === 'expenses' ? 'Expenses' : t === 'loans' ? 'Loans' : 'Cashflow'}
          </button>
        ))}
      </div>

      {/* Horizontal scroll bar — synced to the active table */}
      <div
        ref={topScrollRef}
        className="overflow-x-auto mb-3 rounded-full bg-gray-100"
        style={{ height: 14 }}
      >
        <div style={{ width: tab === 'revenue' ? 1200 : 800, height: 1 }} />
      </div>

      {/* ═══════════════════════ REVENUE ═══════════════════════ */}
      {tab === 'revenue' && (
        <>
          {/* ── Action bar ── */}
          <div className="flex justify-end items-center gap-2 mb-3">
            {role === 'admin' && (
              <button
                onClick={() => { setShowRevHeadMaster(true); loadAllRevHeads() }}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-purple-300 text-purple-700 rounded-lg hover:bg-purple-50"
              >
                <Settings2 size={14} /> Manage Rev Heads
              </button>
            )}
            {canAddRevenue && (
              <button onClick={openAddRev} className="btn-primary flex items-center gap-1.5">
                <Plus size={15} /> New Revenue
              </button>
            )}
          </div>

          {/* ── Period selector ── */}
          <div className="card mb-3 py-3 px-4">
            <div className="flex flex-wrap gap-2 items-center">
              <span className="text-xs font-semibold text-gray-500 uppercase mr-1">Period:</span>
              {PERIODS.map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => { setRevPeriod(key); setRevPeriodFrom(''); setRevPeriodTo('') }}
                  className={`px-3 py-1 text-xs font-medium rounded-full border transition-colors ${
                    revPeriod === key
                      ? 'bg-orange-500 text-white border-orange-500'
                      : 'border-gray-300 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {label}
                </button>
              ))}
              {revPeriod === 'custom' && (
                <>
                  <input
                    className="input w-auto text-sm"
                    type="date"
                    value={revPeriodFrom}
                    onChange={e => setRevPeriodFrom(e.target.value)}
                  />
                  <span className="text-gray-400 text-xs">to</span>
                  <input
                    className="input w-auto text-sm"
                    type="date"
                    value={revPeriodTo}
                    onChange={e => setRevPeriodTo(e.target.value)}
                  />
                </>
              )}
            </div>

            {/* ── Financial-year month picker (Apr – Mar) ── */}
            {revPeriod === 'monthly' && (
              <div className="flex flex-wrap gap-1.5 mt-3 pt-3 border-t border-gray-100">
                <span className="text-xs font-semibold text-gray-500 uppercase mr-1 self-center">FY Month:</span>
                {getFYMonths().map(m => (
                  <button
                    key={m.ym}
                    onClick={() => setRevMonth(m.ym)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                      revMonth === m.ym
                        ? 'bg-orange-500 text-white border-orange-500'
                        : 'border-gray-300 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            )}

            {/* ── Separate field filters ── */}
            <div className="flex flex-wrap gap-2 items-center mt-3 pt-3 border-t border-gray-100">
              <span className="text-xs font-semibold text-gray-500 uppercase mr-1">Filter:</span>
              <div className="relative">
                <input
                  className="input text-sm pr-7"
                  style={{ minWidth: 150 }}
                  placeholder="Rev Head..."
                  value={revFHead}
                  onChange={e => setRevFHead(e.target.value)}
                />
                {revFHead && (
                  <button onClick={() => setRevFHead('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                    <X size={12} />
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  className="input text-sm pr-7"
                  style={{ minWidth: 150 }}
                  placeholder="Name..."
                  value={revFName}
                  onChange={e => setRevFName(e.target.value)}
                />
                {revFName && (
                  <button onClick={() => setRevFName('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                    <X size={12} />
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  className="input text-sm pr-7"
                  style={{ minWidth: 150 }}
                  placeholder="Detail..."
                  value={revFDetail}
                  onChange={e => setRevFDetail(e.target.value)}
                />
                {revFDetail && (
                  <button onClick={() => setRevFDetail('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                    <X size={12} />
                  </button>
                )}
              </div>
              {hasRevFilters && (
                <button
                  onClick={clearRevFilters}
                  className="text-xs text-red-500 hover:text-red-700 font-medium px-2 py-1 border border-red-200 rounded-lg"
                >
                  Clear All
                </button>
              )}
            </div>
          </div>

          <div ref={revTableRef} className="card overflow-x-auto p-0">
            <table className="w-full text-sm min-w-[1200px]">
              <thead>
                <tr className="border-b border-gray-200">
                  {['Code','Rev Head','Name','Detail','DOJ','Lead Owner','Confirmed Sale','Conf. Sale Receipt','Conf. Sale YTR','Bid Sale','Bid Sale Receipt','Bid Sale YTR','Revenue', ...(canActions ? [''] : [])].map(h => (
                    <th key={h} className="text-left px-3 py-2.5 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">{h}</th>
                  ))}
                </tr>
                {/* Filter Total — below header */}
                <RevTotalsRow label="Filter Total" count={filteredRevenue.length} totals={revTotals} />
              </thead>
              <tbody>
                {filteredRevenue.length === 0 ? (
                  <tr><td colSpan={canActions ? 14 : 13} className="py-8 text-center text-gray-400 text-sm">No records found</td></tr>
                ) : (
                  filteredRevenue.map((r, i) => {
                    const { received: pRec, bidReceived: pBid } = getRevPeriodAmounts(r, revRange)
                    const enrolled = isEnrolledInPeriod(r, revRange)
                    const displayRevenue = revRange ? pRec + pBid : (r.revenue || 0)
                    return (
                      <tr key={r.id} className={`border-b border-gray-100 hover:bg-gray-50 ${i % 2 !== 0 ? 'bg-gray-50/40' : ''}`}>
                        <td className="px-3 py-2 font-mono text-xs">{r.code}</td>
                        <td className="px-3 py-2">{r.rev_head}</td>
                        <td className="px-3 py-2 font-medium">{r.name}</td>
                        <td className="px-3 py-2 text-gray-500 max-w-[120px] truncate">{r.detail || '—'}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{r.doj || '—'}</td>
                        <td className="px-3 py-2">
                          {r.lead_owner_name
                            ? <span className="text-xs"><span className="font-medium">{r.lead_owner_name}</span><br /><span className="text-gray-400">{r.lead_owner_department}</span></span>
                            : <span className="text-gray-300">—</span>}
                        </td>
                        {/* Confirmed Sale only shown in enrollment month; blank for instalment-only months */}
                        <td className="px-3 py-2 text-green-700 font-medium">{enrolled ? fmtINR(r.amt_committed) : '—'}</td>
                        <td className="px-3 py-2 text-blue-700">{fmtINR(pRec)}</td>
                        <td className="px-3 py-2 text-orange-600">{fmtINR(r.ytr)}</td>
                        <td className="px-3 py-2 text-purple-700">{enrolled && r.bid_amount != null ? fmtINR(r.bid_amount) : '—'}</td>
                        <td className="px-3 py-2 text-blue-600">{r.bid_amount != null ? fmtINR(pBid) : '—'}</td>
                        <td className="px-3 py-2 text-orange-500">{r.bid_ytr != null ? fmtINR(r.bid_ytr) : '—'}</td>
                        <td className="px-3 py-2 text-green-800 font-semibold">{fmtINR(displayRevenue)}</td>
                        {canActions && (
                          <td className="px-3 py-2">
                            <div className="flex gap-1 flex-wrap">
                              {canEdit && (
                                <>
                                  <button
                                    onClick={() => openEditRev(r)}
                                    className="flex items-center gap-1 px-2 py-1 text-xs bg-blue-50 text-blue-700 rounded hover:bg-blue-100 font-medium whitespace-nowrap"
                                  >
                                    <Edit2 size={11} /> Edit
                                  </button>
                                  <button
                                    onClick={() => handleArchiveRev(r)}
                                    className="flex items-center gap-1 px-2 py-1 text-xs bg-gray-50 text-gray-500 rounded hover:bg-gray-100 font-medium whitespace-nowrap"
                                    title="Archive"
                                  >
                                    <Archive size={11} />
                                  </button>
                                </>
                              )}
                              {canProvision && STUDENT_HEADS.has(r.rev_head) && (
                                r.student_user_id ? (
                                  <span className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded font-medium">
                                    <CheckCircle2 size={11} /> Login Active
                                  </span>
                                ) : (
                                  <button
                                    onClick={() => { setProvisionRev(r); setProvisionResult(null); setShowProvisionModal(true) }}
                                    className="flex items-center gap-1 px-2 py-1 text-xs bg-purple-50 text-purple-700 rounded hover:bg-purple-100 font-medium whitespace-nowrap"
                                  >
                                    <UserPlus size={11} /> Provision Login
                                  </button>
                                )
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    )
                  })
                )}
                {/* Grand Total — bottom */}
                <RevTotalsRow label="Grand Total" count={revenue.length} totals={allRevTotals} />
              </tbody>
            </table>
          </div>

          {/* Bottom horizontal scroll bar — synced to revenue table */}
          <div
            ref={bottomScrollRef}
            className="overflow-x-auto mt-1 mb-1 rounded-full bg-gray-100"
            style={{ height: 14 }}
          >
            <div style={{ width: 1200, height: 1 }} />
          </div>

          {/* ── View Archived toggle ── */}
          <div className="mt-3 flex justify-end">
            <button
              onClick={toggleArchivedRev}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50"
            >
              <Archive size={14} />
              {showArchivedRev ? 'Hide Archived' : 'View Archived'}
              {showArchivedRev && archivedRev.length > 0 && (
                <span className="bg-gray-200 text-gray-500 rounded-full px-1.5 py-0.5 text-xs">{archivedRev.length}</span>
              )}
            </button>
          </div>

          {/* ── Archived Revenue ── */}
          {showArchivedRev && (
            <div className="mt-4">
              <div className="text-xs font-semibold text-gray-400 uppercase mb-2 px-1">Archived Revenue Records</div>
              {archivedRevLoading ? (
                <div className="card p-6 text-center text-gray-400 text-sm">Loading archived…</div>
              ) : archivedRev.length === 0 ? (
                <div className="card p-6 text-center text-gray-400 text-sm">No archived revenue records.</div>
              ) : (
                <DualScrollX className="card p-0">
                  <table className="w-full text-sm min-w-[900px]">
                    <thead>
                      <tr className="border-b border-gray-200 bg-gray-50">
                        {['Code','Rev Head','Name','Detail','DOJ','Lead Owner','Committed','Bid Amt','Received',''].map(h => (
                          <th key={h} className="text-left px-3 py-2 text-xs font-semibold text-gray-400 uppercase whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {archivedRev.map((r, i) => (
                        <tr key={r.id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50/40' : ''}`}>
                          <td className="px-3 py-2 font-mono text-xs text-gray-400">{r.code}</td>
                          <td className="px-3 py-2 text-gray-500">{r.rev_head}</td>
                          <td className="px-3 py-2 text-gray-500">{r.name}</td>
                          <td className="px-3 py-2 text-gray-400 max-w-[120px] truncate">{r.detail || '—'}</td>
                          <td className="px-3 py-2 text-gray-400 whitespace-nowrap">{r.doj || '—'}</td>
                          <td className="px-3 py-2 text-gray-400 text-xs">{r.lead_owner_name || '—'}</td>
                          <td className="px-3 py-2 text-gray-500">{fmtINR(r.amt_committed)}</td>
                          <td className="px-3 py-2 text-gray-400">{r.bid_amount != null ? fmtINR(r.bid_amount) : '—'}</td>
                          <td className="px-3 py-2 text-gray-400">{fmtINR(r.total_received)}</td>
                          <td className="px-3 py-2">
                            <div className="flex gap-1">
                              <button onClick={() => handleRestoreRev(r)} title="Restore"
                                className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium">
                                <RotateCcw size={10} /> Restore
                              </button>
                              <button onClick={() => handleDeleteRev(r)} title="Delete"
                                className="flex items-center gap-1 px-2 py-1 text-xs bg-red-50 text-red-600 rounded hover:bg-red-100 font-medium">
                                <Trash2 size={10} /> Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </DualScrollX>
              )}
            </div>
          )}
        </>
      )}

      {/* ═══════════════════════ EXPENSES ═══════════════════════ */}
      {tab === 'expenses' && canViewExpenses && (
        <>
          {/* ── Action bar ── */}
          <div className="flex justify-between items-center mb-3">
            <div className="flex gap-2">
              {role === 'admin' && (
                <button
                  onClick={() => { setShowHeadMaster(true); loadAllHeads() }}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-purple-300 text-purple-700 rounded-lg hover:bg-purple-50"
                >
                  <Settings2 size={14} /> Manage Heads
                </button>
              )}
              {canAddExpense && (
                <button onClick={openAddExp} className="btn-primary flex items-center gap-1.5">
                  <Plus size={15} /> New Expense
                </button>
              )}
            </div>
          </div>

          {/* ── Period + field filters ── */}
          <div className="card mb-3 py-3 px-4">
            <div className="flex flex-wrap gap-2 items-center">
              <span className="text-xs font-semibold text-gray-500 uppercase mr-1">Period:</span>
              {PERIODS.map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => { setExpPeriod(key); setExpPeriodFrom(''); setExpPeriodTo('') }}
                  className={`px-3 py-1 text-xs font-medium rounded-full border transition-colors ${
                    expPeriod === key
                      ? 'bg-orange-500 text-white border-orange-500'
                      : 'border-gray-300 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {label}
                </button>
              ))}
              {expPeriod === 'custom' && (
                <>
                  <input
                    className="input w-auto text-sm"
                    type="date"
                    value={expPeriodFrom}
                    onChange={e => setExpPeriodFrom(e.target.value)}
                  />
                  <span className="text-gray-400 text-xs">to</span>
                  <input
                    className="input w-auto text-sm"
                    type="date"
                    value={expPeriodTo}
                    onChange={e => setExpPeriodTo(e.target.value)}
                  />
                </>
              )}
            </div>

            {/* ── Financial-year month picker (Apr – Mar) ── */}
            {expPeriod === 'monthly' && (
              <div className="flex flex-wrap gap-1.5 mt-3 pt-3 border-t border-gray-100">
                <span className="text-xs font-semibold text-gray-500 uppercase mr-1 self-center">FY Month:</span>
                {getFYMonths().map(m => (
                  <button
                    key={m.ym}
                    onClick={() => setExpMonth(m.ym)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                      expMonth === m.ym
                        ? 'bg-orange-500 text-white border-orange-500'
                        : 'border-gray-300 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-2 items-center mt-3 pt-3 border-t border-gray-100">
              <span className="text-xs font-semibold text-gray-500 uppercase mr-1">Filter:</span>
              <div className="relative">
                <input
                  className="input text-sm pr-7"
                  style={{ minWidth: 180 }}
                  placeholder="Exp Head..."
                  value={expFHead}
                  onChange={e => setExpFHead(e.target.value)}
                />
                {expFHead && (
                  <button onClick={() => setExpFHead('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                    <X size={12} />
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  className="input text-sm pr-7"
                  style={{ minWidth: 180 }}
                  placeholder="Details..."
                  value={expFDetails}
                  onChange={e => setExpFDetails(e.target.value)}
                />
                {expFDetails && (
                  <button onClick={() => setExpFDetails('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                    <X size={12} />
                  </button>
                )}
              </div>
              {hasExpFilters && (
                <button
                  onClick={clearExpFilters}
                  className="text-xs text-red-500 hover:text-red-700 font-medium px-2 py-1 border border-red-200 rounded-lg"
                >
                  Clear All
                </button>
              )}
            </div>
          </div>

          <div ref={expTableRef} className="card overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  {['Expenses Code','Exp Head','Details','Date','Amount', ...(canEdit ? [''] : [])].map(h => (
                    <th key={h} className="text-left px-3 py-2.5 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                  ))}
                </tr>
                {/* Filter Total — below header */}
                <ExpTotalsRow label="Filter Total" count={filteredExpenses.length} total={expTotal} />
              </thead>
              <tbody>
                {filteredExpenses.length === 0 ? (
                  <tr><td colSpan={canEdit ? 6 : 5} className="py-8 text-center text-gray-400 text-sm">No records found</td></tr>
                ) : (
                  filteredExpenses.map((e, i) => (
                    <tr key={e.id} className={`border-b border-gray-100 hover:bg-gray-50 ${i % 2 !== 0 ? 'bg-gray-50/40' : ''}`}>
                      <td className="px-3 py-2 font-mono text-xs">{e.code}</td>
                      <td className="px-3 py-2">{e.exp_head}</td>
                      <td className="px-3 py-2 text-gray-500">{e.details || '—'}</td>
                      <td className="px-3 py-2">{e.exp_date}</td>
                      <td className="px-3 py-2 text-red-600 font-medium">{fmtINR(e.amount)}</td>
                      {canEdit && (
                        <td className="px-3 py-2">
                          <div className="flex gap-1">
                            <button
                              onClick={() => openEditExp(e)}
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-blue-50 text-blue-700 rounded hover:bg-blue-100 font-medium whitespace-nowrap"
                            >
                              <Edit2 size={11} /> Edit
                            </button>
                            <button
                              onClick={() => handleArchiveExp(e)}
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-gray-50 text-gray-500 rounded hover:bg-gray-100 font-medium whitespace-nowrap"
                              title="Archive"
                            >
                              <Archive size={11} />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))
                )}
                {/* Grand Total — bottom */}
                <ExpTotalsRow label="Grand Total" count={expenses.length} total={allExpTotal} />
              </tbody>
            </table>
          </div>

          {/* Bottom horizontal scroll bar — synced to expenses table */}
          <div
            ref={bottomScrollRef}
            className="overflow-x-auto mt-1 mb-1 rounded-full bg-gray-100"
            style={{ height: 14 }}
          >
            <div style={{ width: 800, height: 1 }} />
          </div>

          {/* ── View Archived toggle ── */}
          <div className="mt-3 flex justify-end">
            <button
              onClick={toggleArchivedExp}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50"
            >
              <Archive size={14} />
              {showArchivedExp ? 'Hide Archived' : 'View Archived'}
              {showArchivedExp && archivedExp.length > 0 && (
                <span className="bg-gray-200 text-gray-500 rounded-full px-1.5 py-0.5 text-xs">{archivedExp.length}</span>
              )}
            </button>
          </div>

          {/* ── Archived Expenses ── */}
          {showArchivedExp && (
            <div className="mt-4">
              <div className="text-xs font-semibold text-gray-400 uppercase mb-2 px-1">Archived Expenses</div>
              {archivedExpLoading ? (
                <div className="card p-6 text-center text-gray-400 text-sm">Loading archived…</div>
              ) : archivedExp.length === 0 ? (
                <div className="card p-6 text-center text-gray-400 text-sm">No archived expenses.</div>
              ) : (
                <DualScrollX className="card p-0">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-200 bg-gray-50">
                        {['Expenses Code','Exp Head','Details','Date','Amount',''].map(h => (
                          <th key={h} className="text-left px-3 py-2 text-xs font-semibold text-gray-400 uppercase">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {archivedExp.map((e, i) => (
                        <tr key={e.id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50/40' : ''}`}>
                          <td className="px-3 py-2 font-mono text-xs text-gray-400">{e.code}</td>
                          <td className="px-3 py-2 text-gray-500">{e.exp_head}</td>
                          <td className="px-3 py-2 text-gray-400">{e.details || '—'}</td>
                          <td className="px-3 py-2 text-gray-400">{e.exp_date}</td>
                          <td className="px-3 py-2 text-gray-500">{fmtINR(e.amount)}</td>
                          <td className="px-3 py-2">
                            <div className="flex gap-1">
                              <button onClick={() => handleRestoreExp(e)} title="Restore"
                                className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium">
                                <RotateCcw size={10} /> Restore
                              </button>
                              <button onClick={() => handleDeleteExp(e)} title="Delete"
                                className="flex items-center gap-1 px-2 py-1 text-xs bg-red-50 text-red-600 rounded hover:bg-red-100 font-medium">
                                <Trash2 size={10} /> Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </DualScrollX>
              )}
            </div>
          )}
        </>
      )}

      {/* ═══════════════════════ LOANS ═══════════════════════ */}
      {tab === 'loans' && canViewExpenses && (
        <div>
          <div className="flex justify-between items-center mb-2">
            <h3 className="text-sm font-semibold text-gray-700">Loans</h3>
            {canAddExpense && (
              <button onClick={openAddLoan} className="btn-primary flex items-center gap-1.5 text-sm px-3 py-1.5">
                <Plus size={14} /> New Loan
              </button>
            )}
          </div>
          <DualScrollX className="card overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  {['Code', 'Loan Type', 'Details', 'In Date', 'Loan Amount', 'Returned Date', 'Returned Amount', 'Total Returned', ...(canEdit ? [''] : [])].map(h => (
                    <th key={h} className="text-left px-3 py-2.5 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loans.length === 0 ? (
                  <tr><td colSpan={canEdit ? 9 : 8} className="py-8 text-center text-gray-400 text-sm">No loan records found</td></tr>
                ) : (
                  loans.map((l, i) => (
                    <tr key={l.id} className={`border-b border-gray-100 hover:bg-gray-50 align-top ${i % 2 !== 0 ? 'bg-gray-50/40' : ''}`}>
                      <td className="px-3 py-2 font-mono text-xs whitespace-nowrap">{l.code}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                          l.loan_type === 'Long Term' ? 'bg-purple-100 text-purple-700' : 'bg-amber-100 text-amber-700'
                        }`}>
                          {l.loan_type}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-gray-600">{l.details || '—'}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{l.in_date}</td>
                      <td className="px-3 py-2 font-medium whitespace-nowrap">{fmtINR(l.loan_amount)}</td>
                      <td className="px-3 py-2">
                        {l.installments.length === 0 ? (
                          <span className="text-gray-400">—</span>
                        ) : (
                          <div className="space-y-1">
                            {l.installments.map(inst => (
                              <div key={inst.id} className="whitespace-nowrap flex items-center gap-1">
                                {inst.returned_date}
                                {canEdit && (
                                  <button onClick={() => handleDeleteInstallment(l.id, inst.id)} title="Remove instalment"
                                    className="text-gray-300 hover:text-red-500">
                                    <X size={11} />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {l.installments.length === 0 ? (
                          <span className="text-gray-400">—</span>
                        ) : (
                          <div className="space-y-1">
                            {l.installments.map(inst => (
                              <div key={inst.id} className="whitespace-nowrap">{fmtINR(inst.returned_amount)}</div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 font-medium whitespace-nowrap">{fmtINR(l.total_returned)}</td>
                      {canEdit && (
                        <td className="px-3 py-2">
                          <div className="flex flex-col gap-1">
                            <div className="flex gap-1">
                              <button
                                onClick={() => openEditLoan(l)}
                                className="flex items-center gap-1 px-2 py-1 text-xs bg-blue-50 text-blue-700 rounded hover:bg-blue-100 font-medium whitespace-nowrap"
                              >
                                <Edit2 size={11} /> Edit
                              </button>
                              <button
                                onClick={() => handleArchiveLoan(l)}
                                className="flex items-center gap-1 px-2 py-1 text-xs bg-gray-50 text-gray-500 rounded hover:bg-gray-100 font-medium whitespace-nowrap"
                                title="Archive"
                              >
                                <Archive size={11} />
                              </button>
                            </div>
                            <button
                              onClick={() => openAddInstallment(l.id)}
                              className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium whitespace-nowrap"
                            >
                              <Plus size={11} /> Instalment
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-200 bg-gray-50 font-semibold">
                  <td className="px-3 py-2" colSpan={4}>Total ({loans.length})</td>
                  <td className="px-3 py-2">{fmtINR(loans.reduce((s, l) => s + l.loan_amount, 0))}</td>
                  <td className="px-3 py-2" colSpan={2}></td>
                  <td className="px-3 py-2">{fmtINR(loans.reduce((s, l) => s + l.total_returned, 0))}</td>
                  {canEdit && <td className="px-3 py-2"></td>}
                </tr>
              </tfoot>
            </table>
          </DualScrollX>

          {/* ── View Archived toggle ── */}
          <div className="mt-3 flex justify-end">
            <button
              onClick={toggleArchivedLoans}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50"
            >
              <Archive size={14} />
              {showArchivedLoans ? 'Hide Archived' : 'View Archived'}
              {showArchivedLoans && archivedLoans.length > 0 && (
                <span className="bg-gray-200 text-gray-500 rounded-full px-1.5 py-0.5 text-xs">{archivedLoans.length}</span>
              )}
            </button>
          </div>

          {/* ── Archived Loans ── */}
          {showArchivedLoans && (
            <div className="mt-4">
              <div className="text-xs font-semibold text-gray-400 uppercase mb-2 px-1">Archived Loans</div>
              {archivedLoansLoading ? (
                <div className="card p-6 text-center text-gray-400 text-sm">Loading archived…</div>
              ) : archivedLoans.length === 0 ? (
                <div className="card p-6 text-center text-gray-400 text-sm">No archived loans.</div>
              ) : (
                <DualScrollX className="card p-0">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-200 bg-gray-50">
                        {['Code', 'Loan Type', 'Details', 'In Date', 'Loan Amount', 'Total Returned', ''].map(h => (
                          <th key={h} className="text-left px-3 py-2 text-xs font-semibold text-gray-400 uppercase">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {archivedLoans.map((l, i) => (
                        <tr key={l.id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50/40' : ''}`}>
                          <td className="px-3 py-2 font-mono text-xs text-gray-400">{l.code}</td>
                          <td className="px-3 py-2 text-gray-400">{l.loan_type}</td>
                          <td className="px-3 py-2 text-gray-400">{l.details || '—'}</td>
                          <td className="px-3 py-2 text-gray-400">{l.in_date}</td>
                          <td className="px-3 py-2 text-gray-400">{fmtINR(l.loan_amount)}</td>
                          <td className="px-3 py-2 text-gray-400">{fmtINR(l.total_returned)}</td>
                          <td className="px-3 py-2">
                            <div className="flex gap-1">
                              <button onClick={() => handleRestoreLoan(l)} title="Restore"
                                className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium">
                                <RotateCcw size={10} /> Restore
                              </button>
                              <button onClick={() => handleDeleteLoan(l)} title="Delete"
                                className="flex items-center gap-1 px-2 py-1 text-xs bg-red-50 text-red-600 rounded hover:bg-red-100 font-medium">
                                <Trash2 size={10} /> Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </DualScrollX>
              )}
            </div>
          )}
        </div>
      )}

      {/* ═══════════════════════ CASHFLOW ═══════════════════════ */}
      {tab === 'cashflow' && canViewExpenses && (() => {
        const outflowItems = cashflow.filter(c => c.flow_type !== 'Inflow')
        const inflowItems = cashflow.filter(c => c.flow_type === 'Inflow')

        const renderCashflowTable = (label: 'Outflow' | 'Inflow', items: CashflowRecord[]) => {
          const total = items.reduce((sum, c) => sum + c.amount, 0)
          return (
            <div>
              <div className="flex justify-between items-center mb-2">
                <h3 className="text-sm font-semibold text-gray-700">{label}</h3>
                {canAddExpense && (
                  <button onClick={() => openAddCashflowType(label)} className="btn-primary flex items-center gap-1.5 text-sm px-3 py-1.5">
                    <Plus size={14} /> New {label}
                  </button>
                )}
              </div>
              <DualScrollX className="card overflow-x-auto p-0">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200">
                      {['Date','Description','Remarks','Amount','Due Date','Status','Due In', ...(canEdit ? [''] : [])].map(h => (
                        <th key={h} className="text-left px-3 py-2.5 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {items.length === 0 ? (
                      <tr><td colSpan={canEdit ? 8 : 7} className="py-8 text-center text-gray-400 text-sm">No records found</td></tr>
                    ) : (
                      items.map((c, i) => {
                        const overdue = c.status === 'Due' && daysUntil(c.due_date) < 0
                        return (
                          <tr key={c.id} className={`border-b border-gray-100 hover:bg-gray-50 ${i % 2 !== 0 ? 'bg-gray-50/40' : ''}`}>
                            <td className="px-3 py-2">{c.date}</td>
                            <td className="px-3 py-2">{c.description}</td>
                            <td className="px-3 py-2 text-gray-500">{c.remarks || '—'}</td>
                            <td className="px-3 py-2 font-medium">{fmtINR(c.amount)}</td>
                            <td className="px-3 py-2">{c.due_date}</td>
                            <td className="px-3 py-2">
                              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                                c.status === 'Paid' ? 'bg-green-100 text-green-700' : overdue ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
                              }`}>
                                {c.status}
                              </span>
                            </td>
                            <td className={`px-3 py-2 whitespace-nowrap ${overdue ? 'text-red-600 font-medium' : 'text-gray-500'}`}>
                              {dueInLabel(c)}
                            </td>
                            {canEdit && (
                              <td className="px-3 py-2">
                                <div className="flex gap-1">
                                  <button
                                    onClick={() => openEditCashflow(c)}
                                    className="flex items-center gap-1 px-2 py-1 text-xs bg-blue-50 text-blue-700 rounded hover:bg-blue-100 font-medium whitespace-nowrap"
                                  >
                                    <Edit2 size={11} /> Edit
                                  </button>
                                  <button
                                    onClick={() => handleArchiveCashflow(c)}
                                    className="flex items-center gap-1 px-2 py-1 text-xs bg-gray-50 text-gray-500 rounded hover:bg-gray-100 font-medium whitespace-nowrap"
                                    title="Archive"
                                  >
                                    <Archive size={11} />
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-gray-200 bg-gray-50 font-semibold">
                      <td className="px-3 py-2" colSpan={3}>Total ({items.length})</td>
                      <td className="px-3 py-2">{fmtINR(total)}</td>
                      <td className="px-3 py-2" colSpan={canEdit ? 4 : 3}></td>
                    </tr>
                  </tfoot>
                </table>
              </DualScrollX>
            </div>
          )
        }

        return (
          <div className="space-y-6">
            {renderCashflowTable('Outflow', outflowItems)}
            {renderCashflowTable('Inflow', inflowItems)}
          </div>
        )
      })()}

      {tab === 'cashflow' && canViewExpenses && (
        <>
          {/* ── View Archived toggle ── */}
          <div className="mt-3 flex justify-end">
            <button
              onClick={toggleArchivedCashflow}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50"
            >
              <Archive size={14} />
              {showArchivedCashflow ? 'Hide Archived' : 'View Archived'}
              {showArchivedCashflow && archivedCashflow.length > 0 && (
                <span className="bg-gray-200 text-gray-500 rounded-full px-1.5 py-0.5 text-xs">{archivedCashflow.length}</span>
              )}
            </button>
          </div>

          {/* ── Archived Cashflow ── */}
          {showArchivedCashflow && (
            <div className="mt-4">
              <div className="text-xs font-semibold text-gray-400 uppercase mb-2 px-1">Archived Cashflow Items</div>
              {archivedCashflowLoading ? (
                <div className="card p-6 text-center text-gray-400 text-sm">Loading archived…</div>
              ) : archivedCashflow.length === 0 ? (
                <div className="card p-6 text-center text-gray-400 text-sm">No archived cashflow items.</div>
              ) : (
                <DualScrollX className="card p-0">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-200 bg-gray-50">
                        {['Type','Date','Description','Amount','Due Date','Status',''].map(h => (
                          <th key={h} className="text-left px-3 py-2 text-xs font-semibold text-gray-400 uppercase">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {archivedCashflow.map((c, i) => (
                        <tr key={c.id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50/40' : ''}`}>
                          <td className="px-3 py-2 text-gray-400">{c.flow_type}</td>
                          <td className="px-3 py-2 text-gray-400">{c.date}</td>
                          <td className="px-3 py-2 text-gray-400">{c.description}</td>
                          <td className="px-3 py-2 text-gray-400">{fmtINR(c.amount)}</td>
                          <td className="px-3 py-2 text-gray-400">{c.due_date}</td>
                          <td className="px-3 py-2 text-gray-400">{c.status}</td>
                          <td className="px-3 py-2">
                            <div className="flex gap-1">
                              <button onClick={() => handleRestoreCashflow(c)} title="Restore"
                                className="flex items-center gap-1 px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium">
                                <RotateCcw size={10} /> Restore
                              </button>
                              <button onClick={() => handleDeleteCashflow(c)} title="Delete"
                                className="flex items-center gap-1 px-2 py-1 text-xs bg-red-50 text-red-600 rounded hover:bg-red-100 font-medium">
                                <Trash2 size={10} /> Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </DualScrollX>
              )}
            </div>
          )}
        </>
      )}

      {/* ═══════════════════════ REVENUE MODAL ═══════════════════════ */}
      {showRevForm && (
        <DraggableModal
          title={editRevId ? 'Edit Revenue Record' : 'New Revenue Record'}
          onClose={() => setShowRevForm(false)}
          maxWidth="max-w-2xl"
        >
              <form onSubmit={handleRevSubmit} className="space-y-3">
                <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
                  <button type="button" onClick={() => setRevForm(defaultRevForm)}
                    className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">
                    Reset
                  </button>
                  <button type="button" onClick={() => setShowRevForm(false)}
                    className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
                  <button type="submit" className="btn-primary" disabled={revLoading}>
                    {revLoading ? 'Saving...' : editRevId ? 'Update Record' : 'Create Record'}
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Rev Head *</label>
                    <select className="input" value={revForm.rev_head}
                      onChange={e => setRevForm({ ...revForm, rev_head: e.target.value })} required>
                      <option value="">— Select Rev Head —</option>
                      {revHeads.map(h => (
                        <option key={h.id} value={h.name}>{h.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Name *</label>
                    <input className="input" value={revForm.name}
                      onChange={e => setRevForm({ ...revForm, name: e.target.value })} required />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Detail</label>
                    <input className="input" value={revForm.detail}
                      onChange={e => setRevForm({ ...revForm, detail: e.target.value })} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">DOJ</label>
                    <input className="input" type="date" value={revForm.doj}
                      onChange={e => setRevForm({ ...revForm, doj: e.target.value })} />
                  </div>
                </div>

                {/* Lead Owner */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Lead Owner</label>
                    <select className="input" value={revForm.lead_owner_id}
                      onChange={e => setRevForm({ ...revForm, lead_owner_id: e.target.value })}>
                      <option value="">— Select Staff —</option>
                      {staffList.map(s => (
                        <option key={s.id} value={s.id}>{s.full_name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Department</label>
                    <div className="input bg-gray-50 text-gray-600 cursor-default select-none">
                      {staffList.find(s => String(s.id) === revForm.lead_owner_id)?.department || '—'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Email ID</label>
                    <input className="input" type="email" placeholder="client@example.com" value={revForm.email}
                      onChange={e => setRevForm({ ...revForm, email: e.target.value })} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Mobile Number</label>
                    <input className="input" type="tel" placeholder="+91 XXXXX XXXXX" value={revForm.mobile}
                      onChange={e => setRevForm({ ...revForm, mobile: e.target.value })} />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Confirmed Sale</label>
                    <input className="input" type="number" step="0.01" value={revForm.amt_committed}
                      onChange={e => setRevForm({ ...revForm, amt_committed: e.target.value })} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Bid Sale</label>
                    <input className="input" type="number" step="0.01" value={revForm.bid_amount}
                      onChange={e => setRevForm({ ...revForm, bid_amount: e.target.value })} />
                  </div>
                </div>

                {/* Confirmed Sale - Receipt */}
                <div className="border-t pt-3 mt-1">
                  <div className="text-xs font-semibold text-gray-500 uppercase mb-2">Confirmed Sale - Receipt</div>
                  <div className="space-y-2">
                    {([1, 2, 3, 4] as const).map(n => {
                      const savedAmt = editRevRecord?.[`inst${n}` as keyof RevRecord] as number | undefined
                      return (
                        <div key={n} className="grid gap-3" style={{ gridTemplateColumns: '1fr 1fr auto' }}>
                          <div>
                            <label className="block text-xs text-gray-500 mb-1">Inst {n} — Date</label>
                            <input className="input" type="date"
                              value={(revForm as any)[`inst${n}_date`]}
                              onChange={e => setRevForm({ ...revForm, [`inst${n}_date`]: e.target.value })} />
                          </div>
                          <div>
                            <label className="block text-xs text-gray-500 mb-1">Inst {n} — Amount</label>
                            <input className="input" type="number" step="0.01"
                              value={(revForm as any)[`inst${n}`]}
                              onChange={e => setRevForm({ ...revForm, [`inst${n}`]: e.target.value })} />
                          </div>
                          <div className="flex items-end pb-0.5">
                            {editRevRecord && savedAmt ? (
                              <button
                                type="button"
                                onClick={() => handlePrintBill(editRevRecord, n)}
                                className="flex items-center gap-1 px-2.5 py-2 text-xs bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg hover:bg-indigo-100 font-medium whitespace-nowrap"
                              >
                                <Printer size={12} /> Print Bill
                              </button>
                            ) : (
                              <div className="w-[90px]" />
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* Bid Sale - Receipt */}
                <div className="border-t pt-3 mt-1">
                  <div className="text-xs font-semibold text-gray-500 uppercase mb-2">Bid Sale - Receipt</div>
                  <div className="space-y-2">
                    {([1, 2, 3, 4] as const).map(n => (
                      <div key={n} className="grid gap-3" style={{ gridTemplateColumns: '1fr 1fr' }}>
                        <div>
                          <label className="block text-xs text-gray-500 mb-1">Inst {n} — Date</label>
                          <input className="input" type="date"
                            value={(revForm as any)[`bid_inst${n}_date`]}
                            onChange={e => setRevForm({ ...revForm, [`bid_inst${n}_date`]: e.target.value })} />
                        </div>
                        <div>
                          <label className="block text-xs text-gray-500 mb-1">Inst {n} — Amount</label>
                          <input className="input" type="number" step="0.01"
                            value={(revForm as any)[`bid_inst${n}`]}
                            onChange={e => setRevForm({ ...revForm, [`bid_inst${n}`]: e.target.value })} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

              </form>
        </DraggableModal>
      )}

      {/* ═══════════════════════ OUTSTANDING RECORDS MODAL ═══════════════════════ */}
      {showOutstandingModal && (
        <DraggableModal
          title="Outstanding Records"
          onClose={() => setShowOutstandingModal(false)}
          maxWidth="max-w-4xl"
        >
          {/* ── Period selector ── */}
          <div className="card mb-3 py-3 px-4">
            <div className="flex flex-wrap gap-2 items-center">
              <span className="text-xs font-semibold text-gray-500 uppercase mr-1">Period:</span>
              {PERIODS.map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => { setOutPeriod(key); setOutPeriodFrom(''); setOutPeriodTo('') }}
                  className={`px-3 py-1 text-xs font-medium rounded-full border transition-colors ${
                    outPeriod === key
                      ? 'bg-orange-500 text-white border-orange-500'
                      : 'border-gray-300 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {label}
                </button>
              ))}
              {outPeriod === 'custom' && (
                <>
                  <input
                    className="input w-auto text-sm"
                    type="date"
                    value={outPeriodFrom}
                    onChange={e => setOutPeriodFrom(e.target.value)}
                  />
                  <span className="text-gray-400 text-xs">to</span>
                  <input
                    className="input w-auto text-sm"
                    type="date"
                    value={outPeriodTo}
                    onChange={e => setOutPeriodTo(e.target.value)}
                  />
                </>
              )}
            </div>

            {/* ── Financial-year month picker (Apr – Mar) ── */}
            {outPeriod === 'monthly' && (
              <div className="flex flex-wrap gap-1.5 mt-3 pt-3 border-t border-gray-100">
                <span className="text-xs font-semibold text-gray-500 uppercase mr-1 self-center">FY Month:</span>
                {getFYMonths().map(m => (
                  <button
                    key={m.ym}
                    onClick={() => setOutMonth(m.ym)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                      outMonth === m.ym
                        ? 'bg-orange-500 text-white border-orange-500'
                        : 'border-gray-300 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            )}

            {/* ── Separate field filters ── */}
            <div className="flex flex-wrap gap-2 items-center mt-3 pt-3 border-t border-gray-100">
              <span className="text-xs font-semibold text-gray-500 uppercase mr-1">Filter:</span>
              <div className="relative">
                <input
                  className="input text-sm pr-7"
                  style={{ minWidth: 150 }}
                  placeholder="Rev Head..."
                  value={outFHead}
                  onChange={e => setOutFHead(e.target.value)}
                />
                {outFHead && (
                  <button onClick={() => setOutFHead('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                    <X size={12} />
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  className="input text-sm pr-7"
                  style={{ minWidth: 150 }}
                  placeholder="Name..."
                  value={outFName}
                  onChange={e => setOutFName(e.target.value)}
                />
                {outFName && (
                  <button onClick={() => setOutFName('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                    <X size={12} />
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  className="input text-sm pr-7"
                  style={{ minWidth: 150 }}
                  placeholder="Detail..."
                  value={outFDetail}
                  onChange={e => setOutFDetail(e.target.value)}
                />
                {outFDetail && (
                  <button onClick={() => setOutFDetail('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                    <X size={12} />
                  </button>
                )}
              </div>
              {hasOutFilters && (
                <button
                  onClick={clearOutFilters}
                  className="text-xs text-red-500 hover:text-red-700 font-medium px-2 py-1 border border-red-200 rounded-lg"
                >
                  Clear All
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  {['Code', 'Rev Head', 'Name', 'DOJ', 'Confirmed Sale', 'Received', 'Outstanding'].map(h => (
                    <th key={h} className="text-left px-3 py-2.5 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {outstandingRecords.length === 0 ? (
                  <tr><td colSpan={7} className="py-8 text-center text-gray-400 text-sm">No outstanding records</td></tr>
                ) : (
                  outstandingRecords.map((r, i) => (
                    <tr key={r.id} className={`border-b border-gray-100 hover:bg-gray-50 ${i % 2 !== 0 ? 'bg-gray-50/40' : ''}`}>
                      <td className="px-3 py-2 font-mono text-xs">{r.code}</td>
                      <td className="px-3 py-2">{r.rev_head}</td>
                      <td className="px-3 py-2 font-medium">{r.name}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{r.doj || '—'}</td>
                      <td className="px-3 py-2 text-green-700 font-medium">{fmtINR(r.amt_committed)}</td>
                      <td className="px-3 py-2 text-blue-700">{fmtINR(r.total_received)}</td>
                      <td className="px-3 py-2 text-orange-600 font-semibold">{fmtINR(r.amt_committed - r.total_received)}</td>
                    </tr>
                  ))
                )}
              </tbody>
              {outstandingRecords.length > 0 && (
                <tfoot>
                  <tr className="bg-orange-50 font-semibold text-xs text-orange-900 border-t-2 border-orange-200">
                    <td colSpan={4} className="px-3 py-2 text-gray-500 italic">Total ({outstandingRecords.length})</td>
                    <td className="px-3 py-2">{fmtINR(outstandingRecords.reduce((s, r) => s + r.amt_committed, 0))}</td>
                    <td className="px-3 py-2">{fmtINR(outstandingRecords.reduce((s, r) => s + r.total_received, 0))}</td>
                    <td className="px-3 py-2">{fmtINR(outstandingRecords.reduce((s, r) => s + (r.amt_committed - r.total_received), 0))}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </DraggableModal>
      )}

      {/* ═══════════════════════ EXPENSE MODAL ═══════════════════════ */}
      {showExpForm && (
        <DraggableModal
          title={editExpId ? 'Edit Expense' : 'New Expense'}
          onClose={() => setShowExpForm(false)}
          maxWidth="max-w-md"
        >
          <form onSubmit={handleExpSubmit} className="space-y-3">
            <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
              <button type="button" onClick={() => { setExpForm({ ...defaultExpForm }); setSelParent(''); setSelSub('') }}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">
                Reset
              </button>
              <button type="button" onClick={() => setShowExpForm(false)}
                className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
              <button type="submit" className="btn-primary" disabled={expLoading}>
                {expLoading ? 'Saving...' : editExpId ? 'Update' : 'Create'}
              </button>
            </div>
            {/* Expense Head — primary select */}
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Expense Head *</label>
              <select className="input" required value={selParent}
                onChange={e => { setSelParent(e.target.value); setSelSub('') }}>
                <option value="">— Select Expense Head —</option>
                {expHeads.map(h => (
                  <option key={h.id} value={String(h.id)}>{h.name}</option>
                ))}
              </select>
              {expHeads.length === 0 && (
                <p className="text-xs text-amber-600 mt-1">No expense heads configured. Ask admin to set up heads.</p>
              )}
            </div>

            {/* Sub-category — shown only when selected parent has children */}
            {(() => {
              const parent = expHeads.find(h => h.id === parseInt(selParent))
              if (!parent || parent.children.length === 0) return null
              return (
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">
                    Sub-category *
                    <span className="ml-1 text-gray-400 font-normal normal-case">({parent.name})</span>
                  </label>
                  <select className="input" required value={selSub}
                    onChange={e => setSelSub(e.target.value)}>
                    <option value="">— Select Sub-category —</option>
                    {parent.children.map(c => (
                      <option key={c.id} value={String(c.id)}>{c.name}</option>
                    ))}
                  </select>
                </div>
              )
            })()}

            {/* Show resolved label */}
            {selParent && (() => {
              const parent = expHeads.find(h => h.id === parseInt(selParent))
              const sub = parent?.children.find(c => c.id === parseInt(selSub))
              const label = sub ? `${parent!.name} > ${sub.name}` : parent?.name
              if (!label) return null
              return (
                <div className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 rounded-lg text-xs text-blue-700 font-medium">
                  <ChevronRight size={12} /> {label}
                </div>
              )
            })()}

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Details</label>
              <input className="input" value={expForm.details}
                onChange={e => setExpForm({ ...expForm, details: e.target.value })} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Date *</label>
                <input className="input" type="date" value={expForm.exp_date}
                  onChange={e => setExpForm({ ...expForm, exp_date: e.target.value })} required />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Amount</label>
                <input className="input" type="number" step="0.01" value={expForm.amount}
                  onChange={e => setExpForm({ ...expForm, amount: e.target.value })} />
              </div>
            </div>

          </form>
        </DraggableModal>
      )}

      {/* ═══════════════════════ CASHFLOW MODAL ═══════════════════════ */}
      {showCashflowForm && (
        <DraggableModal
          title={editCashflowId ? 'Edit Cashflow Item' : 'New Cashflow Item'}
          onClose={() => setShowCashflowForm(false)}
          maxWidth="max-w-md"
        >
          <form onSubmit={handleCashflowSubmit} className="space-y-3">
            <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
              <button type="button" onClick={() => setCashflowForm(defaultCashflowForm())}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">
                Reset
              </button>
              <button type="button" onClick={() => setShowCashflowForm(false)}
                className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
              <button type="submit" className="btn-primary" disabled={cashflowLoading}>
                {cashflowLoading ? 'Saving...' : editCashflowId ? 'Update' : 'Create'}
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Type *</label>
              <div className="flex gap-4">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="radio" name="flow_type" checked={cashflowForm.flow_type === 'Outflow'}
                    onChange={() => setCashflowForm({ ...cashflowForm, flow_type: 'Outflow' })} />
                  Outflow
                </label>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="radio" name="flow_type" checked={cashflowForm.flow_type === 'Inflow'}
                    onChange={() => setCashflowForm({ ...cashflowForm, flow_type: 'Inflow' })} />
                  Inflow
                </label>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Date *</label>
              <input className="input" type="date" value={cashflowForm.date}
                onChange={e => setCashflowForm({ ...cashflowForm, date: e.target.value })} required />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Description *</label>
              <input className="input" value={cashflowForm.description}
                onChange={e => setCashflowForm({ ...cashflowForm, description: e.target.value })} required />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Remarks</label>
              <input className="input" value={cashflowForm.remarks}
                onChange={e => setCashflowForm({ ...cashflowForm, remarks: e.target.value })} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Amount (in Rs) *</label>
                <input className="input" type="number" step="0.01" value={cashflowForm.amount}
                  onChange={e => setCashflowForm({ ...cashflowForm, amount: e.target.value })} required />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Due Date *</label>
                <input className="input" type="date" value={cashflowForm.due_date}
                  onChange={e => setCashflowForm({ ...cashflowForm, due_date: e.target.value })} required />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Status</label>
              <select className="input" value={cashflowForm.status}
                onChange={e => setCashflowForm({ ...cashflowForm, status: e.target.value as 'Due' | 'Paid' })}>
                <option value="Due">Due</option>
                <option value="Paid">Paid</option>
              </select>
            </div>
          </form>
        </DraggableModal>
      )}

      {/* ═══════════════════════ LOAN MODAL ═══════════════════════ */}
      {showLoanForm && (
        <DraggableModal
          title={editLoanId ? 'Edit Loan' : 'New Loan'}
          onClose={() => setShowLoanForm(false)}
          maxWidth="max-w-md"
        >
          <form onSubmit={handleLoanSubmit} className="space-y-3">
            <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
              <button type="button" onClick={() => setLoanForm(defaultLoanForm())}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">
                Reset
              </button>
              <button type="button" onClick={() => setShowLoanForm(false)}
                className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
              <button type="submit" className="btn-primary" disabled={loanLoading}>
                {loanLoading ? 'Saving...' : editLoanId ? 'Update' : 'Create'}
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Loan Type *</label>
              <div className="flex gap-4">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="radio" name="loan_type" checked={loanForm.loan_type === 'Long Term'}
                    onChange={() => setLoanForm({ ...loanForm, loan_type: 'Long Term' })} />
                  Long Term
                </label>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="radio" name="loan_type" checked={loanForm.loan_type === 'Short Term'}
                    onChange={() => setLoanForm({ ...loanForm, loan_type: 'Short Term' })} />
                  Short Term
                </label>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Details</label>
              <textarea className="input" rows={3} value={loanForm.details}
                onChange={e => setLoanForm({ ...loanForm, details: e.target.value })} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">In Date *</label>
                <input className="input" type="date" value={loanForm.in_date}
                  onChange={e => setLoanForm({ ...loanForm, in_date: e.target.value })} required />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Loan Amount (in Rs) *</label>
                <input className="input" type="number" step="0.01" value={loanForm.loan_amount}
                  onChange={e => setLoanForm({ ...loanForm, loan_amount: e.target.value })} required />
              </div>
            </div>
          </form>
        </DraggableModal>
      )}

      {/* ═══════════════════════ LOAN INSTALMENT MODAL ═══════════════════════ */}
      {showInstallmentForm && (
        <DraggableModal
          title="Add Instalment"
          onClose={() => setShowInstallmentForm(false)}
          maxWidth="max-w-sm"
        >
          <form onSubmit={handleInstallmentSubmit} className="space-y-3">
            <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
              <button type="button" onClick={() => setShowInstallmentForm(false)}
                className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
              <button type="submit" className="btn-primary" disabled={installmentLoading}>
                {installmentLoading ? 'Saving...' : 'Add'}
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Returned Date *</label>
              <input className="input" type="date" value={installmentForm.returned_date}
                onChange={e => setInstallmentForm({ ...installmentForm, returned_date: e.target.value })} required />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Returned Amount (in Rs) *</label>
              <input className="input" type="number" step="0.01" value={installmentForm.returned_amount}
                onChange={e => setInstallmentForm({ ...installmentForm, returned_amount: e.target.value })} required />
            </div>
          </form>
        </DraggableModal>
      )}

      {/* ═══════════════════════ REVENUE HEAD MASTER MODAL ═══════════════════════ */}
      {showRevHeadMaster && (
        <DraggableModal
          title="Revenue Head Master"
          onClose={() => { setShowRevHeadMaster(false); setShowRevHeadForm(false) }}
          maxWidth="max-w-lg"
        >
          <div className="space-y-4">
            {showRevHeadForm ? (
              <form onSubmit={handleRevHeadSubmit} className="p-3 bg-blue-50 rounded-lg border border-blue-100 space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-blue-100">
                  <div className="text-xs font-semibold text-blue-700 uppercase">
                    {editRevHeadId ? 'Edit Revenue Head' : 'Add New Revenue Head'}
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setShowRevHeadForm(false)}
                      className="px-3 py-1.5 text-xs text-gray-600 hover:text-gray-800">Cancel</button>
                    <button type="submit" className="btn-primary text-sm" disabled={revHeadLoading}>
                      {revHeadLoading ? 'Saving...' : editRevHeadId ? 'Update' : 'Add'}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Prefix *</label>
                    <input className="input" placeholder="e.g. CI" value={revHeadForm.prefix} autoFocus
                      onChange={e => setRevHeadForm(f => ({ ...f, prefix: e.target.value.toUpperCase() }))} required maxLength={10} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Name *</label>
                    <input className="input" placeholder="e.g. College Internship" value={revHeadForm.name}
                      onChange={e => setRevHeadForm(f => ({ ...f, name: e.target.value }))} required />
                  </div>
                </div>
              </form>
            ) : (
              <button onClick={openAddRevHead}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium">
                <Plus size={14} /> Add New Rev Head
              </button>
            )}

            {allRevHeadsLoading ? (
              <div className="text-center py-6 text-gray-400 text-sm">Loading…</div>
            ) : (
              <div className="border border-gray-200 rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200">
                      {['Prefix', 'Name', 'Status', ''].map(h => (
                        <th key={h} className="text-left px-3 py-2 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {allRevHeads.length === 0 ? (
                      <tr><td colSpan={4} className="px-3 py-6 text-center text-gray-400 text-sm">No heads found</td></tr>
                    ) : allRevHeads.map((h, i) => (
                      <tr key={h.id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50/40' : ''} ${!h.is_active ? 'opacity-50' : ''}`}>
                        <td className="px-3 py-2 font-mono text-xs font-semibold text-gray-600">{h.prefix}</td>
                        <td className="px-3 py-2 font-medium text-gray-800">{h.name}</td>
                        <td className="px-3 py-2">
                          <span className={`text-xs font-medium px-1.5 py-0.5 rounded ${h.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-400'}`}>
                            {h.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex gap-1">
                            <button onClick={() => openEditRevHead(h)}
                              className="px-2 py-1 text-xs bg-blue-50 text-blue-700 rounded hover:bg-blue-100 font-medium">
                              <Edit2 size={11} />
                            </button>
                            <button onClick={() => handleToggleRevHead(h)}
                              className={`px-2 py-1 text-xs rounded font-medium ${h.is_active ? 'bg-red-50 text-red-500 hover:bg-red-100' : 'bg-green-50 text-green-600 hover:bg-green-100'}`}
                              title={h.is_active ? 'Deactivate' : 'Activate'}>
                              {h.is_active ? '✕' : '✓'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </DraggableModal>
      )}

      {/* ═══════════════════════ EXPENSE HEAD MASTER MODAL ═══════════════════════ */}
      {showHeadMaster && (
        <DraggableModal
          title="Expense Head Master"
          onClose={() => { setShowHeadMaster(false); setShowHeadForm(false) }}
          maxWidth="max-w-lg"
        >
          <div className="space-y-4">
            {/* Add/Edit sub-form */}
            {showHeadForm ? (
              <form onSubmit={handleHeadSubmit} className="p-3 bg-blue-50 rounded-lg border border-blue-100 space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-blue-100">
                  <div className="text-xs font-semibold text-blue-700 uppercase">
                    {editHeadId ? 'Edit Expense Head' : 'Add New Expense Head'}
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setShowHeadForm(false)}
                      className="px-3 py-1.5 text-xs text-gray-600 hover:text-gray-800">Cancel</button>
                    <button type="submit" className="btn-primary text-sm" disabled={headLoading}>
                      {headLoading ? 'Saving...' : editHeadId ? 'Update' : 'Add'}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Name *</label>
                  <input className="input" value={headForm.name} autoFocus
                    onChange={e => setHeadForm(f => ({ ...f, name: e.target.value }))} required />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Parent Head (leave blank for top-level)</label>
                  <select className="input" value={headForm.parent_id}
                    onChange={e => setHeadForm(f => ({ ...f, parent_id: e.target.value }))}>
                    <option value="">— Top-level head —</option>
                    {allExpHeads.filter(h => h.parent_id === null).map(h => (
                      <option key={h.id} value={String(h.id)}>{h.name}</option>
                    ))}
                  </select>
                </div>
              </form>
            ) : (
              <button onClick={openAddHead}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium">
                <Plus size={14} /> Add New Head
              </button>
            )}

            {/* Head list */}
            {allHeadsLoading ? (
              <div className="text-center py-6 text-gray-400 text-sm">Loading…</div>
            ) : (
              <div className="border border-gray-200 rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200">
                      {['Code', 'Name', 'Parent', 'Status', ''].map(h => (
                        <th key={h} className="text-left px-3 py-2 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {allExpHeads.length === 0 ? (
                      <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-400 text-sm">No heads found</td></tr>
                    ) : allExpHeads.map((h, i) => (
                      <tr key={h.id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50/40' : ''} ${!h.is_active ? 'opacity-50' : ''}`}>
                        <td className="px-3 py-2 font-mono text-xs text-gray-400">{h.code}</td>
                        <td className="px-3 py-2 font-medium text-gray-800">
                          {h.parent_id && <span className="text-gray-400 mr-1">└</span>}
                          {h.name}
                        </td>
                        <td className="px-3 py-2 text-gray-500 text-xs">{h.parent_name || '—'}</td>
                        <td className="px-3 py-2">
                          <span className={`text-xs font-medium px-1.5 py-0.5 rounded ${h.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-400'}`}>
                            {h.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex gap-1">
                            <button onClick={() => openEditHead(h)}
                              className="px-2 py-1 text-xs bg-blue-50 text-blue-700 rounded hover:bg-blue-100 font-medium">
                              <Edit2 size={11} />
                            </button>
                            <button onClick={() => handleToggleHead(h)}
                              className={`px-2 py-1 text-xs rounded font-medium ${h.is_active ? 'bg-red-50 text-red-500 hover:bg-red-100' : 'bg-green-50 text-green-600 hover:bg-green-100'}`}
                              title={h.is_active ? 'Deactivate' : 'Activate'}>
                              {h.is_active ? '✕' : '✓'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </DraggableModal>
      )}

      {/* ═══════════════════════ PROVISION STUDENT LOGIN MODAL ═══════════════════════ */}
      {showProvisionModal && provisionRev && (
        <DraggableModal
          title="Provision Student Login"
          onClose={() => { setShowProvisionModal(false); setProvisionResult(null) }}
          maxWidth="max-w-sm"
        >
          <div className="space-y-4">
            <div className="bg-gray-50 rounded-lg p-3 text-sm">
              <div className="font-semibold text-gray-800">{provisionRev.name}</div>
              <div className="text-gray-500 text-xs mt-0.5">
                {provisionRev.rev_head}{provisionRev.detail ? ` — ${provisionRev.detail}` : ''}
              </div>
              {provisionRev.email && <div className="text-gray-500 text-xs">{provisionRev.email}</div>}
            </div>

            {!provisionResult ? (
              <>
                <p className="text-sm text-gray-600">Choose how to share login credentials with the student:</p>
                <div className="flex flex-col gap-2">
                  <button
                    onClick={() => handleProvision(true)}
                    disabled={provisionLoading}
                    className="btn-primary flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <Mail size={14} />
                    {provisionLoading ? 'Processing…' : 'Send credentials by email'}
                  </button>
                  <button
                    onClick={() => handleProvision(false)}
                    disabled={provisionLoading}
                    className="flex items-center justify-center gap-2 px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50 font-medium disabled:opacity-60"
                  >
                    <Eye size={14} />
                    {provisionLoading ? 'Processing…' : 'Show credentials (Manual sharing)'}
                  </button>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <div className="bg-green-50 border border-green-200 rounded-lg p-3">
                  <div className="text-xs font-semibold text-green-700 mb-2 uppercase">Student Login Credentials</div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs text-gray-500">Username / Email</div>
                        <div className="font-mono text-sm text-gray-800 break-all">{provisionResult.username}</div>
                      </div>
                      <button
                        onClick={() => copyCredentials(provisionResult!.username)}
                        className="p-1.5 text-gray-400 hover:text-gray-700 flex-shrink-0"
                        title="Copy username"
                      >
                        {provisionCopied ? <CheckCircle2 size={14} className="text-green-600" /> : <Copy size={14} />}
                      </button>
                    </div>
                    {provisionResult.password && (
                      <div className="flex items-center justify-between gap-2 border-t border-green-100 pt-2">
                        <div>
                          <div className="text-xs text-gray-500">Password</div>
                          <div className="font-mono text-sm text-gray-800">{provisionResult.password}</div>
                        </div>
                        <button
                          onClick={() => copyCredentials(provisionResult!.password!)}
                          className="p-1.5 text-gray-400 hover:text-gray-700 flex-shrink-0"
                          title="Copy password"
                        >
                          <Copy size={14} />
                        </button>
                      </div>
                    )}
                    {provisionResult.portal_url && (
                      <div className="border-t border-green-100 pt-2">
                        <div className="text-xs text-gray-500">Portal URL</div>
                        <div className="font-mono text-xs text-gray-700">{provisionResult.portal_url}</div>
                      </div>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => { setShowProvisionModal(false); setProvisionResult(null) }}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50"
                >
                  Done
                </button>
              </div>
            )}
          </div>
        </DraggableModal>
      )}
    </div>
  )
}
