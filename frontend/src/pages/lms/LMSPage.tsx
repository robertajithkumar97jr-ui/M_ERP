import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { authApi } from '../../api/index'
import ModuleGuard from '../../components/ModuleGuard'
import { useSkillmapModulesStore } from '../../store/skillmapModulesStore'

// SkillMaP is kept IAT-Technologies-only for this MVP (a separate external
// product, not a core ERP module) — see the architecture plan's decision on
// batch 12. This URL intentionally stays IAT's own instance rather than
// becoming tenant-configurable.
const SKILLMAP_BASE = 'https://skillmap.iattechnologies.com'

const SKILLMAP_ROUTES: Record<string, string> = {
  dashboard: '/dashboard',
  courses: '/courses',
  'course-master': '/course-master',
  lms: '/lms',
  students: '/students',
  fees: '/fees',
  attendance: '/attendance',
  assessments: '/assessments',
  certificates: '/certificates',
  'job-openings': '/job-openings',
  placement: '/placement',
  settings: '/settings',
  'manage-resource': '/manage-resource',
  tasks: '/tasks',
  messenger: '/messenger',
}

// Collapses the 12 Rights-page "SM ..." rows onto SkillMaP's section query
// params. `tasks`/`messenger` have no dedicated Rights row (SkillMaP embeds
// them as extra sub-tools), so they piggyback on SM Dashboard's permission.
const SECTION_MODULE_MAP: Record<string, string> = {
  dashboard: 'sm_dashboard',
  courses: 'sm_courses',
  'course-master': 'sm_course_master',
  lms: 'sm_lms',
  students: 'sm_students',
  fees: 'sm_fees',
  attendance: 'sm_attendance',
  assessments: 'sm_assessments',
  certificates: 'sm_certificates',
  'job-openings': 'sm_job_openings',
  placement: 'sm_placement',
  settings: 'sm_settings',
  'manage-resource': 'sm_manage_resource',
  tasks: 'sm_dashboard',
  messenger: 'sm_dashboard',
}

// Merges in any SkillMaP page not yet in the static maps above (added to
// SkillMaP after this deploy), so it's reachable without an intranet code
// change — see skillmapModulesStore.ts.
function useSkillmapMaps() {
  const modules = useSkillmapModulesStore(s => s.modules)
  const routes = { ...SKILLMAP_ROUTES }
  const moduleMap = { ...SECTION_MODULE_MAP }
  for (const m of modules) {
    const section = m.route.replace(/^\//, '')
    if (!(section in routes)) routes[section] = m.route
    if (!(section in moduleMap)) moduleMap[section] = `sm_${m.key}`
  }
  return { routes, moduleMap }
}

export default function LMSPage() {
  const [searchParams] = useSearchParams()
  const { moduleMap } = useSkillmapMaps()
  const section = searchParams.get('section') || 'dashboard'
  return (
    <ModuleGuard moduleKey={moduleMap[section] || 'sm_dashboard'}>
      <LMSPageContent />
    </ModuleGuard>
  )
}

function LMSPageContent() {
  const [searchParams] = useSearchParams()
  const [iframeSrc, setIframeSrc] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { routes } = useSkillmapMaps()

  const section = searchParams.get('section') || 'dashboard'
  const skillmapPath = routes[section] || '/dashboard'

  useEffect(() => {
    setIframeSrc(null)
    setError(null)
    authApi.ssoToken()
      .then((res) => {
        const token = res.data.token
        setIframeSrc(`${SKILLMAP_BASE}${skillmapPath}?embed=1&sso_token=${token}`)
      })
      .catch(() => {
        setError('Could not connect to Learning portal. Please try again.')
      })
  }, [skillmapPath])

  if (error) {
    return (
      <div className="flex items-center justify-center h-full text-gray-500 text-sm">
        {error}
      </div>
    )
  }

  if (!iframeSrc) {
    return (
      <div className="flex items-center justify-center h-full text-gray-400 text-sm">
        Loading…
      </div>
    )
  }

  return (
    <iframe
      src={iframeSrc}
      className="w-full border-0"
      style={{ height: 'calc(100vh - 120px)' }}
      title="SkillMap Learning Portal"
      allow="fullscreen"
    />
  )
}
