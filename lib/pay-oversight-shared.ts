// Pure policy for weekly pay dual confirmation (HMRC audit trail) and the HR
// pay oversight queue. No database access: lib/pay-oversight.ts loads inputs.
//
// Dual confirmation, per person per pay week:
//   1. INDIVIDUAL — the person confirms they received the correct payment.
//   2. MANAGER — their manager in force at week end confirms payment was made
//      correctly.
// Each side is separate, named, timestamped and role-labelled. Neither side can
// confirm for the other, and HR cannot confirm either side unless they ARE that
// person / that manager. HR only sees and chases.

import { FIRST_HR_INPUT_BARBER_ID } from "./people/employment-type-shared"

export type EmploymentType = "employed" | "self-employed"

export type PayScope =
  | { kind: "included"; reason: string }
  | { kind: "excluded"; reason: string }
  /** Status not evidenced: never assumed either way. HR must settle it. */
  | { kind: "flagged"; reason: string }

/**
 * Who is in scope for weekly pay dual confirmation in a given week.
 * Apprentices are employees by definition; otherwise only an evidenced
 * employment type decides. Unknown is FLAGGED, never assumed.
 */
export function payScope(employment: EmploymentType | null, apprenticeInWeek: boolean): PayScope {
  if (apprenticeInWeek) return { kind: "included", reason: "Apprentice (employed)" }
  if (employment === "employed") return { kind: "included", reason: "Employed" }
  if (employment === "self-employed") return { kind: "excluded", reason: "Self-employed — no weekly pay from the business" }
  return { kind: "flagged", reason: "Employment status not evidenced for this week — HR to confirm whether in scope" }
}

/** Latest effective-dated value on/before a date (YYYY-MM-DD); null if none. */
export function valueInForce<T>(events: readonly { effectiveFrom: string; value: T }[], onDate: string): T | null {
  let out: T | null = null
  let at = ""
  for (const e of events) if (e.effectiveFrom <= onDate && e.effectiveFrom >= at) { out = e.value; at = e.effectiveFrom }
  return out
}

export type PaySide = "individual" | "manager"
export const SIDE_ROLE_LABEL: Record<PaySide, string> = {
  individual: "Individual (paid correctly)",
  manager: "Manager (payment made)",
}

export type PayOutcome = "confirmed" | "disputed"
export const DISPUTE_REASON_MAX = 500

export type PaymentInput = {
  id: number
  amount: number
  paidOn: string
  method: string
  recordedByName: string
  receivedAt: string | null
  /** Who confirmed receipt, from the audit log (actor of "cash-received"). */
  receivedByUserId: string | null
  receivedByName: string | null
  disputedAt: string | null
}

export type ConfirmationRow = {
  id: number
  side: PaySide
  confirmedByUserId: string
  confirmedByName: string
  confirmedAt: string
  withdrawnAt: string | null
  /** Rows written before the dispute column existed are confirmations. */
  outcome?: PayOutcome
  note?: string | null
}

export type SideState = {
  side: PaySide
  roleLabel: string
  /** "missing" is shown to people as "Outstanding". */
  state: "confirmed" | "missing" | "disputed" | "not-due"
  byName: string | null
  at: string | null
  /** Where the evidence came from. */
  source: string | null
  /** Rows rejected because the confirmer was not entitled (forgery defence). */
  rejected: string[]
}

export type PayWeekInput = {
  weekEnding: string
  /**
   * The WORKING week is complete (lib/working-week-shared.ts): every day has an
   * outcome and no future rota'd working time is unaccounted. Not "Saturday passed".
   */
  finished: boolean
  /** Why the working week isn't complete yet, naming the unaccounted day(s). */
  notReadyReason?: string | null
  hours: { status: string; paidMins: number; confirmedByName: string | null; confirmedAt: string | null } | null
  wage: { gross: number; ssp: number } | null
  payments: PaymentInput[]
  confirmations: ConfirmationRow[]
}

export type PayPerson = {
  barberId: number
  name: string
  userId: string | null
  /** Manager in force at THIS week's end. */
  managerUserId: string | null
  managerName: string | null
  scope: PayScope
}

