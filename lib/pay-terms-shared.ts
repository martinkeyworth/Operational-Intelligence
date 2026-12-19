/**
 * Which pay terms an employee is asked to confirm. Pure and client-safe so the
 * "Confirm your pay rate and hours" to-do, the Your pay card and the confirm
 * server action all apply exactly the same rule.
 *
 * Only the terms IN FORCE today and the NEXT scheduled change are confirmable.
 * Older rows that were superseded before anyone confirmed them are history:
 * they never block the employee and never raise a to-do (that mismatch left
 * people with a to-do they could not complete).
 */

export const PAY_TERMS_ANCHOR = "pay"
export const PAY_TERMS_HREF = `/team#${PAY_TERMS_ANCHOR}`

export type PayTermLike = {
  id: number
  effectiveFrom: string
  acknowledgedAt: string | Date | null
}

/** Sorts newest-effective first without mutating the input. */
function newestFirst<T extends PayTermLike>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : a.effectiveFrom > b.effectiveFrom ? -1 : 0))
}

/** The entry in force on `today` and the next scheduled one (soonest future). */
export function splitPayTerms<T extends PayTermLike>(rows: readonly T[], today: string) {
  const sorted = newestFirst(rows)
  const current = sorted.find((r) => r.effectiveFrom <= today) ?? null
  const future = sorted.filter((r) => r.effectiveFrom > today)
  return { current, next: future.length ? future[future.length - 1] : null }
}

/** Ids the employee still needs to confirm (current and/or next, unconfirmed). */
export function pendingPayTermIds(rows: readonly PayTermLike[], today: string): number[] {
  const { current, next } = splitPayTerms(rows, today)
  return [current, next].filter((r): r is PayTermLike => !!r && !r.acknowledgedAt).map((r) => r.id)
}

export type PayTermConfirmDecision =
  | { ok: true; rateId: number }
  | { ok: false; reason: "no-staff-record" | "invalid-id" | "not-yours" | "already-confirmed" | "not-confirmable" }

/**
 * Whether `selfBarberId` (the signed-in user's own staff record, or null) may
 * confirm `rateId`. `ownRows` must be that person's own pay rows only.
 */
export function decidePayTermConfirm(
  selfBarberId: number | null,
  rateId: number,
  ownRows: readonly (PayTermLike & { barberId: number })[],
  today: string,
): PayTermConfirmDecision {
  if (selfBarberId == null) return { ok: false, reason: "no-staff-record" }
  if (!Number.isInteger(rateId) || rateId <= 0) return { ok: false, reason: "invalid-id" }
  const row = ownRows.find((r) => r.id === rateId && r.barberId === selfBarberId)
  if (!row) return { ok: false, reason: "not-yours" }
  if (row.acknowledgedAt) return { ok: false, reason: "already-confirmed" }
  if (!pendingPayTermIds(ownRows.filter((r) => r.barberId === selfBarberId), today).includes(rateId))
    return { ok: false, reason: "not-confirmable" }
  return { ok: true, rateId }
}

export const PAY_TERM_CONFIRM_ERRORS: Record<Exclude<PayTermConfirmDecision, { ok: true }>["reason"], string> = {
  "no-staff-record": "We couldn't find your staff record.",
  "invalid-id": "Unknown pay terms.",
  "not-yours": "Unknown pay terms.",
  "already-confirmed": "You've already confirmed these terms.",
  "not-confirmable": "These terms have been replaced. Please confirm your current terms instead.",
}
