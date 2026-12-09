import { useState, useEffect, useCallback, useRef } from 'react'
import { usersApi } from '../../api'
import toast from 'react-hot-toast'
import { DraggableModal } from '../../components/ui/DraggableModal'
import DualScrollX from '../../components/DualScrollX'
import { SALES_SHIFTS, salesShiftByNo, isSalesDepartment } from '../../constants/attendance'

const DEFAULT_ROLES = ['admin', 'hr', 'accounts', 'dm', 'staff', 'fl']
const DEFAULT_DEPTS = ['Training', 'Software', 'Sales', 'Admin', 'HR', 'Consultancy', 'Accounts']
const BRANCHES = ['Guindy01|Chennai', 'TPKroad|Madurai']

function useStoredList(key: string, defaults: string[]) {
  const [list, setList] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem(key)
      return stored ? JSON.parse(stored) : defaults
    } catch {
      return defaults
    }
  })
  const addItem = (item: string): boolean => {
    const trimmed = item.trim()
    if (!trimmed) return false
    if (list.map(x => x.toLowerCase()).includes(trimmed.toLowerCase())) return false
    const next = [...list, trimmed]
    setList(next)
    localStorage.setItem(key, JSON.stringify(next))
    return true
  }
  return [list, addItem] as const
}

type SelectWithAddProps = {
  label: string
  value: string
  options: string[]
  onChange: (val: string) => void
  onAdd: (val: string) => boolean
}

function SelectWithAdd({ label, value, options, onChange, onAdd }: SelectWithAddProps) {
  const [adding, setAdding] = useState(false)
  const [newVal, setNewVal] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (adding) inputRef.current?.focus()
  }, [adding])

  const handleAdd = () => {
    const trimmed = newVal.trim()
    if (!trimmed) return
    const ok = onAdd(trimmed)
    if (ok) {
      onChange(trimmed)
      setNewVal('')
      setAdding(false)
    } else {
      toast.error(`"${trimmed}" already exists in ${label}`)
    }
  }

  return (
    <div>
      <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">{label}</label>
      {adding ? (
        <div className="flex gap-1">
          <input
            ref={inputRef}
            className="input flex-1 min-w-0"
            value={newVal}
            onChange={e => setNewVal(e.target.value)}
            placeholder={`New ${label.toLowerCase()}...`}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); handleAdd() }
              if (e.key === 'Escape') { setAdding(false); setNewVal('') }
            }}
          />
          <button type="button" onClick={handleAdd}
            className="px-3 py-1 bg-orange-500 text-white rounded-lg text-sm font-medium hover:bg-orange-600 shrink-0">
            Add
          </button>
          <button type="button" onClick={() => { setAdding(false); setNewVal('') }}
            className="px-2 py-1 border border-gray-300 rounded-lg text-sm text-gray-500 hover:bg-gray-50 shrink-0">
            ✕
          </button>
        </div>
      ) : (
        <div className="flex gap-1">
          <select className="input flex-1 min-w-0" value={value} onChange={e => onChange(e.target.value)}>
            {options.map(o => <option key={o} value={o}>{o}</option>)}
          </select>
          <button type="button" onClick={() => setAdding(true)}
            title={`Add new ${label.toLowerCase()}`}
            className="px-3 py-1 border border-gray-300 rounded-lg text-gray-500 hover:bg-gray-50 hover:text-orange-600 hover:border-orange-300 text-base font-medium transition-colors shrink-0">
            +
          </button>
        </div>
      )}
    </div>
  )
}

type StaffUser = {
  id: number
  emp_id: string
  branch: string
  username: string
  full_name: string
  role: string
  department: string
  designation?: string
  category?: string
  doj?: string
  last_working_day?: string
  dob?: string
  email?: string
  phone?: string
  photo_url?: string
  is_active: boolean
  is_archived: boolean
  archived_at?: string
  session_active?: boolean
  payroll_lop_exempt?: boolean
  sales_shift_no?: number | null
}