export type PayWeekRow = {
  weekEnding: string
  /** Working week complete — the gate for both confirmation sides. */
  finished: boolean
  notReadyReason: string | null
  hoursLabel: string
  hoursState: "confirmed" | "draft" | "not-started" | "reopened"
  hoursConfirmedBy: string | null
  hoursConfirmedAt: string | null
  gross: number | null
  ssp: number
  paid: number
  owed: number | null
  payments: PaymentInput[]
  individual: SideState
  manager: SideState
  /**
   * Cash-receipt confirmations ("I received this cash"). A SEPARATE record:
   * never counted as the individual's weekly-pay confirmation.
   */
  cashReceipt: CashReceiptState
  dual: DualStatus
  fullyConfirmed: boolean
  /** Who the week is still waiting on, in order. Empty when complete or not due. */
  awaiting: { side: PaySide | "hours" | "pay"; who: string }[]
  scope: PayScope
  /** Manager in force at this week's end. */
  managerUserId: string | null
  managerName: string | null
}

export type CashReceiptState = {
  state: "all" | "some" | "none" | "disputed" | "no-cash"
  confirmed: number
  total: number
  latestAt: string | null
}

/**
 * Per-week dual status. "Half-confirmed" = exactly one side confirmed — Cosmin /
 * Luke chase the other side.
 */
export type DualStatus = "both" | "half-manager-only" | "half-individual-only" | "outstanding" | "disputed" | "not-due" | "out-of-scope"

export const DUAL_LABEL: Record<DualStatus, string> = {
  both: "Both confirmed",
  "half-manager-only": "Half-confirmed — individual outstanding",
  "half-individual-only": "Half-confirmed — manager outstanding",
  outstanding: "Both outstanding",
  disputed: "Disputed by individual",
  "not-due": "Not due",
  "out-of-scope": "Out of scope",
}

export const isHalfConfirmed = (d: DualStatus) => d === "half-manager-only" || d === "half-individual-only"

/**
 * The individual's own to-do: finished, paid, in-scope weeks they have not
 * confirmed, oldest first. Nothing is ever pre-confirmed.
 */
export function myPayWeeksToConfirm(weeks: readonly PayWeekRow[]) {
  const due = weeks.filter((w) => w.scope.kind !== "excluded" && w.individual.state !== "not-due")
  return {
    outstanding: due.filter((w) => w.individual.state === "missing").sort((a, b) => a.weekEnding.localeCompare(b.weekEnding)),
    disputed: due.filter((w) => w.individual.state === "disputed"),
    confirmedCount: due.filter((w) => w.individual.state === "confirmed").length,
  }
}

export function countHalfConfirmed(timelines: readonly { weeks: readonly PayWeekRow[] }[]) {
  return timelines.reduce((n, t) => n + t.weeks.filter((w) => isHalfConfirmed(w.dual)).length, 0)
}

const money = (n: number) => Math.round(n * 100) / 100

function liveRows(rows: readonly ConfirmationRow[], side: PaySide) {
  return rows.filter((r) => r.side === side && !r.withdrawnAt)
}

function cashReceiptState(person: PayPerson, payments: readonly PaymentInput[]): CashReceiptState {
  const cash = payments.filter((p) => p.method === "cash")
  if (!cash.length) return { state: "no-cash", confirmed: 0, total: 0, latestAt: null }
  const own = cash.filter((p) => p.receivedAt && person.userId && p.receivedByUserId === person.userId)
  const latestAt = own.map((p) => p.receivedAt!).sort().at(-1) ?? null
  const state = cash.some((p) => p.disputedAt) ? "disputed" : own.length === cash.length ? "all" : own.length ? "some" : "none"
  return { state, confirmed: own.length, total: cash.length, latestAt }
}

/**
 * Can this viewer record `outcome` on `side` now? Wraps canConfirmPaySide with
 * the one-live-row rule: a side already confirmed (or individually disputed)
 * can't be recorded again. Disputes are individual-only.
 */
