import { useState, useEffect, useCallback, useMemo } from 'react'
import {
  Tooltip as ReTooltip, ResponsiveContainer,
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
} from 'recharts'
import { reportsApi } from '../../api'
import { useAuthStore } from '../../store/authStore'
import { useThemeStore } from '../../store/themeStore'
import { X } from 'lucide-react'
import DualScrollX from '../../components/DualScrollX'

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                     'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const CURRENT_YEAR = new Date().getFullYear()
const YEAR_OPTIONS = [CURRENT_YEAR - 2, CURRENT_YEAR - 1, CURRENT_YEAR]


const fmt = (n: number) =>
  new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n)

const shortMoney = (v: number) =>
  v >= 10000000 ? `${(v / 10000000).toFixed(1)}Cr`
  : v >= 100000 ? `${(v / 100000).toFixed(1)}L`
  : v >= 1000 ? `${(v / 1000).toFixed(0)}k`
  : String(v)

// ── Shared bar chart card ────────────────────────────────────────
function BarChartCard({
  title, subtitle, data, color, dark, money,
}: {
  title: string
  subtitle: string
  data: { name: string; value: number }[]
  color: string
  dark: boolean
  money?: boolean
}) {
  const gridColor = dark ? '#374151' : '#f0f0f0'
  const tickColor = dark ? '#9ca3af' : '#6b7280'
  const tooltipStyle = dark
    ? { background: '#1f2937', border: '1px solid #374151', color: '#f3f4f6', borderRadius: 8 }
    : { borderRadius: 8 }
  const tooltipLabelStyle = { fontWeight: 600 as const, color: dark ? '#f3f4f6' : '#1f2937' }

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4">
      <div className="text-sm font-semibold text-gray-800">{title}</div>
      <div className="text-xs text-gray-500 mt-0.5 mb-3">{subtitle}</div>
      <ResponsiveContainer width="100%" height={260}>
        <BarChart data={data} margin={{ top: 5, right: 16, left: 10, bottom: 60 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
          <XAxis dataKey="name" tick={{ fontSize: 10, fill: tickColor }} angle={-35} textAnchor="end" interval={0} />
          <YAxis
            tick={{ fontSize: 10, fill: tickColor }}
            allowDecimals={false}
            tickFormatter={money ? shortMoney : undefined}
          />
          <ReTooltip
            formatter={(val: any) => [money ? `Rs ${fmt(Number(val))}` : String(val), title]}
            contentStyle={tooltipStyle}
            labelStyle={tooltipLabelStyle}
          />
          <Bar dataKey="value" fill={color} radius={[4, 4, 0, 0]} maxBarSize={60} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

// ── Shared table header cell ──────────────────────────────────────
function TH({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return (
    <th className={`px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide whitespace-nowrap ${right ? 'text-right' : 'text-left'}`}>
      {children}
    </th>
  )
}

function TD({ children, right, bold, colored }: { children: React.ReactNode; right?: boolean; bold?: boolean; colored?: string }) {
  return (
    <td className={`px-4 py-2.5 text-sm whitespace-nowrap ${right ? 'text-right' : ''} ${bold ? 'font-semibold' : ''} ${colored ?? 'text-gray-700'}`}>
      {children}
    </td>
  )
}

// ── Totals row ────────────────────────────────────────────────────
function TotalsRow({ label, total, showCount }: {
  label: string
  total: { count?: number; committed: number; bid: number; received: number; ytr: number; tcor: number }
  showCount?: boolean
}) {
  return (
    <tr className="bg-blue-50 font-semibold border-t-2 border-blue-200">
      <TD bold colored="text-blue-800">{label}</TD>
      {showCount && <TD right bold colored="text-blue-800">{total.count}</TD>}
      <TD right bold colored="text-blue-800">{fmt(total.committed)}</TD>
      <TD right bold colored="text-blue-800">{fmt(total.bid)}</TD>
      <TD right bold colored="text-green-700">{fmt(total.received)}</TD>
      <TD right bold colored="text-red-600">{fmt(total.ytr)}</TD>
      <TD right bold colored="text-orange-600">{fmt(total.tcor)}</TD>
    </tr>
  )
}

// ── Overall Performance Tab ───────────────────────────────────────
function OverallPerformance() {
  const [year, setYear] = useState(CURRENT_YEAR)
  const [data, setData] = useState<{ rows: any[]; total: any } | null>(null)
  const [loading, setLoading] = useState(false)
  const { dark } = useThemeStore()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await reportsApi.overallPerformance(year)
      setData(res.data)
    } catch {
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [year])

  useEffect(() => { load() }, [load])

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <label className="text-sm font-medium text-gray-600">Year:</label>
        <select
          value={year}
          onChange={e => setYear(Number(e.target.value))}
          className="border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          {YEAR_OPTIONS.map(y => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>

      {data && data.rows.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <BarChartCard
            title="Committed Amount by Month"
            subtitle="Total committed value (Rs) per month"
            data={data.rows.map(r => ({ name: r.month, value: r.committed }))}
            color="#1A3A5C"
            dark={dark}
            money
          />
          <BarChartCard
            title="Received Amount by Month"
            subtitle="Total amount received (Rs) per month"
            data={data.rows.map(r => ({ name: r.month, value: r.received }))}
            color="#E8620A"
            dark={dark}
            money
          />
        </div>
      )}

      <DualScrollX className="bg-white rounded-xl border border-gray-200">
        {loading ? (
          <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 border-b">
                <TH>Month</TH>
                <TH right>Committed</TH>
                <TH right>Bid Amount</TH>
                <TH right>Received</TH>
                <TH right>YTR</TH>
                <TH right>TCOM</TH>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data?.rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-gray-400 text-sm">
                    No data for {year}.
                  </td>
                </tr>
              )}
              {data?.rows.map((r: any) => (
                <tr key={r.month} className="hover:bg-gray-50">
                  <TD bold colored="text-gray-800">{r.month}</TD>
                  <TD right>{fmt(r.committed)}</TD>
                  <TD right>{fmt(r.bid)}</TD>
                  <TD right colored="text-green-700">{fmt(r.received)}</TD>
                  <TD right colored="text-red-600">{fmt(r.ytr)}</TD>
                  <TD right colored="text-orange-600">{fmt(r.tcor)}</TD>
                </tr>
              ))}
              {data && data.rows.length > 0 && (
                <TotalsRow label="All Months Total" total={data.total} />
              )}
            </tbody>
          </table>
        )}
      </DualScrollX>
    </div>
  )
}

