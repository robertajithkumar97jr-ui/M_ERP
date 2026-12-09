// Simple functional stubs - extend as needed
import { useState, useEffect } from 'react'
import { usersApi, recruitmentApi, reportsApi } from '../../api'

function OrgMemberRow({ m, isManager, color = 'var(--brand-accent)', solid = false }: {
  m: any; isManager: boolean; color?: string; solid?: boolean
}) {
  const bg = !isManager ? undefined
    : solid ? color
    : color === 'var(--brand-accent)' ? 'rgba(232,98,10,0.06)'
    : `${color}12`
  return (
    <div
      className={`flex items-center gap-2 rounded-lg ${isManager ? 'border-2 px-2 py-1.5' : ''}`}
      style={isManager ? { borderColor: color, background: bg } : undefined}
    >
      {m.photo_url
        ? <img src={m.photo_url} className="w-8 h-8 rounded-full object-cover flex-shrink-0" alt="" />
        : <div
            className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${isManager ? 'text-white' : 'bg-blue-100 text-blue-700'}`}
            style={isManager ? { background: solid ? 'rgba(255,255,255,0.18)' : color } : undefined}
          >
            {m.full_name?.slice(0, 2).toUpperCase()}
          </div>
      }
      <div>
        <div className={`text-sm ${isManager ? 'font-semibold' : 'font-medium'}`}
          style={solid ? { color: 'white' } : undefined}>{m.full_name}</div>
        <div className="text-xs text-gray-400"
          style={solid ? { color: 'rgba(255,255,255,0.72)' } : undefined}>{m.designation || m.role}</div>
      </div>
    </div>
  )
}

const GLOBAL_EXCLUDE = ['porselvi']
const ADMIN_DESIGNATION_ORDER = ['President', 'Head of Operations', 'Project Manager']
const ADMIN_EXCLUDE = ['kumaraperumal', 'administrator']
const COL2_DEPTS = ['Admin', 'Accounts', 'Consultancy']
const ALL_PINNED = ['Sales', 'Training', 'Software', ...COL2_DEPTS]

function sortByDoj(members: any[]) {
  return [...members].sort((a, b) => {
    if (a.role === 'manager' && b.role !== 'manager') return -1
    if (a.role !== 'manager' && b.role === 'manager') return 1
    return new Date(a.doj).getTime() - new Date(b.doj).getTime()
  })
}

function sortAdmin(members: any[]) {
  return [...members].sort((a, b) => {
    const ai = ADMIN_DESIGNATION_ORDER.indexOf(a.designation)
    const bi = ADMIN_DESIGNATION_ORDER.indexOf(b.designation)
    if (ai !== -1 && bi !== -1) return ai - bi
    if (ai !== -1) return -1
    if (bi !== -1) return 1
    return new Date(a.doj).getTime() - new Date(b.doj).getTime()
  })
}

const TRAINING_ORDER = ['vignesh t', 'madhuvanthiya', 'nethaji', 'farjana', 'murugan', 'charumathi']

function sortTraining(members: any[]) {
  return [...members].sort((a, b) => {
    const ai = TRAINING_ORDER.findIndex(n => a.full_name?.toLowerCase().includes(n))
    const bi = TRAINING_ORDER.findIndex(n => b.full_name?.toLowerCase().includes(n))
    return (ai === -1 ? TRAINING_ORDER.length : ai) - (bi === -1 ? TRAINING_ORDER.length : bi)
  })
}

function DeptCard({ dept, members }: { dept: string; members: any[] }) {
  const sorted = dept === 'Admin' ? sortAdmin(members) : sortByDoj(members)
  const isAlone = sorted.length === 1
  return (
    <div className="card self-start">
      <h2 className="text-sm font-bold text-gray-700 mb-3 border-b pb-2">{dept}</h2>
      <div className="space-y-2">
        {sorted.map(m => {
          const isPresident = dept === 'Admin' && m.designation === 'President'
          const highlighted = m.role === 'manager' || isAlone || isPresident
          return (
            <OrgMemberRow
              key={m.id}
              m={m}
              isManager={highlighted}
              color={isPresident ? '#1e40af' : 'var(--brand-accent)'}
            />
          )
        })}
      </div>
    </div>
  )
}

export function OrgChart() {
  const [staff, setStaff] = useState<any[]>([])
  useEffect(() => { usersApi.staffList().then(r => setStaff(r.data)).catch(() => {}) }, [])

  const byDept: Record<string, any[]> = {}
  staff.forEach(s => {
    if (s.role === 'director') return
    if (GLOBAL_EXCLUDE.some(n => s.full_name?.toLowerCase().includes(n))) return
    if (s.department === 'Admin' && ADMIN_EXCLUDE.some(n => s.full_name?.toLowerCase().includes(n))) return
    if (!byDept[s.department]) byDept[s.department] = []
    byDept[s.department].push(s)
  })

  const salesAll = sortByDoj(byDept['Sales'] || [])
  const trainingAll = sortTraining(byDept['Training'] || [])
  const salesManager = salesAll.find(m => m.role === 'manager')
  const salesStaff = salesAll.filter(m => m.role !== 'manager')
  const hasSalesTraining = salesAll.length > 0 || trainingAll.length > 0

  const remainingDepts = Object.entries(byDept).filter(([dept]) => !ALL_PINNED.includes(dept))

  // Col-2 dept with a manager floated first; extract that manager for the shared header style
  const col2Sorted = [...COL2_DEPTS]
    .filter(d => byDept[d])
    .sort((a, b) => {
      const aM = byDept[a].some(m => m.role === 'manager') ? 0 : 1
      const bM = byDept[b].some(m => m.role === 'manager') ? 0 : 1
      return aM - bM
    })
  const col2Manager = col2Sorted.flatMap(d => byDept[d]).find(m => m.role === 'manager')
    ?? (byDept['Admin'] || []).find(m => m.designation === 'Project Manager')
  const softManager  = (byDept['Software'] || []).find(m => m.role === 'manager')
  const softAll      = sortByDoj(byDept['Software'] || []).filter(m => m !== softManager)
  const softRegular  = softAll.filter(m => m.designation?.trim() !== 'Intern - Software development')
  const softInterns  = softAll.filter(m => m.designation?.trim() === 'Intern - Software development')
  const president    = (byDept['Admin'] || []).find(m => m.designation === 'President')
  const hoo          = (byDept['Admin'] || []).find(m => m.designation === 'Head of Operations')

  // ── Analytics ────────────────────────────────────────────────────
  const totalStaff = Object.values(byDept).reduce((s, m) => s + m.length, 0) - softInterns.length

  // Dept counts — Mercy counts in both Sales and Training
  const deptCounts: Record<string, number> = {}
  Object.entries(byDept).forEach(([dept, members]) => { deptCounts[dept] = members.length })
  const mercyMember = Object.values(byDept).flat().find((m: any) => m.full_name?.toLowerCase().includes('mercy'))
  if (mercyMember) {
    if (mercyMember.department === 'Sales') deptCounts['Training'] = (deptCounts['Training'] || 0) + 1
    else if (mercyMember.department === 'Training') deptCounts['Sales'] = (deptCounts['Sales'] || 0) + 1
  }

  // Split interns out of Software count
  if (softInterns.length > 0) {
    deptCounts['Software'] = (deptCounts['Software'] || 0) - softInterns.length
    deptCounts['Interns'] = softInterns.length
  }

  // Show pinned depts first (Interns injected after Software), then remaining alphabetically
  const analyticsOrder = [
    ...ALL_PINNED.flatMap(d => {
      const items: string[] = deptCounts[d] != null ? [d] : []
      if (d === 'Software' && deptCounts['Interns'] != null) items.push('Interns')
      return items
    }),
    ...Object.keys(deptCounts).filter(d => !ALL_PINNED.includes(d) && d !== 'Interns').sort(),
  ]

  const hdrStyle = { borderBottom: '2px solid var(--brand-accent)', background: 'rgba(232,98,10,0.06)' }

  const trainingSalesContent = (
    <div className="grid grid-cols-2 divide-x divide-gray-200">
      <div className="p-3">
        <div className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2 pb-1 border-b border-gray-100">Training</div>
        <div className="space-y-2">
          {trainingAll.map(m => <OrgMemberRow key={m.id} m={m} isManager={false} />)}
        </div>
      </div>
      <div className="p-3">
        <div className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2 pb-1 border-b border-gray-100">Sales</div>
        <div className="space-y-2">
          {salesStaff.map(m => <OrgMemberRow key={m.id} m={m} isManager={false} />)}
        </div>
      </div>
    </div>
  )

  const col2SectionsContent = (
    <div className="divide-y divide-gray-100">
      {col2Sorted.map(dept => {
        const raw = byDept[dept] || []
        const sorted = dept === 'Admin' ? sortAdmin(raw) : sortByDoj(raw)
        const isAlone = sorted.length === 1
        const display = sorted.filter(m => m !== col2Manager && m !== president && m !== hoo)
        if (display.length === 0) return null
        return (
          <div key={dept} className="p-3">
            <div className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">{dept}</div>
            <div className="space-y-2">
              {display.map(m => {
                const isPM        = dept === 'Admin' && m.designation === 'Project Manager'
                const highlighted = isAlone || isPM
                return (
                  <OrgMemberRow key={m.id} m={m} isManager={highlighted}
                    color="var(--brand-accent)" />
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )

  const softwareContent = byDept['Software'] ? (
    <div className="p-3">
      <div className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2 pb-1 border-b border-gray-100">Software</div>
      <div className="space-y-2">
        {softRegular.map(m => (
          <OrgMemberRow key={m.id} m={m} isManager={false} />
        ))}
      </div>
      {softInterns.length > 0 && (
        <div className="mt-3 pt-3 border-t border-dashed border-gray-200">
          <div className="text-xs font-bold text-indigo-400 uppercase tracking-wider mb-2">Interns</div>
          <div className="space-y-2">
            {softInterns.map(m => (
              <OrgMemberRow key={m.id} m={m} isManager={false} />
            ))}
          </div>
        </div>
      )}
    </div>
  ) : null

  return (
    <div className="max-w-5xl">
      <h1 className="text-xl font-bold mb-4">Organisation Chart</h1>

      {/* ── Analytics banner ── */}
      {totalStaff > 0 && (
        <div className="card mb-4 py-3 px-4">
          <div className="flex flex-wrap gap-2 items-center">
            {/* Total */}
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-orange-200 bg-orange-50 mr-1">
              <span className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide">Total Staff</span>
              <span className="text-2xl font-bold text-orange-600 leading-none">{totalStaff}</span>
            </div>
            <div className="h-7 w-px bg-gray-200 mx-1 hidden sm:block" />
            {/* Per-department chips */}
            {analyticsOrder.map(dept => {
              const isInterns = dept === 'Interns'
              return (
                <div key={dept} className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border ${isInterns ? 'border-indigo-200 bg-indigo-50' : 'border-gray-200 bg-gray-50'}`}>
                  <span className={`text-xs ${isInterns ? 'text-indigo-500' : 'text-gray-500'}`}>{dept}</span>
                  <span className={`text-sm font-bold ${isInterns ? 'text-indigo-700' : 'text-gray-800'}`}>{deptCounts[dept]}</span>
                  {mercyMember && (dept === 'Sales' || dept === 'Training') && (
                    <span className="text-[10px] text-orange-400 font-bold leading-none" title="Mercy counted in both Sales &amp; Training">*</span>
                  )}
                </div>
              )
            })}
          </div>
          {mercyMember && (
            <p className="text-[11px] text-gray-400 mt-2 pl-0.5">* Mercy is common to both Training and Sales</p>
          )}
        </div>
      )}

      {/* Leadership box: President + Head of Operations above all columns */}
      {(president || hoo) && (
        <div className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden mb-4">
          {president && (
            <div className="px-4 py-3" style={{ borderBottom: '2px solid #1e3a8a', background: 'rgba(30,58,138,0.08)' }}>
              <OrgMemberRow m={president} isManager={true} color="#1e3a8a" solid={true} />
            </div>
          )}
          {hoo && (
            <div className="px-4 py-3" style={{ background: 'rgba(30,64,175,0.05)' }}>
              <OrgMemberRow m={hoo} isManager={true} color="#1e40af" />
            </div>
          )}
        </div>
      )}

      {/* Desktop: split header + content rows so all 3 managers share the same grid row (= same y-position) */}
      <div className="hidden sm:grid grid-cols-3 gap-x-5 gap-y-0 mb-5">
        {/* Row 1 — manager headers */}
        <div className="rounded-t-xl border border-b-0 border-gray-200 bg-white px-4 py-3" style={hdrStyle}>
          {salesManager && <OrgMemberRow m={salesManager} isManager={true} />}
        </div>
        <div className="rounded-t-xl border border-b-0 border-gray-200 bg-white px-4 py-3" style={hdrStyle}>
          {softManager && <OrgMemberRow m={softManager} isManager={true} />}
        </div>
        <div className="rounded-t-xl border border-b-0 border-gray-200 bg-white px-4 py-3" style={hdrStyle}>
          {col2Manager && <OrgMemberRow m={col2Manager} isManager={true} />}
        </div>
        {/* Row 2 — column content */}
        <div className="rounded-b-xl border border-t-0 border-gray-200 bg-white overflow-hidden self-start">
          {trainingSalesContent}
        </div>
        <div className="rounded-b-xl border border-t-0 border-gray-200 bg-white overflow-hidden self-start">
          {softwareContent}
        </div>
        <div className="rounded-b-xl border border-t-0 border-gray-200 bg-white overflow-hidden self-start">
          {col2SectionsContent}
        </div>
      </div>

      {/* Mobile: full stacked boxes */}
      <div className="sm:hidden flex flex-col gap-5 mb-5">
        {hasSalesTraining && (
          <div className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
            {salesManager && (
              <div className="px-4 py-3" style={hdrStyle}>
                <OrgMemberRow m={salesManager} isManager={true} />
              </div>
            )}
            {trainingSalesContent}
          </div>
        )}
        {byDept['Software'] && (
          <div className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
            {softManager && (
              <div className="px-4 py-3" style={hdrStyle}>
                <OrgMemberRow m={softManager} isManager={true} />
              </div>
            )}
            {softwareContent}
          </div>
        )}

        <div className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
          {col2Manager && (
            <div className="px-4 py-3" style={hdrStyle}>
              <OrgMemberRow m={col2Manager} isManager={true} />
            </div>
          )}
          {col2SectionsContent}
        </div>
      </div>

      {/* Remaining departments */}
      {remainingDepts.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {remainingDepts.map(([dept, members]) => (
            <DeptCard key={dept} dept={dept} members={members} />
          ))}
        </div>
      )}
    </div>
  )
}

