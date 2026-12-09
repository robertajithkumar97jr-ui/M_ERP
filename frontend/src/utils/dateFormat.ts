// App-wide date display formatting — all read-only dates render as dd-mm-yyyy.
// Native <input type="date"/datetime-local"> elements are exempt: their on-screen
// format is controlled by the browser/OS locale, not by us, and their underlying
// value must stay yyyy-mm-dd (or ISO datetime) for the API/HTML spec.

function toDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value
  // Bare 'yyyy-mm-dd' parses as UTC midnight in JS — append a time so it's
  // interpreted in the local timezone and doesn't shift a day back.
  const raw = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value
  const d = new Date(raw)
  return isNaN(d.getTime()) ? null : d
}

const pad = (n: number) => String(n).padStart(2, '0')

// '2026-08-16' / '2026-08-16T09:00:00Z' / Date → '16-08-2026'
export function formatDate(value: string | Date | null | undefined): string {
  const d = toDate(value)
  if (!d) return ''
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`
}

// → '16-08-2026, 14:30'
export function formatDateTime(value: string | Date | null | undefined): string {
  const d = toDate(value)
  if (!d) return ''
  return `${formatDate(d)}, ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
