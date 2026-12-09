import axios from 'axios'
import toast from 'react-hot-toast'
import { useAuthStore } from '../store/authStore'
import { useSuperAdminAuthStore } from '../store/superAdminAuthStore'
import { useAttendanceLockStore } from '../store/attendanceLockStore'

const API_BASE = import.meta.env.VITE_API_URL || '/api/v1'

export const api = axios.create({
  baseURL: API_BASE,
  headers: { 'Content-Type': 'application/json' },
})

// Attach JWT to every request
api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

// Auto-logout on 401
api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401) {
      // Fired when this device's session was superseded by a login
      // elsewhere (see /auth/login "force" flow) — tell the person why
      // they landed back on the login screen instead of just vanishing them.
      if (err.response?.data?.detail?.code === 'session_superseded') {
        toast.error(err.response.data.detail.message)
      }
      useAuthStore.getState().logout()
      useAttendanceLockStore.getState().reset()
      window.location.href = '/login'
    }
    // Catches the case where this tab thought it was Checked-In but the
    // backend disagrees (e.g. Checked-Out from another device/tab) — locks
    // this tab the moment it makes any request, not just the ones that
    // already know to check.
    if (err.response?.status === 403 && err.response?.data?.checked_out) {
      useAttendanceLockStore.getState().setCheckedOut(true)
    }
    return Promise.reject(err)
  }
)

// ── Public (unauthenticated marketing/signup site) ─────────────────
// Separate client, separate base path — no JWT interceptor, since these
// endpoints are reached before any account exists.
const PUBLIC_BASE = API_BASE.replace(/\/api\/v1\/?$/, '/api/public')
const publicClient = axios.create({
  baseURL: PUBLIC_BASE,
  headers: { 'Content-Type': 'application/json' },
})

export const publicApi = {
  plans: () => publicClient.get('/plans'),
  signup: (data: unknown) => publicClient.post('/signup', data),
}

// ── Super Admin (separate identity/token from tenant users) ────────
const SUPERADMIN_BASE = API_BASE.replace(/\/api\/v1\/?$/, '/api/superadmin')
const superAdminClient = axios.create({
  baseURL: SUPERADMIN_BASE,
  headers: { 'Content-Type': 'application/json' },
})

superAdminClient.interceptors.request.use((config) => {
  const token = useSuperAdminAuthStore.getState().token
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

superAdminClient.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401) {
      useSuperAdminAuthStore.getState().logout()
      window.location.href = '/superadmin/login'
    }
    return Promise.reject(err)
  }
)

export const superAdminApi = {
  login: (username: string, password: string) => {
    const form = new URLSearchParams()
    form.append('username', username)
    form.append('password', password)
    return superAdminClient.post('/login', form, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    })
  },
  registrations: (status?: string) => superAdminClient.get('/registrations', { params: status ? { status } : {} }),
  approve: (companyId: number) => superAdminClient.post(`/registrations/${companyId}/approve`),
  reject: (companyId: number) => superAdminClient.post(`/registrations/${companyId}/reject`),
}

// ── Auth ──────────────────────────────────────────────────────────
export const authApi = {
  // company_slug is required — usernames are unique only within a company,
  // not globally, so login must say which company it's signing into (see
  // LoginPage's "Company ID" field).
  login: (companySlug: string, username: string, password: string, force = false) => {
    const form = new URLSearchParams()
    form.append('company_slug', companySlug)
    form.append('username', username)
    form.append('password', password)
    if (force) form.append('force', 'true')
    return api.post('/auth/login', form, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    })
  },
  me: () => api.get('/auth/me'),
  logout: () => api.post('/auth/logout'),
  loginMode: (companySlug: string, username: string) =>
    api.get('/auth/login-mode', { params: { company_slug: companySlug, username } }),
  changePassword: (current: string, next: string) =>
    api.post('/auth/change-password', {
      current_password: current,
      new_password: next,
    }),
  ssoToken: () => api.get('/auth/sso-token'),
}

