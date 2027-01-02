// Pay queries ("Query this pay"): pure, client-safe rules.
//
// A query is a dispute about a pay figure, raised by the manager or the
// CEO / HR side (never the person paid), about one pay week or one payslip. It NEVER touches that
// week's confirmation state: it doesn't confirm, dispute or block anything.
// HR (Luke / Cosmin) get an action with the standard My actions ageing —
// due the day it's raised, so it reaches the RAID log after 5 days and
// escalates after 10 (lib/routing/ageing-shared.ts) — and close it by
// recording a resolution.

import { addDays, CEO_ESCALATION_DAYS, OUTSTANDING_DAYS } from "./routing/ageing-shared"

export const PAY_QUERY_REASONS = [
  { code: "hours", label: "Hours are wrong" },
  { code: "rate", label: "Hourly rate is wrong" },
  { code: "amount-paid", label: "Amount paid doesn't match" },
  { code: "holiday-sickness", label: "Holiday or sickness pay is wrong" },
  { code: "deductions", label: "Deductions are wrong" },
  { code: "not-received", label: "Payment not received" },
  { code: "other", label: "Something else" },
] as const

export type PayQueryReason = (typeof PAY_QUERY_REASONS)[number]["code"]
export type PayQuerySide = "manager" | "leadership"
export type PayQueryStatus = "open" | "resolved"

export const PAY_QUERY_RESOLUTIONS = [
  { code: "corrected", label: "Pay corrected" },
  { code: "no-change", label: "Checked — pay was right" },
  { code: "explained", label: "Explained to the person" },
  { code: "withdrawn", label: "Withdrawn by the person" },
] as const
export type PayQueryResolution = (typeof PAY_QUERY_RESOLUTIONS)[number]["code"]

export const PAY_QUERY_DETAIL_MAX = 1000
export const PAY_QUERY_NOTE_MAX = 1000

export type PayQueryTarget =
  | { kind: "week"; barberId: number; weekEnding: string }
  | { kind: "payslip"; barberId: number; payslipId: number; periodLabel: string }

export type PayQuery = {
  id: number
  barberId: number
  weekEnding: string | null
  payslipId: number | null
  periodLabel: string
  side: PayQuerySide
  reasonCode: PayQueryReason
  details: string
  raisedByUserId: string
  raisedByName: string
  raisedAt: string
  status: PayQueryStatus
  actionId: number | null
  resolvedAt: string | null
  resolvedByName: string | null
  resolutionOutcome: PayQueryResolution | null
  resolutionNote: string | null
}

export const reasonLabel = (code: string) => PAY_QUERY_REASONS.find((r) => r.code === code)?.label ?? code
export const resolutionLabel = (code: string) => PAY_QUERY_RESOLUTIONS.find((r) => r.code === code)?.label ?? code

const ISO = /^\d{4}-\d{2}-\d{2}$/

export type PayQueryInput = { reasonCode: string; details: string }
export type ValidQuery = { reasonCode: PayQueryReason; details: string }

/** Reason must be one of the list; "Something else" needs a description. */
export function validatePayQuery(input: PayQueryInput): { ok: true; value: ValidQuery } | { ok: false; error: string } {
  const reason = PAY_QUERY_REASONS.find((r) => r.code === input.reasonCode)
  if (!reason) return { ok: false, error: "Choose what's wrong." }
  const details = (input.details ?? "").trim()
  if (details.length > PAY_QUERY_DETAIL_MAX) return { ok: false, error: `Keep the description under ${PAY_QUERY_DETAIL_MAX} characters.` }
  if (reason.code === "other" && details.length === 0) return { ok: false, error: "Describe what's wrong." }
  return { ok: true, value: { reasonCode: reason.code, details } }
}

export type PayQueryWho = { personUserId: string | null; managerUserId: string | null }
/** What the viewer is, from the session. HR only counts on the payslip view. */
export type PayQueryViewer = { userId: string; isCeo: boolean; isHr: boolean }

/**
 * Disputes are raised by the manager / CEO side only (Martin, 2 Jan 2027).
 * The person paid never gets a dispute control — they only confirm.
 * - "manager": the manager for that week/payslip.
 * - "leadership": the CEO on either screen; HR viewers on the payslip view.
 * Nobody can raise a query about their own pay. Identity comes from the
 * server, never from the form.
 */
export function canRaisePayQuery(
  viewer: PayQueryViewer,
  side: PayQuerySide,
  who: PayQueryWho,
  targetKind: PayQueryTarget["kind"],
): { ok: true } | { ok: false; reason: string } {
  if (who.personUserId && who.personUserId === viewer.userId)
    return { ok: false, reason: "You can't query your own pay. Confirm it, or ask your manager to raise a query." }
  if (side === "manager") {
    if (!who.managerUserId || who.managerUserId !== viewer.userId) return { ok: false, reason: "Only their manager for this pay can query it as manager." }
    return { ok: true }
  }
  if (viewer.isCeo) return { ok: true }
  if (viewer.isHr && targetKind === "payslip") return { ok: true }
  return { ok: false, reason: "Only the manager, the CEO or HR can query this pay." }
}

