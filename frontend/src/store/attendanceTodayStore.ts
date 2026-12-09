import { create } from 'zustand'
import { attendanceApi } from '../api'
import { useAttendanceLockStore } from './attendanceLockStore'

export interface BreakRecord {
  id: number
  checkout_time: string
  checkin_time?: string
}

export interface ShiftPolicy {
  type: 'fixed' | 'choice'
  // type === 'fixed' (Sales dept — Standard 1)
  assigned?: boolean
  start?: string | null
  end?: string | null
  hours?: number | null
  // type === 'choice' (every other dept — Standard 2)
  options?: { start: string; end: string }[]
}

export interface TodayAttendance {
  sign_in?: string
  sign_out?: string
  hours_worked?: number
  status: string
  custom_shift_start?: string
  custom_shift_end?: string
  breaks?: BreakRecord[]
  locked?: boolean
  locked_date?: string
  work_mode?: string
  shift_policy?: ShiftPolicy
}

interface AttendanceTodayState {
  today: TodayAttendance | null
  refresh: () => Promise<void>
  signIn: (shiftStart: string, workMode: string) => Promise<{ message: string }>
  signOut: () => Promise<{ message: string }>
  closeOpenBreakIfAny: () => Promise<void>
}

// Single shared source of truth for "today's attendance", read by both
// AttendancePage and the header's attendance strip (PortalLayout) so
// sign-in/out from either place is reflected in both immediately.
export const useAttendanceTodayStore = create<AttendanceTodayState>((set, get) => ({
  today: null,
  refresh: async () => {
    try {
      const res = await attendanceApi.today()
      set({ today: res.data })
      useAttendanceLockStore.getState().setCheckedOut(
        !!res.data?.breaks?.some((b: BreakRecord) => !b.checkin_time)
      )
    } catch {}
  },
  signIn: async (shiftStart, workMode) => {
    const res = await attendanceApi.signIn(shiftStart, workMode)
    await get().refresh()
    return res.data
  },
  signOut: async () => {
    const res = await attendanceApi.signOut()
    await get().refresh()
    return res.data
  },
  // Only one sign-in/sign-out is allowed per day, but the portal itself can
  // be logged out and back into several times a day — each such cycle is
  // recorded as a break (break-out on Log Out, break-in on the next Log In).
  // Called right after login to close whatever break the last Log Out opened.
  closeOpenBreakIfAny: async () => {
    await get().refresh()
    const onBreak = !!get().today?.breaks?.some((b) => !b.checkin_time)
    if (!onBreak) return
    try {
      await attendanceApi.breakIn()
    } catch {
    } finally {
      await get().refresh()
    }
  },
}))