export function canRecordPaySide(
  viewerUserId: string | null,
  side: PaySide,
  outcome: PayOutcome,
  person: Pick<PayPerson, "userId" | "managerUserId" | "scope">,
  week: { finished: boolean; notReadyReason?: string | null; gross: number | null; paid: number },
  current: Pick<SideState, "state">,
): { ok: true } | { ok: false; reason: string } {
  if (outcome === "disputed" && side !== "individual") return { ok: false, reason: "Only the person paid can raise a pay dispute." }
  const base = canConfirmPaySide(viewerUserId, side, person, week)
  if (!base.ok) return base
  if (current.state === "confirmed") return { ok: false, reason: "This week is already confirmed." }
  if (current.state === "disputed") return { ok: false, reason: "A dispute is open for this week — HR must resolve it first." }
  return { ok: true }
}

/** Is `viewerUserId` allowed to confirm `side` for this person/week? */
export function canConfirmPaySide(
  viewerUserId: string | null,
  side: PaySide,
  person: Pick<PayPerson, "userId" | "managerUserId" | "scope">,
  week: { finished: boolean; notReadyReason?: string | null; gross: number | null; paid: number },
): { ok: true } | { ok: false; reason: string } {
  if (!viewerUserId) return { ok: false, reason: "Not signed in." }
  if (person.scope.kind === "excluded") return { ok: false, reason: person.scope.reason }
  if (!week.finished)
    return { ok: false, reason: week.notReadyReason ?? "The working week isn't complete yet — some rota'd days have no outcome recorded." }
  if (week.gross == null || week.gross <= 0) return { ok: false, reason: "No pay has been calculated for this week." }
  if (week.paid <= 0) return { ok: false, reason: "No payment has been recorded for this week yet." }
  if (side === "individual") {
    if (!person.userId || viewerUserId !== person.userId)
      return { ok: false, reason: "Only the person paid can confirm they received it." }
    return { ok: true }
  }
  if (!person.managerUserId) return { ok: false, reason: "No manager is recorded for this week — HR must set one." }
  if (viewerUserId === person.userId) return { ok: false, reason: "You can't confirm your own payment as manager." }
  if (viewerUserId !== person.managerUserId)
    return { ok: false, reason: "Only their manager for this week can confirm the payment was made." }
  return { ok: true }
}

function individualSide(person: PayPerson, w: PayWeekInput, gross: number | null, paid: number): SideState {
  const base = { side: "individual" as const, roleLabel: SIDE_ROLE_LABEL.individual }
  const rejected: string[] = []
  const valid = liveRows(w.confirmations, "individual").filter((r) => {
    const ok = !!person.userId && r.confirmedByUserId === person.userId
    if (!ok) rejected.push(`${r.confirmedByName} is not ${person.name}`)
    return ok
  })
  if (!gross || paid <= 0) return { ...base, state: "not-due", byName: null, at: null, source: null, rejected }
  // Only a genuine weekly-pay row by the person counts. Cash receipts are a
  // separate record (cashReceipt) and are never converted into this side.
  if (valid.length) {
    const r = valid[valid.length - 1]
    if (r.outcome === "disputed")
      return { ...base, state: "disputed", byName: r.confirmedByName, at: r.confirmedAt, source: r.note ? `Dispute: ${r.note}` : "Pay disputed", rejected }
    return { ...base, state: "confirmed", byName: r.confirmedByName, at: r.confirmedAt, source: "Weekly pay confirmation", rejected }
  }
  return { ...base, state: "missing", byName: null, at: null, source: null, rejected }
}

function managerSide(person: PayPerson, w: PayWeekInput, gross: number | null, paid: number): SideState {
  const base = { side: "manager" as const, roleLabel: SIDE_ROLE_LABEL.manager }
  const rejected: string[] = []
  const valid = liveRows(w.confirmations, "manager").filter((r) => {
    const ok =
      r.outcome !== "disputed" &&
      !!person.managerUserId && r.confirmedByUserId === person.managerUserId && r.confirmedByUserId !== person.userId
    if (!ok) rejected.push(`${r.confirmedByName} was not ${person.name}'s manager for this week`)
    return ok
  })
  if (!gross || paid <= 0) return { ...base, state: "not-due", byName: null, at: null, source: null, rejected }
  if (valid.length) {
    const r = valid[valid.length - 1]
    return { ...base, state: "confirmed", byName: r.confirmedByName, at: r.confirmedAt, source: "Manager payment confirmation", rejected }
  }
  return { ...base, state: "missing", byName: null, at: null, source: null, rejected }
}