export function RecruitmentPage() {
  const [candidates, setCandidates] = useState<any[]>([])
  useEffect(() => { recruitmentApi.candidates().then(r=>setCandidates(r.data)).catch(()=>{}) }, [])
  return (
    <div className="max-w-5xl">
      <h1 className="text-xl font-bold mb-5">Recruitment</h1>
      <div className="card">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-gray-200">{['ID','Name','Position','Dept','Source','Stage','Outcome'].map(h=><th key={h} className="text-left py-2 pr-4 text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr></thead>
          <tbody>
            {candidates.map((c,i)=>(
              <tr key={c.id} className={`border-b border-gray-100 ${i%2===0?'':'bg-gray-50'}`}>
                <td className="py-2 pr-4 font-mono text-xs">{c.cand_id}</td>
                <td className="py-2 pr-4 font-medium">{c.name}</td>
                <td className="py-2 pr-4">{c.position}</td>
                <td className="py-2 pr-4">{c.department}</td>
                <td className="py-2 pr-4">{c.source}</td>
                <td className="py-2 pr-4"><span className="badge-pending">{c.stage}</span></td>
                <td className="py-2 pr-4">{c.outcome}</td>
              </tr>
            ))}
            {candidates.length===0&&<tr><td colSpan={7} className="py-6 text-center text-gray-400">No candidates yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function PayrollPage() {
  return (
    <div className="max-w-4xl">
      <h1 className="text-xl font-bold mb-1">Payroll</h1>
      <p className="text-sm text-gray-500 mb-5">Salary computation and pay slips</p>
      <div className="card flex items-center justify-center h-48 text-gray-400">
        Payroll processing — use /api/v1/payroll endpoints to process and view pay slips.
      </div>
    </div>
  )
}

export function ReportsPage() {
  const [headcount, setHeadcount] = useState<any[]>([])
  useEffect(() => { reportsApi.headcount().then(r=>setHeadcount(r.data)).catch(()=>{}) }, [])
  return (
    <div className="max-w-4xl">
      <h1 className="text-xl font-bold mb-5">Reports & Analytics</h1>
      <div className="card">
        <h2 className="text-base font-semibold mb-3">Headcount by Department</h2>
        <div className="space-y-2">
          {headcount.map(r=>(
            <div key={r.department} className="flex items-center gap-3">
              <div className="w-36 text-sm text-gray-700">{r.department}</div>
              <div className="flex-1 bg-gray-100 rounded-full h-4">
                <div className="h-4 rounded-full" style={{ background:'var(--brand-accent)', width:`${Math.min(100,r.count*10)}%` }} />
              </div>
              <div className="text-sm font-semibold w-8 text-right">{r.count}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export default OrgChart
