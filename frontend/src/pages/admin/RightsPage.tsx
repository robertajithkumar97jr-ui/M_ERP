import { useEffect, useState } from 'react'
import { Shield, Save } from 'lucide-react'
import toast from 'react-hot-toast'
import DualScrollX from '../../components/DualScrollX'
import { rightsApi } from '../../api/index'
import { useRightsStore } from '../../store/rightsStore'

interface ModuleDef {
  key: string
  label: string
  group: string
  order: number
}

type Level = 'write' | 'read' | 'none'

const LEVEL_LABEL: Record<Level, string> = { write: 'Write', read: 'Read', none: 'No View' }
const LEVEL_STYLE: Record<Level, string> = {
  write: 'bg-green-50 text-green-700 border-green-300',
  read:  'bg-blue-50 text-blue-700 border-blue-300',
  none:  'bg-gray-50 text-gray-400 border-gray-200',
}

const ROLE_LABEL: Record<string, string> = {
  admin: 'Admin', director: 'Director', manager: 'Manager',
  hr: 'HR', accounts: 'Accounts', staff: 'Staff', dm: 'DM', fl: 'FL',
}

function LevelSelect({ value, onChange }: { value: Level; onChange: (v: Level) => void }) {
  return (
    <select
      value={value}
      onChange={e => onChange(e.target.value as Level)}
      className={`text-xs px-2 py-1.5 rounded border font-medium focus:outline-none focus:ring-1 focus:ring-blue-400 cursor-pointer w-24 ${LEVEL_STYLE[value]}`}
    >
      <option value="write">Write</option>
      <option value="read">Read</option>
      <option value="none">No View</option>
    </select>
  )
}

function groupModules(modules: ModuleDef[]): { group: string; items: ModuleDef[] }[] {
  const groups: { group: string; items: ModuleDef[] }[] = []
  for (const m of modules) {
    let g = groups.find(g => g.group === m.group)
    if (!g) { g = { group: m.group, items: [] }; groups.push(g) }
    g.items.push(m)
  }
  return groups
}

export default function RightsPage() {
  const [modules, setModules] = useState<ModuleDef[]>([])
  const [roles, setRoles] = useState<string[]>([])
  const [rights, setRights] = useState<Record<string, Record<string, Level>>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    rightsApi.matrix()
      .then(res => {
        setModules(res.data.modules)
        setRoles(res.data.roles)
        setRights(res.data.rights)
      })
      .catch(() => toast.error('Could not load Rights configuration'))
      .finally(() => setLoading(false))
  }, [])

  const setPermission = (moduleKey: string, role: string, level: Level) => {
    setRights(prev => ({ ...prev, [moduleKey]: { ...prev[moduleKey], [role]: level } }))
    setDirty(true)
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      await rightsApi.updateMatrix(rights)
      setDirty(false)
      toast.success('Rights configuration saved')
      useRightsStore.getState().fetchPermissions()
    } catch {
      toast.error('Could not save Rights configuration')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <div className="text-sm text-gray-400 py-10 text-center">Loading…</div>
  }

  const grouped = groupModules(modules)

  return (
    <div className="space-y-4 w-full">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <Shield size={22} className="text-blue-600" />
          <h2 className="text-xl font-bold text-gray-800">Rights</h2>
        </div>

        <button
          onClick={handleSave}
          disabled={!dirty || saving}
          className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Save size={14} /> {saving ? 'Saving…' : 'Save'}
        </button>
      </div>

      {/* Matrix table */}
      <DualScrollX className="bg-white rounded-xl border border-gray-200">
        <table className="text-sm border-collapse">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200">
              <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide whitespace-nowrap min-w-[180px]">
                Module
              </th>
              {roles.map(role => (
                <th
                  key={role}
                  className="px-3 py-3 text-center text-xs font-semibold text-gray-500 uppercase tracking-wide whitespace-nowrap min-w-[110px]"
                >
                  {ROLE_LABEL[role] || role}
                </th>
              ))}
            </tr>
          </thead>

          {grouped.map(({ group, items }) => (
            <tbody key={group}>
              <tr className="bg-gray-100 border-b border-gray-200">
                <td
                  colSpan={roles.length + 1}
                  className="px-4 py-2 text-xs font-bold text-gray-500 uppercase tracking-wider"
                >
                  {group}
                </td>
              </tr>
              {items.map(m => (
                <tr key={m.key} className="border-b border-gray-100 hover:bg-gray-50">
                  <td className="px-4 py-2.5 pl-7 text-sm font-medium text-gray-700 whitespace-nowrap">
                    {m.label}
                  </td>
                  {roles.map(role => (
                    <td key={role} className="px-3 py-2 text-center">
                      <LevelSelect
                        value={rights[m.key]?.[role] ?? 'none'}
                        onChange={level => setPermission(m.key, role, level)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </DualScrollX>

      <p className="text-xs text-gray-400">
        Changes are applied when saved. Admin always has full access, regardless of what's configured here.
      </p>
    </div>
  )
}