/** One audit row per pay week for a person. */
export function buildPayWeek(person: PayPerson, w: PayWeekInput): PayWeekRow {
  const gross = w.wage ? money(w.wage.gross) : null
  const paid = money(w.payments.reduce((n, p) => n + p.amount, 0))
  const owed = gross == null ? null : money(Math.max(0, gross - paid))
  const hoursState: PayWeekRow["hoursState"] = !w.hours
    ? "not-started"
    : w.hours.status === "confirmed"
      ? "confirmed"
      : w.hours.status === "reopened"
        ? "reopened"
        : "draft"
  const individual = individualSide(person, w, gross, paid)
  const manager = managerSide(person, w, gross, paid)
  const fullyConfirmed =
    person.scope.kind === "included" && individual.state === "confirmed" && manager.state === "confirmed" && owed === 0
  const cashReceipt = cashReceiptState(person, w.payments)
  const dual: DualStatus =
    person.scope.kind === "excluded"
      ? "out-of-scope"
      : individual.state === "not-due" && manager.state === "not-due"
        ? "not-due"
        : individual.state === "disputed"
          ? "disputed"
          : individual.state === "confirmed" && manager.state === "confirmed"
            ? "both"
            : manager.state === "confirmed"
              ? "half-manager-only"
              : individual.state === "confirmed"
                ? "half-individual-only"
                : "outstanding"

  const awaiting: PayWeekRow["awaiting"] = []
  if (person.scope.kind !== "excluded" && w.finished) {
    const mgr = person.managerName ? `${person.managerName} (manager)` : "No manager recorded — HR"
    if (hoursState !== "confirmed") awaiting.push({ side: "hours", who: mgr })
    else if (gross != null && owed! > 0) awaiting.push({ side: "pay", who: "HR (Martin / Cosmin / Luke) — record payment" })
    if (individual.state === "missing") awaiting.push({ side: "individual", who: `${person.name} (individual)` })
    if (individual.state === "disputed") awaiting.push({ side: "individual", who: "HR — pay disputed by individual" })
    else if (cashReceipt.state === "disputed") awaiting.push({ side: "pay", who: "HR — cash payment disputed" })
    if (manager.state === "missing") awaiting.push({ side: "manager", who: mgr })
  }

  const hrs = (w.hours?.paidMins ?? 0) / 60
  return {
    weekEnding: w.weekEnding,
    finished: w.finished,
    notReadyReason: w.finished ? null : (w.notReadyReason ?? null),
    hoursLabel: w.hours ? `${Number.isInteger(hrs) ? hrs : hrs.toFixed(2)}h` : "—",
    hoursState,
    hoursConfirmedBy: w.hours?.confirmedByName ?? null,
    hoursConfirmedAt: w.hours?.confirmedAt ?? null,
    gross,
    ssp: money(w.wage?.ssp ?? 0),
    paid,
    owed,
    payments: w.payments,
    individual,
    manager,
    cashReceipt,
    dual,
    fullyConfirmed,
    awaiting,
    scope: person.scope,
    managerUserId: person.managerUserId,
    managerName: person.managerName,
  }
}

/** Human label for a week's overall pay status. Never "confirmed" without both sides. */
export function payWeekStatusLabel(r: PayWeekRow): string {
  if (r.scope.kind === "excluded") return "Out of scope"
  if (r.fullyConfirmed) return "Fully confirmed (individual + manager)"
  if (r.hoursState !== "confirmed") return r.hoursState === "not-started" ? "Hours not recorded" : "Hours awaiting confirmation"
  if (r.gross == null) return "Pay not calculated"
  if ((r.owed ?? 0) > 0) return `Paid £${r.paid.toFixed(2)} of £${r.gross.toFixed(2)}`
  const parts: string[] = []
  if (r.individual.state !== "confirmed") parts.push("individual")
  if (r.manager.state !== "confirmed") parts.push("manager")
  return `Paid — awaiting ${parts.join(" + ")} confirmation`
}

// ---------------------------------------------------------------------------
// HR oversight queue — visible to HR, never assigned to HR's personal actions.

export type OversightCategory = "Hours" | "Half-confirmed" | "Pay confirmation" | "TaxAssist" | "Payslip" | "Pay terms" | "Scope"

