import { Fragment, useState, useEffect, useMemo, useRef } from 'react'
import toast from 'react-hot-toast'
import * as XLSX from 'xlsx'
import { payrollApi, attendanceApi, permissionApi, outsourceApi } from '../../api'
import { Pencil, Printer, Plus, Trash2, Upload, RefreshCw, X, Download, Mail, Clock, Eye } from 'lucide-react'
import DualScrollX from '../../components/DualScrollX'

// ── Interfaces ────────────────────────────────────────────────────

interface PayrollMasterItem {
  id: number
  name: string
  item_type: 'benefit' | 'deduction'
  scope: 'all' | 'individual'
  calc_type: 'bulk' | 'percentage'
  value?: number
  percentage?: number
  frequency: 'monthly' | 'annually' | '2x_annually'
  basis?: 'full_month' | 'attendance_based'
  add_to: 'gross' | 'gross_exclusive'
  is_active: boolean
}

interface MasterItemForm {
  name: string
  item_type: 'benefit' | 'deduction'
  scope: 'all' | 'individual'
  calc_type: 'bulk' | 'percentage'
  value: string
  percentage: string
  frequency: 'monthly' | 'annually' | '2x_annually'
  basis: '' | 'full_month' | 'attendance_based'
  add_to: 'gross' | 'gross_exclusive'
}

interface GrossExclusive {
  description: string
  amount: number
  calc_type?: 'bulk' | 'percentage'
  percentage?: number
}

interface OtherComponent {
  type: 'benefit' | 'deduction'
  description: string
  frequency: 'monthly' | 'annually' | '2x_annually' | 'attendance_based'
  start_date?: string
  end_date?: string
  amount?: number
  calc_type?: 'bulk' | 'percentage'
  percentage?: number
  basis?: 'full_month' | 'attendance_based'
  add_to: 'gross' | 'gross_exclusive'
  value?: number
}

interface SalaryRow {
  user_id: number
  emp_id: string
  full_name: string
  designation?: string
  department: string
  category?: string
  is_contract?: boolean
  doj?: string
  gross_salary?: number
  basic?: number
  hra?: number
  spl_allowance?: number
  conveyance?: number
  pf?: number
  esi?: number
  prof_tax?: number
  total_deductions?: number
  net_salary?: number
  ctc?: number
  bank_account?: string
  pf_number?: string
  other_components?: OtherComponent[]
  gross_exclusives?: GrossExclusive[]
  global_items?: PayrollMasterItem[]
  updated_at?: string
}

interface RunPayrollRow {
  user_id: number
  present_days: number
  leave_days: number
  late_minutes: number
  late_lop_days: number
  lop_days: number
}

interface RunPayrollSummaryRow {
  user_id: number
  emp_id: string
  full_name: string
  designation?: string
  gross_salary: number
  lop_days: number
  total_earnings: number
  total_deductions: number
  net_salary: number
}

interface OutsourceCompany {
  id: number
  name: string
  short_code?: string
  email?: string
  basic_pct: number
  hra_pct: number
  spl_allowance_pct: number
  conveyance_pct: number
  pf_rate: number
  pf_cap: number
  working_days_month: number
  esi_threshold: number
  esi_rate: number
  prof_tax: number
  other_components: Array<{ type: string; description: string; calc_type: string; amount?: number; percentage?: number }>
  attendance_notes?: string
  leave_notes?: string
  is_active: boolean
}

interface OutsourcedStaffMember {
  id: number
  company_id: number
  name: string
  emp_ref?: string
  designation?: string
  department?: string
  doj?: string
  gross_salary: number
  bank_account?: string
  pf_number?: string
  is_active: boolean
}

interface InvoiceLineItem {
  designation: string
  num_staff: number
  amount: number
}

interface InvoiceTaxField {
  description: string
  percent: number
}

interface InvoiceRecord {
  id: number
  company_id: number
  company_name: string
  invoice_no: string
  invoice_date: string
  month: number
  year: number
  subtotal: number
  commission_percent: number
  commission_amount: number
  sub_grand_total: number
  tax_amount: number
  grand_total: number
  created_at: string
  items: Array<{ id: number; designation: string; num_staff: number; amount: number }>
  taxes: Array<{ id: number; description: string; percent: number; amount: number }>
}

interface InvoiceEmailLogEntry {
  id: number
  sent_at: string
  sent_to: string
  sent_from: string | null
  sent_by_name: string
  subject: string
}

// ── Constants ─────────────────────────────────────────────────────

const MONTHS = [
  'January','February','March','April','May','June',
  'July','August','September','October','November','December',
]
const YEARS = Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - i)

const DEFAULT_COMPONENT: OtherComponent = {
  type: 'deduction',
  description: '',
  frequency: 'monthly',
  amount: 0,
  calc_type: 'bulk',
  add_to: 'gross',
}

const DEFAULT_MASTER_ITEM: MasterItemForm = {
  name: '',
  item_type: 'benefit',
  scope: 'individual',
  calc_type: 'bulk',
  value: '',
  percentage: '',
  frequency: 'monthly',
  basis: '',
  add_to: 'gross',
}

const DEFAULT_COMPANY_FORM = {
  name: '', short_code: '', email: '',
  basic_pct: '45', hra_pct: '35', spl_allowance_pct: '15', conveyance_pct: '5',
  pf_rate: '12', pf_cap: '1800', working_days_month: '26',
  esi_threshold: '21000', esi_rate: '0.75', prof_tax: '200',
  other_components: [] as Array<{ type: string; description: string; calc_type: string; amount?: number; percentage?: number }>,
  attendance_notes: '', leave_notes: '',
}

const DEFAULT_STAFF_FORM = {
  company_id: '', name: '', emp_ref: '', designation: '', department: '',
  doj: '', gross_salary: '', bank_account: '', pf_number: '',
}

// ── Helpers ───────────────────────────────────────────────────────

