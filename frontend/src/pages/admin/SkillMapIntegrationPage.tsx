import { useEffect, useState } from 'react'
import { Plug, Save, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { intranetApi } from '../../api'

type SettingInfo = {
  configured: boolean
  source: 'env' | 'db' | null
  preview: string | null
}

type SettingsResponse = Record<string, SettingInfo>

const FIELDS: { key: string; label: string; placeholder: string }[] = [
  { key: 'SKILLMAP_API_KEY', label: 'SkillMap API Key', placeholder: 'X-API-Key sent with every webhook call' },
  { key: 'SKILLMAP_WEBHOOK_URL', label: 'SkillMap Webhook URL', placeholder: 'https://www.skillmap.iattechnologies.com/api/v1/intranet' },
]

export default function SkillMapIntegrationPage() {
  const [settings, setSettings] = useState<SettingsResponse>({})
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<string | null>(null)

  const load = () => {
    setLoading(true)
    intranetApi.skillmapSettings()
      .then(res => setSettings(res.data))
      .catch(() => toast.error('Failed to load SkillMap settings'))
      .finally(() => setLoading(false))
  }

  useEffect(load, [])

  const handleSave = async (key: string) => {
    const value = (inputs[key] ?? '').trim()
    if (!value) { toast.error('Enter a value first'); return }
    setSaving(key)
    try {
      await intranetApi.setSkillmapSetting(key, value)
      toast.success(`${key} saved`)
      setInputs(prev => ({ ...prev, [key]: '' }))
      load()
    } catch {
      toast.error('Failed to save')
    } finally {
      setSaving(null)
    }
  }

  return (
    <div className="space-y-4 w-full max-w-2xl">
      <div className="flex items-center gap-2">
        <Plug size={22} className="text-blue-600" />
        <h2 className="text-xl font-bold text-gray-800">SkillMap Integration</h2>
      </div>

      <p className="text-sm text-gray-500">
        Students enrolled via Sales &amp; Accounts → Revenue only reach SkillMap if these are set.
        A value here in the app is used only when the server's own <code className="text-xs bg-gray-100 px-1 rounded">.env</code> doesn't
        already define it — <code className="text-xs bg-gray-100 px-1 rounded">.env</code> always wins.
      </p>

      {loading ? (
        <div className="flex items-center gap-2 text-gray-400 text-sm py-8">
          <Loader2 size={16} className="animate-spin" /> Loading…
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 divide-y divide-gray-100">
          {FIELDS.map(({ key, label, placeholder }) => {
            const info = settings[key]
            return (
              <div key={key} className="p-4 space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-sm font-semibold text-gray-700">{label}</span>
                  {info?.configured ? (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-green-50 text-green-700 border border-green-200">
                      configured via {info.source === 'env' ? '.env' : 'app settings'} — {info.preview}
                    </span>
                  ) : (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">
                      not configured
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={inputs[key] ?? ''}
                    onChange={e => setInputs(prev => ({ ...prev, [key]: e.target.value }))}
                    placeholder={placeholder}
                    className="flex-1 border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    onClick={() => handleSave(key)}
                    disabled={saving === key}
                    className="flex items-center gap-1.5 px-3 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Save size={14} /> Save
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <p className="text-xs text-gray-400">
        Only admins can view or change these. Saved values are stored in the database, not in plain text on disk.
      </p>
    </div>
  )
}
