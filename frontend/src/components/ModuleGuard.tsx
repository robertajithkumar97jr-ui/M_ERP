import { ShieldAlert } from 'lucide-react'
import { useRightsStore } from '../store/rightsStore'

export default function ModuleGuard({
  moduleKey,
  children,
}: {
  moduleKey: string
  children: React.ReactNode
}) {
  const loaded = useRightsStore(s => s.loaded)
  // Subscribing to `permissions` (not just `hasAccess`, a stable function
  // reference) ensures this re-evaluates if permissions change again later
  // (e.g. an admin edits Rights while a user is already on a guarded page).
  useRightsStore(s => s.permissions)
  const hasAccess = useRightsStore(s => s.hasAccess)

  if (!loaded) return null

  if (!hasAccess(moduleKey)) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-gray-500 gap-2 py-20">
        <ShieldAlert size={40} className="text-gray-300" />
        <p className="text-sm font-medium">Access Denied</p>
        <p className="text-xs text-gray-400">You don't have permission to view this section.</p>
      </div>
    )
  }

  return <>{children}</>
}