function fmtINR(v?: number) {
  if (v === undefined || v === null) return '—'
  return 'Rs ' + v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fmtDateTime(d: string | Date) {
  const dt = typeof d === 'string' ? new Date(d) : d
  const datePart = dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  const dayPart = dt.toLocaleDateString('en-IN', { weekday: 'short' })
  const timePart = dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
  return `${datePart} (${dayPart}) ${timePart}`
}

function RunPayrollTable({ rows, subtotalLabel }: { rows: RunPayrollSummaryRow[]; subtotalLabel: string }) {
  const totalLop = rows.reduce((s, r) => s + r.lop_days, 0)
  return (
    <DualScrollX>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b-2 border-gray-200">
            {['#', 'Name', 'Emp ID', 'Gross Salary', 'LOP Days', 'Total Earnings', 'Total Deductions', 'Net Salary Payable'].map(h => (
              <th key={h} className="text-left py-2 pr-4 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.user_id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50' : ''}`}>
              <td className="py-2 pr-4 text-gray-400 text-xs">{i + 1}</td>
              <td className="py-2 pr-4 font-medium text-gray-900">{r.full_name}</td>
              <td className="py-2 pr-4 font-mono text-xs text-gray-500">{r.emp_id}</td>
              <td className="py-2 pr-4 text-gray-700">{fmtINR(r.gross_salary)}</td>
              <td className="py-2 pr-4">
                {r.lop_days > 0
                  ? <span className="text-red-600 font-semibold">{r.lop_days}d</span>
                  : <span className="text-green-600 text-xs">—</span>}
              </td>
              <td className="py-2 pr-4 text-gray-800 font-medium">{fmtINR(r.total_earnings)}</td>
              <td className="py-2 pr-4 text-red-600">{fmtINR(r.total_deductions)}</td>
              <td className="py-2 pr-4 font-bold text-green-700">{fmtINR(r.net_salary)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-gray-300 bg-gray-100 font-bold">
            <td className="py-2.5 pr-4 text-xs text-gray-500" colSpan={2}>{subtotalLabel}</td>
            <td className="py-2.5 pr-4 text-xs text-gray-500">{rows.length} staff</td>
            <td className="py-2.5 pr-4">{fmtINR(rows.reduce((s, r) => s + r.gross_salary, 0))}</td>
            <td className="py-2.5 pr-4 text-red-600">{totalLop > 0 ? `${totalLop.toFixed(1)}d` : '—'}</td>
            <td className="py-2.5 pr-4">{fmtINR(rows.reduce((s, r) => s + r.total_earnings, 0))}</td>
            <td className="py-2.5 pr-4 text-red-700">{fmtINR(rows.reduce((s, r) => s + r.total_deductions, 0))}</td>
            <td className="py-2.5 pr-4 text-green-700">{fmtINR(rows.reduce((s, r) => s + r.net_salary, 0))}</td>
          </tr>
        </tfoot>
      </table>
    </DualScrollX>
  )
}

// Salary is prorated over the full calendar month (e.g. 31 days in July),
// not working days — we pay for calendar days, not just days the office is open.
function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

function calcSalary(gross: number, lopDays = 0, workingDays = 26, isContract = false) {
  const earnedRatio = lopDays > 0 && workingDays > 0 ? Math.max(0, (workingDays - lopDays) / workingDays) : 1
  const earned = gross * earnedRatio
  if (isContract) {
    // Contract staff: consolidated salary only — no statutory breakup.
    return { earned, basic: 0, hra: 0, splAllowance: 0, conveyance: 0, pf: 0, esi: 0, profTax: 0 }
  }
  const basic = Math.round(earned * 0.45 * 100) / 100
  const hra = Math.round(earned * 0.35 * 100) / 100
  const splAllowance = Math.round(earned * 0.15 * 100) / 100
  const conveyance = Math.round(earned * 0.05 * 100) / 100
  const earnedTaxable = earned - hra
  const pf = Math.min(Math.round(earnedTaxable * 0.12 * 100) / 100, 1800)
  const esi = gross <= 21000 ? Math.round(earned * 0.0075 * 100) / 100 : 0
  const profTax = 200
  return { earned, basic, hra, splAllowance, conveyance, pf, esi, profTax }
}

function getGrossExclusiveAmount(ge: GrossExclusive, annualGross: number): number {
  if (ge.calc_type === 'percentage') {
    return Math.round(((ge.percentage ?? 0) / 100) * annualGross * 100) / 100
  }
  return Number(ge.amount || 0)
}

function getComponentValue(c: OtherComponent, gross: number, deploymentDays = 0): number {
  if (c.calc_type === 'percentage') {
    const multiplier = c.frequency === 'annually' ? 12 : c.frequency === '2x_annually' ? 6 : 1
    const base = Math.round(((c.percentage ?? 0) / 100) * gross * multiplier * 100) / 100
    if (c.frequency === 'monthly' && c.basis === 'attendance_based') {
      return Math.round(base * (deploymentDays / 26) * 100) / 100
    }
    return base
  }
  const amt = c.amount ?? c.value
  return typeof amt === 'number' ? amt : 0
}

// Returns true if this component should appear on the payslip for the given month/year
function isComponentApplicable(c: OtherComponent, month: number, year: number): boolean {
  if (c.start_date) {
    const parts = c.start_date.split('-')
    const sy = parseInt(parts[0]), sm = parseInt(parts[1])
    if (sy > year || (sy === year && sm > month)) return false
  }
  if (c.end_date) {
    const parts = c.end_date.split('-')
    const ey = parseInt(parts[0]), em = parseInt(parts[1])
    if (ey < year || (ey === year && em < month)) return false
  }
  return true
}

function currentMonthStart(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}

// ── Main Component ────────────────────────────────────────────────

export default function PayrollPage() {
  const [tab, setTab] = useState<'items' | 'master' | 'payslip' | 'outsource' | 'runpayroll'>('master')

  // ── Payroll Master Items state ──────────────────────────────────
  const [masterItems, setMasterItems] = useState<PayrollMasterItem[]>([])
  const [editItem, setEditItem] = useState<PayrollMasterItem | null>(null)
  const [isAddingItem, setIsAddingItem] = useState(false)
  const [itemForm, setItemForm] = useState<MasterItemForm>({ ...DEFAULT_MASTER_ITEM })
  const [savingItem, setSavingItem] = useState(false)

  // ── Staff Salary Master state ────────────────────────────────────
  const [staffList, setStaffList] = useState<SalaryRow[]>([])
  const [search, setSearch] = useState('')
  const [editUser, setEditUser] = useState<SalaryRow | null>(null)
  const [editForm, setEditForm] = useState({
    gross_salary: '',
    bank_account: '',
    pf_number: '',
    gross_exclusives: [] as GrossExclusive[],
    other_components: [] as OtherComponent[],
  })
  const [saving, setSaving] = useState(false)

  // ── Pay Slip state ──────────────────────────────────────────────
  const [slipUserId, setSlipUserId] = useState<number | ''>('')
  const [slipMonth, setSlipMonth] = useState(new Date().getMonth() + 1)
  const [slipYear, setSlipYear] = useState(new Date().getFullYear())
  const [lopDays, setLopDays] = useState(0)
  const [slipData, setSlipData] = useState<SalaryRow | null>(null)
  const [slipLoading, setSlipLoading] = useState(false)
  const [lateLopInfo, setLateLopInfo] = useState<{ total_late_minutes: number; lop_applicable: boolean; lop_days: number } | null>(null)
  const [deploymentDays, setDeploymentDays] = useState(0)
  const [officialSummary, setOfficialSummary] = useState<{ count: number; total_hours: number; records: { date: string; od_type: string | null; duration_mins: number; start_time: string; end_time: string; official_details: string | null }[] } | null>(null)

  // ── Outsource state ─────────────────────────────────────────────
  const [outTab, setOutTab] = useState<'companies' | 'staff' | 'import' | 'payroll' | 'invoice'>('companies')

  const [companies, setCompanies] = useState<OutsourceCompany[]>([])
  const [editCompany, setEditCompany] = useState<OutsourceCompany | null>(null)
  const [isAddingCompany, setIsAddingCompany] = useState(false)
  const [companyForm, setCompanyForm] = useState({ ...DEFAULT_COMPANY_FORM })
  const [savingCompany, setSavingCompany] = useState(false)

  const [outStaff, setOutStaff] = useState<OutsourcedStaffMember[]>([])
  const [staffCompanyId, setStaffCompanyId] = useState<number | ''>('')
  const [editStaff, setEditStaff] = useState<OutsourcedStaffMember | null>(null)
  const [isAddingStaff, setIsAddingStaff] = useState(false)
  const [staffForm, setStaffForm] = useState({ ...DEFAULT_STAFF_FORM })
  const [savingStaff, setSavingStaff] = useState(false)

  const [importCompanyId, setImportCompanyId] = useState<number | ''>('')
  const [importMonth, setImportMonth] = useState(new Date().getMonth() + 1)
  const [importYear, setImportYear] = useState(new Date().getFullYear())
  const [importFile, setImportFile] = useState<File | null>(null)
  const [importResult, setImportResult] = useState<{ matched: any[]; unmatched: any[]; total_rows: number } | null>(null)
  const [importing, setImporting] = useState(false)
  const [clearingImport, setClearingImport] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [outPayCompanyId, setOutPayCompanyId] = useState<number | ''>('')
  const [outPayMonth, setOutPayMonth] = useState(new Date().getMonth() + 1)
  const [outPayYear, setOutPayYear] = useState(new Date().getFullYear())
  const [outPayRecords, setOutPayRecords] = useState<any[]>([])
  const [processing, setProcessing] = useState(false)
  const [loadingPayroll, setLoadingPayroll] = useState(false)

  // ── Outsource: Create Invoice state ─────────────────────────────
  const [invCompanyId, setInvCompanyId] = useState<number | ''>('')
  const [invMonth, setInvMonth] = useState(new Date().getMonth() + 1)
  const [invYear, setInvYear] = useState(new Date().getFullYear())
  const [invCommissionPercent, setInvCommissionPercent] = useState(0)
  const [invTaxes, setInvTaxes] = useState<InvoiceTaxField[]>([{ description: '', percent: 0 }])
  const [invItems, setInvItems] = useState<InvoiceLineItem[]>([])
  const [invLoadingSummary, setInvLoadingSummary] = useState(false)
  const [invRunning, setInvRunning] = useState(false)
  const [invList, setInvList] = useState<InvoiceRecord[]>([])
  const [invImportFile, setInvImportFile] = useState<File | null>(null)
  const [invImporting, setInvImporting] = useState(false)
  const invFileInputRef = useRef<HTMLInputElement>(null)
  const [sendingEmailId, setSendingEmailId] = useState<number | null>(null)
  const [emailLogOpenId, setEmailLogOpenId] = useState<number | null>(null)
  const [emailLogEntries, setEmailLogEntries] = useState<Record<number, InvoiceEmailLogEntry[]>>({})
  const [loadingEmailLogId, setLoadingEmailLogId] = useState<number | null>(null)

  // ── Run Payroll state ───────────────────────────────────────────
  const prevMonth = new Date().getMonth() === 0 ? 12 : new Date().getMonth()
  const prevYear = new Date().getMonth() === 0 ? new Date().getFullYear() - 1 : new Date().getFullYear()
  const [runMonth, setRunMonth] = useState(prevMonth)
  const [runYear, setRunYear] = useState(prevYear)
  const [runPayrollData, setRunPayrollData] = useState<{ month: number; year: number; working_days: number; calendar_days: number; up_to_date: string; rows: RunPayrollRow[] } | null>(null)
  const [runLoading, setRunLoading] = useState(false)

  // ── Loaders ─────────────────────────────────────────────────────

  const loadMasterItems = async () => {
    try {
      const res = await payrollApi.masterItems()
      setMasterItems(res.data)
    } catch {
      toast.error('Failed to load payroll master items')
    }
  }

  const loadStaff = async () => {
    try {
      const res = await payrollApi.listSalaryMasters()
      setStaffList(res.data)
    } catch {
      toast.error('Failed to load salary data')
    }
  }

  const loadCompanies = async () => {
    try {
      const res = await outsourceApi.companies()
      setCompanies(res.data)
    } catch {
      toast.error('Failed to load companies')
    }
  }

  const loadOutStaff = async (companyId?: number) => {
    try {
      const res = await outsourceApi.staff(companyId)
      setOutStaff(res.data)
    } catch {
      toast.error('Failed to load staff')
    }
  }

  const loadOutPayroll = async () => {
    if (!outPayCompanyId) return
    setLoadingPayroll(true)
    try {
      const res = await outsourceApi.payroll({ company_id: outPayCompanyId, month: outPayMonth, year: outPayYear })
      setOutPayRecords(res.data)
    } catch {
      toast.error('Failed to load payroll')
    } finally { setLoadingPayroll(false) }
  }

  const loadInvoices = async (companyId?: number) => {
    try {
      const res = await outsourceApi.invoices(companyId ? { company_id: companyId } : {})
      setInvList(res.data)
    } catch {
      toast.error('Failed to load invoices')
    }
  }

  useEffect(() => { loadMasterItems(); loadStaff() }, [])

  useEffect(() => {
    if (tab === 'outsource') loadCompanies()
  }, [tab])

  useEffect(() => {
    if (outTab === 'staff' || outTab === 'import' || outTab === 'payroll' || outTab === 'invoice') loadCompanies()
    if (outTab === 'invoice') loadInvoices()
  }, [outTab])

  // ── Payroll Master handlers ──────────────────────────────────────

  const filtered = useMemo(() =>
    staffList.filter((s) =>
      !search || s.full_name.toLowerCase().includes(search.toLowerCase()) ||
      s.emp_id.toLowerCase().includes(search.toLowerCase()) ||
      s.department.toLowerCase().includes(search.toLowerCase())
    ), [staffList, search])

  const openEdit = (row: SalaryRow) => {
    setEditUser(row)
    setEditForm({
      gross_salary: row.gross_salary?.toString() ?? '',
      bank_account: row.bank_account ?? '',
      pf_number: row.pf_number ?? '',
      gross_exclusives: row.gross_exclusives ? [...row.gross_exclusives] : [],
      other_components: row.other_components ? [...row.other_components] : [],
    })
  }

  const handleSave = async () => {
    if (!editUser) return
    const gross = parseFloat(editForm.gross_salary)
    if (isNaN(gross) || gross <= 0) { toast.error('Enter valid gross salary'); return }
    setSaving(true)
    try {
      await payrollApi.saveSalaryMaster(editUser.user_id, {
        gross_salary: gross,
        bank_account: editForm.bank_account || null,
        pf_number: editForm.pf_number || null,
        gross_exclusives: editForm.gross_exclusives,
        other_components: editForm.other_components,
      })
      toast.success('Payroll master saved')
      setEditUser(null)
      await loadStaff()
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed to save')
    } finally { setSaving(false) }
  }

  // ── Payroll Master Items handlers ────────────────────────────────

  const openAddItem = () => {
    setEditItem(null)
    setItemForm({ ...DEFAULT_MASTER_ITEM })
    setIsAddingItem(true)
  }

  const openEditItem = (m: PayrollMasterItem) => {
    setEditItem(m)
    setItemForm({
      name: m.name,
      item_type: m.item_type,
      scope: m.scope,
      calc_type: m.calc_type,
      value: m.value?.toString() ?? '',
      percentage: m.percentage?.toString() ?? '',
      frequency: m.frequency,
      basis: (m.basis as MasterItemForm['basis']) ?? '',
      add_to: m.add_to,
    })
    setIsAddingItem(true)
  }

  const handleSaveItem = async () => {
    if (!itemForm.name.trim()) { toast.error('Item name is required'); return }
    setSavingItem(true)
    try {
      const payload = {
        name: itemForm.name.trim(),
        item_type: itemForm.item_type,
        scope: itemForm.scope,
        calc_type: itemForm.calc_type,
        value: itemForm.calc_type === 'bulk' ? (parseFloat(itemForm.value) || null) : null,
        percentage: itemForm.calc_type === 'percentage' ? (parseFloat(itemForm.percentage) || null) : null,
        frequency: itemForm.frequency,
        basis: (itemForm.frequency === 'monthly' && itemForm.calc_type === 'percentage' && itemForm.basis) ? itemForm.basis : null,
        add_to: itemForm.add_to,
        is_active: true,
      }
      if (editItem) {
        await payrollApi.updateMasterItem(editItem.id, payload)
        toast.success('Item updated')
      } else {
        await payrollApi.createMasterItem(payload)
        toast.success('Item added to Payroll Master')
      }
      setIsAddingItem(false)
      setEditItem(null)
      await loadMasterItems()
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed to save item')
    } finally { setSavingItem(false) }
  }

  const handleDeleteItem = async (m: PayrollMasterItem) => {
    if (!confirm(`Remove "${m.name}" from Payroll Master?\n\nThis will mark it inactive. Existing staff assignments will not be affected.`)) return
    try {
      await payrollApi.deleteMasterItem(m.id)
      toast.success('Item removed')
      await loadMasterItems()
    } catch {
      toast.error('Failed to remove item')
    }
  }

  const addFromMasterItem = (item: PayrollMasterItem) => {
    setEditForm((f) => ({
      ...f,
      other_components: [
        ...f.other_components,
        {
          type: item.item_type,
          description: item.name,
          frequency: item.frequency,
          calc_type: item.calc_type,
          amount: item.value ?? undefined,
          percentage: item.percentage ?? undefined,
          basis: item.basis ?? undefined,
          add_to: item.add_to,
          start_date: currentMonthStart(),
        },
      ],
    }))
  }

  const addGrossExclusive = () => {
    setEditForm((f) => ({
      ...f,
      gross_exclusives: [...f.gross_exclusives, { description: '', amount: 0, calc_type: 'bulk' as const }],
    }))
  }

  const removeGrossExclusive = (idx: number) => {
    setEditForm((f) => ({ ...f, gross_exclusives: f.gross_exclusives.filter((_, i) => i !== idx) }))
  }

  const updateGrossExclusive = (idx: number, field: keyof GrossExclusive, value: string | number) => {
    setEditForm((f) => {
      const ge = [...f.gross_exclusives]
      ge[idx] = { ...ge[idx], [field]: value }
      return { ...f, gross_exclusives: ge }
    })
  }

  const addOtherComponent = () => {
    setEditForm((f) => ({
      ...f,
      other_components: [...f.other_components, { ...DEFAULT_COMPONENT, start_date: currentMonthStart() }],
    }))
  }

  const removeOtherComponent = (idx: number) => {
    setEditForm((f) => ({ ...f, other_components: f.other_components.filter((_, i) => i !== idx) }))
  }

  const updateOtherComponent = (idx: number, field: string, value: any) => {
    setEditForm((f) => {
      const oc = [...f.other_components]
      oc[idx] = { ...oc[idx], [field]: value }
      return { ...f, other_components: oc }
    })
  }

  // Live preview
  const gross = parseFloat(editForm.gross_salary) || 0
  const annualGross = gross * 12
  const isEditContract = editUser?.is_contract ?? false
  const preview = calcSalary(gross, 0, 26, isEditContract)

  const monthlyGeComps = editForm.other_components.filter(
    c => c.add_to === 'gross_exclusive' && (!c.frequency || c.frequency === 'monthly')
  )
  const monthlyGeNet =
    monthlyGeComps.filter(c => c.type === 'benefit').reduce((s, c) => s + getComponentValue(c, gross), 0) -
    monthlyGeComps.filter(c => c.type === 'deduction').reduce((s, c) => s + getComponentValue(c, gross), 0)
  // Employer-side statutory contributions (CTC only — not deducted from the payslip)
  const employerPfPreview = isEditContract ? 0 : preview.pf
  const employerEsiPreview = (!isEditContract && gross > 0 && gross <= 21000) ? Math.round(gross * 0.0325 * 100) / 100 : 0
  const ctcMonthlyPreview = gross + monthlyGeNet + employerPfPreview + employerEsiPreview

  const annualOtherComps = editForm.other_components.filter(c => c.frequency === 'annually')
  const biannualOtherComps = editForm.other_components.filter(c => c.frequency === '2x_annually')
  const annualCompsTotal = annualOtherComps.reduce((s, c) => s + getComponentValue(c, gross), 0)
  const biannualCompsTotal = biannualOtherComps.reduce((s, c) => s + getComponentValue(c, gross), 0) * 2
  const geTotal = editForm.gross_exclusives.reduce((s, ge) => s + getGrossExclusiveAmount(ge, annualGross), 0)
  const ctcAnnualPreview = ctcMonthlyPreview * 12 + annualCompsTotal + biannualCompsTotal + geTotal

  const grossComponents = editForm.other_components.filter(
    c => (!c.add_to || c.add_to === 'gross') && c.frequency !== 'annually' && c.frequency !== '2x_annually'
  )
  const extraBenefits = grossComponents.filter(c => c.type === 'benefit').reduce((s, c) => s + getComponentValue(c, gross), 0)
  const extraDeductions = grossComponents.filter(c => c.type === 'deduction').reduce((s, c) => s + getComponentValue(c, gross), 0)
  const totalDedPreview = preview.pf + preview.esi + preview.profTax + extraDeductions
  const netPreview = gross + extraBenefits - totalDedPreview

  // ── Pay Slip handlers ────────────────────────────────────────────

  const handleViewSlip = async () => {
    if (!slipUserId) { toast.error('Select a staff member'); return }
    setSlipLoading(true)
    setLateLopInfo(null)
    setDeploymentDays(0)
    setOfficialSummary(null)
    setLopDays(0)
    try {
      const [salaryRes, lateRes, deployRes, officialRes, lopRes] = await Promise.all([
        payrollApi.getSalaryMaster(Number(slipUserId)),
        attendanceApi.monthlyLate(slipYear, slipMonth, Number(slipUserId)).catch(() => null),
        permissionApi.deploymentDays(Number(slipUserId), slipYear, slipMonth).catch(() => null),
        permissionApi.officialSummary(Number(slipUserId), slipYear, slipMonth).catch(() => null),
        payrollApi.runPayroll(slipMonth, slipYear, Number(slipUserId)).catch(() => null),
      ])
      setSlipData(salaryRes.data)
      if (lateRes) setLateLopInfo(lateRes.data)
      if (deployRes) setDeploymentDays(deployRes.data.deployment_days ?? 0)
      if (officialRes) setOfficialSummary(officialRes.data)
      // Auto-fill LOP days from attendance/leave/DOJ. The backend total also folds in
      // late-arrival LOP, but that's shown/added separately via lateLopInfo below, so
      // subtract it back out here to avoid double-counting.
      const lopRow = lopRes?.data?.rows?.[0]
      if (lopRow) setLopDays(Math.max(0, (lopRow.lop_days ?? 0) - (lopRow.late_lop_days ?? 0)))
    } catch (e: any) {
      if (e.response?.status === 404) toast.error('Payroll master not configured for this staff')
      else toast.error('Failed to load salary data')
    } finally { setSlipLoading(false) }
  }

  const effectiveLop = lopDays + (lateLopInfo?.lop_days ?? 0)

  const slipCalc = useMemo(() => {
    if (!slipData?.gross_salary) return null
    const g = slipData.gross_salary
    const calc = calcSalary(g, effectiveLop, daysInMonth(slipYear, slipMonth), slipData.is_contract ?? false)
    // Include global (all-scope) master items converted to OtherComponent format
    const globalAsComps: OtherComponent[] = (slipData.global_items || []).map((mi) => ({
      type: mi.item_type,
      description: mi.name,
      frequency: mi.frequency,
      calc_type: mi.calc_type,
      amount: mi.value,
      percentage: mi.percentage,
      basis: mi.basis,
      add_to: mi.add_to,
    }))
    const allComps = [...(slipData.other_components || []), ...globalAsComps]
    // Only monthly gross components applicable to this payslip month
    const grossComps = allComps.filter(
      c => (!c.add_to || c.add_to === 'gross') &&
           c.frequency !== 'annually' && c.frequency !== '2x_annually' &&
           isComponentApplicable(c, slipMonth, slipYear)
    )
    const otherBen = grossComps.filter(c => c.type === 'benefit').reduce((s, c) => s + getComponentValue(c, g, deploymentDays), 0)
    const otherDed = grossComps.filter(c => c.type === 'deduction').reduce((s, c) => s + getComponentValue(c, g, deploymentDays), 0)
    const totalDed = calc.pf + calc.esi + calc.profTax + otherDed
    const earnedTotal = calc.earned + otherBen
    const net = Math.max(0, earnedTotal - totalDed)
    return { ...calc, totalDed, net, g, grossComps, otherBen, earnedTotal }
  }, [slipData, effectiveLop, deploymentDays, slipMonth, slipYear])

  const handlePrint = () => {
    if (!slipData || !slipCalc) return
    const g = slipCalc.g
    const calc = slipCalc
    const monthName = MONTHS[slipMonth - 1]
    const earned = calc.earned
    const earnedTotal = calc.earnedTotal
    const totalDeductions = calc.totalDed
    const net = calc.net

    const benefitRows = slipCalc.grossComps
      .filter(c => c.type === 'benefit')
      .map(c => `<tr><td>${c.description}</td><td style="text-align:right">${getComponentValue(c, g, deploymentDays).toLocaleString('en-IN', {minimumFractionDigits:2})}</td></tr>`)
      .join('')

    const deductionRows = slipCalc.grossComps
      .filter(c => c.type === 'deduction')
      .map(c => `<tr><td>${c.description}</td><td style="text-align:right">${getComponentValue(c, g, deploymentDays).toLocaleString('en-IN', {minimumFractionDigits:2})}</td></tr>`)
      .join('')

    const html = `<!DOCTYPE html>
<html>
<head>
  <title>Pay Slip - ${slipData.full_name} - ${monthName} ${slipYear}</title>
  <style>
    body { font-family: Arial, sans-serif; margin: 0; padding: 20px; font-size: 13px; color: #222; }
    .slip { max-width: 700px; margin: 0 auto; border: 1px solid #ccc; }
    .header { position: relative; display: flex; align-items: center; background: #fff; border-bottom: 2px solid #ddd; padding: 12px 20px; }
    .header img { width: 195px; height: 112px; object-fit: contain; flex-shrink: 0; }
    .header-title { position: absolute; left: 0; right: 0; text-align: center; pointer-events: none; }
    .header h1 { margin: 0; font-size: 22px; letter-spacing: 3px; color: #1a2540; }
    .header p { margin: 4px 0 0; font-size: 12px; color: #555; }
    .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 20px; padding: 16px 20px; border-bottom: 1px solid #ddd; }
    .info-row { display: flex; gap: 8px; font-size: 12px; }
    .info-label { color: #666; min-width: 110px; }
    .info-val { font-weight: 600; }
    .tables { display: grid; grid-template-columns: 1fr 1fr; gap: 0; }
    table { width: 100%; border-collapse: collapse; }
    th { background: #f0f0f0; text-align: left; padding: 6px 10px; font-size: 11px; border: 1px solid #ddd; }
    td { padding: 5px 10px; font-size: 12px; border: 1px solid #eee; }
    .total-row td { font-weight: bold; background: #f7f7f7; border-top: 2px solid #ccc; }
    .net-row { background: #1a2540; color: white; }
    .net-row td { padding: 10px; font-size: 14px; font-weight: bold; border-top: 2px solid #1a2540; }
    .footer { text-align: center; padding: 12px; font-size: 11px; color: #555; border-top: 1px solid #ddd; }
  </style>
</head>
<body>
<div class="slip">
  <div class="header">
    <img src="/gudbro-merp-logo-white.png" alt="gudBro mERP" />
    <div class="header-title">
      <h1>PAY SLIP</h1>
      <p>For the Month of ${monthName} ${slipYear}</p>
    </div>
  </div>
  <div class="info-grid">
    <div class="info-row"><span class="info-label">Name:</span><span class="info-val">${slipData.full_name}</span></div>
    <div class="info-row"><span class="info-label">Month / Year:</span><span class="info-val">${monthName} ${slipYear}</span></div>
    <div class="info-row"><span class="info-label">Designation:</span><span class="info-val">${slipData.designation || '—'}</span></div>
    <div class="info-row"><span class="info-label">Emp ID:</span><span class="info-val">${slipData.emp_id}</span></div>
    <div class="info-row"><span class="info-label">Department:</span><span class="info-val">${slipData.department}</span></div>
    <div class="info-row"><span class="info-label">Date of Join:</span><span class="info-val">${slipData.doj || '—'}</span></div>
    <div class="info-row"><span class="info-label">PF Number:</span><span class="info-val">${slipData.pf_number || '—'}</span></div>
    <div class="info-row"><span class="info-label">Bank Account:</span><span class="info-val">${slipData.bank_account || '—'}</span></div>
  </div>
  <div class="tables">
    <table>
      <thead><tr><th>Earnings</th><th style="text-align:right">Amount (Rs)</th></tr></thead>
      <tbody>
        <tr><td>${slipData.is_contract ? 'Consolidated Salary' : 'Gross Salary'}</td><td style="text-align:right">${g.toLocaleString('en-IN', {minimumFractionDigits:2})}</td></tr>
        ${slipData.is_contract ? '' : `
        <tr><td>Basic</td><td style="text-align:right">${calc.basic.toLocaleString('en-IN', {minimumFractionDigits:2})}</td></tr>
        <tr><td>HRA</td><td style="text-align:right">${calc.hra.toLocaleString('en-IN', {minimumFractionDigits:2})}</td></tr>
        <tr><td>Special Allowance</td><td style="text-align:right">${calc.splAllowance.toLocaleString('en-IN', {minimumFractionDigits:2})}</td></tr>
        <tr><td>Conveyance</td><td style="text-align:right">${calc.conveyance.toLocaleString('en-IN', {minimumFractionDigits:2})}</td></tr>`}
        ${benefitRows}
        ${effectiveLop > 0 ? `<tr><td>LOP (${effectiveLop} days${lateLopInfo?.lop_days ? ' incl. 0.5d late attendance' : ''})</td><td style="text-align:right; color:red">-${(g - earned).toLocaleString('en-IN', {minimumFractionDigits:2})}</td></tr>` : ''}
        <tr class="total-row"><td>Total Earnings</td><td style="text-align:right">${earnedTotal.toLocaleString('en-IN', {minimumFractionDigits:2})}</td></tr>
      </tbody>
    </table>
    <table>
      <thead><tr><th>Deductions</th><th style="text-align:right">Amount (Rs)</th></tr></thead>
      <tbody>
        ${slipData.is_contract ? '' : `
        <tr><td>PF</td><td style="text-align:right">${calc.pf.toLocaleString('en-IN', {minimumFractionDigits:2})}</td></tr>
        <tr><td>ESI</td><td style="text-align:right">${calc.esi.toLocaleString('en-IN', {minimumFractionDigits:2})}</td></tr>
        <tr><td>Professional Tax</td><td style="text-align:right">${calc.profTax.toLocaleString('en-IN', {minimumFractionDigits:2})}</td></tr>`}
        ${deductionRows}
        <tr class="total-row"><td>Total Deductions</td><td style="text-align:right">${totalDeductions.toLocaleString('en-IN', {minimumFractionDigits:2})}</td></tr>
      </tbody>
    </table>
  </div>
  <table>
    <tr class="net-row">
      <td>NET SALARY PAYABLE</td>
      <td style="text-align:right">Rs ${net.toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
    </tr>
  </table>
  <div class="footer">
    Ibhan Agile Talent Technologies Pvt. Ltd.<br/>
    RV Tower, 10, GST Road, Guindy Industrial Estate, Chennai 600032.
  </div>
</div>
<script>window.onload = function(){ window.print(); }</script>
</body>
</html>`
    const w = window.open('', '_blank', 'width=800,height=700')
    if (w) { w.document.write(html); w.document.close() }
  }

  // ── Outsource: Company handlers ───────────────────────────────────

  const openAddCompany = () => {
    setEditCompany(null)
    setCompanyForm({ ...DEFAULT_COMPANY_FORM })
    setIsAddingCompany(true)
  }

  const openEditCompany = (c: OutsourceCompany) => {
    setEditCompany(c)
    setCompanyForm({
      name: c.name, short_code: c.short_code || '', email: c.email || '',
      basic_pct: String(c.basic_pct), hra_pct: String(c.hra_pct),
      spl_allowance_pct: String(c.spl_allowance_pct), conveyance_pct: String(c.conveyance_pct),
      pf_rate: String(c.pf_rate), pf_cap: String(c.pf_cap),
      working_days_month: String(c.working_days_month),
      esi_threshold: String(c.esi_threshold), esi_rate: String(c.esi_rate),
      prof_tax: String(c.prof_tax),
      other_components: [...(c.other_components || [])],
      attendance_notes: c.attendance_notes || '',
      leave_notes: c.leave_notes || '',
    })
    setIsAddingCompany(true)
  }

  const handleSaveCompany = async () => {
    if (!companyForm.name.trim()) { toast.error('Company name is required'); return }
    setSavingCompany(true)
    try {
      const payload = {
        name: companyForm.name.trim(),
        short_code: companyForm.short_code || null,
        email: companyForm.email || null,
        basic_pct: parseFloat(companyForm.basic_pct) || 0,
        hra_pct: parseFloat(companyForm.hra_pct) || 0,
        spl_allowance_pct: parseFloat(companyForm.spl_allowance_pct) || 0,
        conveyance_pct: parseFloat(companyForm.conveyance_pct) || 0,
        pf_rate: parseFloat(companyForm.pf_rate) || 12,
        pf_cap: parseFloat(companyForm.pf_cap) || 1800,
        working_days_month: parseInt(companyForm.working_days_month) || 26,
        esi_threshold: parseFloat(companyForm.esi_threshold) || 21000,
        esi_rate: parseFloat(companyForm.esi_rate) || 0.75,
        prof_tax: parseFloat(companyForm.prof_tax) || 200,
        other_components: companyForm.other_components,
        attendance_notes: companyForm.attendance_notes || null,
        leave_notes: companyForm.leave_notes || null,
      }
      if (editCompany) {
        await outsourceApi.updateCompany(editCompany.id, payload)
        toast.success('Company updated')
      } else {
        await outsourceApi.addCompany(payload)
        toast.success('Company added')
      }
      setIsAddingCompany(false)
      setEditCompany(null)
      await loadCompanies()
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed to save company')
    } finally { setSavingCompany(false) }
  }

  const addCompanyComponent = () => {
    setCompanyForm(f => ({
      ...f,
      other_components: [...f.other_components, { type: 'benefit', description: '', calc_type: 'bulk', amount: 0 }],
    }))
  }

  const removeCompanyComponent = (idx: number) => {
    setCompanyForm(f => ({ ...f, other_components: f.other_components.filter((_, i) => i !== idx) }))
  }

  const updateCompanyComponent = (idx: number, field: string, value: any) => {
    setCompanyForm(f => {
      const oc = [...f.other_components]
      oc[idx] = { ...oc[idx], [field]: value }
      return { ...f, other_components: oc }
    })
  }

  // ── Outsource: Staff handlers ──────────────────────────────────────

  const openAddStaff = () => {
    setEditStaff(null)
    setStaffForm({ ...DEFAULT_STAFF_FORM, company_id: staffCompanyId ? String(staffCompanyId) : '' })
    setIsAddingStaff(true)
  }

  const openEditStaff = (s: OutsourcedStaffMember) => {
    setEditStaff(s)
    setStaffForm({
      company_id: String(s.company_id), name: s.name, emp_ref: s.emp_ref || '',
      designation: s.designation || '', department: s.department || '',
      doj: s.doj || '', gross_salary: String(s.gross_salary),
      bank_account: s.bank_account || '', pf_number: s.pf_number || '',
    })
    setIsAddingStaff(true)
  }

  const handleSaveStaff = async () => {
    if (!staffForm.name.trim()) { toast.error('Staff name is required'); return }
    if (!staffForm.company_id) { toast.error('Select a company'); return }
    const gross = parseFloat(staffForm.gross_salary)
    if (isNaN(gross) || gross <= 0) { toast.error('Enter valid gross salary'); return }
    setSavingStaff(true)
    try {
      const payload = {
        company_id: parseInt(staffForm.company_id),
        name: staffForm.name.trim(),
        emp_ref: staffForm.emp_ref || null,
        designation: staffForm.designation || null,
        department: staffForm.department || null,
        doj: staffForm.doj || null,
        gross_salary: gross,
        bank_account: staffForm.bank_account || null,
        pf_number: staffForm.pf_number || null,
      }
      if (editStaff) {
        await outsourceApi.updateStaff(editStaff.id, payload)
        toast.success('Staff updated')
      } else {
        await outsourceApi.addStaff(payload)
        toast.success('Staff added')
      }
      setIsAddingStaff(false)
      setEditStaff(null)
      await loadOutStaff(staffCompanyId || undefined)
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed to save staff')
    } finally { setSavingStaff(false) }
  }

  const handleRemoveStaff = async (s: OutsourcedStaffMember) => {
    if (!confirm(`Remove ${s.name} from the list?`)) return
    try {
      await outsourceApi.removeStaff(s.id)
      toast.success('Staff removed')
      await loadOutStaff(staffCompanyId || undefined)
    } catch {
      toast.error('Failed to remove staff')
    }
  }

  // ── Outsource: Import handlers ─────────────────────────────────────

  const handleImport = async () => {
    if (!importCompanyId) { toast.error('Select a company'); return }
    if (!importFile) { toast.error('Select an Excel file'); return }
    setImporting(true)
    setImportResult(null)
    try {
      const fd = new FormData()
      fd.append('company_id', String(importCompanyId))
      fd.append('month', String(importMonth))
      fd.append('year', String(importYear))
      fd.append('file', importFile)
      const res = await outsourceApi.importAttendance(fd)
      setImportResult(res.data)
      toast.success(`Imported: ${res.data.matched.length} matched, ${res.data.unmatched.length} unmatched`)
      if (fileInputRef.current) fileInputRef.current.value = ''
      setImportFile(null)
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Import failed')
    } finally { setImporting(false) }
  }

  const handleClearImportedAttendance = async () => {
    if (!importCompanyId) { toast.error('Select a company'); return }
    const companyName = companies.find(c => c.id === importCompanyId)?.name || 'this company'
    if (!confirm(`Remove all imported attendance for ${companyName} — ${MONTHS[importMonth - 1]} ${importYear}? This cannot be undone.`)) return
    setClearingImport(true)
    try {
      const res = await outsourceApi.clearAttendance({ company_id: importCompanyId, month: importMonth, year: importYear })
      toast.success(`Removed ${res.data.deleted} imported record(s)`)
      setImportResult(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      setImportFile(null)
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed to remove imported attendance')
    } finally { setClearingImport(false) }
  }

  // ── Outsource: Payroll handlers ────────────────────────────────────

  const handleProcessPayroll = async () => {
    if (!outPayCompanyId) { toast.error('Select a company'); return }
    setProcessing(true)
    try {
      const res = await outsourceApi.processPayroll({
        company_id: outPayCompanyId,
        month: outPayMonth,
        year: outPayYear,
      })
      toast.success(`Payroll processed for ${res.data.count} staff`)
      await loadOutPayroll()
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed to process payroll')
    } finally { setProcessing(false) }
  }

  // ── Outsource: Create Invoice handlers ──────────────────────────

  const loadInvoiceStaffSummary = async () => {
    if (!invCompanyId) { toast.error('Select a company'); return }
    setInvLoadingSummary(true)
    try {
      const res = await outsourceApi.invoiceStaffSummary({ company_id: invCompanyId, month: invMonth, year: invYear })
      setInvItems(res.data.map((r: { designation: string; num_staff: number }) => ({ ...r, amount: 0 })))
      if (res.data.length === 0) toast.error('No attendance found for this company/month. Import attendance first.')
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed to load staff summary')
    } finally { setInvLoadingSummary(false) }
  }

  const handleInvoiceImport = async () => {
    if (!invCompanyId) { toast.error('Select a company'); return }
    if (!invImportFile) { toast.error('Select an Excel file'); return }
    setInvImporting(true)
    try {
      const fd = new FormData()
      fd.append('company_id', String(invCompanyId))
      fd.append('month', String(invMonth))
      fd.append('year', String(invYear))
      fd.append('file', invImportFile)
      const res = await outsourceApi.importAttendance(fd)
      toast.success(`Imported: ${res.data.matched.length} matched, ${res.data.unmatched.length} unmatched`)
      if (invFileInputRef.current) invFileInputRef.current.value = ''
      setInvImportFile(null)
      await loadInvoiceStaffSummary()
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Import failed')
    } finally { setInvImporting(false) }
  }

  const updateInvItemAmount = (idx: number, amount: number) => {
    setInvItems(prev => prev.map((it, i) => i === idx ? { ...it, amount } : it))
  }

  const updateInvTax = (idx: number, field: 'description' | 'percent', value: string | number) => {
    setInvTaxes(prev => prev.map((t, i) => i === idx ? { ...t, [field]: value } : t))
  }

  const addInvTaxField = () => {
    setInvTaxes(prev => [...prev, { description: '', percent: 0 }])
  }

  const removeInvTaxField = (idx: number) => {
    setInvTaxes(prev => prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx))
  }

  const invSubtotal = invItems.reduce((s, it) => s + it.amount, 0)
  const invCommissionAmount = invSubtotal * invCommissionPercent / 100
  const invSubGrandTotal = invSubtotal + invCommissionAmount
  const invTaxAmounts = invTaxes.map(t => invSubGrandTotal * (t.percent || 0) / 100)
  const invTaxAmount = invTaxAmounts.reduce((s, a) => s + a, 0)
  const invGrandTotal = invSubGrandTotal + invTaxAmount

  const handleRunInvoice = async () => {
    if (!invCompanyId) { toast.error('Select a company'); return }
    if (invItems.length === 0) { toast.error('Load the staff summary first'); return }
    setInvRunning(true)
    try {
      const res = await outsourceApi.runInvoice({
        company_id: invCompanyId, month: invMonth, year: invYear,
        commission_percent: invCommissionPercent,
        taxes: invTaxes
          .filter(t => t.description.trim() || t.percent)
          .map(t => ({ description: t.description.trim() || 'Tax', percent: t.percent })),
        items: invItems.map(it => ({ designation: it.designation, num_staff: it.num_staff, amount: it.amount })),
      })
      toast.success(`Invoice ${res.data.invoice_no} generated`)
      setInvList(prev => [res.data, ...prev])
      handlePrintInvoice(res.data)
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed to run invoice')
    } finally { setInvRunning(false) }
  }

  const handlePrintInvoice = (inv: InvoiceRecord) => {
    const monthName = MONTHS[inv.month - 1]
    const rows = inv.items.map(it => `<tr><td>${it.designation}</td><td style="text-align:center">${it.num_staff}</td><td style="text-align:right">${it.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td></tr>`).join('')
    const taxRows = inv.taxes.map(t => `<tr class="total-row"><td colspan="2">${t.description} @ ${t.percent}%</td><td style="text-align:right">${t.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td></tr>`).join('')

    const html = `<!DOCTYPE html>
<html>
<head>
  <title>Invoice ${inv.invoice_no} - ${inv.company_name}</title>
  <style>
    body { font-family: Arial, sans-serif; margin: 0; padding: 20px; font-size: 13px; color: #222; }
    .slip { max-width: 700px; margin: 0 auto; border: 1px solid #ccc; }
    .header { position: relative; display: flex; align-items: center; background: #fff; border-bottom: 2px solid #ddd; padding: 12px 20px; }
    .header img { width: 195px; height: 112px; object-fit: contain; flex-shrink: 0; }
    .header-title { position: absolute; left: 0; right: 0; text-align: center; pointer-events: none; }
    .header h1 { margin: 0; font-size: 22px; letter-spacing: 3px; color: #1a2540; }
    .header p { margin: 4px 0 0; font-size: 12px; color: #555; }
    .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 20px; padding: 16px 20px; border-bottom: 1px solid #ddd; }
    .info-row { display: flex; gap: 8px; font-size: 12px; }
    .info-label { color: #666; min-width: 110px; }
    .info-val { font-weight: 600; }
    table { width: 100%; border-collapse: collapse; }
    th { background: #f0f0f0; text-align: left; padding: 6px 10px; font-size: 11px; border: 1px solid #ddd; }
    td { padding: 6px 10px; font-size: 12px; border: 1px solid #eee; }
    .total-row td { font-weight: bold; background: #f7f7f7; border-top: 2px solid #ccc; }
    .net-row { background: #1a2540; color: white; }
    .net-row td { padding: 10px; font-size: 14px; font-weight: bold; border-top: 2px solid #1a2540; }
    .footer { text-align: center; padding: 12px; font-size: 11px; color: #555; border-top: 1px solid #ddd; }
  </style>
</head>
<body>
<div class="slip">
  <div class="header">
    <img src="/gudbro-merp-logo-white.png" alt="gudBro mERP" />
    <div class="header-title">
      <h1>INVOICE</h1>
      <p>${inv.invoice_no}</p>
    </div>
  </div>
  <div class="info-grid">
    <div class="info-row"><span class="info-label">Invoice To:</span><span class="info-val">${inv.company_name}</span></div>
    <div class="info-row"><span class="info-label">Invoice Date:</span><span class="info-val">${inv.invoice_date}</span></div>
    <div class="info-row"><span class="info-label">Invoice No:</span><span class="info-val">${inv.invoice_no}</span></div>
    <div class="info-row"><span class="info-label">For the Month of:</span><span class="info-val">${monthName} ${inv.year}</span></div>
  </div>
  <table>
    <thead><tr><th>Designation</th><th style="text-align:center">No. of Staff</th><th style="text-align:right">Amount (Rs)</th></tr></thead>
    <tbody>
      ${rows}
      <tr class="total-row"><td colspan="2">Total</td><td style="text-align:right">${inv.subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td></tr>
      <tr class="total-row"><td colspan="2">Commission @ ${inv.commission_percent}%</td><td style="text-align:right">${inv.commission_amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td></tr>
      <tr class="total-row"><td colspan="2">Sub-grand Total</td><td style="text-align:right">${inv.sub_grand_total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td></tr>
      ${taxRows}
    </tbody>
  </table>
  <table>
    <tr class="net-row">
      <td>GRAND TOTAL</td>
      <td style="text-align:right">Rs ${inv.grand_total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
    </tr>
  </table>
  <div class="footer">
    Ibhan Agile Talent Technologies Pvt. Ltd.<br/>
    RV Tower, 10, GST Road, Guindy Industrial Estate, Chennai 600032.
  </div>
</div>
<script>window.onload = function(){ window.print(); }</script>
</body>
</html>`
    const w = window.open('', '_blank', 'width=800,height=700')
    if (w) { w.document.write(html); w.document.close() }
  }

  const handleSendInvoiceEmail = async (inv: InvoiceRecord) => {
    const company = companies.find(c => c.id === inv.company_id)
    let email = company?.email || ''
    if (!email) {
      const entered = window.prompt(`No email on file for ${inv.company_name}. Enter the recipient's email:`)
      if (!entered) return
      email = entered.trim()
    }
    setSendingEmailId(inv.id)
    try {
      const res = await outsourceApi.sendInvoiceEmail(inv.id, email)
      toast.success(res.data.message || 'Invoice emailed')
      setEmailLogEntries(prev => {
        const next = { ...prev }
        delete next[inv.id]
        return next
      })
      if (emailLogOpenId === inv.id) await loadEmailLog(inv.id)
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed to send email')
    } finally { setSendingEmailId(null) }
  }

  const loadEmailLog = async (invoiceId: number) => {
    setLoadingEmailLogId(invoiceId)
    try {
      const res = await outsourceApi.invoiceEmailLog(invoiceId)
      setEmailLogEntries(prev => ({ ...prev, [invoiceId]: res.data }))
    } catch {
      toast.error('Failed to load email history')
    } finally { setLoadingEmailLogId(null) }
  }

  const toggleEmailLog = async (invoiceId: number) => {
    if (emailLogOpenId === invoiceId) { setEmailLogOpenId(null); return }
    setEmailLogOpenId(invoiceId)
    if (!emailLogEntries[invoiceId]) await loadEmailLog(invoiceId)
  }

  const viewEmailLogDetail = async (logId: number) => {
    try {
      const res = await outsourceApi.invoiceEmailLogDetail(logId)
      const w = window.open('', '_blank', 'width=800,height=700')
      if (w) {
        w.document.write(`<!DOCTYPE html><html><head><title>${res.data.subject}</title></head><body>${res.data.body_html}</body></html>`)
        w.document.close()
      }
    } catch {
      toast.error('Failed to load sent email')
    }
  }

  // ── Run Payroll handler ──────────────────────────────────────────

  const handleRunPayroll = async () => {
    setRunLoading(true)
    setRunPayrollData(null)
    try {
      const res = await payrollApi.runPayroll(runMonth, runYear)
      setRunPayrollData(res.data)
    } catch {
      toast.error('Failed to run payroll')
    } finally { setRunLoading(false) }
  }

  const handleDownloadExcel = () => {
    if (!runPayrollRows.length || !runPayrollData) return

    const monthName = MONTHS[runPayrollData.month - 1]
    const periodLabel = `${monthName} ${runPayrollData.year}`

    // Build rows: header + data + subtotals per section, then grand total
    const headers = ['#', 'Name', 'Emp ID', 'Gross Salary (Rs)', 'LOP Days', 'Total Earnings (Rs)', 'Total Deductions (Rs)', 'Net Salary Payable (Rs)']

    const toDataRows = (rows: typeof runPayrollRows) => rows.map((r, i) => [
      i + 1,
      r.full_name,
      r.emp_id,
      r.gross_salary,
      r.lop_days || 0,
      r.total_earnings,
      r.total_deductions,
      r.net_salary,
    ])

    const toTotalsRow = (label: string, rows: typeof runPayrollRows) => [
      label,
      `${rows.length} staff`,
      '',
      rows.reduce((s, r) => s + r.gross_salary, 0),
      rows.reduce((s, r) => s + (r.lop_days || 0), 0),
      rows.reduce((s, r) => s + r.total_earnings, 0),
      rows.reduce((s, r) => s + r.total_deductions, 0),
      rows.reduce((s, r) => s + r.net_salary, 0),
    ]

    const wsData: (string | number)[][] = [
      [`Payroll Summary — ${periodLabel}`],
      [`Period up to: ${runPayrollData.up_to_date}  |  Working days: ${runPayrollData.working_days}  |  Salary basis (calendar days): ${runPayrollData.calendar_days}`],
      [],
    ]

    if (runPayrollStaffRows.length > 0) {
      wsData.push(['Staff'], headers, ...toDataRows(runPayrollStaffRows), toTotalsRow('SUBTOTAL — STAFF', runPayrollStaffRows), [])
    }
    if (runPayrollInternRows.length > 0) {
      wsData.push(['Interns'], headers, ...toDataRows(runPayrollInternRows), toTotalsRow('SUBTOTAL — INTERNS', runPayrollInternRows), [])
    }
    wsData.push(toTotalsRow('GRAND TOTAL', runPayrollRows))

    const wb = XLSX.utils.book_new()
    const ws = XLSX.utils.aoa_to_sheet(wsData)

    // Column widths
    ws['!cols'] = [
      { wch: 5 },   // #
      { wch: 28 },  // Name
      { wch: 14 },  // Emp ID
      { wch: 18 },  // Gross
      { wch: 10 },  // LOP
      { wch: 20 },  // Earnings
      { wch: 20 },  // Deductions
      { wch: 22 },  // Net
    ]

    XLSX.utils.book_append_sheet(wb, ws, periodLabel.replace('/', '-'))
    XLSX.writeFile(wb, `Payroll_${monthName}_${runPayrollData.year}.xlsx`)
  }

  // Compute per-staff payroll summary for the Run Payroll tab
  const runPayrollRows = useMemo(() => {
    if (!runPayrollData) return []
    const lopMap = new Map(runPayrollData.rows.map(r => [r.user_id, r]))
    const wd = runPayrollData.calendar_days || daysInMonth(runPayrollData.year, runPayrollData.month)

    const globalAsComps: OtherComponent[] = masterItems
      .filter(mi => mi.is_active && mi.scope === 'all' && mi.frequency !== 'annually' && mi.frequency !== '2x_annually')
      .map(mi => ({
        type: mi.item_type,
        description: mi.name,
        frequency: mi.frequency,
        calc_type: mi.calc_type,
        amount: mi.value ?? undefined,
        percentage: mi.percentage ?? undefined,
        basis: mi.basis ?? undefined,
        add_to: mi.add_to,
      }))

    return staffList
      .filter(s => s.gross_salary)
      .map(s => {
        const lopInfo = lopMap.get(s.user_id)
        const lopDays = lopInfo?.lop_days ?? 0
        const g = s.gross_salary!

        const allComps = [...(s.other_components || []), ...globalAsComps]
        const grossComps = allComps.filter(
          c => (!c.add_to || c.add_to === 'gross') &&
               c.frequency !== 'annually' && c.frequency !== '2x_annually' &&
               isComponentApplicable(c, runMonth, runYear)
        )

        const earnRatio = wd > 0 ? Math.max(0, (wd - lopDays) / wd) : 1
        const earned = Math.round(g * earnRatio * 100) / 100
        const earnedTaxable = earned - earned * 0.35
        const pf = s.is_contract ? 0 : Math.min(Math.round(earnedTaxable * 0.12 * 100) / 100, 1800)
        const esi = s.is_contract ? 0 : (g <= 21000 ? Math.round(earned * 0.0075 * 100) / 100 : 0)
        const profTax = s.is_contract ? 0 : 200

        const extraBenefits = grossComps.filter(c => c.type === 'benefit').reduce((sum, c) => sum + getComponentValue(c, g), 0)
        const extraDeductions = grossComps.filter(c => c.type === 'deduction').reduce((sum, c) => sum + getComponentValue(c, g), 0)

        const totalDeductions = Math.round((pf + esi + profTax + extraDeductions) * 100) / 100
        const totalEarnings = Math.round((earned + extraBenefits) * 100) / 100
        const netSalary = Math.max(0, Math.round((totalEarnings - totalDeductions) * 100) / 100)

        return {
          user_id: s.user_id,
          emp_id: s.emp_id,
          full_name: s.full_name,
          designation: s.designation,
          gross_salary: g,
          lop_days: lopDays,
          total_earnings: totalEarnings,
          total_deductions: totalDeductions,
          net_salary: netSalary,
        }
      })
  }, [runPayrollData, staffList, masterItems, runMonth, runYear])

  // Interns are staff whose designation contains "Intern" (case-insensitive); everyone else is regular staff.
  const runPayrollStaffRows = useMemo(
    () => runPayrollRows.filter(r => !r.designation?.toLowerCase().includes('intern')),
    [runPayrollRows]
  )
  const runPayrollInternRows = useMemo(
    () => runPayrollRows.filter(r => r.designation?.toLowerCase().includes('intern')),
    [runPayrollRows]
  )

  const sumPayrollRows = (rows: typeof runPayrollRows) => ({
    count: rows.length,
    gross_salary: rows.reduce((s, r) => s + r.gross_salary, 0),
    lop_days: rows.reduce((s, r) => s + r.lop_days, 0),
    total_earnings: rows.reduce((s, r) => s + r.total_earnings, 0),
    total_deductions: rows.reduce((s, r) => s + r.total_deductions, 0),
    net_salary: rows.reduce((s, r) => s + r.net_salary, 0),
  })

  // ── Render ────────────────────────────────────────────────────────

  return (
    <div className="w-full">
      <h1 className="text-xl font-bold text-gray-900 mb-1">Payroll</h1>
      <p className="text-sm text-gray-500 mb-5">Payroll master configuration, pay slips, and outsource payroll</p>

      <div className="flex gap-1 mb-5 bg-gray-100 p-1 rounded-lg w-fit flex-wrap">
        {(['items', 'master', 'payslip', 'runpayroll', 'outsource'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-5 py-1.5 rounded-md text-sm font-medium transition-colors ${tab === t ? 'bg-white shadow text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
          >
            {t === 'items' ? 'Payroll Master' : t === 'master' ? 'Staff Salary' : t === 'payslip' ? 'Pay Slips' : t === 'outsource' ? 'Outsource Payroll' : 'Run Payroll'}
          </button>
        ))}
      </div>

      {/* ── Payroll Master Items ───────────────────────────────────── */}
      {tab === 'items' && (
        <div>
          {isAddingItem ? (
            <div className="card max-w-lg">
              <div className="flex items-center justify-between pb-3 border-b border-gray-100 mb-5">
                <h2 className="text-base font-semibold">{editItem ? 'Edit Payroll Item' : 'Add Payroll Master Item'}</h2>
                <div className="flex items-center gap-2">
                  <button onClick={() => { setIsAddingItem(false); setEditItem(null) }} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
                  <button className="btn-primary" onClick={handleSaveItem} disabled={savingItem}>{savingItem ? 'Saving...' : editItem ? 'Update Item' : 'Add Item'}</button>
                </div>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Item Name *</label>
                  <input className="input" value={itemForm.name} onChange={e => setItemForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. Heat Allowance, Outstation Allowance, Loan Deduction" />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Type</label>
                    <select className="input" value={itemForm.item_type} onChange={e => setItemForm(f => ({ ...f, item_type: e.target.value as any }))}>
                      <option value="benefit">Benefit</option>
                      <option value="deduction">Deduction</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Scope</label>
                    <select className="input" value={itemForm.scope} onChange={e => setItemForm(f => ({ ...f, scope: e.target.value as any }))}>
                      <option value="individual">Individual Only</option>
                      <option value="all">All Staff (auto-applies)</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Calculation</label>
                    <select className="input" value={itemForm.calc_type} onChange={e => setItemForm(f => ({ ...f, calc_type: e.target.value as any, value: '', percentage: '' }))}>
                      <option value="bulk">Bulk Amount (Rs)</option>
                      <option value="percentage">Percentage of Gross</option>
                    </select>
                  </div>
                  <div>
                    {itemForm.calc_type === 'bulk' ? (
                      <>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Amount (Rs)</label>
                        <input type="number" className="input" value={itemForm.value} onChange={e => setItemForm(f => ({ ...f, value: e.target.value }))} placeholder="0" />
                      </>
                    ) : (
                      <>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Percentage %</label>
                        <input type="number" className="input" value={itemForm.percentage} onChange={e => setItemForm(f => ({ ...f, percentage: e.target.value }))} placeholder="0" />
                      </>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Frequency</label>
                    <select className="input" value={itemForm.frequency} onChange={e => setItemForm(f => ({ ...f, frequency: e.target.value as any }))}>
                      <option value="monthly">Monthly</option>
                      <option value="annually">Annually</option>
                      <option value="2x_annually">2× Annually</option>
                    </select>
                  </div>
                  {itemForm.frequency === 'monthly' && itemForm.calc_type === 'percentage' && (
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Basis</label>
                      <select className="input" value={itemForm.basis} onChange={e => setItemForm(f => ({ ...f, basis: e.target.value as any }))}>
                        <option value="full_month">Full Month</option>
                        <option value="attendance_based">Attendance Based</option>
                      </select>
                    </div>
                  )}
                </div>
                {itemForm.frequency === 'monthly' && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Applies Towards</label>
                    <div className="flex gap-4">
                      <label className="flex items-center gap-2 text-sm cursor-pointer">
                        <input type="radio" checked={itemForm.add_to === 'gross'} onChange={() => setItemForm(f => ({ ...f, add_to: 'gross' }))} />
                        Gross (shown in payslip)
                      </label>
                      <label className="flex items-center gap-2 text-sm cursor-pointer">
                        <input type="radio" checked={itemForm.add_to === 'gross_exclusive'} onChange={() => setItemForm(f => ({ ...f, add_to: 'gross_exclusive' }))} />
                        Gross Exclusive (CTC only)
                      </label>
                    </div>
                  </div>
                )}
                {itemForm.scope === 'all' && (
                  <div className="bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 text-xs text-blue-700">
                    This item will auto-apply to all staff payslips without needing individual assignment.
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="card">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-base font-semibold">Payroll Master — Benefits &amp; Deductions Catalog</h2>
                  <p className="text-xs text-gray-400 mt-0.5">"All Staff" items auto-apply to every payslip. "Individual" items are assigned per-staff from the Staff Salary settings.</p>
                </div>
                <button onClick={openAddItem} className="btn-primary flex items-center gap-2 text-sm"><Plus size={14} /> Add Item</button>
              </div>
              {masterItems.length === 0 ? (
                <p className="text-sm text-gray-400 py-8 text-center">No items added yet. Add benefit or deduction items to the Payroll Master.</p>
              ) : (
                <DualScrollX>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-200">
                        {['Name','Type','Scope','Calc','Value/Rate','Frequency','Add To','Action'].map(h => (
                          <th key={h} className="text-left py-2 pr-3 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {masterItems.map((m, i) => (
                        <tr key={m.id} className={`border-b border-gray-100 ${!m.is_active ? 'opacity-40' : ''} ${i % 2 !== 0 ? 'bg-gray-50' : ''}`}>
                          <td className="py-2 pr-3 font-medium">{m.name}</td>
                          <td className="py-2 pr-3">
                            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${m.item_type === 'benefit' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                              {m.item_type === 'benefit' ? 'Benefit' : 'Deduction'}
                            </span>
                          </td>
                          <td className="py-2 pr-3">
                            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${m.scope === 'all' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                              {m.scope === 'all' ? 'All Staff' : 'Individual'}
                            </span>
                          </td>
                          <td className="py-2 pr-3 text-gray-500 text-xs">{m.calc_type === 'bulk' ? 'Bulk' : 'Percentage'}</td>
                          <td className="py-2 pr-3 font-mono text-xs">
                            {m.calc_type === 'bulk' ? (m.value != null ? `Rs ${m.value.toLocaleString('en-IN')}` : '—') : (m.percentage != null ? `${m.percentage}%` : '—')}
                          </td>
                          <td className="py-2 pr-3 text-gray-500 text-xs capitalize">{m.frequency.replace('_', ' ')}</td>
                          <td className="py-2 pr-3 text-gray-500 text-xs">{m.add_to === 'gross' ? 'Gross' : 'CTC Only'}</td>
                          <td className="py-2 flex gap-2">
                            <button onClick={() => openEditItem(m)} className="text-xs text-blue-600 hover:text-blue-800 flex items-center gap-1"><Pencil size={12} /> Edit</button>
                            {m.is_active && (
                              <button onClick={() => handleDeleteItem(m)} className="text-xs text-red-400 hover:text-red-600 flex items-center gap-1"><Trash2 size={12} /> Remove</button>
                            )}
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

      {/* ── Staff Salary Master ────────────────────────────────────── */}
      {tab === 'master' && (
        <div>
          {editUser ? (
            <div className="card max-w-2xl">
              <div className="flex items-center justify-between pb-3 border-b border-gray-100 mb-5">
                <h2 className="text-base font-semibold">
                  Staff Salary — {editUser.full_name}
                  <span className="text-gray-400 font-normal text-sm ml-2">({editUser.emp_id})</span>
                  {editUser.category && (
                    <span className={`ml-2 align-middle text-xs font-semibold px-2 py-0.5 rounded-full ${isEditContract ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'}`}>
                      {editUser.category}
                    </span>
                  )}
                </h2>
                <div className="flex items-center gap-2">
                  <button onClick={() => setEditUser(null)} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
                  <button className="btn-primary" onClick={handleSave} disabled={saving}>{saving ? 'Saving...' : 'Save Payroll Master'}</button>
                </div>
              </div>

              <div className="space-y-5">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Gross Salary (Rs)</label>
                  <input
                    type="number"
                    className="input"
                    value={editForm.gross_salary}
                    onChange={(e) => setEditForm((f) => ({ ...f, gross_salary: e.target.value }))}
                    placeholder="e.g. 25000"
                  />
                </div>

                {gross > 0 && isEditContract && (
                  <div className="bg-amber-50 rounded-lg p-4 text-sm">
                    <div className="text-xs font-semibold text-amber-700 uppercase mb-2 tracking-wide">Consolidated Salary (Contract Staff)</div>
                    <p className="text-xs text-amber-700/80 mb-3">
                      No Basic / HRA / PF / ESI / Professional Tax breakup applies. Gross Salary and Est. Net Salary
                      are the same, except for any benefits/deductions added below or LOP applied on the payslip.
                    </p>
                    <div className="mt-1 pt-3 border-t border-amber-200 flex justify-between font-bold text-gray-900">
                      <span>Est. Net Salary</span>
                      <span className="text-green-700">{fmtINR(netPreview)}</span>
                    </div>
                  </div>
                )}

                {gross > 0 && !isEditContract && (
                  <div className="bg-gray-50 rounded-lg p-4 text-sm">
                    <div className="text-xs font-semibold text-gray-500 uppercase mb-3 tracking-wide">Auto-Calculated Components</div>
                    <div className="grid grid-cols-2 gap-x-6 gap-y-1.5">
                      <div className="flex justify-between"><span className="text-gray-600">Basic (45%)</span><span className="font-semibold">{fmtINR(preview.basic)}</span></div>
                      <div className="flex justify-between"><span className="text-gray-600">HRA (35%)</span><span className="font-semibold">{fmtINR(preview.hra)}</span></div>
                      <div className="flex justify-between"><span className="text-gray-600">Spl. Allowance (15%)</span><span className="font-semibold">{fmtINR(preview.splAllowance)}</span></div>
                      <div className="flex justify-between"><span className="text-gray-600">Conveyance (5%)</span><span className="font-semibold">{fmtINR(preview.conveyance)}</span></div>
                      <div className="flex justify-between text-red-600"><span>PF (12% of Gross-HRA, max Rs 1800)</span><span className="font-semibold">-{fmtINR(preview.pf)}</span></div>
                      <div className="flex justify-between text-red-600"><span>ESI (0.75% of Gross-HRA)</span><span className="font-semibold">-{fmtINR(preview.esi)}</span></div>
                      <div className="flex justify-between text-red-600"><span>Professional Tax</span><span className="font-semibold">-Rs 200.00</span></div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-200 flex justify-between font-bold text-gray-900">
                      <span>Est. Net Salary</span>
                      <span className="text-green-700">{fmtINR(netPreview)}</span>
                    </div>
                  </div>
                )}

                {/* Benefits & Deductions */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Benefits &amp; Deductions</label>
                      <p className="text-xs text-gray-400 mt-0.5">Select from Payroll Master — set start/end dates for each item</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {masterItems.filter(m => m.is_active && m.scope === 'individual').length > 0 ? (
                        <select
                          className="input text-xs py-1 pr-6"
                          value=""
                          onChange={(e) => {
                            const item = masterItems.find(m => m.id === Number(e.target.value))
                            if (item) addFromMasterItem(item)
                            e.target.value = ''
                          }}
                        >
                          <option value="">+ Add from Master</option>
                          {masterItems.filter(m => m.is_active && m.scope === 'individual').map(m => (
                            <option key={m.id} value={m.id}>[{m.item_type === 'benefit' ? 'B' : 'D'}] {m.name}</option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-xs text-gray-400 italic">No items in Payroll Master</span>
                      )}
                    </div>
                  </div>
                  {editForm.other_components.length === 0 && (
                    <p className="text-xs text-gray-400 mb-2">No benefits or deductions added.</p>
                  )}
                  {editForm.other_components.map((c, i) => (
                    <div key={i} className="border border-gray-200 rounded-lg p-3 mb-2 space-y-2 bg-gray-50">
                      <div className="flex gap-2 items-start">
                        <select className="input w-32 text-sm" value={c.type} onChange={(e) => updateOtherComponent(i, 'type', e.target.value)}>
                          <option value="benefit">Benefit</option>
                          <option value="deduction">Deduction</option>
                        </select>
                        <input
                          className="input flex-1 text-sm"
                          placeholder="Description (e.g. Bonus, Loan)"
                          value={c.description}
                          onChange={(e) => updateOtherComponent(i, 'description', e.target.value)}
                        />
                        <button onClick={() => removeOtherComponent(i)} className="text-red-400 hover:text-red-600 mt-1.5 flex-shrink-0">
                          <Trash2 size={14} />
                        </button>
                      </div>
                      <div>
                        <label className="text-xs text-gray-500 mb-0.5 block">Frequency</label>
                        <select className="input w-48 text-sm" value={c.frequency || 'monthly'} onChange={(e) => updateOtherComponent(i, 'frequency', e.target.value)}>
                          <option value="monthly">Monthly</option>
                          <option value="annually">Annually</option>
                          <option value="2x_annually">2X Annually</option>
                        </select>
                      </div>
                      <div className="flex gap-2 flex-wrap">
                        <div>
                          <label className="text-xs text-gray-500 mb-0.5 block">Start Date (Month applies from)</label>
                          <input type="date" className="input text-sm" value={c.start_date || ''} onChange={(e) => updateOtherComponent(i, 'start_date', e.target.value)} />
                        </div>
                        <div>
                          <label className="text-xs text-gray-500 mb-0.5 block">End Date (optional)</label>
                          <input type="date" className="input text-sm" value={c.end_date || ''} onChange={(e) => updateOtherComponent(i, 'end_date', e.target.value)} />
                        </div>
                      </div>
                      <div className="flex gap-2 items-end flex-wrap">
                        <div>
                          <label className="text-xs text-gray-500 mb-0.5 block">Calc Type</label>
                          <select className="input w-36 text-sm" value={c.calc_type || 'bulk'} onChange={(e) => updateOtherComponent(i, 'calc_type', e.target.value)}>
                            <option value="bulk">Bulk</option>
                            <option value="percentage">Percentage</option>
                          </select>
                        </div>
                        {(c.calc_type || 'bulk') === 'percentage' ? (
                          <>
                            {c.frequency === 'monthly' && (
                              <div>
                                <label className="text-xs text-gray-500 mb-0.5 block">Basis</label>
                                <select className="input w-44 text-sm" value={c.basis || 'full_month'} onChange={(e) => updateOtherComponent(i, 'basis', e.target.value)}>
                                  <option value="full_month">Full Month</option>
                                  <option value="attendance_based">Attendance Based</option>
                                </select>
                              </div>
                            )}
                            <div>
                              <label className="text-xs text-gray-500 mb-0.5 block">
                                {c.frequency === 'annually' ? '% of Annual Gross (12×)' : c.frequency === '2x_annually' ? '% of 6× Gross' : '% of Monthly Gross'}
                              </label>
                              <div className="flex items-center gap-1">
                                <input type="number" className="input w-24 text-sm" placeholder="0" value={c.percentage ?? ''} onChange={(e) => updateOtherComponent(i, 'percentage', parseFloat(e.target.value) || 0)} />
                                <span className="text-xs text-gray-500">%</span>
                                {gross > 0 && c.percentage && c.basis !== 'attendance_based'
                                  ? <span className="text-xs text-gray-400 ml-1">= {fmtINR(getComponentValue(c, gross))}</span>
                                  : null}
                              </div>
                            </div>
                          </>
                        ) : (
                          <div>
                            <label className="text-xs text-gray-500 mb-0.5 block">Amount (Rs)</label>
                            <input type="number" className="input w-28 text-sm" placeholder="0" value={c.amount ?? ''} onChange={(e) => updateOtherComponent(i, 'amount', parseFloat(e.target.value) || 0)} />
                          </div>
                        )}
                      </div>
                      {(!c.frequency || c.frequency === 'monthly') && (
                        <div className="flex items-center gap-4 pt-1">
                          <span className="text-xs text-gray-500">Add in:</span>
                          <label className="flex items-center gap-1.5 cursor-pointer text-xs">
                            <input type="radio" name={`add_to_${i}`} checked={!c.add_to || c.add_to === 'gross'} onChange={() => updateOtherComponent(i, 'add_to', 'gross')} />
                            <span>Gross</span>
                          </label>
                          <label className="flex items-center gap-1.5 cursor-pointer text-xs">
                            <input type="radio" name={`add_to_${i}`} checked={c.add_to === 'gross_exclusive'} onChange={() => updateOtherComponent(i, 'add_to', 'gross_exclusive')} />
                            <span>Gross Exclusives</span>
                          </label>
                        </div>
                      )}
                      {(c.frequency === 'annually' || c.frequency === '2x_annually') && (
                        <p className="text-xs text-blue-500 pt-1">Excluded from payslip — appears in Annual CTC only</p>
                      )}
                    </div>
                  ))}
                </div>

                {/* Gross Exclusives */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Gross Exclusives</label>
                      <p className="text-xs text-gray-400 mt-0.5">Items outside Gross Salary — included in CTC only, not in payslip</p>
                    </div>
                    <button onClick={addGrossExclusive} className="text-xs text-orange-600 hover:text-orange-700 flex items-center gap-1">
                      <Plus size={12} /> Add
                    </button>
                  </div>
                  {editForm.gross_exclusives.length === 0 && (
                    <p className="text-xs text-gray-400 mb-2">No gross exclusives added (e.g. Bonus, LTC, Gift).</p>
                  )}
                  {editForm.gross_exclusives.map((ge, i) => (
                    <div key={i} className="border border-gray-200 rounded-lg p-3 mb-2 bg-gray-50 space-y-2">
                      <div className="flex gap-2 items-center">
                        <input className="input flex-1 text-sm" placeholder="Description (e.g. Bonus, LTC, Gift)" value={ge.description} onChange={(e) => updateGrossExclusive(i, 'description', e.target.value)} />
                        <button onClick={() => removeGrossExclusive(i)} className="text-red-400 hover:text-red-600 flex-shrink-0"><Trash2 size={14} /></button>
                      </div>
                      <div className="flex gap-2 items-end flex-wrap">
                        <div>
                          <label className="text-xs text-gray-500 mb-0.5 block">Type</label>
                          <select className="input w-32 text-sm" value={ge.calc_type || 'bulk'} onChange={(e) => updateGrossExclusive(i, 'calc_type', e.target.value)}>
                            <option value="bulk">Bulk</option>
                            <option value="percentage">Percentage</option>
                          </select>
                        </div>
                        {(ge.calc_type || 'bulk') === 'percentage' ? (
                          <div>
                            <label className="text-xs text-gray-500 mb-0.5 block">% of Annual Gross</label>
                            <div className="flex items-center gap-1">
                              <input type="number" className="input w-24 text-sm" placeholder="0" value={ge.percentage ?? ''} onChange={(e) => updateGrossExclusive(i, 'percentage', parseFloat(e.target.value) || 0)} />
                              <span className="text-xs text-gray-500">%</span>
                              {gross > 0 && ge.percentage ? <span className="text-xs text-gray-400 ml-1">= {fmtINR(getGrossExclusiveAmount(ge, annualGross))}</span> : null}
                            </div>
                          </div>
                        ) : (
                          <div>
                            <label className="text-xs text-gray-500 mb-0.5 block">Amount (Rs)</label>
                            <input type="number" className="input w-32 text-sm" placeholder="Annual amount" value={ge.amount || ''} onChange={(e) => updateGrossExclusive(i, 'amount', parseFloat(e.target.value) || 0)} />
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* CTC Summary */}
                {gross > 0 && (
                  <div className="rounded-lg border border-blue-100 bg-blue-50 p-4 space-y-4">
                    <div className="text-xs font-semibold text-blue-700 uppercase tracking-wide">CTC Summary</div>
                    <div className="space-y-1 text-sm">
                      <div className="text-xs text-gray-500 font-medium uppercase tracking-wide mb-1">Monthly</div>
                      <div className="flex justify-between"><span className="text-gray-600">Gross Salary</span><span className="font-medium">{fmtINR(gross)}</span></div>
                      {monthlyGeComps.map((c, i) => (
                        <div key={i} className="flex justify-between text-gray-500 text-xs">
                          <span>{c.description || 'Component'} <span className="text-gray-400">({c.type === 'benefit' ? '+' : '-'})</span></span>
                          <span>{c.type === 'benefit' ? '+' : '-'}{fmtINR(getComponentValue(c, gross))}</span>
                        </div>
                      ))}
                      {employerPfPreview > 0 && (
                        <div className="flex justify-between text-gray-500 text-xs">
                          <span>Employer PF Contribution (+)</span><span>+{fmtINR(employerPfPreview)}</span>
                        </div>
                      )}
                      {employerEsiPreview > 0 && (
                        <div className="flex justify-between text-gray-500 text-xs">
                          <span>Employer ESI Contribution (+)</span><span>+{fmtINR(employerEsiPreview)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-bold text-blue-800 border-t border-blue-200 pt-2 mt-1">
                        <span>CTC (Monthly)</span><span>{fmtINR(ctcMonthlyPreview)}</span>
                      </div>
                    </div>
                    <div className="space-y-1 text-sm border-t border-blue-200 pt-3">
                      <div className="text-xs text-gray-500 font-medium uppercase tracking-wide mb-1">Annual</div>
                      <div className="flex justify-between text-gray-600"><span>CTC Monthly × 12</span><span>{fmtINR(ctcMonthlyPreview * 12)}</span></div>
                      {annualOtherComps.map((c, i) => (
                        <div key={i} className="flex justify-between text-gray-500 text-xs">
                          <span>{c.description || 'Component'} (Annually)</span>
                          <span>+{fmtINR(getComponentValue(c, gross))}</span>
                        </div>
                      ))}
                      {biannualOtherComps.map((c, i) => (
                        <div key={i} className="flex justify-between text-gray-500 text-xs">
                          <span>{c.description || 'Component'} (2× Annually)</span>
                          <span>+{fmtINR(getComponentValue(c, gross) * 2)}</span>
                        </div>
                      ))}
                      {editForm.gross_exclusives.map((ge, i) => (
                        <div key={i} className="flex justify-between text-gray-500 text-xs">
                          <span>{ge.description || 'Gross Exclusive'}{ge.calc_type === 'percentage' && ge.percentage ? <span className="text-gray-400 ml-1">({ge.percentage}% of annual gross)</span> : null}</span>
                          <span>+{fmtINR(getGrossExclusiveAmount(ge, annualGross))}</span>
                        </div>
                      ))}
                      <div className="flex justify-between font-bold text-blue-900 border-t border-blue-200 pt-2 mt-1 text-base">
                        <span>CTC (Annual)</span><span>{fmtINR(ctcAnnualPreview)}</span>
                      </div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Bank Account Number</label>
                    <input className="input" value={editForm.bank_account} onChange={(e) => setEditForm((f) => ({ ...f, bank_account: e.target.value }))} placeholder="Account number" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">PF Number</label>
                    <input className="input" value={editForm.pf_number} onChange={(e) => setEditForm((f) => ({ ...f, pf_number: e.target.value }))} placeholder="PF number" />
                  </div>
                </div>

              </div>
            </div>
          ) : (
            <div className="card">
              <div className="flex items-center gap-3 mb-4">
                <input className="input max-w-xs" placeholder="Search staff..." value={search} onChange={(e) => setSearch(e.target.value)} />
                <span className="text-xs text-gray-400">{filtered.length} staff</span>
              </div>
              <DualScrollX>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200">
                      {['EMP ID','Name','Department','Designation','Category','DOJ','Gross','Net','Annual CTC','Action'].map((h) => (
                        <th key={h} className="text-left py-2 pr-3 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((s, i) => (
                      <tr key={s.user_id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50' : ''}`}>
                        <td className="py-2 pr-3 font-mono text-xs">{s.emp_id}</td>
                        <td className="py-2 pr-3 font-medium">{s.full_name}</td>
                        <td className="py-2 pr-3 text-gray-500">{s.department}</td>
                        <td className="py-2 pr-3 text-gray-500">{s.designation || '—'}</td>
                        <td className="py-2 pr-3">
                          {s.category ? (
                            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${s.is_contract ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'}`}>
                              {s.category}
                            </span>
                          ) : <span className="text-gray-300">—</span>}
                        </td>
                        <td className="py-2 pr-3 text-gray-500 text-xs">{s.doj || '—'}</td>
                        <td className="py-2 pr-3 font-medium text-gray-900">{s.gross_salary ? fmtINR(s.gross_salary) : <span className="text-gray-300">Not set</span>}</td>
                        <td className="py-2 pr-3 text-green-700 font-medium">{s.net_salary ? fmtINR(s.net_salary) : '—'}</td>
                        <td className="py-2 pr-3 text-blue-700 font-medium">{s.ctc ? fmtINR(s.ctc) : '—'}</td>
                        <td className="py-2">
                          <button onClick={() => openEdit(s)} className="text-xs text-blue-600 hover:text-blue-800 flex items-center gap-1">
                            <Pencil size={12} /> {s.gross_salary ? 'Edit' : 'Set'}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {filtered.length === 0 && (
                      <tr><td colSpan={10} className="py-6 text-center text-gray-400">No staff found.</td></tr>
                    )}
                  </tbody>
                </table>
              </DualScrollX>
            </div>
          )}
        </div>
      )}

      {/* ── Pay Slips ──────────────────────────────────────────────── */}
      {tab === 'payslip' && (
        <div>
          <div className="card mb-5">
            <h2 className="text-base font-semibold mb-4">Generate Pay Slip</h2>
            <div className="flex flex-wrap gap-4 items-end">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Staff</label>
                <select className="input" value={slipUserId} onChange={(e) => { setSlipUserId(Number(e.target.value) || ''); setSlipData(null) }}>
                  <option value="">— Select Staff —</option>
                  {staffList.map((s) => (
                    <option key={s.user_id} value={s.user_id}>{s.full_name} ({s.emp_id})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Month</label>
                <select className="input" value={slipMonth} onChange={(e) => { setSlipMonth(Number(e.target.value)); setSlipData(null) }}>
                  {MONTHS.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Year</label>
                <select className="input" value={slipYear} onChange={(e) => { setSlipYear(Number(e.target.value)); setSlipData(null) }}>
                  {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">LOP Days</label>
                <input type="number" className="input w-24" min={0} value={lopDays} onChange={(e) => setLopDays(Math.max(0, Number(e.target.value)))} />
              </div>
              <button className="btn-primary" onClick={handleViewSlip} disabled={slipLoading}>{slipLoading ? 'Loading...' : 'View Pay Slip'}</button>
            </div>
          </div>

          {lateLopInfo && (
            <div className={`mb-4 rounded-lg px-4 py-3 text-sm flex items-center gap-3 ${lateLopInfo.lop_applicable ? 'bg-red-50 border border-red-200' : 'bg-green-50 border border-green-200'}`}>
              <span className={`font-semibold ${lateLopInfo.lop_applicable ? 'text-red-700' : 'text-green-700'}`}>
                Late attendance: {lateLopInfo.total_late_minutes} min / 60 min allowed
              </span>
              {lateLopInfo.lop_applicable
                ? <span className="text-red-700 text-xs font-semibold bg-red-100 px-2 py-1 rounded">0.5 day LOP auto-applied (late attendance)</span>
                : <span className="text-green-700 text-xs">{60 - lateLopInfo.total_late_minutes} min within limit — no late LOP</span>}
            </div>
          )}

          {deploymentDays > 0 && (
            <div className="mb-4 rounded-lg px-4 py-3 text-sm flex items-center gap-3 bg-blue-50 border border-blue-200">
              <span className="font-semibold text-blue-700">Deployment days this month: {deploymentDays}</span>
              <span className="text-blue-600 text-xs">(Permission → Official → Deployment — used for attendance-based components)</span>
            </div>
          )}

          {officialSummary && officialSummary.count > 0 && (
            <div className="mb-4 rounded-lg px-4 py-3 text-sm bg-green-50 border border-green-300">
              <div className="flex items-center gap-2 mb-2">
                <span className="font-semibold text-green-800">Official Permission (OD / Deployment) — SALARY EXEMPT</span>
                <span className="bg-green-200 text-green-800 text-xs font-bold px-2 py-0.5 rounded-full">{officialSummary.count} instance{officialSummary.count > 1 ? 's' : ''} · {officialSummary.total_hours}h total</span>
              </div>
              <p className="text-green-700 text-xs mb-2">These approved official permissions are <strong>NOT deducted from salary</strong>. Do <strong>NOT</strong> enter LOP for the dates below.</p>
              <div className="flex flex-wrap gap-2">
                {officialSummary.records.map((r, i) => (
                  <span key={i} className="inline-flex items-center gap-1 bg-white border border-green-200 rounded px-2 py-1 text-xs text-green-800">
                    <span className="font-semibold">{r.date}</span>
                    <span className="text-green-600">({r.od_type === 'od' ? 'OD' : r.od_type === 'deployment' ? 'Deployment' : 'Official'} · {r.start_time.slice(0,5)}–{r.end_time.slice(0,5)} · {r.duration_mins}m)</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {slipData && slipCalc && (
            <div className="card" id="payslip-preview">
              <div className="relative flex items-center mb-4 border-b border-gray-200 pb-4">
                <img src="/gudbro-merp-logo-white.png" alt="gudBro mERP" style={{ width: '216px', height: '120px' }} className="object-contain flex-shrink-0" />
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <div className="text-xl font-bold tracking-widest text-gray-900">PAY SLIP</div>
                  <div className="text-sm text-gray-500 mt-0.5">{MONTHS[slipMonth - 1]} {slipYear}</div>
                </div>
                <button onClick={handlePrint} className="ml-auto flex items-center gap-2 px-4 py-2 bg-gray-800 text-white rounded-lg text-sm hover:bg-gray-900">
                  <Printer size={14} /> Print PDF
                </button>
              </div>

              <div className="grid grid-cols-2 gap-x-8 gap-y-1.5 text-sm border-b border-gray-200 pb-4 mb-4">
                {[
                  ['Name', slipData.full_name],
                  ['Month / Year', `${MONTHS[slipMonth - 1]} ${slipYear}`],
                  ['Designation', slipData.designation || '—'],
                  ['Emp ID', slipData.emp_id],
                  ['Department', slipData.department],
                  ['Date of Join', slipData.doj || '—'],
                  ['PF Number', slipData.pf_number || '—'],
                  ['Bank Account', slipData.bank_account || '—'],
                ].map(([k, v]) => (
                  <div key={k} className="flex gap-2">
                    <span className="text-gray-500 w-32 flex-shrink-0">{k}:</span>
                    <span className="font-semibold text-gray-900">{v}</span>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
                <table className="text-sm w-full">
                  <thead>
                    <tr className="border-b border-gray-200">
                      <th className="text-left py-1.5 text-xs font-semibold text-gray-500 uppercase">Earnings</th>
                      <th className="text-right py-1.5 text-xs font-semibold text-gray-500 uppercase">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      slipData.is_contract
                        ? ['Consolidated Salary', slipCalc.g] as [string, number]
                        : ['Gross Salary', slipCalc.g] as [string, number],
                      ...(slipData.is_contract ? [] : [
                        ['Basic', slipCalc.basic] as [string, number],
                        ['HRA', slipCalc.hra] as [string, number],
                        ['Special Allowance', slipCalc.splAllowance] as [string, number],
                        ['Conveyance', slipCalc.conveyance] as [string, number],
                      ]),
                      ...slipCalc.grossComps
                        .filter(c => c.type === 'benefit')
                        .map(c => [c.description, getComponentValue(c, slipCalc.g, deploymentDays)] as [string, number]),
                    ].map(([k, v]) => (
                      <tr key={String(k)} className="border-b border-gray-50">
                        <td className="py-1.5 text-gray-700">{k}</td>
                        <td className="py-1.5 text-right">{fmtINR(v as number)}</td>
                      </tr>
                    ))}
                    {effectiveLop > 0 && (
                      <tr className="border-b border-gray-50">
                        <td className="py-1.5 text-red-600">LOP ({effectiveLop} days{lateLopInfo?.lop_days ? <span className="text-xs ml-1 text-red-400">incl. 0.5d late att.</span> : null})</td>
                        <td className="py-1.5 text-right text-red-600">-{fmtINR(slipCalc.g - slipCalc.earned)}</td>
                      </tr>
                    )}
                    <tr className="border-t border-gray-200 font-bold">
                      <td className="py-2 text-gray-900">Total Earnings</td>
                      <td className="py-2 text-right text-gray-900">{fmtINR(slipCalc.earnedTotal)}</td>
                    </tr>
                  </tbody>
                </table>

                <table className="text-sm w-full">
                  <thead>
                    <tr className="border-b border-gray-200">
                      <th className="text-left py-1.5 text-xs font-semibold text-gray-500 uppercase">Deductions</th>
                      <th className="text-right py-1.5 text-xs font-semibold text-gray-500 uppercase">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ...(slipData.is_contract ? [] : [
                        ['PF', slipCalc.pf] as [string, number],
                        ['ESI', slipCalc.esi] as [string, number],
                        ['Professional Tax', slipCalc.profTax] as [string, number],
                      ]),
                      ...slipCalc.grossComps
                        .filter(c => c.type === 'deduction')
                        .map(c => [c.description, getComponentValue(c, slipCalc.g, deploymentDays)] as [string, number]),
                    ].map(([k, v]) => (
                      <tr key={String(k)} className="border-b border-gray-50">
                        <td className="py-1.5 text-gray-700">{k}</td>
                        <td className="py-1.5 text-right text-red-600">{fmtINR(v as number)}</td>
                      </tr>
                    ))}
                    <tr className="border-t border-gray-200 font-bold">
                      <td className="py-2 text-gray-900">Total Deductions</td>
                      <td className="py-2 text-right text-red-700">{fmtINR(slipCalc.totalDed)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="rounded-lg text-white p-4 flex justify-between items-center" style={{ background: 'var(--brand-dark)' }}>
                <span className="text-base font-bold tracking-wide">NET SALARY PAYABLE</span>
                <span className="text-2xl font-bold text-green-400">{fmtINR(slipCalc.net)}</span>
              </div>

              <div className="mt-4 pt-4 border-t border-gray-200 text-center text-xs text-gray-400">
                Ibhan Agile Talent Technologies Pvt. Ltd.<br />
                RV Tower, 10, GST Road, Guindy Industrial Estate, Chennai 600032.
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Outsource Payroll ──────────────────────────────────────── */}
      {tab === 'outsource' && (
        <div>
          <div className="flex gap-1 mb-5 bg-gray-100 p-1 rounded-lg w-fit">
            {(['companies', 'staff', 'import', 'payroll', 'invoice'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setOutTab(t)}
                className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${outTab === t ? 'bg-white shadow text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
              >
                {t === 'companies' ? 'Company Master' : t === 'staff' ? 'Staff Masterlist' : t === 'import' ? 'Import Attendance' : t === 'payroll' ? 'Payroll' : 'Create Invoice'}
              </button>
            ))}
          </div>

          {/* ── Companies ─────────────────────────────────────────── */}
          {outTab === 'companies' && (
            <div>
              {isAddingCompany ? (
                <div className="card max-w-2xl">
                  <div className="flex items-center justify-between pb-3 border-b border-gray-100 mb-5">
                    <h2 className="text-base font-semibold">{editCompany ? 'Edit Company' : 'Add Company'}</h2>
                    <div className="flex items-center gap-2">
                      <button onClick={() => { setIsAddingCompany(false); setEditCompany(null) }} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
                      <button className="btn-primary" onClick={handleSaveCompany} disabled={savingCompany}>{savingCompany ? 'Saving...' : editCompany ? 'Update Company' : 'Add Company'}</button>
                    </div>
                  </div>
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Company Name *</label>
                        <input className="input" value={companyForm.name} onChange={e => setCompanyForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. ABC Pvt. Ltd." />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Short Code</label>
                        <input className="input" value={companyForm.short_code} onChange={e => setCompanyForm(f => ({ ...f, short_code: e.target.value }))} placeholder="e.g. ABC" />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Email</label>
                        <input type="email" className="input" value={companyForm.email} onChange={e => setCompanyForm(f => ({ ...f, email: e.target.value }))} placeholder="accounts@abcde.com" />
                        <p className="text-[11px] text-gray-400 mt-1">Used as the default recipient when emailing invoices to this company.</p>
                      </div>
                    </div>

                    <div>
                      <div className="text-xs font-semibold text-gray-600 uppercase tracking-wide mb-2">Salary Split (% of Gross — should total 100%)</div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {[
                          { label: 'Basic %', key: 'basic_pct' },
                          { label: 'HRA %', key: 'hra_pct' },
                          { label: 'Spl. Allowance %', key: 'spl_allowance_pct' },
                          { label: 'Conveyance %', key: 'conveyance_pct' },
                        ].map(({ label, key }) => (
                          <div key={key}>
                            <label className="block text-xs text-gray-500 mb-0.5">{label}</label>
                            <input type="number" className="input text-sm" value={(companyForm as any)[key]} onChange={e => setCompanyForm(f => ({ ...f, [key]: e.target.value }))} />
                          </div>
                        ))}
                      </div>
                      {(() => {
                        const total = [companyForm.basic_pct, companyForm.hra_pct, companyForm.spl_allowance_pct, companyForm.conveyance_pct]
                          .reduce((s, v) => s + (parseFloat(v) || 0), 0)
                        return total !== 100
                          ? <p className="text-xs text-amber-600 mt-1">Total: {total.toFixed(1)}% (should be 100%)</p>
                          : <p className="text-xs text-green-600 mt-1">Total: 100% ✓</p>
                      })()}
                    </div>

                    <div>
                      <div className="text-xs font-semibold text-gray-600 uppercase tracking-wide mb-2">Statutory Deductions</div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {[
                          { label: 'PF Rate %', key: 'pf_rate' },
                          { label: 'PF Cap (Rs)', key: 'pf_cap' },
                          { label: 'Working Days/Month', key: 'working_days_month' },
                          { label: 'ESI Threshold (Rs)', key: 'esi_threshold' },
                          { label: 'ESI Rate %', key: 'esi_rate' },
                          { label: 'Professional Tax (Rs)', key: 'prof_tax' },
                        ].map(({ label, key }) => (
                          <div key={key}>
                            <label className="block text-xs text-gray-500 mb-0.5">{label}</label>
                            <input type="number" className="input text-sm" value={(companyForm as any)[key]} onChange={e => setCompanyForm(f => ({ ...f, [key]: e.target.value }))} />
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Benefits &amp; Deductions (applied to all staff of this company)</label>
                        <button onClick={addCompanyComponent} className="text-xs text-orange-600 hover:text-orange-700 flex items-center gap-1">
                          <Plus size={12} /> Add
                        </button>
                      </div>
                      {companyForm.other_components.length === 0 && (
                        <p className="text-xs text-gray-400">No company-level benefits or deductions.</p>
                      )}
                      {companyForm.other_components.map((c, i) => (
                        <div key={i} className="border border-gray-200 rounded-lg p-3 mb-2 bg-gray-50 space-y-2">
                          <div className="flex gap-2 items-start">
                            <select className="input w-32 text-sm" value={c.type} onChange={e => updateCompanyComponent(i, 'type', e.target.value)}>
                              <option value="benefit">Benefit</option>
                              <option value="deduction">Deduction</option>
                            </select>
                            <input className="input flex-1 text-sm" placeholder="Description" value={c.description} onChange={e => updateCompanyComponent(i, 'description', e.target.value)} />
                            <button onClick={() => removeCompanyComponent(i)} className="text-red-400 hover:text-red-600 mt-1.5 flex-shrink-0"><Trash2 size={14} /></button>
                          </div>
                          <div className="flex gap-2 items-end flex-wrap">
                            <div>
                              <label className="text-xs text-gray-500 mb-0.5 block">Calc Type</label>
                              <select className="input w-36 text-sm" value={c.calc_type || 'bulk'} onChange={e => updateCompanyComponent(i, 'calc_type', e.target.value)}>
                                <option value="bulk">Bulk (Rs)</option>
                                <option value="percentage">% of Gross</option>
                              </select>
                            </div>
                            {(c.calc_type || 'bulk') === 'percentage' ? (
                              <div>
                                <label className="text-xs text-gray-500 mb-0.5 block">Percentage %</label>
                                <input type="number" className="input w-24 text-sm" placeholder="0" value={c.percentage ?? ''} onChange={e => updateCompanyComponent(i, 'percentage', parseFloat(e.target.value) || 0)} />
                              </div>
                            ) : (
                              <div>
                                <label className="text-xs text-gray-500 mb-0.5 block">Amount (Rs)</label>
                                <input type="number" className="input w-28 text-sm" placeholder="0" value={c.amount ?? ''} onChange={e => updateCompanyComponent(i, 'amount', parseFloat(e.target.value) || 0)} />
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Attendance Policy Notes</label>
                        <textarea className="input text-sm min-h-[5rem] resize-y" value={companyForm.attendance_notes} onChange={e => setCompanyForm(f => ({ ...f, attendance_notes: e.target.value }))} placeholder="Describe attendance policies (working hours, late rules, etc.)" />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Leave Policy Notes</label>
                        <textarea className="input text-sm min-h-[5rem] resize-y" value={companyForm.leave_notes} onChange={e => setCompanyForm(f => ({ ...f, leave_notes: e.target.value }))} placeholder="Describe leave policies (CL, SL, PL entitlements, etc.)" />
                      </div>
                    </div>

                  </div>
                </div>
              ) : (
                <div className="card">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-base font-semibold">Customer Companies</h2>
                    <button onClick={openAddCompany} className="btn-primary flex items-center gap-2 text-sm">
                      <Plus size={14} /> Add Company
                    </button>
                  </div>
                  {companies.length === 0 ? (
                    <p className="text-sm text-gray-400 py-6 text-center">No companies added yet. Add a customer company to get started.</p>
                  ) : (
                    <DualScrollX>
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-gray-200">
                            {['Company', 'Code', 'Basic%', 'HRA%', 'PF Rate', 'Working Days', 'Action'].map(h => (
                              <th key={h} className="text-left py-2 pr-4 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {companies.map((c, i) => (
                            <tr key={c.id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50' : ''}`}>
                              <td className="py-2 pr-4 font-medium">{c.name}</td>
                              <td className="py-2 pr-4 text-gray-500 font-mono text-xs">{c.short_code || '—'}</td>
                              <td className="py-2 pr-4 text-gray-600">{c.basic_pct}%</td>
                              <td className="py-2 pr-4 text-gray-600">{c.hra_pct}%</td>
                              <td className="py-2 pr-4 text-gray-600">{c.pf_rate}%</td>
                              <td className="py-2 pr-4 text-gray-600">{c.working_days_month} days</td>
                              <td className="py-2">
                                <button onClick={() => openEditCompany(c)} className="text-xs text-blue-600 hover:text-blue-800 flex items-center gap-1">
                                  <Pencil size={12} /> Edit
                                </button>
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

          {/* ── Staff Masterlist ──────────────────────────────────── */}
          {outTab === 'staff' && (
            <div>
              {isAddingStaff ? (
                <div className="card max-w-xl">
                  <div className="flex items-center justify-between pb-3 border-b border-gray-100 mb-5">
                    <h2 className="text-base font-semibold">{editStaff ? 'Edit Staff' : 'Add Staff'}</h2>
                    <div className="flex items-center gap-2">
                      <button onClick={() => { setIsAddingStaff(false); setEditStaff(null) }} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
                      <button className="btn-primary" onClick={handleSaveStaff} disabled={savingStaff}>{savingStaff ? 'Saving...' : editStaff ? 'Update Staff' : 'Add Staff'}</button>
                    </div>
                  </div>
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Company *</label>
                      <select className="input" value={staffForm.company_id} onChange={e => setStaffForm(f => ({ ...f, company_id: e.target.value }))} disabled={!!editStaff}>
                        <option value="">— Select Company —</option>
                        {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Full Name *</label>
                        <input className="input" value={staffForm.name} onChange={e => setStaffForm(f => ({ ...f, name: e.target.value }))} placeholder="Staff full name" />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Emp Ref (their ID)</label>
                        <input className="input" value={staffForm.emp_ref} onChange={e => setStaffForm(f => ({ ...f, emp_ref: e.target.value }))} placeholder="e.g. ABC/001" />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Designation</label>
                        <input className="input" value={staffForm.designation} onChange={e => setStaffForm(f => ({ ...f, designation: e.target.value }))} />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Department</label>
                        <input className="input" value={staffForm.department} onChange={e => setStaffForm(f => ({ ...f, department: e.target.value }))} />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Date of Joining</label>
                        <input type="date" className="input" value={staffForm.doj} onChange={e => setStaffForm(f => ({ ...f, doj: e.target.value }))} />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Accepted Gross Salary (Rs) *</label>
                        <input type="number" className="input" value={staffForm.gross_salary} onChange={e => setStaffForm(f => ({ ...f, gross_salary: e.target.value }))} placeholder="e.g. 20000" />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">Bank Account</label>
                        <input className="input" value={staffForm.bank_account} onChange={e => setStaffForm(f => ({ ...f, bank_account: e.target.value }))} />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">PF Number</label>
                        <input className="input" value={staffForm.pf_number} onChange={e => setStaffForm(f => ({ ...f, pf_number: e.target.value }))} />
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="card">
                  <div className="flex items-center gap-3 mb-4 flex-wrap">
                    <div>
                      <label className="block text-xs text-gray-500 mb-0.5">Filter by Company</label>
                      <select className="input" value={staffCompanyId} onChange={e => {
                        const id = Number(e.target.value) || ''
                        setStaffCompanyId(id)
                        loadOutStaff(id || undefined)
                      }}>
                        <option value="">All Companies</option>
                        {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                    <div className="mt-4 flex gap-2">
                      <button onClick={() => loadOutStaff(staffCompanyId || undefined)} className="px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50 flex items-center gap-1">
                        <RefreshCw size={13} /> Refresh
                      </button>
                      <button onClick={openAddStaff} className="btn-primary flex items-center gap-2 text-sm">
                        <Plus size={14} /> Add Staff
                      </button>
                    </div>
                  </div>
                  {outStaff.length === 0 ? (
                    <p className="text-sm text-gray-400 py-6 text-center">No staff found. Select a company and add outsourced staff.</p>
                  ) : (
                    <DualScrollX>
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-gray-200">
                            {['Name','Emp Ref','Company','Designation','Gross Salary','DOJ','Action'].map(h => (
                              <th key={h} className="text-left py-2 pr-3 text-xs font-semibold text-gray-500 uppercase">{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {outStaff.map((s, i) => {
                            const co = companies.find(c => c.id === s.company_id)
                            return (
                              <tr key={s.id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50' : ''}`}>
                                <td className="py-2 pr-3 font-medium">{s.name}</td>
                                <td className="py-2 pr-3 text-gray-500 font-mono text-xs">{s.emp_ref || '—'}</td>
                                <td className="py-2 pr-3 text-gray-500 text-xs">{co?.name || '—'}</td>
                                <td className="py-2 pr-3 text-gray-500">{s.designation || '—'}</td>
                                <td className="py-2 pr-3 font-medium text-gray-900">{fmtINR(s.gross_salary)}</td>
                                <td className="py-2 pr-3 text-gray-500 text-xs">{s.doj || '—'}</td>
                                <td className="py-2 flex gap-2">
                                  <button onClick={() => openEditStaff(s)} className="text-xs text-blue-600 hover:text-blue-800 flex items-center gap-1"><Pencil size={12} /> Edit</button>
                                  <button onClick={() => handleRemoveStaff(s)} className="text-xs text-red-400 hover:text-red-600 flex items-center gap-1"><Trash2 size={12} /> Remove</button>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </DualScrollX>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Import Attendance ─────────────────────────────────── */}
          {outTab === 'import' && (
            <div>
              <div className="card mb-4">
                <h2 className="text-base font-semibold mb-4">Import Attendance from Excel</h2>
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 mb-4 text-xs text-blue-700">
                  <strong>Excel Format:</strong> Row 1 = Headers. Required columns: <code className="bg-blue-100 px-1 rounded">Name</code> (or Staff Name / Employee) and <code className="bg-blue-100 px-1 rounded">Days Present</code> (or Present / Days Worked). Optional: <code className="bg-blue-100 px-1 rounded">LOP</code> (or LOP Days / Absent Days). Staff are matched by name against the masterlist for the selected company.
                </div>
                <div className="flex flex-wrap gap-4 items-end">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Company *</label>
                    <select className="input" value={importCompanyId} onChange={e => setImportCompanyId(Number(e.target.value) || '')}>
                      <option value="">— Select Company —</option>
                      {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Month</label>
                    <select className="input" value={importMonth} onChange={e => setImportMonth(Number(e.target.value))}>
                      {MONTHS.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Year</label>
                    <select className="input" value={importYear} onChange={e => setImportYear(Number(e.target.value))}>
                      {YEARS.map(y => <option key={y} value={y}>{y}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Excel File (.xlsx)</label>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls"
                      className="block text-sm text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:text-xs file:font-medium file:bg-orange-50 file:text-orange-700 hover:file:bg-orange-100"
                      onChange={e => setImportFile(e.target.files?.[0] || null)}
                    />
                  </div>
                  <button className="btn-primary flex items-center gap-2" onClick={handleImport} disabled={importing}>
                    <Upload size={14} /> {importing ? 'Importing...' : 'Import'}
                  </button>
                  <button
                    className="px-4 py-2 border border-red-200 rounded-lg text-sm text-red-600 hover:bg-red-50 flex items-center gap-2"
                    onClick={handleClearImportedAttendance}
                    disabled={clearingImport || !importCompanyId}
                    title="Remove all imported attendance for the selected company/month/year (e.g. after importing the wrong file)"
                  >
                    <Trash2 size={14} /> {clearingImport ? 'Removing...' : 'Remove Imported Attendance'}
                  </button>
                </div>
              </div>

              {importResult && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="card text-center py-4">
                      <div className="text-2xl font-bold text-gray-900">{importResult.total_rows}</div>
                      <div className="text-xs text-gray-500 mt-1">Total Rows</div>
                    </div>
                    <div className="card text-center py-4 border-green-200 bg-green-50">
                      <div className="text-2xl font-bold text-green-700">{importResult.matched.length}</div>
                      <div className="text-xs text-green-600 mt-1">Matched & Imported</div>
                    </div>
                    <div className={`card text-center py-4 ${importResult.unmatched.length > 0 ? 'border-red-200 bg-red-50' : 'border-gray-200'}`}>
                      <div className={`text-2xl font-bold ${importResult.unmatched.length > 0 ? 'text-red-700' : 'text-gray-400'}`}>{importResult.unmatched.length}</div>
                      <div className={`text-xs mt-1 ${importResult.unmatched.length > 0 ? 'text-red-600' : 'text-gray-400'}`}>Unmatched</div>
                    </div>
                  </div>

                  {importResult.matched.length > 0 && (
                    <div className="card">
                      <div className="text-xs font-semibold text-green-700 uppercase mb-2">Matched Staff</div>
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-gray-200">
                            <th className="text-left py-1 pr-3 text-xs text-gray-500">Name</th>
                            <th className="text-right py-1 pr-3 text-xs text-gray-500">Days Present</th>
                            <th className="text-right py-1 text-xs text-gray-500">LOP Days</th>
                          </tr>
                        </thead>
                        <tbody>
                          {importResult.matched.map((r: any, i: number) => (
                            <tr key={i} className="border-b border-gray-50">
                              <td className="py-1.5 pr-3">{r.name}</td>
                              <td className="py-1.5 pr-3 text-right">{r.days_present}</td>
                              <td className="py-1.5 text-right text-gray-500">{r.lop_days || 0}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {importResult.unmatched.length > 0 && (
                    <div className="card border-red-200">
                      <div className="text-xs font-semibold text-red-700 uppercase mb-2">Unmatched Names (not found in staff masterlist)</div>
                      <ul className="text-sm space-y-1">
                        {importResult.unmatched.map((r: any, i: number) => (
                          <li key={i} className="text-red-600">• {r.name} <span className="text-gray-400 text-xs">({r.days_present} days)</span></li>
                        ))}
                      </ul>
                      <p className="text-xs text-gray-500 mt-2">Add these staff to the Staff Masterlist and re-import.</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Outsource Payroll ─────────────────────────────────── */}
          {outTab === 'payroll' && (
            <div>
              <div className="card mb-4">
                <h2 className="text-base font-semibold mb-4">Process Outsource Payroll</h2>
                <div className="flex flex-wrap gap-4 items-end">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Company *</label>
                    <select className="input" value={outPayCompanyId} onChange={e => { setOutPayCompanyId(Number(e.target.value) || ''); setOutPayRecords([]) }}>
                      <option value="">— Select Company —</option>
                      {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Month</label>
                    <select className="input" value={outPayMonth} onChange={e => { setOutPayMonth(Number(e.target.value)); setOutPayRecords([]) }}>
                      {MONTHS.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Year</label>
                    <select className="input" value={outPayYear} onChange={e => { setOutPayYear(Number(e.target.value)); setOutPayRecords([]) }}>
                      {YEARS.map(y => <option key={y} value={y}>{y}</option>)}
                    </select>
                  </div>
                  <button className="btn-primary flex items-center gap-2" onClick={handleProcessPayroll} disabled={processing}>
                    <RefreshCw size={14} /> {processing ? 'Processing...' : 'Process Payroll'}
                  </button>
                  <button className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50 flex items-center gap-2" onClick={loadOutPayroll} disabled={loadingPayroll}>
                    {loadingPayroll ? 'Loading...' : 'View Records'}
                  </button>
                </div>
                <p className="text-xs text-gray-400 mt-2">Process Payroll computes salary for all staff with attendance imported for the selected month. It can be re-run to update figures.</p>
              </div>

              {outPayRecords.length > 0 && (
                <div className="card">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-semibold text-gray-800">
                      {companies.find(c => c.id === outPayCompanyId)?.name} — {MONTHS[outPayMonth - 1]} {outPayYear}
                    </h3>
                    <span className="text-xs text-gray-400">{outPayRecords.length} staff</span>
                  </div>
                  <DualScrollX>
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-gray-200">
                          {['Name','Gross','Days','Earned','Basic','HRA','PF','ESI','Prof Tax','Other Ded','Net'].map(h => (
                            <th key={h} className="text-left py-2 pr-3 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {outPayRecords.map((r, i) => (
                          <tr key={r.id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50' : ''}`}>
                            <td className="py-2 pr-3 font-medium whitespace-nowrap">{r.staff_name}</td>
                            <td className="py-2 pr-3 text-gray-700">{fmtINR(r.gross_salary)}</td>
                            <td className="py-2 pr-3 text-gray-600">{r.days_present}</td>
                            <td className="py-2 pr-3 text-gray-700">{fmtINR(r.earned)}</td>
                            <td className="py-2 pr-3 text-gray-600">{fmtINR(r.basic)}</td>
                            <td className="py-2 pr-3 text-gray-600">{fmtINR(r.hra)}</td>
                            <td className="py-2 pr-3 text-red-600">{fmtINR(r.pf)}</td>
                            <td className="py-2 pr-3 text-red-600">{fmtINR(r.esi)}</td>
                            <td className="py-2 pr-3 text-red-600">{fmtINR(r.prof_tax)}</td>
                            <td className="py-2 pr-3 text-red-600">{fmtINR(r.other_deductions)}</td>
                            <td className="py-2 pr-3 font-bold text-green-700">{fmtINR(r.net)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-gray-300 bg-gray-50">
                          <td className="py-2 pr-3 font-bold">TOTAL</td>
                          <td className="py-2 pr-3 font-semibold">{fmtINR(outPayRecords.reduce((s, r) => s + r.gross_salary, 0))}</td>
                          <td className="py-2 pr-3 font-semibold">{outPayRecords.reduce((s, r) => s + r.days_present, 0).toFixed(1)}</td>
                          <td className="py-2 pr-3 font-semibold">{fmtINR(outPayRecords.reduce((s, r) => s + r.earned, 0))}</td>
                          <td colSpan={5} />
                          <td className="py-2 pr-3 font-semibold text-red-700">{fmtINR(outPayRecords.reduce((s, r) => s + r.other_deductions, 0))}</td>
                          <td className="py-2 pr-3 font-bold text-green-700">{fmtINR(outPayRecords.reduce((s, r) => s + r.net, 0))}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </DualScrollX>
                </div>
              )}
            </div>
          )}

          {/* ── Create Invoice ────────────────────────────────────── */}
          {outTab === 'invoice' && (
            <div>
              <div className="card mb-4">
                <h2 className="text-base font-semibold mb-4">Create Invoice</h2>
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 mb-4 text-xs text-blue-700">
                  Select the company, month and year, import (or reuse already-imported) attendance, then load the staff summary to set the rate per designation before running the invoice.
                </div>
                <div className="flex flex-wrap gap-4 items-end mb-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Invoice To *</label>
                    <select className="input" value={invCompanyId} onChange={e => { setInvCompanyId(Number(e.target.value) || ''); setInvItems([]) }}>
                      <option value="">— Select Company —</option>
                      {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Month</label>
                    <select className="input" value={invMonth} onChange={e => { setInvMonth(Number(e.target.value)); setInvItems([]) }}>
                      {MONTHS.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Year</label>
                    <select className="input" value={invYear} onChange={e => { setInvYear(Number(e.target.value)); setInvItems([]) }}>
                      {YEARS.map(y => <option key={y} value={y}>{y}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Commission %</label>
                    <input
                      type="number" step="0.01" className="input w-24"
                      value={invCommissionPercent}
                      onChange={e => setInvCommissionPercent(Number(e.target.value) || 0)}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 items-end pt-4 border-t border-gray-100">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Import Attendance (.xlsx)</label>
                    <input
                      ref={invFileInputRef}
                      type="file"
                      accept=".xlsx,.xls"
                      className="block text-sm text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:text-xs file:font-medium file:bg-orange-50 file:text-orange-700 hover:file:bg-orange-100"
                      onChange={e => setInvImportFile(e.target.files?.[0] || null)}
                    />
                  </div>
                  <button className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50 flex items-center gap-2" onClick={handleInvoiceImport} disabled={invImporting}>
                    <Upload size={14} /> {invImporting ? 'Importing...' : 'Import'}
                  </button>
                  <button className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50 flex items-center gap-2" onClick={loadInvoiceStaffSummary} disabled={invLoadingSummary}>
                    <RefreshCw size={14} /> {invLoadingSummary ? 'Loading...' : 'Load Staff Summary'}
                  </button>
                </div>
              </div>

              {invItems.length > 0 && (
                <div className="card mb-4">
                  <h3 className="text-sm font-semibold text-gray-800 mb-3">
                    {companies.find(c => c.id === invCompanyId)?.name} — {MONTHS[invMonth - 1]} {invYear}
                  </h3>
                  <DualScrollX>
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-gray-200">
                          <th className="text-left py-2 pr-3 text-xs font-semibold text-gray-500 uppercase">Position / Designation</th>
                          <th className="text-right py-2 pr-3 text-xs font-semibold text-gray-500 uppercase">No. of Staff</th>
                          <th className="text-right py-2 text-xs font-semibold text-gray-500 uppercase">Amount (Rs)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {invItems.map((it, i) => (
                          <tr key={it.designation} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50' : ''}`}>
                            <td className="py-2 pr-3 font-medium">{it.designation}</td>
                            <td className="py-2 pr-3 text-right">{it.num_staff}</td>
                            <td className="py-2 text-right">
                              <input
                                type="number" step="0.01" className="input w-28 text-right"
                                value={it.amount || ''}
                                onChange={e => updateInvItemAmount(i, Number(e.target.value) || 0)}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-gray-300 bg-gray-50">
                          <td colSpan={2} className="py-2 pr-3 text-right font-semibold">Total</td>
                          <td className="py-2 text-right font-semibold">{fmtINR(invSubtotal)}</td>
                        </tr>
                        <tr className="bg-gray-50">
                          <td colSpan={2} className="py-2 pr-3 text-right font-semibold">Commission @ {invCommissionPercent}%</td>
                          <td className="py-2 text-right font-semibold">{fmtINR(invCommissionAmount)}</td>
                        </tr>
                        <tr className="bg-gray-50">
                          <td colSpan={2} className="py-2 pr-3 text-right font-semibold">Sub-grand Total</td>
                          <td className="py-2 text-right font-semibold">{fmtINR(invSubGrandTotal)}</td>
                        </tr>
                        {invTaxes.map((t, i) => (
                          <tr key={i} className="bg-gray-50">
                            <td colSpan={2} className="py-2 pr-3">
                              <div className="flex items-center justify-end gap-2">
                                <input
                                  type="text" placeholder="Description (e.g. CGST)" className="input flex-1 max-w-[160px] text-sm"
                                  value={t.description}
                                  onChange={e => updateInvTax(i, 'description', e.target.value)}
                                />
                                <input
                                  type="number" step="0.01" placeholder="%" className="input w-16 text-right text-sm"
                                  value={t.percent || ''}
                                  onChange={e => updateInvTax(i, 'percent', Number(e.target.value) || 0)}
                                />
                                <span className="text-xs text-gray-500">%</span>
                                {invTaxes.length > 1 && (
                                  <button
                                    type="button" onClick={() => removeInvTaxField(i)}
                                    className="text-gray-400 hover:text-red-500" title="Remove field"
                                  >
                                    <X size={14} />
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="py-2 text-right font-semibold">{fmtINR(invTaxAmounts[i])}</td>
                          </tr>
                        ))}
                        <tr className="bg-gray-50">
                          <td colSpan={3} className="py-2 text-right">
                            <button
                              type="button" onClick={addInvTaxField}
                              className="text-xs text-blue-600 hover:text-blue-700 font-semibold inline-flex items-center gap-1"
                            >
                              <Plus size={12} /> Add Field
                            </button>
                          </td>
                        </tr>
                        <tr className="bg-gray-100">
                          <td colSpan={2} className="py-2 pr-3 text-right font-bold">Grand Total</td>
                          <td className="py-2 text-right font-bold text-green-700">{fmtINR(invGrandTotal)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </DualScrollX>
                  <div className="flex justify-end mt-4">
                    <button className="btn-primary flex items-center gap-2" onClick={handleRunInvoice} disabled={invRunning}>
                      <Printer size={14} /> {invRunning ? 'Running...' : 'Run Invoice'}
                    </button>
                  </div>
                </div>
              )}

              {invList.length > 0 && (
                <div className="card">
                  <h3 className="text-sm font-semibold text-gray-800 mb-3">Generated Invoices</h3>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-200">
                        <th className="text-left py-2 pr-3 text-xs font-semibold text-gray-500 uppercase">Invoice No</th>
                        <th className="text-left py-2 pr-3 text-xs font-semibold text-gray-500 uppercase">Company</th>
                        <th className="text-left py-2 pr-3 text-xs font-semibold text-gray-500 uppercase">Period</th>
                        <th className="text-left py-2 pr-3 text-xs font-semibold text-gray-500 uppercase">Date</th>
                        <th className="text-right py-2 pr-3 text-xs font-semibold text-gray-500 uppercase">Grand Total (Rs)</th>
                        <th className="text-right py-2 text-xs font-semibold text-gray-500 uppercase">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invList.map((inv, i) => (
                        <Fragment key={inv.id}>
                          <tr className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50' : ''}`}>
                            <td className="py-2 pr-3 font-medium">{inv.invoice_no}</td>
                            <td className="py-2 pr-3">{inv.company_name}</td>
                            <td className="py-2 pr-3">{MONTHS[inv.month - 1]} {inv.year}</td>
                            <td className="py-2 pr-3">{inv.invoice_date}</td>
                            <td className="py-2 pr-3 text-right font-semibold">{fmtINR(inv.grand_total)}</td>
                            <td className="py-2 text-right">
                              <div className="flex justify-end gap-2">
                                <button className="px-3 py-1 border border-gray-300 rounded text-xs text-gray-600 hover:bg-gray-50 inline-flex items-center gap-1" onClick={() => handlePrintInvoice(inv)}>
                                  <Download size={12} /> Download / Print
                                </button>
                                <button
                                  className="px-3 py-1 border border-gray-300 rounded text-xs text-gray-600 hover:bg-gray-50 inline-flex items-center gap-1 disabled:opacity-50"
                                  onClick={() => handleSendInvoiceEmail(inv)}
                                  disabled={sendingEmailId === inv.id}
                                >
                                  <Mail size={12} /> {sendingEmailId === inv.id ? 'Sending...' : 'Send Email'}
                                </button>
                                <button
                                  className="px-3 py-1 border border-gray-300 rounded text-xs text-gray-600 hover:bg-gray-50 inline-flex items-center gap-1"
                                  onClick={() => toggleEmailLog(inv.id)}
                                >
                                  <Clock size={12} /> History
                                </button>
                              </div>
                            </td>
                          </tr>
                          {emailLogOpenId === inv.id && (
                            <tr className="bg-orange-50/40 border-b border-gray-100">
                              <td colSpan={6} className="py-3 px-4">
                                {loadingEmailLogId === inv.id ? (
                                  <div className="text-xs text-gray-400">Loading email history...</div>
                                ) : (emailLogEntries[inv.id] || []).length === 0 ? (
                                  <div className="text-xs text-gray-400">No emails sent for this invoice yet.</div>
                                ) : (
                                  <div className="space-y-1.5">
                                    <div className="text-xs font-semibold text-gray-500 uppercase mb-1">Send History</div>
                                    {(emailLogEntries[inv.id] || []).map(log => (
                                      <div key={log.id} className="flex items-center justify-between text-xs bg-white border border-gray-200 rounded px-3 py-1.5">
                                        <span className="text-gray-600">
                                          Sent to <strong className="text-gray-800">{log.sent_to}</strong>
                                          {log.sent_from && <> from <strong className="text-gray-800">{log.sent_from}</strong></>}
                                          {' '}on {fmtDateTime(log.sent_at)} by {log.sent_by_name}
                                        </span>
                                        <button
                                          className="px-2 py-0.5 border border-gray-300 rounded text-xs text-gray-600 hover:bg-gray-50 inline-flex items-center gap-1 shrink-0 ml-2"
                                          onClick={() => viewEmailLogDetail(log.id)}
                                        >
                                          <Eye size={11} /> View
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {/* ── Run Payroll ────────────────────────────────────────────── */}
      {tab === 'runpayroll' && (
        <div>
          <div className="card mb-5">
            <h2 className="text-base font-semibold mb-1">Run Payroll</h2>
            <p className="text-xs text-gray-400 mb-4">
              Select the month and year to compute net salary for all staff. Run at month-end (e.g., run July payroll on 1st August). If run mid-month, figures are calculated up to today.
            </p>
            <div className="flex flex-wrap gap-4 items-end">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Month</label>
                <select className="input" value={runMonth} onChange={e => { setRunMonth(Number(e.target.value)); setRunPayrollData(null) }}>
                  {MONTHS.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Year</label>
                <select className="input" value={runYear} onChange={e => { setRunYear(Number(e.target.value)); setRunPayrollData(null) }}>
                  {YEARS.map(y => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
              <button className="btn-primary flex items-center gap-2" onClick={handleRunPayroll} disabled={runLoading}>
                <RefreshCw size={14} className={runLoading ? 'animate-spin' : ''} />
                {runLoading ? 'Processing...' : 'Run Payroll'}
              </button>
              {runPayrollRows.length > 0 && (
                <button
                  className="flex items-center gap-2 px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg text-sm font-medium transition-colors"
                  onClick={handleDownloadExcel}
                >
                  <Download size={14} /> Download Excel
                </button>
              )}
            </div>
            {runPayrollData && (
              <div className="mt-3 flex gap-4 flex-wrap text-xs text-gray-500">
                <span>Period: <strong className="text-gray-800">{MONTHS[runPayrollData.month - 1]} {runPayrollData.year}</strong></span>
                <span>Up to: <strong className="text-gray-800">{runPayrollData.up_to_date}</strong></span>
                <span>Working days counted: <strong className="text-gray-800">{runPayrollData.working_days}</strong></span>
                <span>Salary basis (calendar days): <strong className="text-gray-800">{runPayrollData.calendar_days}</strong></span>
              </div>
            )}
          </div>

          {runPayrollData && (
            <div className="card">
              {runPayrollRows.length === 0 ? (
                <p className="text-sm text-gray-400 py-8 text-center">No staff with configured salary found.</p>
              ) : (
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <h3 className="text-sm font-semibold text-gray-800">
                        {MONTHS[runPayrollData.month - 1]} {runPayrollData.year} — Payroll Summary
                      </h3>
                      <p className="text-xs text-gray-400 mt-0.5">{runPayrollRows.length} staff · salary basis: {runPayrollData.calendar_days} calendar days · up to {runPayrollData.up_to_date}</p>
                    </div>
                    <button
                      className="flex items-center gap-2 px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-lg text-xs font-medium transition-colors"
                      onClick={handleDownloadExcel}
                    >
                      <Download size={13} /> Download Excel
                    </button>
                  </div>

                  {runPayrollStaffRows.length > 0 && (
                    <div className="mb-6">
                      <h4 className="text-xs font-semibold text-gray-600 uppercase mb-2">Staff</h4>
                      <RunPayrollTable rows={runPayrollStaffRows} subtotalLabel="SUBTOTAL — STAFF" />
                    </div>
                  )}

                  {runPayrollInternRows.length > 0 && (
                    <div className="mb-6">
                      <h4 className="text-xs font-semibold text-gray-600 uppercase mb-2">Interns</h4>
                      <RunPayrollTable rows={runPayrollInternRows} subtotalLabel="SUBTOTAL — INTERNS" />
                    </div>
                  )}

                  {(() => {
                    const grand = sumPayrollRows(runPayrollRows)
                    return (
                      <div className="flex justify-end">
                        <div className="w-full sm:w-auto sm:min-w-[320px] rounded-lg border-2 border-gray-300 bg-gray-100 px-4 py-3">
                          <div className="flex items-center justify-between gap-8">
                            <span className="text-xs font-bold text-gray-600 uppercase">Grand Total ({grand.count} staff)</span>
                            <span className="text-lg font-bold text-green-700">{fmtINR(grand.net_salary)}</span>
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-8 text-xs text-gray-500">
                            <span>Earnings {fmtINR(grand.total_earnings)}</span>
                            <span>Deductions {fmtINR(grand.total_deductions)}</span>
                          </div>
                        </div>
                      </div>
                    )
                  })()}
                </div>
              )}
            </div>
          )}

          {!runPayrollData && !runLoading && (
            <div className="card py-12 text-center text-gray-400 text-sm">
              Select a month and year, then click <strong>Run Payroll</strong> to generate the payroll summary.
            </div>
          )}
        </div>
      )}
    </div>
  )
}