/** Chasers for half-confirmed weeks (Martin is never chased, per the CEO no-chase rule). */
export const HALF_CONFIRMED_CHASERS = "Cosmin / Luke (chase)"

export type OversightItem = {
  key: string
  category: OversightCategory
  barberId: number | null
  title: string
  detail: string
  /** Who must act. */
  awaiting: string
  /** Bucket for counts by owner. */
  owner: string
  href: string
}

export type OversightInput = {
  people: { person: PayPerson; weeks: PayWeekRow[]; payslipCount: number }[]
  taxassistRuns: { weekEnd: string; version: number; status: string }[]
  /** Pay terms rows still awaiting the employee (pendingPayTermIds) plus superseded never-confirmed rows. */
  payTerms: { barberId: number; name: string; id: number; effectiveFrom: string; state: "pending" | "superseded-unconfirmed" }[]
}

export const HR_OWNER_LABEL = "HR (Martin / Cosmin / Luke)"

const fmtWeek = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })

export function buildPayOversight(input: OversightInput): OversightItem[] {
  const out: OversightItem[] = []
  for (const { person, weeks, payslipCount } of input.people) {
    if (person.scope.kind === "flagged")
      out.push({
        key: `scope:${person.barberId}`,
        category: "Scope",
        barberId: person.barberId,
        title: `${person.name}: no employment type recorded`,
        detail:
          person.barberId === FIRST_HR_INPUT_BARBER_ID
            ? `${person.scope.reason}. First record needing HR input (raised by Luke Dilly, 21 Dec 2026). Set it on the person record.`
            : `${person.scope.reason}. Set it on the person record.`,
        awaiting: HR_OWNER_LABEL,
        owner: HR_OWNER_LABEL,
        href: `/people/${person.barberId}#employment`,
      })
    for (const w of weeks) {
      if (isHalfConfirmed(w.dual)) {
        const missingSide = w.dual === "half-manager-only" ? "individual" : "manager"
        const done = missingSide === "individual" ? w.manager : w.individual
        out.push({
          key: `half:${person.barberId}:${w.weekEnding}`,
          category: "Half-confirmed",
          barberId: person.barberId,
          title: `${person.name} w/e ${fmtWeek(w.weekEnding)}: Half-confirmed`,
          detail: `${done.roleLabel} confirmed by ${done.byName ?? "—"}; ${SIDE_ROLE_LABEL[missingSide]} outstanding (${
            missingSide === "individual" ? person.name : w.managerName ?? "no manager recorded"
          }).`,
          awaiting: HALF_CONFIRMED_CHASERS,
          owner: HALF_CONFIRMED_CHASERS,
          href: `/people/${person.barberId}#pay-timeline`,
        })
      }
      for (const a of w.awaiting) {
        const cat: OversightCategory = a.side === "hours" ? "Hours" : "Pay confirmation"
        const title =
          a.side === "hours"
            ? `${person.name} w/e ${fmtWeek(w.weekEnding)}: hours ${w.hoursState === "not-started" ? "not recorded" : "awaiting confirmation"}`
            : a.side === "pay"
              ? `${person.name} w/e ${fmtWeek(w.weekEnding)}: £${(w.owed ?? 0).toFixed(2)} still owed`
              : `${person.name} w/e ${fmtWeek(w.weekEnding)}: ${a.side === "individual" ? "paid correctly" : "payment made"} not confirmed`
        out.push({
          key: `${a.side}:${person.barberId}:${w.weekEnding}`,
          category: cat,
          barberId: person.barberId,
          title,
          detail: a.side === "hours" ? `Manager confirms hours, then HR prices and pays` : SIDE_ROLE_LABEL[a.side as PaySide] ?? "",
          awaiting: a.who,
          owner: a.who.split(" (")[0].split(" —")[0],
          href:
            a.side === "hours"
              ? `/team/hours?barber=${person.barberId}&week=${w.weekEnding}`
              : `/team/pay-confirm?barber=${person.barberId}&week=${w.weekEnding}`,
        })
      }
    }
    const paidWeeks = weeks.filter((w) => w.paid > 0).length
    if (person.scope.kind !== "excluded" && paidWeeks > 0 && payslipCount === 0)
      out.push({
        key: `payslip:${person.barberId}`,
        category: "Payslip",
        barberId: person.barberId,
        title: `${person.name}: no payslip generated`,
        detail: `${paidWeeks} paid week${paidWeeks === 1 ? "" : "s"} recorded, 0 payslip records on file. No payslip has been uploaded or imported — no hold reason is recorded.`,
        awaiting: HR_OWNER_LABEL,
        owner: HR_OWNER_LABEL,
        href: `/people/${person.barberId}#pay`,
      })
  }
  for (const r of input.taxassistRuns)
    if (r.status === "pending_hr" || r.status === "draft")
      out.push({
        key: `taxassist:${r.weekEnd}:${r.version}`,
        category: "TaxAssist",
        barberId: null,
        title: `TaxAssist w/e ${fmtWeek(r.weekEnd)} v${r.version}: draft awaiting HR review`,
        detail: "Sending is off; HR reviews and approves the draft.",
        awaiting: HR_OWNER_LABEL,
        owner: HR_OWNER_LABEL,
        href: `/admin/taxassist?week=${r.weekEnd}`,
      })
  for (const t of input.payTerms)
    out.push({
      key: `terms:${t.id}`,
      category: "Pay terms",
      barberId: t.barberId,
      title:
        t.state === "pending"
          ? `${t.name}: pay terms from ${fmtWeek(t.effectiveFrom)} awaiting their confirmation`
          : `${t.name}: superseded terms from ${fmtWeek(t.effectiveFrom)} were never confirmed`,
      detail: t.state === "pending" ? "Employee confirms in their Team Area" : "Historical gap only — superseded terms can no longer be confirmed",
      awaiting: t.state === "pending" ? `${t.name} (individual)` : "Record only",
      owner: t.state === "pending" ? t.name : "Record only",
      href: `/admin/pay-rates`,
    })
  const firstInput = out.findIndex((i) => i.key === `scope:${FIRST_HR_INPUT_BARBER_ID}`)
  if (firstInput > 0) out.unshift(...out.splice(firstInput, 1))
  return out
}

