// CPD chase leader summary + confirm actions — pure policy (Martin, 21 Dec 2026).
//
// Individual chase emails go To the person only. Per chase run that sends any
// chases, Ravi, Luke and Cosmin each get ONE summary email (To them only) and
// ONE in-app action to confirm they've reviewed it. Martin is never involved.
// Applies from the 22 Dec 2026 run; the 21 Dec first chases get neither.

import { PEOPLE_LEAD_EMAIL, TRAINING_LEAD_EMAIL } from "@/lib/ceo-chase-policy-shared"
import { CPD_CEO_EMAIL, CPD_COSMIN_EMAIL, CPD_KINDS, CPD_WHAT_NEEDED, type CpdFindingType, type CpdStage } from "@/lib/cpd-chase-shared"

export const CPD_SUMMARY_KIND = "cpd-chase-summary"
/** First run date (London) that gets summaries and confirm actions. */
export const CPD_SUMMARY_FROM = "2026-12-22"
/** hr_audit_log entity used for the confirmation record. */
export const CPD_SUMMARY_AUDIT_ENTITY = "cpd-chase-summary"
export const CPD_SUMMARY_HREF = "/learning/cpd-chase-summaries"
export const CPD_DELIVERY_HREF = "/learning/plans"
export const MY_ACTIONS_HREF = "/my-work"

export interface CpdSummaryLeader { key: "ravi" | "luke" | "cosmin"; name: string; email: string }

/** The three summary recipients / confirm-action owners, in a fixed order. Never Martin. */
export const CPD_SUMMARY_LEADERS: readonly CpdSummaryLeader[] = [
  { key: "ravi", name: "Ravi Bhachoo", email: TRAINING_LEAD_EMAIL },
  { key: "luke", name: "Luke Dilly", email: PEOPLE_LEAD_EMAIL },
  { key: "cosmin", name: "Cosmin Sustar", email: CPD_COSMIN_EMAIL },
].filter((l) => l.email.toLowerCase() !== CPD_CEO_EMAIL) as CpdSummaryLeader[]

const lower = (s: string | null | undefined) => (s ?? "").trim().toLowerCase()

/** London calendar date (YYYY-MM-DD) a run happened on. */
export function cpdRunDate(at: Date): string {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at)
  const get = (t: string) => p.find((x) => x.type === t)!.value
  return `${get("year")}-${get("month")}-${get("day")}`
}

/** "22 Dec 2026" */
export function fmtRunDate(runDate: string): string {
  const d = new Date(`${runDate}T12:00:00Z`)
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}

export const cpdSummaryApplies = (runDate: string) => runDate >= CPD_SUMMARY_FROM

export const STAGE_LABEL = { first: "First chase", "re-chase": "Re-chase", escalation: "Escalation" } as const
export type CpdSummaryStage = keyof typeof STAGE_LABEL

/** first / re-chase / escalation, from the chase stage and whether the person was chased before. */
export function summaryStage(stage: CpdStage, previouslyChased: boolean): CpdSummaryStage {
  if (stage === "escalation") return "escalation"
  return previouslyChased ? "re-chase" : "first"
}

export interface CpdSummaryRow {
  ref: string
  name: string
  type: CpdFindingType
  stage: CpdSummaryStage
  whatNeeded: string
  /** Outstanding since (YYYY-MM-DD): first chase date, or the run date for a first chase. */
  since: string
}

export interface CpdSummaryEmail { to: string; cc: []; bcc: []; kind: string; subject: string; html: string; leader: CpdSummaryLeader }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)

export const summarySubject = (runDate: string, total: number) =>
  `CPD chase summary — ${fmtRunDate(runDate)} — ${total} chased [cpd-summary:${runDate}]`

export function summaryHtml(runDate: string, rows: CpdSummaryRow[], leader: CpdSummaryLeader, baseUrl = ""): string {
  const tr = rows
    .map(
      (r) =>
        `<tr><td style="padding:4px 8px">${esc(r.name)}</td><td style="padding:4px 8px">${STAGE_LABEL[r.stage]}</td><td style="padding:4px 8px">${esc(r.whatNeeded)}</td><td style="padding:4px 8px">${fmtRunDate(r.since)}</td></tr>`,
    )
    .join("")
  return [
    `<p>Hi ${esc(leader.name.split(" ")[0])},</p>`,
    `<p>CPD chase run on <strong>${fmtRunDate(runDate)}</strong>: <strong>${rows.length}</strong> ${rows.length === 1 ? "person" : "people"} chased. Each person was emailed directly; this is your only copy.</p>`,
    `<table style="border-collapse:collapse;font-size:14px"><thead><tr><th align="left" style="padding:4px 8px">Person</th><th align="left" style="padding:4px 8px">Stage</th><th align="left" style="padding:4px 8px">What is needed</th><th align="left" style="padding:4px 8px">Since</th></tr></thead><tbody>${tr}</tbody></table>`,
    `<p>Delivery actions: <a href="${baseUrl}${CPD_DELIVERY_HREF}">Learning &rarr; Plans</a> &middot; <a href="${baseUrl}${MY_ACTIONS_HREF}">My actions</a></p>`,
    `<p>Please confirm in the app that you've reviewed this and it is being actioned: <a href="${baseUrl}${CPD_SUMMARY_HREF}#${runDate}">${esc(confirmActionTitle(runDate))}</a>.</p>`,
  ].join("")
}

/** Exactly one summary per leader when the run chased anyone; none otherwise. */
export function buildCpdSummaryEmails(runDate: string, rows: CpdSummaryRow[], baseUrl = ""): CpdSummaryEmail[] {
  if (!rows.length || !cpdSummaryApplies(runDate)) return []
  return CPD_SUMMARY_LEADERS.map((leader) => ({
    to: leader.email,
    cc: [],
    bcc: [],
    kind: CPD_SUMMARY_KIND,
    subject: summarySubject(runDate, rows.length),
    html: summaryHtml(runDate, rows, leader, baseUrl),
    leader,
  }))
}

