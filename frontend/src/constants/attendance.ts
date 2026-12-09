// Standard 2 — every department except Sales: staff pick one of these fixed
// 9-hour shifts themselves at sign-in.
export const SHIFT_TIMES = ['09:30', '10:00', '10:30']

// Shifts are a fixed 9-hour span from the selected start time.
export const shiftEnd = (start: string): string => {
  const [h, m] = start.split(':').map(Number)
  const end = new Date(0, 0, 0, h + 9, m)
  return `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`
}

// Standard 1 — Sales department only: HR assigns each staff member one of
// these fixed shifts in Manage Staff. Option 3 is an 8.5-hour exception
// meant for the GM Sales & Marketing role.
export interface SalesShiftOption {
  no: number
  start: string
  end: string
  hours: number
  label: string
}

export const SALES_SHIFTS: SalesShiftOption[] = [
  { no: 1, start: '09:30', end: '18:30', hours: 9,   label: '9:30 AM – 6:30 PM (9 hrs)' },
  { no: 2, start: '10:00', end: '19:00', hours: 9,   label: '10:00 AM – 7:00 PM (9 hrs)' },
  { no: 3, start: '10:00', end: '18:30', hours: 8.5, label: '10:00 AM – 6:30 PM (8.5 hrs) — GM Sales & Marketing exception' },
]

export const salesShiftByNo = (no?: number | null): SalesShiftOption | undefined =>
  SALES_SHIFTS.find(s => s.no === no)

export const isSalesDepartment = (department?: string): boolean =>
  (department || '').trim().toLowerCase() === 'sales'