export function countByOwner(items: readonly OversightItem[]): { owner: string; count: number }[] {
  const m = new Map<string, number>()
  for (const i of items) m.set(i.owner, (m.get(i.owner) ?? 0) + 1)
  return [...m].map(([owner, count]) => ({ owner, count })).sort((a, b) => b.count - a.count || a.owner.localeCompare(b.owner))
}

/** CSV-ready audit fields for HMRC / TaxAssist export. */
export function payAuditExportRow(person: PayPerson, r: PayWeekRow, payslipCount: number): Record<string, string> {
  return {
    person: person.name,
    week_ending: r.weekEnding,
    scope: r.scope.kind,
    hours: r.hoursLabel,
    hours_confirmed_by: r.hoursConfirmedBy ?? "",
    hours_confirmed_at: r.hoursConfirmedAt ?? "",
    gross: r.gross == null ? "" : r.gross.toFixed(2),
    ssp: r.ssp.toFixed(2),
    cash_paid: r.payments.filter((p) => p.method === "cash").reduce((n, p) => n + p.amount, 0).toFixed(2),
    bank_paid: r.payments.filter((p) => p.method !== "cash").reduce((n, p) => n + p.amount, 0).toFixed(2),
    individual_status: r.individual.state,
    individual_role: r.individual.roleLabel,
    individual_name: r.individual.byName ?? "",
    individual_at: r.individual.at ?? "",
    manager_status: r.manager.state,
    manager_role: r.manager.roleLabel,
    manager_name: r.manager.byName ?? "",
    manager_at: r.manager.at ?? "",
    dual_status: DUAL_LABEL[r.dual],
    cash_receipts_confirmed: r.cashReceipt.state === "no-cash" ? "" : `${r.cashReceipt.confirmed}/${r.cashReceipt.total}`,
    cash_receipt_note: "Cash receipt is a separate record, not a weekly-pay confirmation",
    fully_confirmed: r.fullyConfirmed ? "yes" : "no",
    payslip_status: payslipCount > 0 ? `${payslipCount} on file` : "none generated",
  }
}