// ── Users ─────────────────────────────────────────────────────────
export const usersApi = {
  list: (params?: Record<string, unknown>) => api.get('/users/', { params }),
  staffList: () => api.get('/users/staff-list'),
  birthdays: () => api.get('/users/birthdays/today'),
  get: (id: number) => api.get(`/users/${id}`),
  create: (data: unknown) => api.post('/users/', data),
  update: (id: number, data: unknown) => api.put(`/users/${id}`, data),
  toggleStatus: (id: number) => api.post(`/users/${id}/toggle-status`),
  forceLogout: (id: number) => api.post(`/users/${id}/force-logout`),
  archive: (id: number) => api.post(`/users/${id}/archive`),
  restore: (id: number) => api.post(`/users/${id}/restore`),
  delete: (id: number) => api.delete(`/users/${id}`),
  uploadPhoto: (id: number, file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post(`/users/${id}/photo`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
}

// ── Attendance ────────────────────────────────────────────────────
export const attendanceApi = {
  signIn: (shift_start_time?: string, work_mode?: string) =>
    api.post('/attendance/sign-in', {
      ...(shift_start_time ? { shift_start_time } : {}),
      work_mode: work_mode || 'office',
    }),
  signOut: () => api.post('/attendance/sign-out'),
  breakOut: () => api.post('/attendance/break-out'),
  breakIn: () => api.post('/attendance/break-in'),
  today: () => api.get('/attendance/today'),
  myCalendar: (year: number, month: number) =>
    api.get('/attendance/calendar', { params: { year, month } }),
  teamSummary: (year: number, month: number, department?: string) =>
    api.get('/attendance/team-summary', { params: { year, month, department } }),
  dateList: (year: number, month: number, day: number, status?: string) =>
    api.get('/attendance/date-list', { params: { year, month, day, status: status || 'all' } }),
  monthlyLate: (year: number, month: number, userId?: number) =>
    api.get('/attendance/monthly-late', { params: { year, month, ...(userId ? { user_id: userId } : {}) } }),
  adminCreate: (data: unknown) => api.post('/attendance/admin/create', data),
  adminEdit: (attId: number, data: unknown) => api.put(`/attendance/admin/${attId}`, data),
  adminOpenRecords: () => api.get('/attendance/admin/open-records'),
  adminGetBreaks: (attId: number) => api.get(`/attendance/admin/${attId}/breaks`),
  adminEditBreak: (breakId: number, data: unknown) => api.put(`/attendance/admin/breaks/${breakId}`, data),
  adminDeleteBreak: (breakId: number) => api.delete(`/attendance/admin/breaks/${breakId}`),
  biometricImport: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post('/attendance/biometric/import', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  biometricRecords: (year: number, month: number, userId?: number) =>
    api.get('/attendance/biometric/records', { params: { year, month, ...(userId ? { user_id: userId } : {}) } }),
  myBiometricCalendar: (year: number, month: number) =>
    api.get('/attendance/biometric/my-calendar', { params: { year, month } }),
  biometricAdminRecords: (year: number, month: number, day?: number) =>
    api.get('/attendance/biometric/admin/records', { params: { year, month, ...(day ? { day } : {}) } }),
  biometricEditRecord: (id: number, data: unknown) =>
    api.put(`/attendance/biometric/admin/records/${id}`, data),
  biometricCreateManual: (data: unknown) =>
    api.post('/attendance/biometric/admin/records', data),
  staffCalendar: (userId: number, year: number, month: number) =>
    api.get('/attendance/staff-calendar', { params: { user_id: userId, year, month } }),
  monthlyReport: (year: number, month: number) =>
    api.get('/attendance/monthly-report', { params: { year, month } }),
}

// ── AI Agent ──────────────────────────────────────────────────────
export const agentApi = {
  chat: (message: string, history: { role: string; content: string }[]) =>
    api.post('/agent/chat', { message, history }),
}

// ── Leave ─────────────────────────────────────────────────────────
export const leaveApi = {
  balance: (userId?: number) => api.get('/leave/balance', { params: userId ? { user_id: userId } : {} }),
  staffBalances: (year?: number) => api.get('/leave/staff-balances', { params: year ? { year } : {} }),
  runAccrual: () => api.post('/leave/run-accrual'),
  apply: (data: unknown) => api.post('/leave/apply', data),
  myRequests: (year?: number) => api.get('/leave/my-requests', { params: { year } }),
  pending: () => api.get('/leave/pending'),
  teamRequests: () => api.get('/leave/team'),
  action: (id: number, action: string, remark?: string) =>
    api.put(`/leave/${id}/action`, { action, remark }),
}

// ── Festival Holidays ────────────────────────────────────────────
export const festivalHolidayApi = {
  list: (year?: number) => api.get('/leave/festival-holidays', { params: year ? { year } : {} }),
  upcoming: () => api.get('/leave/festival-holidays/upcoming'),
  create: (data: { name: string; holiday_date: string }) =>
    api.post('/leave/festival-holidays', data),
  update: (id: number, data: { name?: string; holiday_date?: string; is_active?: boolean }) =>
    api.put(`/leave/festival-holidays/${id}`, data),
  remove: (id: number) => api.delete(`/leave/festival-holidays/${id}`),
}

// ── Permission ────────────────────────────────────────────────────
export const permissionApi = {
  balance: () => api.get('/permission/balance'),
  apply: (data: unknown) => api.post('/permission/apply', data),
  myRequests: () => api.get('/permission/my-requests'),
  pending: () => api.get('/permission/pending'),
  teamRequests: () => api.get('/permission/team'),
  action: (id: number, action: string, remark?: string) =>
    api.put(`/permission/${id}/action`, { action, remark }),
  deploymentDays: (userId: number, year: number, month: number) =>
    api.get('/permission/deployment-days', { params: { user_id: userId, year, month } }),
  officialSummary: (userId: number, year: number, month: number) =>
    api.get('/permission/official-summary', { params: { user_id: userId, year, month } }),
}

// ── Intranet ──────────────────────────────────────────────────────
export const intranetApi = {
  policies: () => api.get('/intranet/policies'),
  createPolicy: (data: unknown) => api.post('/intranet/policies', data),
  updatePolicy: (id: number, data: unknown) => api.put(`/intranet/policies/${id}`, data),
  deletePolicy: (id: number) => api.delete(`/intranet/policies/${id}`),
  uploadPolicyDoc: (id: number, file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post(`/intranet/policies/${id}/upload`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  newsEvents: () => api.get('/intranet/news-events'),
  createNewsEvent: (data: unknown) => api.post('/intranet/news-events', data),
  updateNewsEvent: (id: number, data: unknown) => api.put(`/intranet/news-events/${id}`, data),
  deleteNewsEvent: (id: number) => api.delete(`/intranet/news-events/${id}`),
  uploadEventPhotos: (id: number, files: File[]) => {
    const fd = new FormData()
    files.forEach((f) => fd.append('files', f))
    return api.post(`/intranet/news-events/${id}/photos`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  notifications: () => api.get('/intranet/notifications'),
  postNotification: (data: unknown) => api.post('/intranet/notifications', data),
  updateNotification: (id: number, data: unknown) => api.put(`/intranet/notifications/${id}`, data),
  deleteNotification: (id: number) => api.delete(`/intranet/notifications/${id}`),
  skillmapModules: () => api.get('/intranet/skillmap-modules'),
  skillmapSettings: () => api.get('/intranet/skillmap-settings'),
  setSkillmapSetting: (key: string, value: string) =>
    api.put(`/intranet/skillmap-settings/${key}`, { value }),
}

// ── Rights ────────────────────────────────────────────────────────
export const rightsApi = {
  modules: () => api.get('/rights/modules'),
  myPermissions: () => api.get('/rights/my-permissions'),
  matrix: () => api.get('/rights/matrix'),
  updateMatrix: (rights: Record<string, Record<string, string>>) =>
    api.put('/rights/matrix', { rights }),
}

// ── NCR ───────────────────────────────────────────────────────────
export const ncrApi = {
  list: () => api.get('/ncr/'),
  get: (id: number) => api.get(`/ncr/${id}`),
  raise: (data: unknown) => api.post('/ncr/', data),
  updateRCA: (id: number, data: unknown) => api.put(`/ncr/${id}/rca`, data),
  updateRemedy: (id: number, data: unknown) => api.put(`/ncr/${id}/remedy`, data),
  updateCAPA: (id: number, data: unknown) => api.put(`/ncr/${id}/capa`, data),
  verify: (id: number, data: unknown) => api.put(`/ncr/${id}/verify`, data),
}

// ── Accounts ──────────────────────────────────────────────────────
export const accountsApi = {
  revenueHeads: () => api.get('/accounts/revenue-heads'),
  revenueHeadsAll: () => api.get('/accounts/revenue-heads/all'),
  createRevenueHead: (data: unknown) => api.post('/accounts/revenue-heads', data),
  updateRevenueHead: (id: number, data: unknown) => api.put(`/accounts/revenue-heads/${id}`, data),
  expenseHeads: () => api.get('/accounts/expense-heads'),
  expenseHeadsAll: () => api.get('/accounts/expense-heads/all'),
  createExpenseHead: (data: unknown) => api.post('/accounts/expense-heads', data),
  updateExpenseHead: (id: number, data: unknown) => api.put(`/accounts/expense-heads/${id}`, data),
  expenses: (params?: Record<string, unknown>) =>
    api.get('/accounts/expenses', { params }),
  createExpense: (data: unknown) => api.post('/accounts/expenses', data),
  updateExpense: (id: number, data: unknown) =>
    api.put(`/accounts/expenses/${id}`, data),
  archiveExpense: (id: number) =>
    api.delete(`/accounts/expenses/${id}/archive`),
  restoreExpense: (id: number) =>
    api.post(`/accounts/expenses/${id}/restore`),
  deleteExpense: (id: number) =>
    api.delete(`/accounts/expenses/${id}`),
  cashflow: (params?: Record<string, unknown>) =>
    api.get('/accounts/cashflow', { params }),
  createCashflow: (data: unknown) => api.post('/accounts/cashflow', data),
  updateCashflow: (id: number, data: unknown) =>
    api.put(`/accounts/cashflow/${id}`, data),
  archiveCashflow: (id: number) =>
    api.delete(`/accounts/cashflow/${id}/archive`),
  restoreCashflow: (id: number) =>
    api.post(`/accounts/cashflow/${id}/restore`),
  deleteCashflow: (id: number) =>
    api.delete(`/accounts/cashflow/${id}`),
  loans: (params?: Record<string, unknown>) =>
    api.get('/accounts/loans', { params }),
  createLoan: (data: unknown) => api.post('/accounts/loans', data),
  updateLoan: (id: number, data: unknown) =>
    api.put(`/accounts/loans/${id}`, data),
  archiveLoan: (id: number) =>
    api.delete(`/accounts/loans/${id}/archive`),
  restoreLoan: (id: number) =>
    api.post(`/accounts/loans/${id}/restore`),
  deleteLoan: (id: number) =>
    api.delete(`/accounts/loans/${id}`),
  addLoanInstallment: (loanId: number, data: unknown) =>
    api.post(`/accounts/loans/${loanId}/installments`, data),
  deleteLoanInstallment: (loanId: number, instId: number) =>
    api.delete(`/accounts/loans/${loanId}/installments/${instId}`),
  revenue: (params?: Record<string, unknown>) =>
    api.get('/accounts/revenue', { params }),
  createRevenue: (data: unknown) => api.post('/accounts/revenue', data),
  updateRevenue: (id: number, data: unknown) =>
    api.put(`/accounts/revenue/${id}`, data),
  archiveRevenue: (id: number) =>
    api.delete(`/accounts/revenue/${id}/archive`),
  restoreRevenue: (id: number) =>
    api.post(`/accounts/revenue/${id}/restore`),
  deleteRevenue: (id: number) =>
    api.delete(`/accounts/revenue/${id}`),
  summary: (params?: Record<string, unknown>) =>
    api.get('/accounts/summary', { params }),
  bulkImport: (data: unknown) => api.post('/accounts/import', data),
  getOrCreateReceipt: (revId: number, instNo: number) =>
    api.post(`/accounts/revenue/${revId}/receipt/${instNo}`),
  provisionStudent: (revId: number, sendEmail: boolean) =>
    api.post(`/accounts/revenue/${revId}/provision-student`, { send_email: sendEmail }),
}

// ── Recruitment ───────────────────────────────────────────────────
export const recruitmentApi = {
  requisitions: (params?: Record<string, unknown>) =>
    api.get('/recruitment/requisitions', { params }),
  createRequisition: (data: unknown) =>
    api.post('/recruitment/requisitions', data),
  updateRequisition: (id: number, data: unknown) =>
    api.put(`/recruitment/requisitions/${id}`, data),
  archiveRequisition: (id: number) =>
    api.post(`/recruitment/requisitions/${id}/archive`),
  restoreRequisition: (id: number) =>
    api.post(`/recruitment/requisitions/${id}/restore`),
  deleteRequisition: (id: number) =>
    api.delete(`/recruitment/requisitions/${id}`),
  candidates: (params?: Record<string, unknown>) =>
    api.get('/recruitment/candidates', { params }),
  createCandidate: (data: unknown) =>
    api.post('/recruitment/candidates', data),
  updateCandidate: (id: number, data: unknown) =>
    api.put(`/recruitment/candidates/${id}`, data),
  archiveCandidate: (id: number) =>
    api.post(`/recruitment/candidates/${id}/archive`),
  restoreCandidate: (id: number) =>
    api.post(`/recruitment/candidates/${id}/restore`),
  deleteCandidate: (id: number) =>
    api.delete(`/recruitment/candidates/${id}`),
  updateStage: (id: number, stage: string, outcome?: string) =>
    api.put(`/recruitment/candidates/${id}/stage`, null, {
      params: { stage, outcome },
    }),
  bgv: () => api.get('/recruitment/bgv'),
  initiateBGV: (candidateId: number) =>
    api.post(`/recruitment/bgv/${candidateId}`),
  updateBGV: (candidateId: number, data: unknown) =>
    api.put(`/recruitment/bgv/${candidateId}`, data),
  candidateOnboarding: () => api.get('/recruitment/candidate-onboarding'),
  initiateOnboarding: (candidateId: number) =>
    api.post(`/recruitment/candidate-onboarding/${candidateId}`),
  updateOnboarding: (candidateId: number, data: unknown) =>
    api.put(`/recruitment/candidate-onboarding/${candidateId}`, data),
}

// ── Payroll / Salary Master ───────────────────────────────────────
export const payrollApi = {
  listSalaryMasters: () => api.get('/payroll/salary-master'),
  getSalaryMaster: (userId: number) => api.get(`/payroll/salary-master/${userId}`),
  saveSalaryMaster: (userId: number, data: unknown) => api.put(`/payroll/salary-master/${userId}`, data),
  mySlip: (month: number, year: number) => api.get('/payroll/my-slip', { params: { month, year } }),
  masterItems: () => api.get('/payroll/master-items'),
  createMasterItem: (data: unknown) => api.post('/payroll/master-items', data),
  updateMasterItem: (id: number, data: unknown) => api.put(`/payroll/master-items/${id}`, data),
  deleteMasterItem: (id: number) => api.delete(`/payroll/master-items/${id}`),
  runPayroll: (month: number, year: number, userId?: number) =>
    api.get('/payroll/run-payroll', { params: { month, year, user_id: userId } }),
}

// ── Reports ───────────────────────────────────────────────────────
export const reportsApi = {
  headcount: () => api.get('/reports/headcount'),
  attendanceSummary: (month: number, year: number) =>
    api.get('/reports/attendance-summary', { params: { month, year } }),
  leaveUtilisation: (year: number) =>
    api.get('/reports/leave-utilisation', { params: { year } }),
  overallPerformance: (year: number) =>
    api.get('/reports/overall-performance', { params: { year } }),
  categoryPerformance: (year: number, month: number) =>
    api.get('/reports/category-performance', { params: { year, month } }),
  revenueFromLeads: (params?: Record<string, unknown>) =>
    api.get('/reports/revenue-from-leads', { params }),
  salesComparison: (params: Record<string, string>) =>
    api.get('/reports/sales-comparison', { params }),
}

// ── eRoyal ───────────────────────────────────────────────────────
export const eroyalApi = {
  meetings: () => api.get('/eroyal/meetings'),
  createMeeting: (data: unknown) => api.post('/eroyal/meetings', data),
  updateMeeting: (id: number, data: unknown) => api.put(`/eroyal/meetings/${id}`, data),
  deleteMeeting: (id: number) => api.delete(`/eroyal/meetings/${id}`),
  entries: (meetingId: number) => api.get(`/eroyal/meetings/${meetingId}/entries`),
  addEntry: (meetingId: number, data: unknown) => api.post(`/eroyal/meetings/${meetingId}/entries`, data),
  updateEntry: (meetingId: number, entryId: number, data: unknown) => api.put(`/eroyal/meetings/${meetingId}/entries/${entryId}`, data),
  deleteEntry: (meetingId: number, entryId: number) => api.delete(`/eroyal/meetings/${meetingId}/entries/${entryId}`),
}

// ── Tasks ─────────────────────────────────────────────────────────
export const tasksApi = {
  list: () => api.get('/tasks/'),
  listAll: () => api.get('/tasks/admin/all'),
  assignedCount: () => api.get('/tasks/assigned-count'),
  assignableUsers: () => api.get('/tasks/assignable-users'),
  create: (data: unknown) => api.post('/tasks/', data),
  update: (id: number, data: unknown) => api.put(`/tasks/${id}`, data),
  archive: (id: number) => api.post(`/tasks/${id}/archive`),
  restore: (id: number) => api.post(`/tasks/${id}/restore`),
  deleteTask: (id: number) => api.delete(`/tasks/${id}`),
  push: (id: number, data: unknown) => api.post(`/tasks/${id}/push`, data),
  complete: (id: number, data: unknown) => api.post(`/tasks/${id}/complete`, data),
}

// ── Workflow Tasks (Process Tasks) ────────────────────────────────
export const workflowTasksApi = {
  list: () => api.get('/workflow-tasks/'),
  listAll: () => api.get('/workflow-tasks/admin/all'),
  get: (id: number) => api.get(`/workflow-tasks/${id}`),
  create: (data: unknown) => api.post('/workflow-tasks/', data),
  assignStage: (id: number, data: unknown) => api.post(`/workflow-tasks/${id}/stages/assign`, data),
  timerStart: (id: number) => api.post(`/workflow-tasks/${id}/timer/start`),
  timerPause: (id: number) => api.post(`/workflow-tasks/${id}/timer/pause`),
  timerEnd: (id: number) => api.post(`/workflow-tasks/${id}/timer/end`),
  close: (id: number) => api.post(`/workflow-tasks/${id}/close`),
}

// ── New Requirements ─────────────────────────────────────────────
export const requirementsApi = {
  list: (includeArchived = false) =>
    api.get('/requirements/', { params: { include_archived: includeArchived } }),
  create: (data: unknown) => api.post('/requirements/', data),
  update: (id: number, data: unknown) => api.put(`/requirements/${id}`, data),
  archive: (id: number) => api.post(`/requirements/${id}/archive`),
  restore: (id: number) => api.post(`/requirements/${id}/restore`),
  delete: (id: number) => api.delete(`/requirements/${id}`),
}

// ── Outsource ─────────────────────────────────────────────────────
export const outsourceApi = {
  companies: () => api.get('/outsource/companies'),
  addCompany: (data: unknown) => api.post('/outsource/companies', data),
  updateCompany: (id: number, data: unknown) => api.put(`/outsource/companies/${id}`, data),
  staff: (companyId?: number) => api.get('/outsource/staff', { params: companyId ? { company_id: companyId } : {} }),
  addStaff: (data: unknown) => api.post('/outsource/staff', data),
  updateStaff: (id: number, data: unknown) => api.put(`/outsource/staff/${id}`, data),
  removeStaff: (id: number) => api.delete(`/outsource/staff/${id}`),
  importAttendance: (formData: FormData) =>
    api.post('/outsource/attendance/import', formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
  attendance: (params?: Record<string, unknown>) => api.get('/outsource/attendance', { params }),
  clearAttendance: (params: Record<string, unknown>) => api.delete('/outsource/attendance', { params }),
  processPayroll: (data: unknown) => api.post('/outsource/payroll/process', data),
  payroll: (params?: Record<string, unknown>) => api.get('/outsource/payroll', { params }),
  invoiceStaffSummary: (params: Record<string, unknown>) => api.get('/outsource/invoice/staff-summary', { params }),
  runInvoice: (data: unknown) => api.post('/outsource/invoice/run', data),
  invoices: (params?: Record<string, unknown>) => api.get('/outsource/invoice', { params }),
  invoice: (id: number) => api.get(`/outsource/invoice/${id}`),
  sendInvoiceEmail: (id: number, email?: string) => api.post(`/outsource/invoice/${id}/send-email`, { email: email || null }),
  invoiceEmailLog: (id: number) => api.get(`/outsource/invoice/${id}/email-log`),
  invoiceEmailLogDetail: (logId: number) => api.get(`/outsource/invoice/email-log/${logId}`),
}

// ── Top-Man ───────────────────────────────────────────────────────
export const topmanApi = {
  myMeetings: () => api.get('/topman/my-meetings'),
  projects: (params?: Record<string, unknown>) => api.get('/topman/projects', { params }),
  createProject: (data: unknown) => api.post('/topman/projects', data),
  updateProject: (id: number, data: unknown) => api.put(`/topman/projects/${id}`, data),
  archiveProject: (id: number) => api.post(`/topman/projects/${id}/archive`),
  restoreProject: (id: number) => api.post(`/topman/projects/${id}/restore`),
  deleteProject: (id: number) => api.delete(`/topman/projects/${id}`),
  meetings: (params?: Record<string, unknown>) => api.get('/topman/meetings', { params }),
  createMeeting: (data: unknown) => api.post('/topman/meetings', data),
  updateMeeting: (id: number, data: unknown) => api.put(`/topman/meetings/${id}`, data),
  archiveMeeting: (id: number) => api.post(`/topman/meetings/${id}/archive`),
  restoreMeeting: (id: number) => api.post(`/topman/meetings/${id}/restore`),
  deleteMeeting: (id: number) => api.delete(`/topman/meetings/${id}`),
  meetingLogs: (id: number) => api.get(`/topman/meetings/${id}/logs`),
  addMeetingLog: (id: number, data: unknown) => api.post(`/topman/meetings/${id}/logs`, data),
  updateMeetingLog: (meetingId: number, logId: number, data: unknown) => api.put(`/topman/meetings/${meetingId}/logs/${logId}`, data),
  deleteMeetingLog: (meetingId: number, logId: number) => api.delete(`/topman/meetings/${meetingId}/logs/${logId}`),
  uploadMeetingLogPpt: (meetingId: number, logId: number, file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post(`/topman/meetings/${meetingId}/logs/${logId}/ppt`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  deleteMeetingLogPpt: (meetingId: number, logId: number) => api.delete(`/topman/meetings/${meetingId}/logs/${logId}/ppt`),
  meetingParticipants: (meetingId: number) => api.get(`/topman/meetings/${meetingId}/participants`),
  addParticipant: (meetingId: number, data: unknown) => api.post(`/topman/meetings/${meetingId}/participants`, data),
  updateParticipant: (meetingId: number, participantId: number, data: unknown) => api.put(`/topman/meetings/${meetingId}/participants/${participantId}`, data),
  deleteParticipant: (meetingId: number, participantId: number) => api.delete(`/topman/meetings/${meetingId}/participants/${participantId}`),
  boardMeetings: (params?: Record<string, unknown>) => api.get('/topman/board-meetings', { params }),
  createBoardMeeting: (data: unknown) => api.post('/topman/board-meetings', data),
  getBoardMeeting: (id: number) => api.get(`/topman/board-meetings/${id}`),
  updateBoardMeeting: (id: number, data: unknown) => api.put(`/topman/board-meetings/${id}`, data),
  archiveBoardMeeting: (id: number) => api.post(`/topman/board-meetings/${id}/archive`),
  restoreBoardMeeting: (id: number) => api.post(`/topman/board-meetings/${id}/restore`),
  deleteBoardMeeting: (id: number) => api.delete(`/topman/board-meetings/${id}`),
  uploadBoardMeetingPpt: (id: number, file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post(`/topman/board-meetings/${id}/ppt`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  deleteBoardMeetingPpt: (id: number) => api.delete(`/topman/board-meetings/${id}/ppt`),
  addBoardMeetingParticipant: (boardMeetingId: number, data: unknown) => api.post(`/topman/board-meetings/${boardMeetingId}/participants`, data),
  deleteBoardMeetingParticipant: (boardMeetingId: number, participantId: number) => api.delete(`/topman/board-meetings/${boardMeetingId}/participants/${participantId}`),
  mous: (params?: Record<string, unknown>) => api.get('/topman/mous', { params }),
  createMou: (data: unknown) => api.post('/topman/mous', data),
  updateMou: (id: number, data: unknown) => api.put(`/topman/mous/${id}`, data),
  archiveMou: (id: number) => api.post(`/topman/mous/${id}/archive`),
  restoreMou: (id: number) => api.post(`/topman/mous/${id}/restore`),
  deleteMou: (id: number) => api.delete(`/topman/mous/${id}`),
  mgmtEvents: (params?: Record<string, unknown>) => api.get('/topman/mgmt-events', { params }),
  createMgmtEvent: (data: unknown) => api.post('/topman/mgmt-events', data),
  updateMgmtEvent: (id: number, data: unknown) => api.put(`/topman/mgmt-events/${id}`, data),
  uploadMgmtEventPicture: (id: number, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return api.post(`/topman/mgmt-events/${id}/picture`, form)
  },
  archiveMgmtEvent: (id: number) => api.post(`/topman/mgmt-events/${id}/archive`),
  restoreMgmtEvent: (id: number) => api.post(`/topman/mgmt-events/${id}/restore`),
  deleteMgmtEvent: (id: number) => api.delete(`/topman/mgmt-events/${id}`),
  renewals: (params?: Record<string, unknown>) => api.get('/topman/renewals', { params }),
  createRenewal: (data: unknown) => api.post('/topman/renewals', data),
  updateRenewal: (id: number, data: unknown) => api.put(`/topman/renewals/${id}`, data),
  archiveRenewal: (id: number) => api.post(`/topman/renewals/${id}/archive`),
  restoreRenewal: (id: number) => api.post(`/topman/renewals/${id}/restore`),
  deleteRenewal: (id: number) => api.delete(`/topman/renewals/${id}`),
}

// ── Top Management Contacts (Admin-only tab inside Top-Man) ───────
export const topmanContactsApi = {
  categories: () => api.get('/topman/contacts/categories'),
  addCategory: (name: string) => api.post('/topman/contacts/categories', { name }),
  deleteCategory: (id: number) => api.delete(`/topman/contacts/categories/${id}`),
  list: (params?: { category_id?: number; archived?: boolean; q?: string }) =>
    api.get('/topman/contacts', { params }),
  create: (data: Record<string, unknown>) => api.post('/topman/contacts', data),
  update: (id: number, data: Record<string, unknown>) => api.put(`/topman/contacts/${id}`, data),
  archive: (id: number, archived: boolean) => api.patch(`/topman/contacts/${id}/archive`, { archived }),
  remove: (id: number) => api.delete(`/topman/contacts/${id}`),
  importExcel: (file: File) => {
    const fd = new FormData(); fd.append('file', file)
    return api.post('/topman/contacts/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
  },
}

// ── Top Management "My Tasks" (private per-admin calendar/task list) ──
export const topmanMyTasksApi = {
  list: (params?: { date_from?: string; date_to?: string }) => api.get('/topman/my-tasks', { params }),
  create: (data: Record<string, unknown>) => api.post('/topman/my-tasks', data),
  update: (id: number, data: Record<string, unknown>) => api.put(`/topman/my-tasks/${id}`, data),
  remove: (id: number, applyToSeries?: 'this' | 'following' | 'all') =>
    api.delete(`/topman/my-tasks/${id}`, { params: applyToSeries ? { apply_to_series: applyToSeries } : {} }),
}

// ── Projections (TopMan) ──────────────────────────────────────────
export const projectionApi = {
  list: () => api.get('/topman/projections'),
  create: (data: unknown) => api.post('/topman/projections', data),
  get: (id: number) => api.get(`/topman/projections/${id}`),
  update: (id: number, data: unknown) => api.put(`/topman/projections/${id}`, data),
  delete: (id: number) => api.delete(`/topman/projections/${id}`),
  uploadPpt: (id: number, file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post(`/topman/projections/${id}/ppt`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  deletePpt: (id: number) => api.delete(`/topman/projections/${id}/ppt`),
}

// ── ISO 9001 ──────────────────────────────────────────────────────
export const iso9001Api = {
  summary: () => api.get('/iso9001/summary'),

  // Internal Audits
  listAudits: () => api.get('/iso9001/audits'),
  createAudit: (data: unknown) => api.post('/iso9001/audits', data),
  updateAudit: (id: number, data: unknown) => api.put(`/iso9001/audits/${id}`, data),
  deleteAudit: (id: number) => api.delete(`/iso9001/audits/${id}`),
  addFinding: (auditId: number, data: unknown) => api.post(`/iso9001/audits/${auditId}/findings`, data),
  updateFinding: (auditId: number, findingId: number, data: unknown) =>
    api.put(`/iso9001/audits/${auditId}/findings/${findingId}`, data),
  deleteFinding: (auditId: number, findingId: number) =>
    api.delete(`/iso9001/audits/${auditId}/findings/${findingId}`),

  // Quality Objectives
  listObjectives: (year?: number) => api.get('/iso9001/objectives', { params: year ? { year } : {} }),
  createObjective: (data: unknown) => api.post('/iso9001/objectives', data),
  updateObjective: (id: number, data: unknown) => api.put(`/iso9001/objectives/${id}`, data),
  deleteObjective: (id: number) => api.delete(`/iso9001/objectives/${id}`),
  addMeasurement: (objId: number, data: unknown) => api.post(`/iso9001/objectives/${objId}/measurements`, data),

  // Risk & Opportunity Register
  listRisks: (entryType?: string) => api.get('/iso9001/risks', { params: entryType ? { entry_type: entryType } : {} }),
  createRisk: (data: unknown) => api.post('/iso9001/risks', data),
  updateRisk: (id: number, data: unknown) => api.put(`/iso9001/risks/${id}`, data),
  deleteRisk: (id: number) => api.delete(`/iso9001/risks/${id}`),

  // §4.1 Context Issues
  listContextIssues: () => api.get('/iso9001/context-issues'),
  createContextIssue: (data: unknown) => api.post('/iso9001/context-issues', data),
  updateContextIssue: (id: number, data: unknown) => api.put(`/iso9001/context-issues/${id}`, data),
  deleteContextIssue: (id: number) => api.delete(`/iso9001/context-issues/${id}`),

  // §4.2 Interested Parties
  listInterestedParties: () => api.get('/iso9001/interested-parties'),
  createInterestedParty: (data: unknown) => api.post('/iso9001/interested-parties', data),
  updateInterestedParty: (id: number, data: unknown) => api.put(`/iso9001/interested-parties/${id}`, data),
  deleteInterestedParty: (id: number) => api.delete(`/iso9001/interested-parties/${id}`),

  // §4.3 QMS Scope
  listScopes: () => api.get('/iso9001/scope'),
  createScope: (data: unknown) => api.post('/iso9001/scope', data),
  approveScope: (id: number) => api.put(`/iso9001/scope/${id}/approve`, {}),

  // §4.4 Process Register
  listProcesses: () => api.get('/iso9001/processes'),
  createProcess: (data: unknown) => api.post('/iso9001/processes', data),
  updateProcess: (id: number, data: unknown) => api.put(`/iso9001/processes/${id}`, data),
  deleteProcess: (id: number) => api.delete(`/iso9001/processes/${id}`),

  // §5.2 Quality Policy
  listQualityPolicies: () => api.get('/iso9001/quality-policy'),
  createQualityPolicy: (data: unknown) => api.post('/iso9001/quality-policy', data),
  approveQualityPolicy: (id: number) => api.put(`/iso9001/quality-policy/${id}/approve`, {}),

  // §5.3 Roles & Responsibilities
  listRoles: () => api.get('/iso9001/roles'),
  createRole: (data: unknown) => api.post('/iso9001/roles', data),
  updateRole: (id: number, data: unknown) => api.put(`/iso9001/roles/${id}`, data),
  deleteRole: (id: number) => api.delete(`/iso9001/roles/${id}`),

  // §6.3 Change Log
  listChanges: () => api.get('/iso9001/changes'),
  createChange: (data: unknown) => api.post('/iso9001/changes', data),
  updateChange: (id: number, data: unknown) => api.put(`/iso9001/changes/${id}`, data),
  deleteChange: (id: number) => api.delete(`/iso9001/changes/${id}`),

  // §7.2 Competence
  listCompetence: (userId?: number) => api.get('/iso9001/competence', { params: userId ? { user_id: userId } : {} }),
  createCompetence: (data: unknown) => api.post('/iso9001/competence', data),
  updateCompetence: (id: number, data: unknown) => api.put(`/iso9001/competence/${id}`, data),
  deleteCompetence: (id: number) => api.delete(`/iso9001/competence/${id}`),

  // §7.5 Document Control
  listDocuments: () => api.get('/iso9001/documents'),
  createDocument: (data: unknown) => api.post('/iso9001/documents', data),
  updateDocument: (id: number, data: unknown) => api.put(`/iso9001/documents/${id}`, data),
  deleteDocument: (id: number) => api.delete(`/iso9001/documents/${id}`),

  // §8.2 Customer Reviews
  listCustomerReviews: () => api.get('/iso9001/customer-reviews'),
  createCustomerReview: (data: unknown) => api.post('/iso9001/customer-reviews', data),
  updateCustomerReview: (id: number, data: unknown) => api.put(`/iso9001/customer-reviews/${id}`, data),
  deleteCustomerReview: (id: number) => api.delete(`/iso9001/customer-reviews/${id}`),

  // §8.4 Suppliers
  listSuppliers: () => api.get('/iso9001/suppliers'),
  createSupplier: (data: unknown) => api.post('/iso9001/suppliers', data),
  updateSupplier: (id: number, data: unknown) => api.put(`/iso9001/suppliers/${id}`, data),
  deleteSupplier: (id: number) => api.delete(`/iso9001/suppliers/${id}`),

  // §8.7 NCO Register
  listNCO: () => api.get('/iso9001/nco'),
  createNCO: (data: unknown) => api.post('/iso9001/nco', data),
  updateNCO: (id: number, data: unknown) => api.put(`/iso9001/nco/${id}`, data),
  deleteNCO: (id: number) => api.delete(`/iso9001/nco/${id}`),

  // §9.1.2 Customer Satisfaction
  listCSAT: () => api.get('/iso9001/csat'),
  createCSAT: (data: unknown) => api.post('/iso9001/csat', data),
  updateCSAT: (id: number, data: unknown) => api.put(`/iso9001/csat/${id}`, data),
  deleteCSAT: (id: number) => api.delete(`/iso9001/csat/${id}`),

  // §9.3 Management Review
  listMgmtReviews: () => api.get('/iso9001/mgmt-reviews'),
  createMgmtReview: (data: unknown) => api.post('/iso9001/mgmt-reviews', data),
  updateMgmtReview: (id: number, data: unknown) => api.put(`/iso9001/mgmt-reviews/${id}`, data),
  deleteMgmtReview: (id: number) => api.delete(`/iso9001/mgmt-reviews/${id}`),
  addReviewAction: (reviewId: number, data: unknown) => api.post(`/iso9001/mgmt-reviews/${reviewId}/actions`, data),
  updateReviewAction: (reviewId: number, actionId: number, data: unknown) => api.put(`/iso9001/mgmt-reviews/${reviewId}/actions/${actionId}`, data),

  // §10.3 Continual Improvement
  listImprovements: () => api.get('/iso9001/improvements'),
  createImprovement: (data: unknown) => api.post('/iso9001/improvements', data),
  updateImprovement: (id: number, data: unknown) => api.put(`/iso9001/improvements/${id}`, data),
  deleteImprovement: (id: number) => api.delete(`/iso9001/improvements/${id}`),
}

// ── Contacts ──────────────────────────────────────────────────────
export const contactsApi = {
  categories: () => api.get('/contacts/categories'),
  addCategory: (name: string) => api.post('/contacts/categories', { name }),
  deleteCategory: (id: number) => api.delete(`/contacts/categories/${id}`),
  list: (params?: { category_id?: number; archived?: boolean; q?: string }) =>
    api.get('/contacts', { params }),
  create: (data: Record<string, unknown>) => api.post('/contacts', data),
  update: (id: number, data: Record<string, unknown>) => api.put(`/contacts/${id}`, data),
  archive: (id: number, archived: boolean) => api.patch(`/contacts/${id}/archive`, { archived }),
  remove: (id: number) => api.delete(`/contacts/${id}`),
  importExcel: (file: File) => {
    const fd = new FormData(); fd.append('file', file)
    return api.post('/contacts/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
  },
}

// ── Messenger ─────────────────────────────────────────────────────
export const messengerApi = {
  listConversations: () => api.get('/messenger/conversations'),
  getMessages: (convId: number, beforeId?: number) =>
    api.get(`/messenger/conversations/${convId}/messages`, { params: beforeId ? { before_id: beforeId } : {} }),
  openDM: (otherUserId: number) =>
    api.post('/messenger/conversations/dm', { other_user_id: otherUserId }),
  createGroup: (name: string, memberIds: number[]) =>
    api.post('/messenger/conversations/group', { name, member_ids: memberIds }),
  sendMessage: (convId: number, content: string) =>
    api.post(`/messenger/conversations/${convId}/send`, { content }),
  editMessage: (convId: number, msgId: number, content: string) =>
    api.patch(`/messenger/conversations/${convId}/messages/${msgId}`, { content }),
  reactToMessage: (msgId: number, emoji: string) =>
    api.post(`/messenger/messages/${msgId}/react`, { emoji }),
  onlineUsers: () => api.get('/messenger/online-users'),
  addMember: (convId: number, userId: number) =>
    api.post(`/messenger/conversations/${convId}/members`, { user_id: userId }),
  unreadCount: () => api.get('/messenger/unread-count'),
  markRead: (convId: number) => api.post(`/messenger/conversations/${convId}/read`),
  staff: () => api.get('/users/staff-list'),
}
