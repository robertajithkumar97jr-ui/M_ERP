import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { superAdminApi } from '../../api'

interface Registration {
  company_id: number
  company_slug: string
  company_name: string
  industry: string | null
  admin_contact_name: string
  admin_email: string
  admin_phone: string | null
  plan_code: string
  plan_name: string
  billing_period: string
  licenses_purchased: number
  licenses_used: number
  amount_claimed_inr: number | null
  payment_status: string
  payment_date: string | null
  payment_reference: string | null
  base_modules: string[]
  addon_modules_added: string[]
  status: 'pending' | 'active' | 'rejected'
  submitted_at: string
  activated_at: string | null
}

const STATUS_FILTERS = ['all', 'pending', 'active', 'rejected'] as const

export default function RegistrationsLogPage() {
  const [rows, setRows] = useState<Registration[]>([])
  const [filter, setFilter] = useState<(typeof STATUS_FILTERS)[number]>('pending')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const res = await superAdminApi.registrations(filter === 'all' ? undefined : filter)
      setRows(res.data || [])
      setSelected(new Set())
    } catch {
      toast.error('Could not load registrations')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter])

  function toggle(id: number) {
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function approveSelected() {
    if (selected.size === 0) return
    setBusy(true)
    try {
      for (const id of selected) {
        await superAdminApi.approve(id)
      }
      toast.success(`Approved ${selected.size} compan${selected.size === 1 ? 'y' : 'ies'} — credentials email sent (logged).`)
      await load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Approval failed for one or more companies')
    } finally {
      setBusy(false)
    }
  }

  async function reject(id: number) {
    setBusy(true)
    try {
      await superAdminApi.reject(id)
      toast.success('Registration rejected')
      await load()
    } catch {
      toast.error('Could not reject registration')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-extrabold text-brand-ink">Registrations</h1>
          <p className="text-sm text-[#5A5580]">New sign-ups, license usage, payment status, and add-on modules purchased.</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as any)}
            className="rounded-lg border border-brand-line px-3 py-2 text-sm"
          >
            {STATUS_FILTERS.map((s) => (
              <option key={s} value={s}>{s === 'all' ? 'All statuses' : s[0].toUpperCase() + s.slice(1)}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={selected.size === 0 || busy}
            onClick={approveSelected}
            className="rounded-lg bg-brand-accent px-4 py-2 font-heading text-sm font-bold text-[#1A1005] disabled:opacity-40"
          >
            Approve Selected ({selected.size})
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-brand-line bg-white">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="bg-brand-paper text-left font-heading text-xs uppercase tracking-wide text-[#5A5580]">
            <tr>
              <th className="px-3 py-2"> </th>
              <th className="px-3 py-2">Company</th>
              <th className="px-3 py-2">Contact</th>
              <th className="px-3 py-2">Plan</th>
              <th className="px-3 py-2">Licenses</th>
              <th className="px-3 py-2">Amount Claimed</th>
              <th className="px-3 py-2">Payment</th>
              <th className="px-3 py-2">Add-on Modules</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Submitted</th>
              <th className="px-3 py-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr><td colSpan={11} className="px-3 py-6 text-center text-[#5A5580]">Loading…</td></tr>
            )}
            {!loading && rows.length === 0 && (
              <tr><td colSpan={11} className="px-3 py-6 text-center text-[#5A5580]">No registrations found.</td></tr>
            )}
            {rows.map((r) => (
              <tr key={r.company_id} className="border-t border-brand-line align-top">
                <td className="px-3 py-2">
                  {r.status === 'pending' && (
                    <input type="checkbox" checked={selected.has(r.company_id)} onChange={() => toggle(r.company_id)} />
                  )}
                </td>
                <td className="px-3 py-2">
                  <p className="font-semibold text-brand-ink">{r.company_name}</p>
                  <p className="font-mono text-xs text-[#5A5580]">{r.company_slug}</p>
                  {r.industry && <p className="text-xs text-[#5A5580]">{r.industry}</p>}
                </td>
                <td className="px-3 py-2">
                  <p>{r.admin_contact_name}</p>
                  <p className="text-xs text-[#5A5580]">{r.admin_email}</p>
                  {r.admin_phone && <p className="text-xs text-[#5A5580]">{r.admin_phone}</p>}
                </td>
                <td className="px-3 py-2">
                  <p>{r.plan_name}</p>
                  <p className="text-xs capitalize text-[#5A5580]">{r.billing_period}</p>
                </td>
                <td className="px-3 py-2">{r.licenses_used} / {r.licenses_purchased}</td>
                <td className="px-3 py-2 font-mono">{r.amount_claimed_inr != null ? `₹${r.amount_claimed_inr.toLocaleString('en-IN')}` : '—'}</td>
                <td className="px-3 py-2">
                  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${
                    r.payment_status === 'confirmed' ? 'bg-[#E3F4EE] text-[#0E7F5C]' : 'bg-[#FDF0DC] text-[#9A5B00]'
                  }`}>{r.payment_status}</span>
                  {r.payment_date && <p className="mt-1 text-xs text-[#5A5580]">{r.payment_date}</p>}
                  {r.payment_reference && <p className="text-xs text-[#5A5580]">Ref: {r.payment_reference}</p>}
                </td>
                <td className="px-3 py-2">
                  {r.addon_modules_added.length === 0
                    ? <span className="text-xs text-[#5A5580]">None</span>
                    : (
                      <div className="flex flex-wrap gap-1">
                        {r.addon_modules_added.map((m) => (
                          <span key={m} className="rounded-full bg-brand-paper px-2 py-0.5 text-xs text-brand-ink">{m}</span>
                        ))}
                      </div>
                    )}
                </td>
                <td className="px-3 py-2">
                  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${
                    r.status === 'active' ? 'bg-[#E3F4EE] text-[#0E7F5C]' : r.status === 'rejected' ? 'bg-[#FDECEC] text-[#B3261E]' : 'bg-[#FDF0DC] text-[#9A5B00]'
                  }`}>{r.status}</span>
                </td>
                <td className="px-3 py-2 text-xs text-[#5A5580]">{new Date(r.submitted_at).toLocaleDateString()}</td>
                <td className="px-3 py-2">
                  {r.status === 'pending' && (
                    <div className="flex flex-col gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => superAdminApi.approve(r.company_id).then(() => { toast.success('Approved'); load() })}
                        className="rounded-lg bg-brand-accent px-2.5 py-1 text-xs font-bold text-[#1A1005]"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => reject(r.company_id)}
                        className="text-xs font-semibold text-[#B3261E] underline"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
