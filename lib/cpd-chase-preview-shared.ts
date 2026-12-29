// CPD chase preview + run log — pure, read-only. Uses the same detection,
// cadence and recipient rules as the live chase (lib/cpd-chase-shared.ts), so
// the preview lists exactly who the next 08:00 UK run would chase. Nothing here
// sends email or changes timing.

import { PEOPLE_LEAD_EMAIL, TRAINING_LEAD_EMAIL } from "@/lib/ceo-chase-policy-shared"
import {
  ALL_CPD_KINDS,
  CPD_KINDS,
  CPD_WHAT_NEEDED,
  planCpdChase,
  routeCpdChase,
  type CpdFinding,
  type CpdFindingType,
  type CpdStage,
} from "@/lib/cpd-chase-shared"
import { CPD_SUMMARY_KIND, cpdRunDate, summaryStage, type CpdSummaryStage } from "@/lib/cpd-chase-summary-shared"

/** The daily run time in London (unchanged: 08:00 UK). */
export const CPD_RUN_HOUR_LONDON = 8

const londonHour = (d: Date) =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hour12: false }).format(d)) % 24

/** The next 08:00 London instant strictly after `now` (handles GMT and BST). */
export function nextCpdRunAt(now: Date): Date {
  const today = cpdRunDate(now)
  const at8 = (ymd: string) => {
    for (const utcHour of [7, 8]) {
      const d = new Date(`${ymd}T${String(utcHour).padStart(2, "0")}:00:00Z`)
      if (londonHour(d) === CPD_RUN_HOUR_LONDON) return d
    }
    return new Date(`${ymd}T08:00:00Z`)
  }
  const todayRun = at8(today)
  if (todayRun.getTime() > now.getTime()) return todayRun
  const tomorrow = new Date(`${today}T12:00:00Z`)
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  return at8(tomorrow.toISOString().slice(0, 10))
}

export type CpdChaseRouteKey = "luke" | "ravi"
export interface CpdChaseRoute { key: CpdChaseRouteKey; label: string; leadEmail: string }

export const CPD_ROUTES: Record<CpdChaseRouteKey, CpdChaseRoute> = {
  luke: { key: "luke", label: "Luke — HR / people", leadEmail: PEOPLE_LEAD_EMAIL },
  ravi: { key: "ravi", label: "Ravi — training / apprentice", leadEmail: TRAINING_LEAD_EMAIL },
}

/** Apprentice (training) cases sit with Ravi; every other person's case sits with Luke (HR). */
export function cpdChaseRouteFor(isApprentice: boolean): CpdChaseRoute {
  return isApprentice ? CPD_ROUTES.ravi : CPD_ROUTES.luke
}

export const CPD_FINDING_LABEL: Record<CpdFindingType, string> = {
  "plan-missing": "No development plan",
  "plan-review-overdue": "Monthly plan review overdue",
  "action-overdue": "Plan action overdue",
  "evidence-missing": "Evidence missing for completed action",
}

export const CPD_STAGE_TEXT: Record<CpdSummaryStage, string> = {
  first: "First chase",
  "re-chase": "Re-chase",
  escalation: "Escalation",
}

export interface CpdPreviewInput {
  finding: CpdFinding
  isApprentice: boolean
  firstActorChaseAt: Date | null
  lastActorChaseAt: Date | null
  lastEscalationAt: Date | null
  firstChaseAt: Date | null
}

export interface CpdPreviewItem {
  ref: string
  type: CpdFindingType
  label: string
  whatNeeded: string
  detail: string
  stage: CpdStage
  stageText: string
  emailTo: string
}

export interface CpdPreviewPerson {
  barberId: number
  name: string
  route: CpdChaseRoute
  items: CpdPreviewItem[]
}

/**
 * Who the run at `runAt` will chase: the same planCpdChase + routeCpdChase the
 * live run uses, grouped by person. Findings not due (cadence) are left out.
 */