type EditForm = {
  emp_id: string
  branch: string
  full_name: string
  role: string
  department: string
  designation: string
  category: string
  dob: string
  email: string
  phone: string
  last_working_day: string
  password: string
  payroll_lop_exempt: boolean
  sales_shift_no: number | ''
}

type AddForm = {
  emp_id: string
  branch: string
  username: string
  password: string
  full_name: string
  role: string
  department: string
  designation: string
  category: string
  doj: string
  sales_shift_no: number | ''
}

type ConfirmState = {
  open: boolean
  title: string
  message: string
  danger?: boolean
  onConfirm: () => void
}

const defaultAdd: AddForm = {
  emp_id: '', branch: 'Guindy01|Chennai', username: '', password: '', full_name: '',
  role: 'staff', department: 'Training', designation: '', category: '', doj: '',
  sales_shift_no: '',
}

const defaultEdit: EditForm = {
  emp_id: '', branch: 'Guindy01|Chennai', full_name: '', role: 'staff', department: 'Training',
  designation: '', category: '', dob: '', email: '', phone: '', last_working_day: '', password: '',
  payroll_lop_exempt: false, sales_shift_no: '',
}

const defaultConfirm: ConfirmState = {
  open: false, title: '', message: '', danger: false, onConfirm: () => {},
}

