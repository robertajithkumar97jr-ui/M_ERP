import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { publicApi } from '../../api'

interface ModuleLite { key: string; label: string }
interface AddonModule extends ModuleLite { industry_group: string | null; price_monthly_inr: number | null }
interface PlanLite {
  code: string
  name: string
  price_monthly_inr: number | null
  price_annual_inr: number | null
  included_user_licenses: number | null
  included_addon_count: number | null
}

const INDUSTRY_LABELS: Record<string, string> = {
  education: 'Education',
  manufacturing: 'Manufacturing',
  logistics: 'Logistics',
  healthcare: 'Healthcare',
  publishing: 'Publishing',
}

function formatINR(n: number | null) {
  if (n === null || n === undefined) return null
  return `₹${n.toLocaleString('en-IN')}`
}

export default function HomePage() {
  const [plans, setPlans] = useState<PlanLite[]>([])
  const [baseModules, setBaseModules] = useState<ModuleLite[]>([])
  const [addonModules, setAddonModules] = useState<AddonModule[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    publicApi
      .plans()
      .then((res) => {
        setPlans(res.data.plans || [])
        setBaseModules(res.data.base_modules || [])
        setAddonModules(res.data.addon_modules || [])
        setStatus('ready')
      })
      .catch(() => setStatus('error'))
  }, [])

  const addonsByIndustry = addonModules.reduce<Record<string, AddonModule[]>>((acc, m) => {
    const group = m.industry_group || 'other'
    acc[group] = acc[group] || []
    acc[group].push(m)
    return acc
  }, {})

  return (
    <div className="min-h-screen bg-brand-paper text-[#1A1836] font-sans">
      {/* ── Nav ─────────────────────────────────────────────── */}
      <header className="sticky top-0 z-50 border-b border-brand-line bg-brand-paper/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-5 py-3">
          <img src="/gudbro-merp-logo.png" alt="gudBro mERP" className="h-7 w-auto rounded bg-white px-2 py-1" />
          <nav className="ml-2 hidden gap-6 sm:flex">
            <a href="#modules" className="font-heading text-sm font-semibold text-[#5A5580] hover:text-brand-ink">Modules</a>
            <a href="#pricing" className="font-heading text-sm font-semibold text-[#5A5580] hover:text-brand-ink">Pricing</a>
            <a href="#how-it-works" className="font-heading text-sm font-semibold text-[#5A5580] hover:text-brand-ink">How it works</a>
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <Link
              to="/login"
              className="rounded-lg border border-brand-line px-4 py-2 font-heading text-sm font-bold text-brand-ink hover:border-brand-ink"
            >
              Sign In
            </Link>
            <Link
              to="/signup"
              className="rounded-lg bg-brand-accent px-5 py-2 font-heading text-sm font-bold text-[#1A1005] shadow-sm hover:-translate-y-px hover:shadow-md transition"
            >
              Sign Up
            </Link>
          </div>
        </div>
      </header>

      {/* ── Hero ────────────────────────────────────────────── */}
      <section className="mx-auto max-w-6xl px-5 py-16 sm:py-24">
        <span className="font-mono text-xs font-medium uppercase tracking-[0.14em] text-[#5A5580]">
          One core. Your modules. Your ERP.
        </span>
        <h1 className="mt-3 max-w-3xl font-heading text-4xl font-extrabold leading-tight text-brand-ink sm:text-5xl">
          gudBro mERP — the business ERP that grows one module at a time.
        </h1>
        <p className="mt-5 max-w-2xl text-lg text-[#5A5580]">
          HR, Payroll, ISO 9001, Finance, Reports and more — running in daily production for IAT Technologies —
          now available as a subscription for any growing business. Start with the core, add only the industry
          modules you need.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            to="/signup"
            className="rounded-lg bg-brand-accent px-6 py-3 font-heading text-base font-bold text-[#1A1005] shadow-sm hover:-translate-y-px hover:shadow-lg transition"
          >
            Get Started — Sign Up
          </Link>
          <Link
            to="/login"
            className="rounded-lg border border-[#C4BDE3] px-6 py-3 font-heading text-base font-bold text-brand-ink hover:border-brand-ink hover:bg-white transition"
          >
            Sign In
          </Link>
        </div>
      </section>

      {/* ── Modules ─────────────────────────────────────────── */}
      <section id="modules" className="mx-auto max-w-6xl px-5 py-14">
        <span className="font-mono text-xs font-medium uppercase tracking-[0.14em] text-[#5A5580]">Modules</span>
        <h2 className="mt-2 font-heading text-3xl font-extrabold text-brand-ink">Everything the core ERP needs, included</h2>
        <p className="mt-3 max-w-2xl text-[#5A5580]">
          Every plan ships with the full working ERP — not a stripped-down trial.
        </p>

        {status === 'loading' && <p className="mt-8 text-[#5A5580]">Loading modules…</p>}
        {status === 'error' && (
          <p className="mt-8 text-[#5A5580]">Couldn't reach the module catalog right now — please try again shortly.</p>
        )}

        {status === 'ready' && (
          <>
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {baseModules.map((m) => (
                <div key={m.key} className="rounded-xl border border-brand-line bg-white p-4 shadow-sm">
                  <p className="font-heading text-sm font-bold text-brand-ink">{m.label}</p>
                  <p className="mt-1 font-mono text-[11px] uppercase tracking-wide text-[#5A5580]">Included</p>
                </div>
              ))}
            </div>

            {Object.keys(addonsByIndustry).length > 0 && (
              <div className="mt-12">
                <h3 className="font-heading text-xl font-bold text-brand-ink">Industry add-ons</h3>
                <p className="mt-1 text-sm text-[#5A5580]">Not locked to an industry — add any module your business needs.</p>
                <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {Object.entries(addonsByIndustry).map(([group, mods]) => (
                    <div key={group} className="rounded-xl border border-brand-line bg-white p-5 shadow-sm">
                      <span className="font-mono text-[11px] uppercase tracking-wide text-brand-accent">
                        {INDUSTRY_LABELS[group] || group}
                      </span>
                      <ul className="mt-3 space-y-2">
                        {mods.map((m) => (
                          <li key={m.key} className="flex items-center justify-between text-sm">
                            <span>{m.label}</span>
                            {m.price_monthly_inr != null && (
                              <span className="font-mono text-xs text-[#5A5580]">{formatINR(m.price_monthly_inr)}/mo</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {/* ── Pricing ─────────────────────────────────────────── */}
      <section id="pricing" className="bg-white py-16">
        <div className="mx-auto max-w-6xl px-5">
          <span className="font-mono text-xs font-medium uppercase tracking-[0.14em] text-[#5A5580]">Pricing</span>
          <h2 className="mt-2 font-heading text-3xl font-extrabold text-brand-ink">Pay for what you use</h2>
          <p className="mt-3 max-w-2xl text-[#5A5580]">
            All prices in Indian rupees, billed annually by default (monthly billing available at a premium).
          </p>

          <div className="mt-8 grid gap-6 md:grid-cols-3">
            {plans.map((p) => (
              <div
                key={p.code}
                className={`rounded-2xl border p-6 shadow-sm ${
                  p.code === 'growth' ? 'border-brand-accent bg-[#FEEEE3]/40 shadow-md' : 'border-brand-line bg-brand-paper'
                }`}
              >
                {p.code === 'growth' && (
                  <span className="mb-3 inline-block rounded-full bg-brand-accent px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-wide text-[#1A1005]">
                    Most popular
                  </span>
                )}
                <h3 className="font-heading text-xl font-bold text-brand-ink">{p.name}</h3>
                <p className="mt-3 font-mono text-3xl font-semibold text-brand-ink">
                  {formatINR(p.price_annual_inr) || 'Custom'}
                  {p.price_annual_inr != null && <span className="text-sm text-[#5A5580]">/mo</span>}
                </p>
                {p.price_monthly_inr != null && (
                  <p className="mt-1 font-mono text-xs text-[#5A5580]">or {formatINR(p.price_monthly_inr)}/mo billed monthly</p>
                )}
                <ul className="mt-5 space-y-2 text-sm text-[#3a3560]">
                  <li>{p.included_user_licenses != null ? `Up to ${p.included_user_licenses} users` : 'Unlimited users'}</li>
                  <li>
                    {p.included_addon_count === 0
                      ? 'Core modules only'
                      : p.included_addon_count != null
                      ? `Any ${p.included_addon_count} industry add-on module(s)`
                      : 'Unlimited industry add-on modules'}
                  </li>
                  <li>Cloud hosting &amp; support included</li>
                </ul>
                <Link
                  to={`/signup?plan=${p.code}`}
                  className={`mt-6 block rounded-lg px-4 py-2.5 text-center font-heading text-sm font-bold transition ${
                    p.code === 'growth'
                      ? 'bg-brand-accent text-[#1A1005] hover:-translate-y-px hover:shadow-md'
                      : 'border border-brand-line text-brand-ink hover:border-brand-ink'
                  }`}
                >
                  Choose {p.name}
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── How it works ────────────────────────────────────── */}
      <section id="how-it-works" className="mx-auto max-w-6xl px-5 py-16">
        <span className="font-mono text-xs font-medium uppercase tracking-[0.14em] text-[#5A5580]">How it works</span>
        <h2 className="mt-2 font-heading text-3xl font-extrabold text-brand-ink">From sign-up to your first login</h2>
        <ol className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { n: '01', t: 'Sign up & choose your plan', d: 'Tell us about your company and pick the plan and modules that fit.' },
            { n: '02', t: 'Confirm payment', d: 'Our payment gateway is coming soon — for now, send a payment reference and our team verifies it manually.' },
            { n: '03', t: 'We approve your account', d: 'A member of our team reviews and approves new sign-ups (usually within one working day).' },
            { n: '04', t: 'Sign in and get to work', d: 'You receive your username and password by email and can sign in right away.' },
          ].map((s) => (
            <li key={s.n} className="rounded-xl border border-brand-line bg-white p-5">
              <span className="font-mono text-sm font-semibold text-brand-accent">{s.n}</span>
              <p className="mt-2 font-heading text-base font-bold text-brand-ink">{s.t}</p>
              <p className="mt-1 text-sm text-[#5A5580]">{s.d}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* ── Footer ──────────────────────────────────────────── */}
      <footer className="bg-brand-ink py-10 text-[#C9C3FF]">
        <div className="mx-auto flex max-w-6xl flex-col items-start gap-4 px-5 sm:flex-row sm:items-center sm:justify-between">
          <img src="/gudbro-merp-logo-white.png" alt="gudBro mERP" className="h-6 w-auto" />
          <p className="text-xs">© {new Date().getFullYear()} Ibhan Agile Talent Technologies Pvt. Ltd. — gudBro mERP</p>
        </div>
      </footer>
    </div>
  )
}
