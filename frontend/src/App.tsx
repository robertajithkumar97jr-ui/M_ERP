import React from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import { useAuthStore } from './store/authStore'
import { useSuperAdminAuthStore } from './store/superAdminAuthStore'

import HomePage from './pages/public/HomePage'
import SignUpPage from './pages/public/SignUpPage'
import LoginPage from './pages/LoginPage'
import SuperAdminLoginPage from './pages/SuperAdminLoginPage'
import SuperAdminGuard from './components/SuperAdminGuard'
import SuperAdminLayout from './components/layout/SuperAdminLayout'
import RegistrationsLogPage from './pages/superadmin/RegistrationsLogPage'

import PortalLayout from './components/layout/PortalLayout'
import ModuleGuard from './components/ModuleGuard'
import UsersPage from './pages/admin/UsersPage'
import RightsPage from './pages/admin/RightsPage'
import AttendancePage from './pages/hrms/AttendancePage'
import LeavePage from './pages/hrms/LeavePage'
import PermissionPage from './pages/hrms/PermissionPage'
import PayrollPage from './pages/hrms/PayrollPage'
import RecruitmentPage from './pages/hrms/RecruitmentPage'
import ReportsPage from './pages/hrms/ReportsPage'
import Dashboard from './pages/intranet/Dashboard'
import Policies from './pages/intranet/Policies'
import NewsEvents from './pages/intranet/NewsEvents'
import OrgChart from './pages/intranet/OrgChart'
import ISO9001Page from './pages/iso9001/ISO9001Page'
import AccountsPage from './pages/accounts/AccountsPage'
import TaskPage from './pages/tasks/TaskPage'
import MessengerPage from './pages/messenger/MessengerPage'
import ContactsPage from './pages/contacts/ContactsPage'
import TopManPage from './pages/admin/TopManPage'
import ERoyalPage from './pages/admin/ERoyalPage'
import NotesAndAppointmentsPage from './pages/admin/NewRequirementsPage'
import ProjectionPage from './pages/admin/ProjectionPage'
import AgentPage from './pages/agent/AgentPage'
import SkillMapIntegrationPage from './pages/admin/SkillMapIntegrationPage'
import LMSPage from './pages/lms/LMSPage'

// ─────────────────────────────────────────────────────────────────
// NOTE FOR WHOEVER PORTS THE NEXT MODULE BATCH:
// The authenticated tenant app lives under the "/app" prefix (not "/") —
// "/" is now the public marketing HomePage. Every PortalLayout sidebar nav
// item already points at "/app/<path>" (see components/layout/PortalLayout.tsx).
// As each batch's pages land, add one <Route path="..."> line inside the
// "/app" block below — do not change the "/app" prefix itself.
// ─────────────────────────────────────────────────────────────────

function PrivateRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  return isAuthenticated ? <>{children}</> : <Navigate to="/login" replace />
}

function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  // Keeps an already-signed-in user from landing back on marketing/auth
  // pages — sends them straight into their app instead.
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  return isAuthenticated ? <Navigate to="/app" replace /> : <>{children}</>
}

function SuperAdminPublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useSuperAdminAuthStore((s) => s.isAuthenticated)
  return isAuthenticated ? <Navigate to="/superadmin/registrations" replace /> : <>{children}</>
}

export default function App() {
  return (
    <BrowserRouter>
      <Toaster position="top-right" toastOptions={{ duration: 3500 }} />
      <Routes>
        {/* ── Public marketing site ────────────────────────────────── */}
        <Route path="/" element={<HomePage />} />
        <Route path="/signup" element={<SignUpPage />} />

        {/* ── Tenant auth ──────────────────────────────────────────── */}
        <Route path="/login" element={<PublicOnlyRoute><LoginPage /></PublicOnlyRoute>} />

        {/* ── Super Admin (fully separate identity, not linked from the
             public nav — reached only by direct URL) ─────────────────── */}
        <Route path="/superadmin/login" element={<SuperAdminPublicOnlyRoute><SuperAdminLoginPage /></SuperAdminPublicOnlyRoute>} />
        <Route
          path="/superadmin"
          element={
            <SuperAdminGuard>
              <SuperAdminLayout />
            </SuperAdminGuard>
          }
        >
          <Route index element={<Navigate to="registrations" replace />} />
          <Route path="registrations" element={<RegistrationsLogPage />} />
        </Route>

        {/* ── Authenticated tenant app (per-company, RBAC-gated) ──────── */}
        <Route
          path="/app"
          element={
            <PrivateRoute>
              <PortalLayout />
            </PrivateRoute>
          }
        >
          <Route index element={<Dashboard />} />
          <Route path="lms" element={<LMSPage />} />
          <Route path="policies" element={<ModuleGuard moduleKey="policies"><Policies /></ModuleGuard>} />
          <Route path="news" element={<ModuleGuard moduleKey="news_events"><NewsEvents /></ModuleGuard>} />
          <Route path="org-chart" element={<ModuleGuard moduleKey="org_chart"><OrgChart /></ModuleGuard>} />
          <Route path="ncr" element={<Navigate to="/app/iso9001?tab=ncr" replace />} />
          <Route path="iso9001" element={<ModuleGuard moduleKey="iso9001"><ISO9001Page /></ModuleGuard>} />
          <Route path="tasks" element={<ModuleGuard moduleKey="task_manager"><TaskPage /></ModuleGuard>} />
          <Route path="messenger" element={<ModuleGuard moduleKey="messenger"><MessengerPage /></ModuleGuard>} />
          <Route path="contacts" element={<ModuleGuard moduleKey="contacts"><ContactsPage /></ModuleGuard>} />
          <Route path="attendance" element={<ModuleGuard moduleKey="attendance"><AttendancePage /></ModuleGuard>} />
          <Route path="leave" element={<ModuleGuard moduleKey="leave"><LeavePage /></ModuleGuard>} />
          <Route path="permission" element={<ModuleGuard moduleKey="permission"><PermissionPage /></ModuleGuard>} />
          <Route path="recruitment" element={<ModuleGuard moduleKey="recruitment"><RecruitmentPage /></ModuleGuard>} />
          <Route path="users" element={<ModuleGuard moduleKey="manage_staff"><UsersPage /></ModuleGuard>} />
          <Route path="payroll" element={<ModuleGuard moduleKey="payroll"><PayrollPage /></ModuleGuard>} />
          <Route path="accounts" element={<ModuleGuard moduleKey="accounts"><AccountsPage /></ModuleGuard>} />
          <Route path="reports" element={<ModuleGuard moduleKey="reports"><ReportsPage /></ModuleGuard>} />
          <Route path="top-man" element={<ModuleGuard moduleKey="topman"><TopManPage /></ModuleGuard>} />
          <Route path="eroyal" element={<ModuleGuard moduleKey="eroyal"><ERoyalPage /></ModuleGuard>} />
          <Route path="new-requirements" element={<ModuleGuard moduleKey="notes_appointments"><NotesAndAppointmentsPage /></ModuleGuard>} />
          <Route path="projection" element={<ModuleGuard moduleKey="projection"><ProjectionPage /></ModuleGuard>} />
          <Route path="agent" element={<ModuleGuard moduleKey="agent"><AgentPage /></ModuleGuard>} />
          <Route path="settings/rights" element={<ModuleGuard moduleKey="rights"><RightsPage /></ModuleGuard>} />
          <Route path="settings/skillmap-integration" element={<SkillMapIntegrationPage />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
