// Pure rules for the personal "My holidays" area (/my-holidays). No DB access,
// so the route, label, status grouping and approval-queue separation can be
// unit tested.

export const MY_HOLIDAYS_HREF = "/my-holidays"
export const MY_HOLIDAYS_LABEL = "My holidays"

/** Everyone with a personal record (barbers and leaders who hold one to book
 *  holiday) gets the personal area — role and permission flags never hide it. */
export function hasMyHolidays(u: { isBarber?: boolean; hasBarberRecord?: boolean }): boolean {
  return Boolean(u.isBarber || u.hasBarberRecord)
}

export type MyRequestStatus = "pending" | "approved" | "declined" | "cancelled"

export function requestStatus(stored: string): MyRequestStatus {
  const s = stored.trim().toLowerCase()
  if (s === "approved") return "approved"
  if (s === "declined") return "declined"
  if (s === "cancelled") return "cancelled"
  return "pending"
}

export type MyRequestRow = {
  id: number
  startDate: string
  endDate: string
  days: number
  status: string
  reason: string | null
}

export type MyRequestGroups<T> = Record<"pending" | "approved" | "declined", T[]>

/** Own requests by status. Pending/approved soonest-first; declined newest-first.
 *  Cancelled requests were withdrawn by the person, so they are not listed. */
export function groupMyRequests<T extends MyRequestRow>(rows: T[]): MyRequestGroups<T> {
  const g: MyRequestGroups<T> = { pending: [], approved: [], declined: [] }
  for (const r of rows) {
    const s = requestStatus(r.status)
    if (s === "cancelled") continue
    g[s].push(r)
  }
  g.pending.sort((a, b) => a.startDate.localeCompare(b.startDate))
  g.approved.sort((a, b) => a.startDate.localeCompare(b.startDate))
  g.declined.sort((a, b) => b.startDate.localeCompare(a.startDate))
  return g
}

/** The approval queue holds other people's requests only. A person's own
 *  requests are in their personal area, never in the queue they manage. Who
 *  may approve a request does not change. */
export function excludeOwnRequests<T extends { requesterUserId: string | null }>(rows: T[], viewerUserId: string): T[] {
  return rows.filter((r) => !r.requesterUserId || r.requesterUserId !== viewerUserId)
}

/** Apprentices see statutory entitlement in hours; everyone else in days. */
export function entitlementUnit(isApprentice: boolean): "hours" | "days" {
  return isApprentice ? "hours" : "days"
}
