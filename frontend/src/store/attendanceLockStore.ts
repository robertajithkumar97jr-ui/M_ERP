import { create } from 'zustand'

// Whether the current user is Checked-Out (mid-break) right now — the
// single fact that locks the whole app. Set from api/index.ts's response
// interceptor on a 403 { checked_out: true } from any endpoint, and from
// PortalLayout's own /attendance/today poll on mount/refresh.
interface AttendanceLockState {
  checkedOut: boolean
  setCheckedOut: (v: boolean) => void
  reset: () => void
}

export const useAttendanceLockStore = create<AttendanceLockState>((set) => ({
  checkedOut: false,
  setCheckedOut: (v) => set({ checkedOut: v }),
  reset: () => set({ checkedOut: false }),
}))
