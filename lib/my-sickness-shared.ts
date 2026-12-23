// Pure rules for the personal "My sickness" area (/my-sickness). No DB access,
// so the route, label and own-record filtering can be unit tested.

export const MY_SICKNESS_HREF = "/my-sickness"
export const MY_SICKNESS_LABEL = "My sickness"

export type MySicknessRow = {
  id: number
  startDate: string
  endDate: string
  days: number
  status: string
  reason: string | null
}

/** Own sickness records, newest first, cancelled ones dropped. */
export function sortMySickness<T extends MySicknessRow>(rows: T[]): T[] {
  return rows
    .filter((r) => r.status.trim().toLowerCase() !== "cancelled")
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || b.id - a.id)
}

/** Sick days in one calendar year (the same year basis as holidays). */
export function sickDaysInYear(rows: MySicknessRow[], year: number): number {
  return sortMySickness(rows)
    .filter((r) => r.startDate.slice(0, 4) === String(year))
    .reduce((n, r) => n + r.days, 0)
}
