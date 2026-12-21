// HR confirmation exceptions. An exception is NOT a confirmation and NOT an
// override: it records that HR could not obtain the individual's own
// confirmation for a historical payslip / pay week, with a reason. It is
// stored in its own table (confirmation_exceptions), never in
// payslip_confirmations / pay_week_confirmations, so it can never be counted
// as, or displayed as, the individual's signature or attestation.

export const EXCEPTION_LABEL = "HR exception — individual confirmation not obtained"
export const EXCEPTION_REASON_MIN = 10
export const EXCEPTION_REASON_MAX = 500

export type ExceptionSubject =
  | { kind: "payslip"; payslipId: number }
  | { kind: "pay-week"; weekEnding: string }

export type ConfirmationException = {
  id: number
  barberId: number
  subject: ExceptionSubject
  reason: string
  recordedByUserId: string
  recordedByName: string
  recordedAt: string
}

type HrLike = { isOwner?: boolean | null; isHrLead?: boolean | null }

/** HR leads only (Martin / Cosmin / Luke = owners + HR lead). */
export function canRecordException(user: HrLike): boolean {
  return Boolean(user.isOwner || user.isHrLead)
}

export function validateExceptionReason(raw: unknown): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = typeof raw === "string" ? raw.trim() : ""
  if (reason.length < EXCEPTION_REASON_MIN)
    return { ok: false, error: `Give the reason (at least ${EXCEPTION_REASON_MIN} characters), e.g. leaver uncontactable, verified against payslip record.` }
  if (reason.length > EXCEPTION_REASON_MAX) return { ok: false, error: `Keep the reason under ${EXCEPTION_REASON_MAX} characters.` }
  return { ok: true, reason }
}

/**
 * May HR record an exception against this individual side now?
 * Only for HISTORICAL items the individual has not confirmed: a payslip side
 * that is unable, or pending and past its due date; a pay week that is
 * finished with the individual side outstanding. Never over a genuine
 * confirmation, a dispute, or an existing exception.
 */
export function exceptionEligibility(input: {
  individualState: string
  /** Payslip: due date for the individual side. Pay week: the week ending. */
  dueDate: string | null
  today: string
  kind: ExceptionSubject["kind"]
}): { ok: true } | { ok: false; reason: string } {
  const s = input.individualState
  if (s === "confirmed") return { ok: false, reason: "The individual has confirmed this themselves." }
  if (s === "exception") return { ok: false, reason: "An HR exception is already recorded." }
  if (s === "disputed") return { ok: false, reason: "The individual has disputed this — resolve the dispute instead." }
  if (s === "not-due" || s === "not-required") return { ok: false, reason: "No individual confirmation is due." }
  if (input.kind === "payslip") {
    if (s === "unable") return { ok: true }
    if (s === "pending" && input.dueDate && input.today > input.dueDate) return { ok: true }
    return { ok: false, reason: "Only historical payslips past their confirmation date can have an exception." }
  }
  if (s === "missing" && input.dueDate && input.today > input.dueDate) return { ok: true }
  return { ok: false, reason: "Only finished historical pay weeks can have an exception." }
}

export function describeException(e: Pick<ConfirmationException, "recordedByName" | "recordedAt" | "reason">): string {
  const when = new Date(e.recordedAt).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })
  return `${EXCEPTION_LABEL} · recorded by ${e.recordedByName}, ${when} · reason: ${e.reason}`
}

export type IndividualCounts = {
  total: number
  /** Genuine confirmations by the individual only. Exceptions are never included. */
  confirmed: number
  exceptions: number
  outstanding: number
  notRequired: number
  /** confirmed / (total − notRequired), exceptions excluded from the numerator. */
  confirmedPct: number
}

/** Counts individual-side states; exceptions are counted separately, never as confirmed. */
export function countIndividualSides(states: readonly string[]): IndividualCounts {
  let confirmed = 0
  let exceptions = 0
  let notRequired = 0
  for (const s of states) {
    if (s === "confirmed") confirmed++
    else if (s === "exception") exceptions++
    else if (s === "not-required" || s === "not-due") notRequired++
  }
  const due = states.length - notRequired
  return {
    total: states.length,
    confirmed,
    exceptions,
    outstanding: due - confirmed - exceptions,
    notRequired,
    confirmedPct: due > 0 ? Math.round((confirmed / due) * 1000) / 10 : 0,
  }
}