// ---- Chase log parsing (email_log is the record of every run) ----

const KIND_INDEX = new Map<string, { type: CpdFindingType; stage: CpdStage }>(
  (Object.entries(CPD_KINDS) as [CpdFindingType, Record<CpdStage, string>][]).flatMap(([type, k]) => [
    [k.actor, { type, stage: "actor" as CpdStage }],
    [k.escalation, { type, stage: "escalation" as CpdStage }],
  ]),
)

export interface CpdChaseLogRow { subject: string; kind: string; createdAt: Date }
export interface ParsedChase { ref: string; name: string; type: CpdFindingType; stage: CpdStage; at: Date; runDate: string }

export function parseChaseLog(r: CpdChaseLogRow): ParsedChase | null {
  const k = KIND_INDEX.get(r.kind)
  const m = /Development plan — (.+) \[(cpd:[^\]]+)\]\s*$/.exec(r.subject)
  if (!k || !m) return null
  return { ref: m[2], name: m[1], type: k.type, stage: k.stage, at: r.createdAt, runDate: cpdRunDate(r.createdAt) }
}

export interface CpdRun { runDate: string; rows: CpdSummaryRow[] }

/** Group sent chases into runs (London date) with summary rows; only runs from CPD_SUMMARY_FROM on. */
export function groupChaseRuns(log: CpdChaseLogRow[]): CpdRun[] {
  const parsed = log.map(parseChaseLog).filter((p): p is ParsedChase => !!p).sort((a, b) => +a.at - +b.at)
  const firstByRef = new Map<string, Date>()
  for (const p of parsed) if (!firstByRef.has(p.ref)) firstByRef.set(p.ref, p.at)
  const runs = new Map<string, CpdSummaryRow[]>()
  const seen = new Set<string>()
  for (const p of parsed) {
    if (!cpdSummaryApplies(p.runDate)) continue
    const key = `${p.runDate}|${p.ref}|${p.stage}`
    if (seen.has(key)) continue
    seen.add(key)
    const first = firstByRef.get(p.ref)!
    const previously = cpdRunDate(first) < p.runDate
    const list = runs.get(p.runDate) ?? []
    list.push({ ref: p.ref, name: p.name, type: p.type, stage: summaryStage(p.stage, previously), whatNeeded: CPD_WHAT_NEEDED[p.type], since: cpdRunDate(first) })
    runs.set(p.runDate, list)
  }
  return [...runs.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([runDate, rows]) => ({ runDate, rows }))
}

// ---- Confirm actions ----

export const confirmActionTitle = (runDate: string) =>
  `Confirm CPD chase summary reviewed and being actioned - ${fmtRunDate(runDate)}`

export const confirmActionKey = (runDate: string, leaderEmail: string) => `cpd-summary-confirm:${runDate}:${lower(leaderEmail)}`
export const confirmAuditEntityId = (runDate: string, leaderEmail: string) => `${runDate}|${lower(leaderEmail)}`

export interface CpdSummaryConfirmation { runDate: string; leaderEmail: string; confirmedAt: Date; confirmedByUserId: string | null; confirmedByName: string }

export interface CpdConfirmAction {
  key: string
  runDate: string
  title: string
  leader: CpdSummaryLeader
  ownerUserIds: string[]
  chased: number
  confirmedAt: Date | null
  confirmedByName: string | null
  href: string
}

/**
 * One action per leader per run date that chased anyone (dedupes by key, so a
 * re-run on the same date never duplicates). Owned by that leader only.
 */
export function buildCpdConfirmActions(
  runs: { runDate: string; chased: number }[],
  userIdByEmail: ReadonlyMap<string, string>,
  confirmations: CpdSummaryConfirmation[],
): CpdConfirmAction[] {
  const conf = new Map<string, CpdSummaryConfirmation>()
  for (const c of [...confirmations].sort((a, b) => +a.confirmedAt - +b.confirmedAt)) {
    const k = confirmActionKey(c.runDate, c.leaderEmail)
    if (!conf.has(k)) conf.set(k, c)
  }
  const out = new Map<string, CpdConfirmAction>()
  for (const run of runs) {
    if (run.chased <= 0 || !cpdSummaryApplies(run.runDate)) continue
    for (const leader of CPD_SUMMARY_LEADERS) {
      const key = confirmActionKey(run.runDate, leader.email)
      if (out.has(key)) continue
      const userId = userIdByEmail.get(lower(leader.email))
      const c = conf.get(key)
      out.set(key, {
        key,
        runDate: run.runDate,
        title: confirmActionTitle(run.runDate),
        leader,
        ownerUserIds: userId ? [userId] : [],
        chased: run.chased,
        confirmedAt: c?.confirmedAt ?? null,
        confirmedByName: c?.confirmedByName ?? null,
        href: `${CPD_SUMMARY_HREF}#${run.runDate}`,
      })
    }
  }
  return [...out.values()]
}

/** Only the owning leader can confirm, once; Martin never. */
export function canConfirmCpdSummary(viewerEmail: string | null | undefined, action: Pick<CpdConfirmAction, "leader" | "confirmedAt">): boolean {
  const v = lower(viewerEmail)
  if (!v || v === CPD_CEO_EMAIL) return false
  return v === lower(action.leader.email) && action.confirmedAt == null
}

/** Weekly leadership cadence: unconfirmed actions are outstanding; confirmed ones drop off. */
export function cadenceOutstanding(actions: CpdConfirmAction[]): CpdConfirmAction[] {
  return actions.filter((a) => a.confirmedAt == null)
}