// ── Category Wise Performance Tab ─────────────────────────────────
function CategoryPerformance() {
  const [year, setYear] = useState(CURRENT_YEAR)
  const [month, setMonth] = useState(0) // 0 = All
  const [data, setData] = useState<{ rows: any[]; total: any } | null>(null)
  const [loading, setLoading] = useState(false)
  const { dark } = useThemeStore()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await reportsApi.categoryPerformance(year, month)
      setData(res.data)
    } catch {
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [year, month])

  useEffect(() => { load() }, [load])

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4 flex-wrap">
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium text-gray-600">Year:</label>
          <select
            value={year}
            onChange={e => setYear(Number(e.target.value))}
            className="border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {YEAR_OPTIONS.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium text-gray-600">Month:</label>
          <select
            value={month}
            onChange={e => setMonth(Number(e.target.value))}
            className="border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value={0}>All</option>
            {MONTH_NAMES.map((m, i) => (
              <option key={i + 1} value={i + 1}>{m}</option>
            ))}
          </select>
        </div>
      </div>

      {data && data.rows.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <BarChartCard
            title="Number of Records by Category"
            subtitle="Count of revenue entries per category"
            data={data.rows.map(r => ({ name: r.rev_head, value: r.count }))}
            color="#1A3A5C"
            dark={dark}
          />
          <BarChartCard
            title="Amount Received by Category"
            subtitle="Total amount received (Rs) per category"
            data={data.rows.map(r => ({ name: r.rev_head, value: r.received }))}
            color="#E8620A"
            dark={dark}
            money
          />
        </div>
      )}

      <DualScrollX className="bg-white rounded-xl border border-gray-200">
        {loading ? (
          <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 border-b">
                <TH>Revenue Category</TH>
                <TH right>Numbers/Qty</TH>
                <TH right>Committed</TH>
                <TH right>Bid Amount</TH>
                <TH right>Received</TH>
                <TH right>YTR</TH>
                <TH right>TCOM</TH>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data?.rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-gray-400 text-sm">
                    No data for selected period.
                  </td>
                </tr>
              )}
              {data?.rows.map((r: any) => (
                <tr key={r.rev_head} className="hover:bg-gray-50">
                  <TD bold colored="text-gray-800">{r.rev_head}</TD>
                  <TD right>{r.count}</TD>
                  <TD right>{fmt(r.committed)}</TD>
                  <TD right>{fmt(r.bid)}</TD>
                  <TD right colored="text-green-700">{fmt(r.received)}</TD>
                  <TD right colored="text-red-600">{fmt(r.ytr)}</TD>
                  <TD right colored="text-orange-600">{fmt(r.tcor)}</TD>
                </tr>
              ))}
              {data && data.rows.length > 0 && (
                <TotalsRow label="All Categories Total" total={data.total} showCount />
              )}
            </tbody>
          </table>
        )}
      </DualScrollX>
    </div>
  )
}

