// Second Saturdays declared as working days instead of holidays, because the
// corresponding day off was already taken earlier in the same month. Keep in
// sync with WORKING_SECOND_SATURDAYS in backend/app/core/holidays.py.
export const WORKING_SECOND_SATURDAYS = new Set(['2026-09-12'])

export function isSecondSaturdayOfMonth(year: number, month: number, day: number): boolean {
  if (new Date(year, month - 1, day).getDay() !== 6) return false
  let satCount = 0
  for (let i = 1; i <= day; i++) {
    if (new Date(year, month - 1, i).getDay() === 6) satCount++
  }
  return satCount === 2
}

export function isSecondSaturdayHoliday(year: number, month: number, day: number): boolean {
  if (!isSecondSaturdayOfMonth(year, month, day)) return false
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  return !WORKING_SECOND_SATURDAYS.has(dateStr)
}
