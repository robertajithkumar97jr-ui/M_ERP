// PermissionPage.tsx
import { useState, useEffect } from 'react'
import toast from 'react-hot-toast'
import { permissionApi } from '../../api'
import { useAuthStore, canManageHRMS } from '../../store/authStore'

export function PermissionPage() {
  const { user } = useAuthStore()
  const isManager = canManageHRMS(user?.role)
  const dept = user?.department
  const [balance, setBalance] = useState<any>(null)
  const [myReqs, setMyReqs] = useState<any[]>([])
  const [pending, setPending] = useState<any[]>([])
  const [teamReqs, setTeamReqs] = useState<any[]>([])
  const [tab, setTab] = useState<'apply' | 'history' | 'team' | 'approvals'>('apply')
  const defaultForm = { date: '', start_time: '', end_time: '', reason: '', perm_type: 'personal', od_type: '', official_details: '' }
  const [form, setForm] = useState(defaultForm)
  const [loading, setLoading] = useState(false)

  const load = async () => {
    const [balRes, myRes] = await Promise.all([permissionApi.balance(), permissionApi.myRequests()])
    setBalance(balRes.data)
    setMyReqs(myRes.data)
    if (isManager) {
      const [p, t] = await Promise.all([permissionApi.pending(), permissionApi.teamRequests()])
      setPending(p.data)
      setTeamReqs(t.data)
    }
  }

  useEffect(() => { load() }, [])

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.date || !form.start_time || !form.end_time) { toast.error('Fill all fields'); return }
    setLoading(true)
    try {
      await permissionApi.apply(form)
      toast.success('Permission request submitted')
      setForm(defaultForm)
      await load(); setTab('history')
    } catch (err: any) { toast.error(err.response?.data?.detail || 'Failed') }
    finally { setLoading(false) }
  }

  const handleAction = async (id: number, action: string) => {
    try { await permissionApi.action(id, action); toast.success(`Permission ${action}d`); await load() }
    catch (err: any) { toast.error(err.response?.data?.detail || 'Error') }
  }

  return (
    <div className="w-full">
      <h1 className="text-xl font-bold text-gray-900 mb-1">Permission</h1>
      <p className="text-sm text-gray-500 mb-5">2 hours / 3 instances per month for Personal type · Official type (OD / Deployment) is salary-exempt — no limit applied</p>

      {balance && (
        <div className="card mb-5">
          <div className="flex gap-6 mb-3">
            <div><div className="text-xs text-gray-500">Monthly Limit</div><div className="text-xl font-bold">{balance.limit_hours}h</div></div>
            <div><div className="text-xs text-gray-500">Used</div><div className="text-xl font-bold text-orange-500">{balance.used_hours}h</div></div>
            <div><div className="text-xs text-gray-500">Remaining</div><div className="text-xl font-bold text-green-600">{balance.remaining_hours}h</div></div>
            <div className="flex-1 flex items-center">
              <div className="w-full bg-gray-200 rounded-full h-2.5">
                <div className="bg-orange-500 h-2.5 rounded-full transition-all" style={{ width: `${Math.min(100, (balance.used_mins / balance.limit_mins) * 100)}%` }} />
              </div>
            </div>
          </div>
          <div className="flex gap-6 border-t border-gray-100 pt-3">
            <div><div className="text-xs text-gray-500">Instance Limit</div><div className="text-lg font-bold">{balance.limit_instances}</div></div>
            <div><div className="text-xs text-gray-500">Used</div><div className="text-lg font-bold text-orange-500">{balance.used_instances}</div></div>
            <div><div className="text-xs text-gray-500">Remaining</div><div className="text-lg font-bold text-green-600">{balance.remaining_instances}</div></div>
            <div className="flex-1 flex items-center">
              <div className="w-full bg-gray-200 rounded-full h-2.5">
                <div className="bg-blue-500 h-2.5 rounded-full transition-all" style={{ width: `${Math.min(100, (balance.used_instances / balance.limit_instances) * 100)}%` }} />
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="flex gap-1 mb-4 bg-gray-100 p-1 rounded-lg w-fit">
        {(['apply','history',...(isManager?['team','approvals']:[])]).map((t) => (
          <button key={t} onClick={() => setTab(t as any)}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${tab===t?'bg-white shadow text-gray-900':'text-gray-500'}`}>
            {t === 'team' ? 'My Team' : t.charAt(0).toUpperCase()+t.slice(1)}
            {t==='approvals'&&pending.length>0&&<span className="ml-2 bg-orange-500 text-white text-xs rounded-full px-1.5 py-0.5">{pending.length}</span>}
          </button>
        ))}
      </div>

      {tab==='apply' && (
        <div className="card max-w-md">
          <h2 className="text-base font-semibold mb-4">Apply for Permission</h2>
          <form onSubmit={handleApply} className="space-y-3">
            <div className="flex justify-end gap-2 pb-3 border-b border-gray-100">
              <button type="button" onClick={()=>setForm(defaultForm)} className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Reset</button>
              <button type="submit" className="btn-primary" disabled={loading}>{loading?'Submitting...':'Submit'}</button>
            </div>
            <div><label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Date</label>
              <input className="input" type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})} /></div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Start Time</label>
                <input className="input" type="time" value={form.start_time} onChange={e=>setForm({...form,start_time:e.target.value})} /></div>
              <div><label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">End Time</label>
                <input className="input" type="time" value={form.end_time} onChange={e=>setForm({...form,end_time:e.target.value})} /></div>
            </div>
            <div><label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Type</label>
              <select className="input" value={form.perm_type} onChange={e=>setForm({...form,perm_type:e.target.value,od_type:'',official_details:''})}>
                <option value="personal">Personal</option><option value="official">Official</option>
              </select></div>
            {form.perm_type === 'official' && (
              <>
                <div><label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Official Type</label>
                  <select className="input" value={form.od_type} onChange={e=>setForm({...form,od_type:e.target.value})}>
                    <option value="">— Select —</option>
                    <option value="od">OD (On Duty)</option>
                    <option value="deployment">Deployment</option>
                  </select></div>
                <div><label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Details</label>
                  <textarea className="input" rows={4} placeholder="Enter details about the official work..." value={form.official_details} onChange={e=>setForm({...form,official_details:e.target.value})} /></div>
              </>
            )}
            <div><label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Reason</label>
              <textarea className="input" rows={4} value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})} /></div>
          </form>
        </div>
      )}

      {tab==='history'&&(
        <div className="card">
          <h2 className="text-base font-semibold mb-3">My Permission Requests</h2>
          {myReqs.length===0?<p className="text-gray-400 text-sm">No requests yet.</p>:(
            <div className="space-y-2">
              {myReqs.map(r=>(
                <div key={r.id} className="flex items-center justify-between border border-gray-100 rounded-lg p-3">
                  <div>
                    <span className="font-medium">{r.date}</span>
                    <span className="text-gray-500 ml-2">{r.start_time}–{r.end_time}</span>
                    <span className="text-gray-400 ml-2 text-xs">({r.duration_mins} mins)</span>
                    <span className="ml-2 text-xs text-gray-500 capitalize">[{r.perm_type}{r.perm_type==='official'&&r.od_type?` · ${r.od_type==='od'?'OD':'Deployment'}`:''}]</span>
                    {r.perm_type==='official'&&r.official_details&&<div className="text-xs text-gray-400 mt-0.5">{r.official_details}</div>}
                  </div>
                  <span className={r.status==='approved'?'badge-approved':r.status==='rejected'?'badge-rejected':'badge-pending'}>
                    {r.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab==='team'&&isManager&&(
        <div className="card">
          <h2 className="text-base font-semibold mb-3">Team Permission Requests — {dept}</h2>
          {teamReqs.length===0?<p className="text-gray-400 text-sm">No permission requests from your team.</p>:(
            <div className="space-y-2">
              {teamReqs.map(r=>(
                <div key={r.id} className="flex items-center justify-between border border-gray-100 rounded-lg p-3">
                  <div>
                    <div className="font-semibold text-gray-800">{r.full_name} <span className="text-xs text-gray-400 font-normal">({r.emp_id})</span></div>
                    <div className="text-sm text-gray-600">{r.date} · {r.start_time}–{r.end_time} <span className="text-gray-400">({r.duration_mins} mins)</span></div>
                    {r.reason&&<div className="text-xs text-gray-400 mt-0.5">{r.reason}</div>}
                  </div>
                  <span className={r.status==='approved'?'badge-approved':r.status==='rejected'?'badge-rejected':'badge-pending'}>
                    {r.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab==='approvals'&&isManager&&(
        <div className="card">
          <h2 className="text-base font-semibold mb-3">Pending Approvals</h2>
          {pending.length===0?<p className="text-gray-400 text-sm">No pending.</p>:(
            <div className="space-y-2">
              {pending.map(r=>(
                <div key={r.id} className="flex items-center justify-between border border-gray-100 rounded-lg p-3">
                  <div>
                    <span className="font-semibold">{r.full_name}</span>
                    <span className="text-gray-500 ml-2">{r.date} {r.start_time}–{r.end_time} ({r.duration_mins}m)</span>
                    <span className="ml-2 text-xs text-gray-500 capitalize">[{r.perm_type}{r.perm_type==='official'&&r.od_type?` · ${r.od_type==='od'?'OD':'Deployment'}`:''}]</span>
                    {r.perm_type==='official'&&r.official_details&&<div className="text-xs text-blue-600 mt-0.5">{r.official_details}</div>}
                    {r.reason&&<div className="text-xs text-gray-400">{r.reason}</div>}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={()=>handleAction(r.id,'approve')} className="btn-primary py-1 text-xs">Approve</button>
                    <button onClick={()=>handleAction(r.id,'reject')} className="btn-danger py-1 text-xs">Reject</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default PermissionPage
