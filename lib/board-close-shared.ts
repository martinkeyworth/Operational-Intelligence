import { londonWallClock } from "@/lib/site-closures-shared"

// Weekly close → board report gate (pure).
//
// Financial confirmations are hard blockers: takings, site confirmations (the
// site RTB sign-off), subletting income and HR KPIs. Non-financial sign-offs
// (marketing, training) can be accepted as outstanding by the COO, in which
// case the report generates with that section marked "not signed off" and the
// accepter + time recorded. Nothing is backdated: completion timestamps stay as
// recorded, acceptance carries its own timestamp.

export type CloseItem = {
  key: string
  category: "Takings" | "Confirmation" | "Subletting" | "Training" | "KPI"
  label: string
  ownerRole: string
  detail?: string
}

export type PartialCloseAcceptance = {
  acceptedBy: string
  acceptedByEmail: string
  /** ISO timestamp of the acceptance itself. */
  acceptedAt: string
  notSignedOff: { key: string; label: string }[]
}

export function isFinancialItem(i: Pick<CloseItem, "key" | "category">): boolean {
  if (i.category === "Takings" || i.category === "Confirmation" || i.category === "Subletting") return true
  if (i.category === "KPI") return i.key === "kpi-HR"
  return false
}

export type GenerationGate = {
  canGenerate: boolean
  hardBlockers: CloseItem[]
  /** Non-financial items outstanding and not yet accepted by the COO. */
  awaitingAcceptance: CloseItem[]
  /** Non-financial items the COO accepted — reported as "not signed off". */
  notSignedOff: CloseItem[]
}

export function evaluateGeneration(
  outstanding: CloseItem[],
  acceptance: PartialCloseAcceptance | null | undefined,
): GenerationGate {
  const accepted = new Set((acceptance?.notSignedOff ?? []).map((n) => n.key))
  const hardBlockers = outstanding.filter(isFinancialItem)
  const nonFinancial = outstanding.filter((i) => !isFinancialItem(i))
  const notSignedOff = nonFinancial.filter((i) => accepted.has(i.key))
  const awaitingAcceptance = nonFinancial.filter((i) => !accepted.has(i.key))
  return {
    canGenerate: hardBlockers.length === 0 && awaitingAcceptance.length === 0,
    hardBlockers,
    awaitingAcceptance,
    notSignedOff,
  }
}

export type AcceptanceResult =
  | { ok: true; acceptance: PartialCloseAcceptance; stillBlockedBy: CloseItem[] }
  | { ok: false; error: string }

/** Build the COO's acceptance. Only the COO may accept; only non-financial items can be accepted. */
export function buildPartialCloseAcceptance(input: {
  outstanding: CloseItem[]
  acceptKeys: string[]
  actor: { name: string; email: string }
  cooEmail: string
  now: Date
}): AcceptanceResult {
  if (input.actor.email.toLowerCase() !== input.cooEmail.toLowerCase())
    return { ok: false, error: "Only the COO can accept a partial close." }
  const byKey = new Map(input.outstanding.map((i) => [i.key, i]))
  const chosen = input.acceptKeys.map((k) => byKey.get(k))
  if (chosen.some((c) => !c)) return { ok: false, error: "An item is no longer outstanding. Refresh and try again." }
  const items = chosen as CloseItem[]
  const financial = items.filter(isFinancialItem)
  if (financial.length)
    return {
      ok: false,
      error: `Financial confirmations cannot be accepted as outstanding: ${financial.map((f) => f.label).join(", ")}.`,
    }
  if (!items.length) return { ok: false, error: "Choose at least one non-financial sign-off to accept." }
  return {
    ok: true,
    acceptance: {
      acceptedBy: input.actor.name,
      acceptedByEmail: input.actor.email,
      acceptedAt: input.now.toISOString(),
      notSignedOff: items.map((i) => ({ key: i.key, label: i.label })),
    },
    stillBlockedBy: input.outstanding.filter(isFinancialItem),
  }
}

export function fmtAcceptedAt(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    dateStyle: "medium",
    timeStyle: "short",
  })
}

/** Report lines for each accepted section: "<label>: not signed off (accepted by X, <time>)". */
export function notSignedOffLines(p: PartialCloseAcceptance): string[] {
  return p.notSignedOff.map(
    (n) => `${n.label}: not signed off (accepted by ${p.acceptedBy}, ${fmtAcceptedAt(p.acceptedAt)})`,
  )
}

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

export const MISSING_REPORT_HOUR = 9

/** Sunday 09:00 London after the week-ending Saturday. */
export function missingReportDueAt(weekEnding: string): string {
  return `${addDays(weekEnding, 1)}T${String(MISSING_REPORT_HOUR).padStart(2, "0")}:00`
}

export type MissingReportException = {
  weekEnding: string
  title: string
  dueAt: string
  blockers: { key: string; label: string; owner: string; financial: boolean; detail?: string }[]
  /** Set when the close was COO-accepted and only the generation step remains. */
  pendingGenerationOnly: boolean
}

export function missingBoardReportException(input: {
  weekEnding: string
  reportSentAt: Date | string | null
  outstanding: CloseItem[]
  acceptance: PartialCloseAcceptance | null | undefined
  now: Date
}): MissingReportException | null {
  if (input.reportSentAt) return null
  const dueAt = missingReportDueAt(input.weekEnding)
  if (londonWallClock(input.now) < dueAt) return null
  const gate = evaluateGeneration(input.outstanding, input.acceptance)
  const blockers = [...gate.hardBlockers, ...gate.awaitingAcceptance].map((i) => ({
    key: i.key,
    label: i.label,
    owner: i.ownerRole,
    financial: isFinancialItem(i),
    detail: i.detail,
  }))
  return {
    weekEnding: input.weekEnding,
    title: `Board report not generated for w/e ${input.weekEnding}`,
    dueAt,
    blockers,
    pendingGenerationOnly: blockers.length === 0,
  }
}