// ── Revenue from Leads Tab ────────────────────────────────────────
function RevenueFromLeads() {
  const { user } = useAuthStore()
  const role = (user?.role ?? '').toLowerCase()
  const isAdmin = role === 'admin'
  const isManager = ['manager', 'dm', 'director'].includes(role)
  const { dark } = useThemeStore()

  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [name, setName] = useState('')
  const [leadOwner, setLeadOwner] = useState('')
  const [data, setData] = useState<any[]>([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params: Record<string, unknown> = {}
      if (fromDate) params.from_date = fromDate
      if (toDate) params.to_date = toDate
      if (name.trim()) params.name = name.trim()
      if (leadOwner.trim()) params.lead_owner = leadOwner.trim()
      const res = await reportsApi.revenueFromLeads(params)
      setData(res.data)
    } catch {
      setData([])
    } finally {
      setLoading(false)
    }
  }, [fromDate, toDate, name, leadOwner])

  useEffect(() => { load() }, [load])

  const fmtINR = (n: number) =>
    'Rs ' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n || 0)

  const totals = data.reduce(
    (acc, r) => ({
      amt_committed: acc.amt_committed + r.amt_committed,
      total_received: acc.total_received + r.total_received,
      ytr: acc.ytr + r.ytr,
    }),
    { amt_committed: 0, total_received: 0, ytr: 0 }
  )

  const byCategory = useMemo(() => {
    const map = new Map<string, { count: number; received: number }>()
    for (const r of data) {
      const cur = map.get(r.rev_head) || { count: 0, received: 0 }
      cur.count += 1
      cur.received += r.total_received || 0
      map.set(r.rev_head, cur)
    }
    return Array.from(map.entries()).map(([name, v]) => ({ name, ...v }))
  }, [data])

  return (
    <div className="space-y-4">
      {byCategory.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <BarChartCard
            title="Number of Leads by Category"
            subtitle="Count of revenue entries per category"
            data={byCategory.map(r => ({ name: r.name, value: r.count }))}
            color="#1A3A5C"
            dark={dark}
          />
          <BarChartCard
            title="Amount Received by Category"
            subtitle="Total amount received (Rs) per category"
            data={byCategory.map(r => ({ name: r.name, value: r.received }))}
            color="#E8620A"
            dark={dark}
            money
          />
        </div>
      )}

      {/* Filters */}
      <div className="bg-white rounded-xl border border-gray-200 p-4">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">Customer Name</label>
            <div className="relative">
              <input
                className="border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 pr-7"
                style={{ minWidth: 180 }}
                placeholder="Search name..."
                value={name}
                onChange={e => setName(e.target.value)}
              />
              {name && (
                <button onClick={() => setName('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">Lead Owner</label>
            <div className="relative">
              <input
                className="border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 pr-7"
                style={{ minWidth: 180 }}
                placeholder="Search lead owner..."
                value={leadOwner}
                onChange={e => setLeadOwner(e.target.value)}
              />
              {leadOwner && (
                <button onClick={() => setLeadOwner('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">From Date</label>
            <input
              type="date"
              className="border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={fromDate}
              onChange={e => setFromDate(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">To Date</label>
            <input
              type="date"
              className="border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={toDate}
              onChange={e => setToDate(e.target.value)}
            />
          </div>
          {(name || leadOwner || fromDate || toDate) && (
            <button
              onClick={() => { setName(''); setLeadOwner(''); setFromDate(''); setToDate('') }}
              className="text-xs text-red-500 hover:text-red-700 font-medium px-2 py-1.5 border border-red-200 rounded-lg"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <DualScrollX className="bg-white rounded-xl border border-gray-200">
        {loading ? (
          <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b">
                <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">Code</th>
                <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">Rev Head</th>
                <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">Customer Name</th>
                <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">DOJ</th>
                {(isAdmin || isManager) && (
                  <>
                    <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">Lead Owner</th>
                    <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">Department</th>
                  </>
                )}
                <th className="text-right px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">Committed</th>
                <th className="text-right px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">Received</th>
                <th className="text-right px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">YTR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data.length === 0 ? (
                <tr>
                  <td colSpan={(isAdmin || isManager) ? 9 : 7} className="px-4 py-8 text-center text-gray-400 text-sm">
                    No records found.
                  </td>
                </tr>
              ) : (
                <>
                  {data.map((r: any) => (
                    <tr key={r.id} className="hover:bg-gray-50">
                      <td className="px-4 py-2.5 font-mono text-xs text-gray-600">{r.code}</td>
                      <td className="px-4 py-2.5 text-gray-800">{r.rev_head}</td>
                      <td className="px-4 py-2.5 font-medium text-gray-900">{r.name}</td>
                      <td className="px-4 py-2.5 text-gray-600 whitespace-nowrap">{r.doj || '—'}</td>
                      {(isAdmin || isManager) && (
                        <>
                          <td className="px-4 py-2.5 text-gray-800">{r.lead_owner_name || '—'}</td>
                          <td className="px-4 py-2.5 text-gray-500">{r.lead_owner_department || '—'}</td>
                        </>
                      )}
                      <td className="px-4 py-2.5 text-right text-green-700 font-medium">{fmtINR(r.amt_committed)}</td>
                      <td className="px-4 py-2.5 text-right text-blue-700">{fmtINR(r.total_received)}</td>
                      <td className="px-4 py-2.5 text-right text-orange-600">{fmtINR(r.ytr)}</td>
                    </tr>
                  ))}
                  <tr className="bg-blue-50 font-semibold border-t-2 border-blue-200">
                    <td colSpan={(isAdmin || isManager) ? 6 : 4} className="px-4 py-2.5 text-xs text-blue-800">
                      Total ({data.length} records)
                    </td>
                    <td className="px-4 py-2.5 text-right text-xs text-green-700">{fmtINR(totals.amt_committed)}</td>
                    <td className="px-4 py-2.5 text-right text-xs text-blue-700">{fmtINR(totals.total_received)}</td>
                    <td className="px-4 py-2.5 text-right text-xs text-orange-600">{fmtINR(totals.ytr)}</td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        )}
      </DualScrollX>
    </div>
  )
}

// ── Sales Comparison Tab ──────────────────────────────────────────
type Period = 'day' | 'week' | 'month' | 'custom'

interface SalesData {
  period_from: string
  period_to: string
  staff: { id: number; name: string }[]
  rows: {
    rev_head: string
    counts: Record<string, number>
    amounts: Record<string, number>
    row_count_total: number
    row_amount_total: number
  }[]
  totals: {
    counts: Record<string, number>
    amounts: Record<string, number>
    count_grand: number
    amount_grand: number
  }
}

const PERIOD_OPTS: { value: Period; label: string }[] = [
  { value: 'day', label: 'Today' },
  { value: 'week', label: 'This Week' },
  { value: 'month', label: 'This Month' },
  { value: 'custom', label: 'Custom' },
]

function fmtINR(n: number) {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n)
}

function PivotTable({
  title,
  subtitle,
  staff,
  rows,
  totals,
  valueKey,
  rowTotalKey,
  grandTotal,
  formatCell,
  colorClass,
}: {
  title: string
  subtitle: string
  staff: { id: number; name: string }[]
  rows: SalesData['rows']
  totals: SalesData['totals']
  valueKey: 'counts' | 'amounts'
  rowTotalKey: 'row_count_total' | 'row_amount_total'
  grandTotal: number
  formatCell: (n: number) => string
  colorClass: string
}) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-100">
        <div className="text-sm font-semibold text-gray-800">{title}</div>
        <div className="text-xs text-gray-500 mt-0.5">{subtitle}</div>
      </div>
      <DualScrollX>
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200">
              <th className="px-4 py-2.5 text-left font-semibold text-gray-500 uppercase tracking-wide whitespace-nowrap sticky left-0 bg-gray-50 z-10 min-w-[160px]">
                Revenue Category
              </th>
              {staff.map(s => (
                <th key={s.id} className={`px-3 py-2.5 font-semibold text-gray-500 uppercase tracking-wide whitespace-nowrap text-right ${colorClass}`}>
                  {s.name}
                </th>
              ))}
              <th className="px-3 py-2.5 font-semibold text-gray-700 uppercase tracking-wide whitespace-nowrap text-right bg-gray-100">
                Total
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={staff.length + 2} className="px-4 py-8 text-center text-gray-400">
                  No records in this period.
                </td>
              </tr>
            ) : (
              <>
                {rows.map(row => (
                  <tr key={row.rev_head} className="hover:bg-gray-50">
                    <td className="px-4 py-2 font-medium text-gray-800 whitespace-nowrap sticky left-0 bg-white hover:bg-gray-50 z-10">
                      {row.rev_head}
                    </td>
                    {staff.map(s => {
                      const val = (row[valueKey] as Record<string, number>)[String(s.id)] ?? 0
                      return (
                        <td key={s.id} className="px-3 py-2 text-right text-gray-700 whitespace-nowrap">
                          {val > 0 ? formatCell(val) : <span className="text-gray-300">—</span>}
                        </td>
                      )
                    })}
                    <td className="px-3 py-2 text-right font-semibold text-gray-800 whitespace-nowrap bg-gray-50">
                      {formatCell(row[rowTotalKey])}
                    </td>
                  </tr>
                ))}
                <tr className="bg-blue-50 border-t-2 border-blue-200 font-semibold">
                  <td className="px-4 py-2.5 text-blue-800 sticky left-0 bg-blue-50 z-10">Grand Total</td>
                  {staff.map(s => (
                    <td key={s.id} className="px-3 py-2.5 text-right text-blue-800 whitespace-nowrap">
                      {formatCell((totals[valueKey] as Record<string, number>)[String(s.id)] ?? 0)}
                    </td>
                  ))}
                  <td className="px-3 py-2.5 text-right text-blue-900 whitespace-nowrap bg-blue-100">
                    {formatCell(grandTotal)}
                  </td>
                </tr>
              </>
            )}
          </tbody>
        </table>
      </DualScrollX>
    </div>
  )
}

function SalesComparison() {
  const [period, setPeriod] = useState<Period>('month')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [data, setData] = useState<SalesData | null>(null)
  const [loading, setLoading] = useState(false)
  const { dark } = useThemeStore()

  const load = useCallback(async () => {
    if (period === 'custom' && (!fromDate || !toDate)) return
    setLoading(true)
    try {
      const params: Record<string, string> = { period }
      if (period === 'custom') { params.from_date = fromDate; params.to_date = toDate }
      const res = await reportsApi.salesComparison(params)
      setData(res.data)
    } catch {
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [period, fromDate, toDate])

  useEffect(() => { load() }, [load])

  const periodLabel = data ? `${data.period_from} to ${data.period_to}` : ''
  const gridColor = dark ? '#374151' : '#f0f0f0'
  const tickColor = dark ? '#9ca3af' : '#6b7280'
  const tooltipStyle = dark
    ? { background: '#1f2937', border: '1px solid #374151', color: '#f3f4f6', borderRadius: 8 }
    : { borderRadius: 8 }
  const tooltipLabelStyle = { fontWeight: 600 as const, color: dark ? '#f3f4f6' : '#1f2937' }

  return (
    <div className="space-y-4">
      {/* Period selector */}
      <div className="bg-white rounded-xl border border-gray-200 p-4">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-sm font-medium text-gray-600">Period:</span>
          <div className="flex gap-1.5">
            {PERIOD_OPTS.map(opt => (
              <button
                key={opt.value}
                onClick={() => setPeriod(opt.value)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-full border transition-colors ${
                  period === opt.value
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'border-gray-300 text-gray-600 hover:bg-gray-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {period === 'custom' && (
            <div className="flex items-center gap-2">
              <input type="date" className="border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={fromDate} onChange={e => setFromDate(e.target.value)} />
              <span className="text-gray-400 text-sm">to</span>
              <input type="date" className="border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={toDate} onChange={e => setToDate(e.target.value)} />
            </div>
          )}
          {data && <span className="text-xs text-gray-400 ml-auto">{periodLabel}</span>}
        </div>
      </div>

      {loading ? (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center text-gray-400 text-sm">Loading…</div>
      ) : !data ? (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center text-gray-400 text-sm">
          {period === 'custom' && (!fromDate || !toDate) ? 'Select a date range to view the report.' : 'No data available.'}
        </div>
      ) : (
        <div className="space-y-5">
          {data.rows.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="bg-white rounded-xl border border-gray-200 p-4">
                <div className="text-sm font-semibold text-gray-800">Table 1 — Records by Category</div>
                <div className="text-xs text-gray-500 mt-0.5 mb-3">Count of revenue entries per category</div>
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={data.rows.map(r => ({ name: r.rev_head, count: r.row_count_total }))} margin={{ top: 5, right: 16, left: 10, bottom: 60 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: tickColor }} angle={-35} textAnchor="end" interval={0} />
                    <YAxis tick={{ fontSize: 10, fill: tickColor }} allowDecimals={false} />
                    <ReTooltip formatter={(val: any) => [String(val), 'Records']} contentStyle={tooltipStyle} labelStyle={tooltipLabelStyle} />
                    <Bar dataKey="count" fill="#1A3A5C" radius={[4, 4, 0, 0]} maxBarSize={60} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="bg-white rounded-xl border border-gray-200 p-4">
                <div className="text-sm font-semibold text-gray-800">Table 2 — Amount Received by Category</div>
                <div className="text-xs text-gray-500 mt-0.5 mb-3">Total amounts received (Rs) per revenue category</div>
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={data.rows.map(r => ({ name: r.rev_head, amount: r.row_amount_total }))} margin={{ top: 5, right: 16, left: 10, bottom: 60 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: tickColor }} angle={-35} textAnchor="end" interval={0} />
                    <YAxis tick={{ fontSize: 10, fill: tickColor }} tickFormatter={shortMoney} />
                    <ReTooltip formatter={(val: any) => [fmtINR(Number(val)), 'Amount Received']} contentStyle={tooltipStyle} labelStyle={tooltipLabelStyle} />
                    <Bar dataKey="amount" fill="#E8620A" radius={[4, 4, 0, 0]} maxBarSize={60} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
          <PivotTable title="Table 1 — Number of Records" subtitle="Count of revenue entries per category per sales staff" staff={data.staff} rows={data.rows} totals={data.totals} valueKey="counts" rowTotalKey="row_count_total" grandTotal={data.totals.count_grand} formatCell={n => String(n)} colorClass="text-blue-600" />
          <PivotTable title="Table 2 — Total Amount Received (Rs)" subtitle="Sum of received amounts per category per sales staff" staff={data.staff} rows={data.rows} totals={data.totals} valueKey="amounts" rowTotalKey="row_amount_total" grandTotal={data.totals.amount_grand} formatCell={fmtINR} colorClass="text-green-700" />
        </div>
      )}
    </div>
  )
}

// ── Main Reports Page ─────────────────────────────────────────────
type Tab = 'overall' | 'category' | 'leads' | 'sales'

export default function ReportsPage() {
  const { user } = useAuthStore()
  const role = (user?.role ?? '').toLowerCase()
  const dept = (user?.department ?? '').toLowerCase()
  const isAdmin = role === 'admin'
  const isDirector = role === 'director'
  const canSeePerformance = isAdmin || isDirector
  const canSeeSales = isAdmin || (['manager', 'dm'].includes(role) && dept.includes('sales'))

  const [tab, setTab] = useState<Tab>(canSeeSales ? 'sales' : 'leads')

  const tabs: { key: Tab; label: string; guard?: boolean }[] = [
    { key: 'leads', label: 'Revenue from Leads' },
    { key: 'overall', label: 'Overall Performance', guard: canSeePerformance },
    { key: 'category', label: 'Category Wise Performance', guard: canSeePerformance },
    { key: 'sales', label: 'Sales Comparison', guard: canSeeSales },
  ]

  const visibleTabs = tabs.filter(t => t.guard === undefined || t.guard)

  return (
    <div className="w-full space-y-5">
      <h1 className="text-xl font-bold text-gray-800">Reports &amp; Analytics</h1>

      {/* Tab bar */}
      <div className="flex gap-1 border-b border-gray-200 overflow-x-auto">
        {visibleTabs.map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px whitespace-nowrap ${
              tab === t.key
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === 'leads' && <RevenueFromLeads />}
      {tab === 'overall' && canSeePerformance && <OverallPerformance />}
      {tab === 'category' && canSeePerformance && <CategoryPerformance />}
      {tab === 'sales' && canSeeSales && <SalesComparison />}
    </div>
  )
}