/** Sides the viewer can query from — at most one, manager first. */
export function querySidesFor(viewer: PayQueryViewer, who: PayQueryWho, targetKind: PayQueryTarget["kind"]): PayQuerySide[] {
  const side = (["manager", "leadership"] as const).find((s) => canRaisePayQuery(viewer, s, who, targetKind).ok)
  return side ? [side] : []
}

export const sideLabel = (side: PayQuerySide) => (side === "manager" ? "manager" : "CEO / HR")

export function validateResolution(input: { outcome: string; note: string }):
  | { ok: true; value: { outcome: PayQueryResolution; note: string } }
  | { ok: false; error: string } {
  const r = PAY_QUERY_RESOLUTIONS.find((x) => x.code === input.outcome)
  if (!r) return { ok: false, error: "Choose the outcome." }
  const note = (input.note ?? "").trim()
  if (note.length === 0) return { ok: false, error: "Add a note saying what was done." }
  if (note.length > PAY_QUERY_NOTE_MAX) return { ok: false, error: `Keep the note under ${PAY_QUERY_NOTE_MAX} characters.` }
  return { ok: true, value: { outcome: r.code, note } }
}

export function targetLabel(t: PayQueryTarget): string {
  return t.kind === "week" ? `week ending ${t.weekEnding}` : t.periodLabel
}

export function targetValid(t: PayQueryTarget): boolean {
  if (!Number.isInteger(t.barberId) || t.barberId <= 0) return false
  return t.kind === "week" ? ISO.test(t.weekEnding) : Number.isInteger(t.payslipId) && t.payslipId > 0
}

/** Stable key on the HR action, so a retried submit never makes two actions. */
export const payQueryActionKey = (queryId: number) => `pay-query:${queryId}`

export type PayQueryActionSpec = {
  key: string
  title: string
  description: string
  functionArea: "HR"
  dueDate: string
  raidOn: string
  escalateOn: string
  checklist: string[]
  href: string
}

/**
 * The HR action for a new query. Due the day it's raised so the standard
 * ageing applies from that day: RAID log at 5 days, escalation at 10.
 */
export function payQueryActionSpec(q: {
  id: number
  personName: string
  target: PayQueryTarget
  side: PayQuerySide
  raisedByName: string
  reasonCode: PayQueryReason
  details: string
  raisedOn: string
}): PayQueryActionSpec {
  const href = payQueryHref(q.target)
  const who = `${q.raisedByName} (${sideLabel(q.side)})`
  return {
    key: payQueryActionKey(q.id),
    title: `Resolve pay query: ${q.personName}, ${targetLabel(q.target)}`,
    description: [
      `${who} queried this pay on ${q.raisedOn}: ${reasonLabel(q.reasonCode)}.`,
      q.details ? `Details: ${q.details}` : null,
      `Open it at ${href} and record the outcome to close the query.`,
      "The week's pay confirmation is unchanged by this query.",
      "Done when: the query is resolved in the app with an outcome and note.",
    ]
      .filter(Boolean)
      .join("\n"),
    functionArea: "HR",
    dueDate: q.raisedOn,
    raidOn: addDays(q.raisedOn, OUTSTANDING_DAYS),
    escalateOn: addDays(q.raisedOn, CEO_ESCALATION_DAYS),
    checklist: ["Check the figures against the rota, hours and payment record", "Record the outcome on the query"],
    href,
  }
}

export function payQueryHref(t: PayQueryTarget): string {
  return t.kind === "week" ? `/team/pay-confirm?barber=${t.barberId}&week=${t.weekEnding}#pay-queries` : `/payslips/${t.payslipId}#pay-queries`
}

export const openPayQueries = (qs: readonly PayQuery[]) => qs.filter((q) => q.status === "open")

/** One-line status for the payslip / pay week header. */
export function payQuerySummary(qs: readonly PayQuery[]): string {
  if (qs.length === 0) return "No pay queries"
  const open = openPayQueries(qs).length
  const resolved = qs.length - open
  if (open === 0) return `${resolved} pay ${resolved === 1 ? "query" : "queries"} — all resolved`
  return `${open} open pay ${open === 1 ? "query" : "queries"}${resolved ? ` · ${resolved} resolved` : ""}`
}

/** Queries as "Flags & disputes raised" inputs (lib/one-to-one-measures-shared.ts). */
export function payQueryFlags(qs: readonly Pick<PayQuery, "raisedAt" | "status" | "resolvedAt">[], toLondonDay: (iso: string) => string) {
  return qs.map((q) => ({
    raisedOn: toLondonDay(q.raisedAt),
    open: q.status === "open",
    resolvedOn: q.resolvedAt ? toLondonDay(q.resolvedAt) : null,
    kind: "pay-query" as const,
  }))
}