export default function UsersPage() {
  const [roles, addRole] = useStoredList('merp_roles', DEFAULT_ROLES)
  const [depts, addDept] = useStoredList('merp_depts', DEFAULT_DEPTS)

  const [tab, setTab] = useState<'active' | 'archived'>('active')
  const [users, setUsers] = useState<StaffUser[]>([])
  const [search, setSearch] = useState('')
  const [showAdd, setShowAdd] = useState(false)
  const [addForm, setAddForm] = useState<AddForm>(defaultAdd)
  const [editUser, setEditUser] = useState<StaffUser | null>(null)
  const [editForm, setEditForm] = useState<EditForm>(defaultEdit)
  const [confirm, setConfirm] = useState<ConfirmState>(defaultConfirm)

  const closeConfirm = () => setConfirm(defaultConfirm)

  const load = useCallback(async () => {
    try {
      const r = await usersApi.list({
        archived: tab === 'archived',
        active_only: false,
        ...(search ? { search } : {}),
      })
      setUsers(r.data)
    } catch {}
  }, [tab, search])

  useEffect(() => { load() }, [load])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const payload: Record<string, unknown> = { ...addForm }
      payload.sales_shift_no = isSalesDepartment(addForm.department) && addForm.sales_shift_no
        ? addForm.sales_shift_no : null
      await usersApi.create(payload)
      toast.success('Employee created')
      setShowAdd(false)
      setAddForm(defaultAdd)
      load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to create employee')
    }
  }

  const openEdit = (u: StaffUser) => {
    setEditUser(u)
    setEditForm({
      emp_id: u.emp_id,
      branch: u.branch || 'Guindy01|Chennai',
      full_name: u.full_name,
      role: u.role,
      department: u.department,
      designation: u.designation || '',
      category: u.category || '',
      dob: u.dob || '',
      email: u.email || '',
      phone: u.phone || '',
      last_working_day: u.last_working_day || '',
      password: '',
      payroll_lop_exempt: u.payroll_lop_exempt || false,
      sales_shift_no: u.sales_shift_no || '',
    })
  }

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editUser) return
    try {
      const payload: Record<string, unknown> = { ...editForm }
      if (!payload.password) delete payload.password
      if (!payload.dob) delete payload.dob
      if (!payload.last_working_day) delete payload.last_working_day
      payload.sales_shift_no = isSalesDepartment(editForm.department) && editForm.sales_shift_no
        ? editForm.sales_shift_no : null
      await usersApi.update(editUser.id, payload)
      toast.success('Employee updated')
      setEditUser(null)
      load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed to update employee')
    }
  }

  const confirmToggleStatus = (u: StaffUser) => {
    const action = u.is_active ? 'Disable' : 'Enable'
    setConfirm({
      open: true,
      title: `${action} ${u.full_name}?`,
      message: u.is_active
        ? `${u.full_name} will no longer be able to log in.`
        : `${u.full_name} will be able to log in again.`,
      danger: u.is_active,
      onConfirm: async () => {
        closeConfirm()
        try {
          await usersApi.toggleStatus(u.id)
          toast.success(`${u.full_name} ${u.is_active ? 'disabled' : 'enabled'}`)
          load()
        } catch (err: any) {
          toast.error(err.response?.data?.detail || 'Failed')
        }
      },
    })
  }

  const confirmArchive = (u: StaffUser) => {
    setConfirm({
      open: true,
      title: `Archive ${u.full_name}?`,
      message: `${u.full_name} will be moved to archived records and their login access will be removed. You can restore them later.`,
      danger: true,
      onConfirm: async () => {
        closeConfirm()
        try {
          await usersApi.archive(u.id)
          toast.success(`${u.full_name} archived`)
          load()
        } catch (err: any) {
          toast.error(err.response?.data?.detail || 'Failed')
        }
      },
    })
  }

  const handleRestore = async (u: StaffUser) => {
    try {
      await usersApi.restore(u.id)
      toast.success(`${u.full_name} restored to active`)
      load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed')
    }
  }

  // Clears a stuck single-session lock (e.g. a crashed browser/laptop that
  // never hit Log Out) so the user can sign in elsewhere right away instead
  // of waiting out the token lifetime.
  const handleForceLogout = async (u: StaffUser) => {
    try {
      await usersApi.forceLogout(u.id)
      toast.success(`${u.full_name} logged out — they can sign in elsewhere now`)
      load()
    } catch (err: any) {
      toast.error(err.response?.data?.detail || 'Failed')
    }
  }

  const confirmDelete = (u: StaffUser) => {
    setConfirm({
      open: true,
      title: `Permanently delete ${u.full_name}?`,
      message: `This will permanently remove ${u.full_name} (${u.emp_id}) including all attendance, leave, and payroll records. This cannot be undone.`,
      danger: true,
      onConfirm: async () => {
        closeConfirm()
        try {
          await usersApi.delete(u.id)
          toast.success(`${u.full_name} permanently deleted`)
          load()
        } catch (err: any) {
          toast.error(err.response?.data?.detail || 'Failed')
        }
      },
    })
  }

  const switchTab = (t: 'active' | 'archived') => {
    setTab(t)
    setSearch('')
    setShowAdd(false)
  }

  return (
    <div className="w-full">
      {/* Header */}
      <div className="flex justify-between items-center mb-5">
        <div>
          <h1 className="text-xl font-bold">Manage Staff</h1>
          <p className="text-sm text-gray-500">
            {users.length} {tab} record{users.length !== 1 ? 's' : ''}
          </p>
        </div>
        {tab === 'active' && (
          <button onClick={() => setShowAdd(v => !v)} className="btn-primary">
            {showAdd ? 'Cancel' : '+ Add Employee'}
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-4 border-b border-gray-200">
        {(['active', 'archived'] as const).map(t => (
          <button
            key={t}
            onClick={() => switchTab(t)}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px capitalize transition-colors ${
              tab === t
                ? 'border-orange-500 text-orange-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="mb-4">
        <input
          className="input max-w-xs"
          placeholder="Search name or EMP ID..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      {/* Add Employee Form */}
      {showAdd && tab === 'active' && (
        <div className="card mb-5 max-w-lg">
          <h2 className="text-base font-semibold mb-3">New Employee</h2>
          <form onSubmit={handleCreate} className="space-y-3">
            <div className="flex gap-3 pb-3 border-b border-gray-100">
              <button type="submit" className="btn-primary flex-1">Create Employee</button>
              <button type="button" onClick={() => setAddForm(defaultAdd)} className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Reset</button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">EMP ID</label>
                <input className="input" value={addForm.emp_id} onChange={e => setAddForm({ ...addForm, emp_id: e.target.value })} placeholder="EMP-002" required />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Username</label>
                <input className="input" value={addForm.username} onChange={e => setAddForm({ ...addForm, username: e.target.value })} required />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Branch</label>
              <select className="input" value={addForm.branch} onChange={e => setAddForm({ ...addForm, branch: e.target.value })} required>
                {BRANCHES.map(b => <option key={b} value={b}>{b}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Full Name</label>
              <input className="input" value={addForm.full_name} onChange={e => setAddForm({ ...addForm, full_name: e.target.value })} required />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Password</label>
              <input className="input" type="password" value={addForm.password} onChange={e => setAddForm({ ...addForm, password: e.target.value })} required />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <SelectWithAdd
                label="Role"
                value={addForm.role}
                options={roles}
                onChange={v => setAddForm({ ...addForm, role: v })}
                onAdd={addRole}
              />
              <SelectWithAdd
                label="Department"
                value={addForm.department}
                options={depts}
                onChange={v => setAddForm({ ...addForm, department: v })}
                onAdd={addDept}
              />
            </div>
            {isSalesDepartment(addForm.department) && (
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">
                  Shift <span className="font-normal text-gray-400 normal-case">(fixed — Sales works a set shift, not a chosen one)</span>
                </label>
                <select
                  className="input"
                  value={addForm.sales_shift_no}
                  onChange={e => setAddForm({ ...addForm, sales_shift_no: e.target.value ? Number(e.target.value) : '' })}
                >
                  <option value="">— Not set —</option>
                  {SALES_SHIFTS.map(opt => (
                    <option key={opt.no} value={opt.no}>{opt.label}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Designation</label>
                <input className="input" value={addForm.designation} onChange={e => setAddForm({ ...addForm, designation: e.target.value })} placeholder="e.g. Senior Trainer" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Category</label>
                <select className="input" value={addForm.category} onChange={e => setAddForm({ ...addForm, category: e.target.value })} required>
                  <option value="" disabled>Select category</option>
                  <option value="Permanent">Permanent</option>
                  <option value="Contract">Contract</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Date of Joining</label>
              <input className="input" type="date" value={addForm.doj} onChange={e => setAddForm({ ...addForm, doj: e.target.value })} required />
            </div>
          </form>
        </div>
      )}

      {/* Table */}
      <DualScrollX className="card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200">
              {tab === 'active' ? (
                ['EMP ID', 'Branch', 'Name', 'Username', 'Role', 'Department', 'Shift', 'Designation', 'Category', 'DOJ', 'Status', 'Actions'].map(h => (
                  <th key={h} className="text-left py-2 pr-4 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">{h}</th>
                ))
              ) : (
                ['EMP ID', 'Branch', 'Name', 'Username', 'Role', 'Department', 'Archived On', 'Actions'].map(h => (
                  <th key={h} className="text-left py-2 pr-4 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">{h}</th>
                ))
              )}
            </tr>
          </thead>
          <tbody>
            {users.map((u, i) => (
              <tr key={u.id} className={`border-b border-gray-100 ${i % 2 !== 0 ? 'bg-gray-50' : ''}`}>
                <td className="py-2 pr-4 font-mono text-xs">{u.emp_id}</td>
                <td className="py-2 pr-4 text-xs whitespace-nowrap">{u.branch}</td>
                <td className="py-2 pr-4 font-medium">
                  {u.full_name}
                  {u.payroll_lop_exempt && (
                    <span className="ml-1.5 inline-block rounded bg-green-100 px-1.5 py-0.5 text-[10px] font-semibold text-green-700 align-middle" title="Full salary — exempt from LOP/leave deduction">
                      Full Salary
                    </span>
                  )}
                </td>
                <td className="py-2 pr-4 text-xs text-gray-500">{u.username}</td>
                <td className="py-2 pr-4">
                  <span className={`badge-${u.role}`}>{u.role}</span>
                </td>
                <td className="py-2 pr-4">{u.department}</td>
                {tab === 'active' ? (
                  <>
                    <td className="py-2 pr-4 text-gray-500 whitespace-nowrap">
                      {isSalesDepartment(u.department)
                        ? (salesShiftByNo(u.sales_shift_no)
                            ? `${salesShiftByNo(u.sales_shift_no)!.start}–${salesShiftByNo(u.sales_shift_no)!.end}`
                            : <span className="text-amber-600 font-medium">Not set</span>)
                        : '—'}
                    </td>
                    <td className="py-2 pr-4 text-gray-500">{u.designation || '—'}</td>
                    <td className="py-2 pr-4 text-gray-500">{u.category || '—'}</td>
                    <td className="py-2 pr-4">{u.doj}</td>
                    <td className="py-2 pr-4">
                      <span className={u.is_active ? 'badge-approved' : 'badge-rejected'}>
                        {u.is_active ? 'Active' : 'Disabled'}
                      </span>
                      {u.session_active && (
                        <span className="block mt-1 text-[11px] text-blue-600 whitespace-nowrap">
                          Logged in
                        </span>
                      )}
                      {u.last_working_day && (
                        <span className="block mt-1 text-[11px] text-amber-600 whitespace-nowrap">
                          LWD: {u.last_working_day}
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-2">
                      <div className="flex gap-1 flex-wrap">
                        <button
                          onClick={() => openEdit(u)}
                          className="px-2 py-1 text-xs bg-blue-50 text-blue-700 rounded hover:bg-blue-100 font-medium"
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => confirmToggleStatus(u)}
                          className={`px-2 py-1 text-xs rounded font-medium ${
                            u.is_active
                              ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                              : 'bg-green-50 text-green-700 hover:bg-green-100'
                          }`}
                        >
                          {u.is_active ? 'Disable' : 'Enable'}
                        </button>
                        {u.session_active && (
                          <button
                            onClick={() => handleForceLogout(u)}
                            title="Clears a stuck single-session lock (e.g. crashed browser) so they can log in elsewhere"
                            className="px-2 py-1 text-xs bg-red-50 text-red-700 rounded hover:bg-red-100 font-medium"
                          >
                            Force Log Out
                          </button>
                        )}
                        <button
                          onClick={() => confirmArchive(u)}
                          className="px-2 py-1 text-xs bg-gray-100 text-gray-600 rounded hover:bg-gray-200 font-medium"
                        >
                          Archive
                        </button>
                      </div>
                    </td>
                  </>
                ) : (
                  <>
                    <td className="py-2 pr-4 text-gray-500">
                      {u.archived_at ? new Date(u.archived_at).toLocaleDateString('en-IN') : '—'}
                    </td>
                    <td className="py-2 pr-2">
                      <div className="flex gap-1">
                        <button
                          onClick={() => handleRestore(u)}
                          className="px-2 py-1 text-xs bg-green-50 text-green-700 rounded hover:bg-green-100 font-medium"
                        >
                          Restore
                        </button>
                        <button
                          onClick={() => confirmDelete(u)}
                          className="px-2 py-1 text-xs bg-red-50 text-red-700 rounded hover:bg-red-100 font-medium"
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </>
                )}
              </tr>
            ))}
            {users.length === 0 && (
              <tr>
                <td colSpan={tab === 'active' ? 12 : 8} className="py-10 text-center text-gray-400">
                  No {tab} records{search ? ` matching "${search}"` : ''}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </DualScrollX>

      {/* Edit Modal */}
      {editUser && (
        <DraggableModal
          title={<div><div>Edit Employee</div><div className="text-xs text-gray-400 font-normal">{editUser.emp_id} · {editUser.username}</div></div>}
          onClose={() => setEditUser(null)}
        >
              <form onSubmit={handleEdit} className="space-y-3">
                <div className="flex gap-2 pb-3 border-b border-gray-100">
                  <button type="submit" className="btn-primary flex-1">Save Changes</button>
                  <button type="button" onClick={() => openEdit(editUser)} className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Reset</button>
                  <button type="button" onClick={() => setEditUser(null)} className="btn-secondary">Cancel</button>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">EMP ID</label>
                  <input className="input font-mono" value={editForm.emp_id} onChange={e => setEditForm({ ...editForm, emp_id: e.target.value })} required placeholder="EMP-001" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Branch</label>
                  <select className="input" value={editForm.branch} onChange={e => setEditForm({ ...editForm, branch: e.target.value })} required>
                    {BRANCHES.map(b => <option key={b} value={b}>{b}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Full Name</label>
                  <input className="input" value={editForm.full_name} onChange={e => setEditForm({ ...editForm, full_name: e.target.value })} required />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <SelectWithAdd
                    label="Role"
                    value={editForm.role}
                    options={roles}
                    onChange={v => setEditForm({ ...editForm, role: v })}
                    onAdd={addRole}
                  />
                  <SelectWithAdd
                    label="Department"
                    value={editForm.department}
                    options={depts}
                    onChange={v => setEditForm({ ...editForm, department: v })}
                    onAdd={addDept}
                  />
                </div>
                {isSalesDepartment(editForm.department) && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">
                      Shift <span className="font-normal text-gray-400 normal-case">(fixed — Sales works a set shift, not a chosen one)</span>
                    </label>
                    <select
                      className="input"
                      value={editForm.sales_shift_no}
                      onChange={e => setEditForm({ ...editForm, sales_shift_no: e.target.value ? Number(e.target.value) : '' })}
                    >
                      <option value="">— Not set —</option>
                      {SALES_SHIFTS.map(opt => (
                        <option key={opt.no} value={opt.no}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Designation</label>
                    <input className="input" value={editForm.designation} onChange={e => setEditForm({ ...editForm, designation: e.target.value })} placeholder="e.g. Senior Trainer" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Category</label>
                    <select className="input" value={editForm.category} onChange={e => setEditForm({ ...editForm, category: e.target.value })} required>
                      <option value="" disabled>Select category</option>
                      <option value="Permanent">Permanent</option>
                      <option value="Contract">Contract</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Email</label>
                    <input className="input" type="email" value={editForm.email} onChange={e => setEditForm({ ...editForm, email: e.target.value })} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Phone</label>
                    <input className="input" value={editForm.phone} onChange={e => setEditForm({ ...editForm, phone: e.target.value })} />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">Date of Birth</label>
                  <input className="input" type="date" value={editForm.dob} onChange={e => setEditForm({ ...editForm, dob: e.target.value })} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">
                    Last Working Day <span className="font-normal text-gray-400 normal-case">(set only when resigning/relieving — payroll prorates from this date)</span>
                  </label>
                  <input className="input" type="date" value={editForm.last_working_day} onChange={e => setEditForm({ ...editForm, last_working_day: e.target.value })} />
                </div>
                <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2">
                  <input
                    id="payroll_lop_exempt"
                    type="checkbox"
                    className="mt-0.5"
                    checked={editForm.payroll_lop_exempt}
                    onChange={e => setEditForm({ ...editForm, payroll_lop_exempt: e.target.checked })}
                  />
                  <label htmlFor="payroll_lop_exempt" className="text-xs text-green-800">
                    <span className="font-semibold uppercase">Payroll: Full Salary (exempt from LOP)</span>
                    <br />Attendance/leave shortfalls are never deducted for this employee — same treatment as admins get in Run Payroll.
                  </label>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase">
                    New Password <span className="font-normal text-gray-400 normal-case">(leave blank to keep current)</span>
                  </label>
                  <input className="input" type="password" value={editForm.password} onChange={e => setEditForm({ ...editForm, password: e.target.value })} placeholder="Optional" />
                </div>
              </form>
        </DraggableModal>
      )}

      {/* Confirm Dialog */}
      {confirm.open && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-5">
            <h3 className="text-base font-semibold mb-2">{confirm.title}</h3>
            <p className="text-sm text-gray-600 mb-5">{confirm.message}</p>
            <div className="flex gap-2 justify-end">
              <button onClick={closeConfirm} className="btn-secondary">Cancel</button>
              <button
                onClick={confirm.onConfirm}
                className={confirm.danger ? 'btn-danger' : 'btn-primary'}
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
