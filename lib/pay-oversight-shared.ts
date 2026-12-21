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
  individual: "Individual (payment received)",
  manager: "Manager (payment made)",
}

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
}

export type SideState = {
  side: PaySide
  roleLabel: string
  state: "confirmed" | "missing" | "partial" | "disputed" | "not-due"
  byName: string | null
  at: string | null
  /** Where the evidence came from. */
  source: string | null
  /** Rows rejected because the confirmer was not entitled (forgery defence). */
  rejected: string[]
}

export type PayWeekInput = {
  weekEnding: string
  /** The week has finished (Saturday passed). */
  finished: boolean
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
  fullyConfirmed: boolean
  /** Who the week is still waiting on, in order. Empty when complete or not due. */
  awaiting: { side: PaySide | "hours" | "pay"; who: string }[]
  scope: PayScope
  /** Manager in force at this week's end. */
  managerUserId: string | null
  managerName: string | null
}

const money = (n: number) => Math.round(n * 100) / 100

function liveRows(rows: readonly ConfirmationRow[], side: PaySide) {
  return rows.filter((r) => r.side === side && !r.withdrawnAt)
}

/** Is `viewerUserId` allowed to confirm `side` for this person/week? */
export function canConfirmPaySide(
  viewerUserId: string | null,
  side: PaySide,
  person: Pick<PayPerson, "userId" | "managerUserId" | "scope">,
  week: { finished: boolean; gross: number | null; paid: number },
): { ok: true } | { ok: false; reason: string } {
  if (!viewerUserId) return { ok: false, reason: "Not signed in." }
  if (person.scope.kind === "excluded") return { ok: false, reason: person.scope.reason }
  if (!week.finished) return { ok: false, reason: "The pay week has not finished yet." }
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
  if (w.payments.some((p) => p.disputedAt))
    return { ...base, state: "disputed", byName: person.name, at: w.payments.find((p) => p.disputedAt)!.disputedAt, source: "Payment disputed", rejected }
  if (valid.length) {
    const r = valid[valid.length - 1]
    return { ...base, state: "confirmed", byName: r.confirmedByName, at: r.confirmedAt, source: "Weekly pay confirmation", rejected }
  }
  // Existing evidence: the person confirmed each cash payment themselves.
  const own = w.payments.filter((p) => p.receivedAt && person.userId && p.receivedByUserId === person.userId)
  for (const p of w.payments)
    if (p.receivedAt && p.receivedByUserId !== person.userId) rejected.push(`Receipt for payment #${p.id} not by ${person.name}`)
  if (w.payments.length && own.length === w.payments.length && paid >= gross) {
    const latest = own.map((p) => p.receivedAt!).sort().at(-1)!
    return { ...base, state: "confirmed", byName: own[0].receivedByName, at: latest, source: `Cash receipt confirmed for ${own.length} payment${own.length === 1 ? "" : "s"}`, rejected }
  }
  if (own.length) return { ...base, state: "partial", byName: own[0].receivedByName, at: own.map((p) => p.receivedAt!).sort().at(-1)!, source: `${own.length} of ${w.payments.length} payments confirmed`, rejected }
  return { ...base, state: "missing", byName: null, at: null, source: null, rejected }
}

function managerSide(person: PayPerson, w: PayWeekInput, gross: number | null, paid: number): SideState {
  const base = { side: "manager" as const, roleLabel: SIDE_ROLE_LABEL.manager }
  const rejected: string[] = []
  const valid = liveRows(w.confirmations, "manager").filter((r) => {
    const ok = !!person.managerUserId && r.confirmedByUserId === person.managerUserId && r.confirmedByUserId !== person.userId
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

  const awaiting: PayWeekRow["awaiting"] = []
  if (person.scope.kind !== "excluded" && w.finished) {
    const mgr = person.managerName ? `${person.managerName} (manager)` : "No manager recorded — HR"
    if (hoursState !== "confirmed") awaiting.push({ side: "hours", who: mgr })
    else if (gross != null && owed! > 0) awaiting.push({ side: "pay", who: "HR (Martin / Cosmin / Luke) — record payment" })
    if (individual.state === "missing" || individual.state === "partial")
      awaiting.push({ side: "individual", who: `${person.name} (individual)` })
    if (individual.state === "disputed") awaiting.push({ side: "individual", who: "HR — payment disputed" })
    if (manager.state === "missing") awaiting.push({ side: "manager", who: mgr })
  }

  const hrs = (w.hours?.paidMins ?? 0) / 60
  return {
    weekEnding: w.weekEnding,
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

export type OversightCategory = "Hours" | "Pay confirmation" | "TaxAssist" | "Payslip" | "Pay terms" | "Scope"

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
        title: `${person.name}: employment type Assumed — not evidenced`,
        detail:
          person.barberId === FIRST_HR_INPUT_BARBER_ID
            ? `${person.scope.reason}. First record needing HR input (raised by Luke Dilly, 21 Dec 2026). Set it on the person record.`
            : `${person.scope.reason}. Set it on the person record.`,
        awaiting: HR_OWNER_LABEL,
        owner: HR_OWNER_LABEL,
        href: `/people/${person.barberId}#employment`,
      })
    for (const w of weeks)
      for (const a of w.awaiting) {
        const cat: OversightCategory = a.side === "hours" ? "Hours" : "Pay confirmation"
        const title =
          a.side === "hours"
            ? `${person.name} w/e ${fmtWeek(w.weekEnding)}: hours ${w.hoursState === "not-started" ? "not recorded" : "awaiting confirmation"}`
            : a.side === "pay"
              ? `${person.name} w/e ${fmtWeek(w.weekEnding)}: £${(w.owed ?? 0).toFixed(2)} still owed`
              : `${person.name} w/e ${fmtWeek(w.weekEnding)}: ${a.side === "individual" ? "payment received" : "payment made"} not confirmed`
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
    fully_confirmed: r.fullyConfirmed ? "yes" : "no",
    payslip_status: payslipCount > 0 ? `${payslipCount} on file` : "none generated",
  }
}
