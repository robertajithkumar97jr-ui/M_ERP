import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { publicApi } from '../../api'

interface AddonModule { key: string; label: string; industry_group: string | null; price_monthly_inr: number | null }
interface PlanLite {
  code: string
  name: string
  price_monthly_inr: number | null
  price_annual_inr: number | null
  included_user_licenses: number | null
  included_addon_count: number | null
}

const INDUSTRIES = ['Manufacturing', 'Logistics', 'Healthcare', 'Education', 'Publishing', 'Other']

interface FormState {
  company_legal_name: string
  company_display_name: string
  industry: string
  contact_name: string
  contact_email: string
  contact_phone: string
  billing_address: string
  plan_code: string
  billing_period: 'monthly' | 'annual'
  licenses_requested: number
  addon_module_keys: string[]
  amount_claimed_inr: string
  payment_reference: string
}

const STEPS = ['Company', 'Plan & Modules', 'Payment', 'Review']

export default function SignUpPage() {
  const [params] = useSearchParams()
  const [step, setStep] = useState(0)
  const [plans, setPlans] = useState<PlanLite[]>([])
  const [addonModules, setAddonModules] = useState<AddonModule[]>([])
  const [loadingPlans, setLoadingPlans] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ company_slug: string; message: string } | null>(null)

  const [form, setForm] = useState<FormState>({
    company_legal_name: '',
    company_display_name: '',
    industry: 'Other',
    contact_name: '',
    contact_email: '',
    contact_phone: '',
    billing_address: '',
    plan_code: params.get('plan') || 'core',
    billing_period: 'annual',
    licenses_requested: 25,
    addon_module_keys: [],
    amount_claimed_inr: '',
    payment_reference: '',
  })

  useEffect(() => {
    publicApi
      .plans()
      .then((res) => {
        setPlans(res.data.plans || [])
        setAddonModules(res.data.addon_modules || [])
      })
      .finally(() => setLoadingPlans(false))
  }, [])

  const selectedPlan = useMemo(() => plans.find((p) => p.code === form.plan_code), [plans, form.plan_code])

  useEffect(() => {
    if (selectedPlan?.included_user_licenses != null) {
      setForm((f) => ({ ...f, licenses_requested: selectedPlan.included_user_licenses as number }))
    }
  }, [selectedPlan?.code])

  const addonCap = selectedPlan?.included_addon_count ?? null
  const addonCapReached = addonCap != null && form.addon_module_keys.length >= addonCap

  const computedTotal = useMemo(() => {
    if (!selectedPlan) return 0
    const base = form.billing_period === 'annual' ? selectedPlan.price_annual_inr : selectedPlan.price_monthly_inr
    const addonsTotal = form.addon_module_keys.reduce((sum, key) => {
      const m = addonModules.find((a) => a.key === key)
      return sum + (m?.price_monthly_inr || 0)
    }, 0)
    return (base || 0) + addonsTotal
  }, [selectedPlan, form.billing_period, form.addon_module_keys, addonModules])

  useEffect(() => {
    setForm((f) => ({ ...f, amount_claimed_inr: computedTotal ? String(computedTotal) : f.amount_claimed_inr }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [computedTotal])

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }))
  }

  function toggleAddon(key: string) {
    setForm((f) => {
      const has = f.addon_module_keys.includes(key)
      if (has) return { ...f, addon_module_keys: f.addon_module_keys.filter((k) => k !== key) }
      if (addonCap != null && f.addon_module_keys.length >= addonCap) return f
      return { ...f, addon_module_keys: [...f.addon_module_keys, key] }
    })
  }

  function canProceed(): boolean {
    if (step === 0) {
      return !!(form.company_legal_name && form.company_display_name && form.contact_name && form.contact_email)
    }
    if (step === 1) {
      return !!form.plan_code && form.licenses_requested > 0
    }
    return true
  }

  async function submit() {
    setSubmitting(true)
    setError(null)
    try {
      const res = await publicApi.signup({
        ...form,
        licenses_requested: Number(form.licenses_requested),
        amount_claimed_inr: form.amount_claimed_inr ? Number(form.amount_claimed_inr) : null,
      })
      setResult(res.data)
    } catch (err: any) {
      setError(err.response?.data?.detail || 'Something went wrong submitting your registration. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  if (result) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-brand-paper px-4">
        <div className="w-full max-w-lg rounded-2xl border border-brand-line bg-white p-8 text-center shadow-sm">
          <img src="/gudbro-merp-logo.png" alt="gudBro mERP" className="mx-auto h-8 w-auto" />
          <h1 className="mt-6 font-heading text-2xl font-extrabold text-brand-ink">Registration submitted</h1>
          <p className="mt-3 text-[#5A5580]">{result.message}</p>
          <div className="mt-6 rounded-xl bg-brand-paper p-4">
            <p className="font-mono text-xs uppercase tracking-wide text-[#5A5580]">Your Company ID</p>
            <p className="mt-1 font-mono text-xl font-semibold text-brand-ink">{result.company_slug}</p>
            <p className="mt-2 text-xs text-[#5A5580]">
              You'll need this Company ID — along with the username and password we email you once approved — to sign in.
            </p>
          </div>
          <Link to="/" className="mt-6 inline-block font-heading text-sm font-bold text-brand-ink underline">
            Back to home
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-brand-paper px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <div className="mb-6 flex items-center justify-between">
          <Link to="/"><img src="/gudbro-merp-logo.png" alt="gudBro mERP" className="h-7 w-auto" /></Link>
          <Link to="/login" className="font-heading text-sm font-bold text-brand-ink">Already have an account? Sign In</Link>
        </div>

        <div className="rounded-2xl border border-brand-line bg-white p-6 shadow-sm sm:p-8">
          {/* Step indicator */}
          <div className="mb-6 flex gap-2">
            {STEPS.map((label, i) => (
              <div key={label} className="flex-1">
                <div className={`h-1.5 rounded-full ${i <= step ? 'bg-brand-accent' : 'bg-brand-line'}`} />
                <p className={`mt-1.5 font-mono text-[10px] uppercase tracking-wide ${i === step ? 'text-brand-ink' : 'text-[#8b86ab]'}`}>
                  {label}
                </p>
              </div>
            ))}
          </div>

          {error && <div className="mb-4 rounded-lg bg-[#FDF0DC] p-3 text-sm text-[#9A5B00]">{error}</div>}

          {/* Step 0: Company */}
          {step === 0 && (
            <div className="space-y-4">
              <h2 className="font-heading text-lg font-bold text-brand-ink">Company &amp; contact details</h2>
              <Field label="Company legal name">
                <input className="w-full rounded-lg border border-brand-line px-3 py-2 text-sm text-[#1A1836] focus:border-brand-ink focus:outline-none" value={form.company_legal_name} onChange={(e) => update('company_legal_name', e.target.value)} />
              </Field>
              <Field label="Display name">
                <input className="w-full rounded-lg border border-brand-line px-3 py-2 text-sm text-[#1A1836] focus:border-brand-ink focus:outline-none" value={form.company_display_name} onChange={(e) => update('company_display_name', e.target.value)} />
              </Field>
              <Field label="Industry">
                <select className="w-full rounded-lg border border-brand-line px-3 py-2 text-sm text-[#1A1836] focus:border-brand-ink focus:outline-none" value={form.industry} onChange={(e) => update('industry', e.target.value)}>
                  {INDUSTRIES.map((i) => <option key={i} value={i}>{i}</option>)}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label="Your name"><input className="w-full rounded-lg border border-brand-line px-3 py-2 text-sm text-[#1A1836] focus:border-brand-ink focus:outline-none" value={form.contact_name} onChange={(e) => update('contact_name', e.target.value)} /></Field>
                <Field label="Your email"><input type="email" className="w-full rounded-lg border border-brand-line px-3 py-2 text-sm text-[#1A1836] focus:border-brand-ink focus:outline-none" value={form.contact_email} onChange={(e) => update('contact_email', e.target.value)} /></Field>
              </div>
              <Field label="Phone (optional)">
                <input className="w-full rounded-lg border border-brand-line px-3 py-2 text-sm text-[#1A1836] focus:border-brand-ink focus:outline-none" value={form.contact_phone} onChange={(e) => update('contact_phone', e.target.value)} />
              </Field>
              <Field label="Billing address (optional)">
                <textarea className="w-full rounded-lg border border-brand-line px-3 py-2 text-sm text-[#1A1836] focus:border-brand-ink focus:outline-none" rows={2} value={form.billing_address} onChange={(e) => update('billing_address', e.target.value)} />
              </Field>
            </div>
          )}

          {/* Step 1: Plan & Modules */}
          {step === 1 && (
            <div className="space-y-5">
              <h2 className="font-heading text-lg font-bold text-brand-ink">Choose your plan</h2>
              {loadingPlans ? (
                <p className="text-sm text-[#5A5580]">Loading plans…</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-3">
                  {plans.map((p) => (
                    <button
                      key={p.code}
                      type="button"
                      onClick={() => update('plan_code', p.code)}
                      className={`rounded-xl border p-4 text-left transition ${
                        form.plan_code === p.code ? 'border-brand-ink bg-brand-paper' : 'border-brand-line hover:border-[#C4BDE3]'
                      }`}
                    >
                      <p className="font-heading text-sm font-bold text-brand-ink">{p.name}</p>
                      <p className="mt-1 font-mono text-xs text-[#5A5580]">
                        {p.price_annual_inr != null ? `₹${p.price_annual_inr.toLocaleString('en-IN')}/mo` : 'Custom pricing'}
                      </p>
                    </button>
                  ))}
                </div>
              )}

              <Field label="Billing period">
                <div className="flex gap-2">
                  {(['annual', 'monthly'] as const).map((bp) => (
                    <button
                      key={bp}
                      type="button"
                      onClick={() => update('billing_period', bp)}
                      className={`rounded-lg border px-4 py-2 font-heading text-sm font-semibold capitalize ${
                        form.billing_period === bp ? 'border-brand-ink bg-brand-paper text-brand-ink' : 'border-brand-line text-[#5A5580]'
                      }`}
                    >
                      {bp}
                    </button>
                  ))}
                </div>
              </Field>

              <Field label="Number of licenses (users)">
                <input
                  type="number"
                  min={1}
                  className="w-full rounded-lg border border-brand-line px-3 py-2 text-sm text-[#1A1836] focus:border-brand-ink focus:outline-none"
                  value={form.licenses_requested}
                  onChange={(e) => update('licenses_requested', Number(e.target.value))}
                />
              </Field>

              <div>
                <p className="mb-2 font-heading text-sm font-bold text-brand-ink">Industry add-on modules</p>
                {addonCap === 0 ? (
                  <p className="rounded-lg bg-brand-paper p-3 text-sm text-[#5A5580]">
                    The Core plan doesn't include industry add-ons — choose Growth or Enterprise to add modules.
                  </p>
                ) : (
                  <>
                    {addonCap != null && (
                      <p className="mb-2 text-xs text-[#5A5580]">
                        {form.addon_module_keys.length} / {addonCap} add-on(s) selected for this plan
                      </p>
                    )}
                    <div className="grid gap-2 sm:grid-cols-2">
                      {addonModules.map((m) => {
                        const checked = form.addon_module_keys.includes(m.key)
                        const disabled = !checked && addonCapReached
                        return (
                          <label
                            key={m.key}
                            className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm ${
                              disabled ? 'cursor-not-allowed border-brand-line opacity-50' : 'cursor-pointer border-brand-line hover:border-[#C4BDE3]'
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <input type="checkbox" checked={checked} disabled={disabled} onChange={() => toggleAddon(m.key)} />
                              {m.label}
                            </span>
                            {m.price_monthly_inr != null && (
                              <span className="font-mono text-xs text-[#5A5580]">₹{m.price_monthly_inr.toLocaleString('en-IN')}/mo</span>
                            )}
                          </label>
                        )
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Step 2: Payment */}
          {step === 2 && (
            <div className="space-y-4">
              <h2 className="font-heading text-lg font-bold text-brand-ink">Payment (manual, for now)</h2>
              <p className="rounded-lg bg-[#FEEEE3] p-3 text-sm text-[#9A5B00]">
                Our online payment gateway is coming soon. For now, please make payment via bank transfer / UPI using
                the details we'll share, then enter your payment reference below. Our team verifies it manually before
                approving your account.
              </p>
              <Field label="Estimated total (₹ / month)">
                <input
                  type="number"
                  className="w-full rounded-lg border border-brand-line px-3 py-2 text-sm text-[#1A1836] focus:border-brand-ink focus:outline-none"
                  value={form.amount_claimed_inr}
                  onChange={(e) => update('amount_claimed_inr', e.target.value)}
                />
              </Field>
              <Field label="Payment reference (UPI/bank transaction ID, cheque no., etc.)">
                <input className="w-full rounded-lg border border-brand-line px-3 py-2 text-sm text-[#1A1836] focus:border-brand-ink focus:outline-none" value={form.payment_reference} onChange={(e) => update('payment_reference', e.target.value)} />
              </Field>
            </div>
          )}

          {/* Step 3: Review */}
          {step === 3 && (
            <div className="space-y-3 text-sm">
              <h2 className="font-heading text-lg font-bold text-brand-ink">Review &amp; submit</h2>
              <ReviewRow label="Company" value={`${form.company_display_name} (${form.company_legal_name})`} />
              <ReviewRow label="Contact" value={`${form.contact_name} · ${form.contact_email}`} />
              <ReviewRow label="Plan" value={`${selectedPlan?.name || form.plan_code} · billed ${form.billing_period}`} />
              <ReviewRow label="Licenses" value={String(form.licenses_requested)} />
              <ReviewRow label="Add-ons" value={form.addon_module_keys.length ? form.addon_module_keys.join(', ') : 'None'} />
              <ReviewRow label="Amount claimed" value={form.amount_claimed_inr ? `₹${form.amount_claimed_inr}` : '—'} />
              <ReviewRow label="Payment reference" value={form.payment_reference || '—'} />
              <p className="pt-2 text-xs text-[#5A5580]">
                By submitting, your registration goes to our team for review. You'll be emailed your login once approved.
              </p>
            </div>
          )}

          {/* Nav buttons */}
          <div className="mt-8 flex justify-between">
            <button
              type="button"
              disabled={step === 0}
              onClick={() => setStep((s) => Math.max(0, s - 1))}
              className="rounded-lg border border-brand-line px-4 py-2 font-heading text-sm font-bold text-brand-ink disabled:opacity-40"
            >
              Back
            </button>
            {step < STEPS.length - 1 ? (
              <button
                type="button"
                disabled={!canProceed()}
                onClick={() => setStep((s) => s + 1)}
                className="rounded-lg bg-brand-accent px-5 py-2 font-heading text-sm font-bold text-[#1A1005] disabled:opacity-40"
              >
                Next
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={submit}
                className="rounded-lg bg-brand-accent px-5 py-2 font-heading text-sm font-bold text-[#1A1005] disabled:opacity-40"
              >
                {submitting ? 'Submitting…' : 'Submit registration'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-heading text-xs font-semibold uppercase tracking-wide text-[#5A5580]">{label}</span>
      {children}
    </label>
  )
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between border-b border-brand-line py-1.5">
      <span className="text-[#5A5580]">{label}</span>
      <span className="font-medium text-brand-ink">{value}</span>
    </div>
  )
}