export function buildCpdPreview(rows: CpdPreviewInput[], runAt: Date): CpdPreviewPerson[] {
  const byPerson = new Map<number, CpdPreviewPerson>()
  for (const r of rows) {
    const f = r.finding
    for (const stage of planCpdChase(r, runAt)) {
      const to = routeCpdChase(stage, f)
      if (!to) continue
      const s = summaryStage(stage, r.firstChaseAt != null)
      const person = byPerson.get(f.barberId) ?? { barberId: f.barberId, name: f.name, route: cpdChaseRouteFor(r.isApprentice), items: [] }
      person.items.push({
        ref: f.ref,
        type: f.type,
        label: CPD_FINDING_LABEL[f.type],
        whatNeeded: CPD_WHAT_NEEDED[f.type],
        detail: f.detail,
        stage,
        stageText: CPD_STAGE_TEXT[s],
        emailTo: to.to,
      })
      byPerson.set(f.barberId, person)
    }
  }
  return [...byPerson.values()].sort((a, b) => a.route.key.localeCompare(b.route.key) || a.name.localeCompare(b.name))
}

export function previewTotals(people: CpdPreviewPerson[]) {
  const items = people.flatMap((p) => p.items)
  return {
    people: people.length,
    chases: items.length,
    luke: people.filter((p) => p.route.key === "luke").length,
    ravi: people.filter((p) => p.route.key === "ravi").length,
  }
}

/** HR (owners + HR lead), the CPD leaders (Ravi, Luke, Cosmin) and leadership can view. */
export function canViewCpdChasePreview(u: { isHr: boolean; isLeader: boolean; canViewDashboard: boolean }): boolean {
  return u.isHr || u.isLeader || u.canViewDashboard
}

// --- Run log -----------------------------------------------------------------

export interface CpdLogRow { kind: string; recipient: string; subject: string; status: string; createdAt: Date }

export interface CpdRunLogEntry {
  sentAt: Date
  to: string
  kind: "chase" | "escalation" | "summary"
  personName: string | null
  ref: string | null
  findingLabel: string | null
  status: "sent" | "failed"
}

export interface CpdRunLog { runDate: string; entries: CpdRunLogEntry[]; sent: number; failed: number }

const KIND_TO_TYPE = new Map<string, { type: CpdFindingType; stage: CpdStage }>()
for (const [type, k] of Object.entries(CPD_KINDS) as [CpdFindingType, Record<CpdStage, string>][]) {
  KIND_TO_TYPE.set(k.actor, { type, stage: "actor" })
  KIND_TO_TYPE.set(k.escalation, { type, stage: "escalation" })
}

/** Every CPD email actually attempted (chases, escalations, leader summaries), grouped by London run date, newest first. */
export function buildCpdRunLog(log: CpdLogRow[]): CpdRunLog[] {
  const runs = new Map<string, CpdRunLogEntry[]>()
  for (const r of log) {
    const isChase = ALL_CPD_KINDS.includes(r.kind)
    if (!isChase && r.kind !== CPD_SUMMARY_KIND) continue
    const meta = KIND_TO_TYPE.get(r.kind)
    const m = isChase ? r.subject.match(/Development plan — (.+?) \[(cpd:[^\]]+)\]/) : null
    const entry: CpdRunLogEntry = {
      sentAt: r.createdAt,
      to: r.recipient,
      kind: !isChase ? "summary" : meta?.stage === "escalation" ? "escalation" : "chase",
      personName: m?.[1] ?? null,
      ref: m?.[2] ?? null,
      findingLabel: meta ? CPD_FINDING_LABEL[meta.type] : null,
      status: r.status === "sent" ? "sent" : "failed",
    }
    const day = cpdRunDate(r.createdAt)
    runs.set(day, [...(runs.get(day) ?? []), entry])
  }
  return [...runs.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([runDate, entries]) => {
      const sorted = [...entries].sort((a, b) => +a.sentAt - +b.sentAt)
      return { runDate, entries: sorted, sent: sorted.filter((e) => e.status === "sent").length, failed: sorted.filter((e) => e.status === "failed").length }
    })
}

/** "29 Dec 2026, 08:00" in UK time. */
export function fmtUkDateTime(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(d)
}
