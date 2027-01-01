// Stage 13: My actions outstanding 5 days -> RAID log. Pure and client-safe.
// The store (ageing-store.ts) executes the plan; this file decides everything.

import type { FeedArea } from "../feeds/registry-shared"
import {
  findDuplicates,
  isLive,
  isTerminal,
  normaliseTitle,
  validateDraft,
  type Level,
  type RaidDraft,
  type RaidItem,
} from "../raid/raid-shared"
import type { Person, RoutedCategory, RoutedItem, RoutingDirectory } from "./routing-shared"

export const OUTSTANDING_DAYS = 5
export const CEO_ESCALATION_DAYS = 10
export const AGEING_ACTOR = "System (My actions ageing)"
/** Weekly inputs are due the Monday after the Saturday week ending (end of the cadence chase window). */
export const WEEKLY_DUE_OFFSET_DAYS = 2
/** Stage 8: a payslip side is flagged 7 days after upload. */
export const PAYSLIP_DUE_OFFSET_DAYS = 7

export type AgeBasis = "due" | "created"
export type Stage = 0 | 1 | 2
export type Age = { basis: AgeBasis; from: string; days: number; outstanding: boolean; stage: Stage }

const DAY = 86_400_000
const dayStart = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)

export function addDays(iso: string, days: number): string {
  return new Date(dayStart(iso) + days * DAY).toISOString().slice(0, 10)
}

export function calendarDaysSince(fromIso: string, todayIso: string): number {
  return Math.floor((dayStart(todayIso) - dayStart(fromIso)) / DAY)
}

/**
 * Oversight queues (CEO payslip receipts, unconfirmable payslips) escalate to
 * Cosmin at 5 days but never to Martin: the CEO is the subject, not the owner.
 */
export function maxStage(item: Pick<RoutedItem, "oversightOnly">): Stage {
  return item.oversightOnly ? 1 : 2
}

/** Calendar days past the due date; with no due date, past when it became actionable. */
export function ageOf(item: Pick<RoutedItem, "dueDate" | "createdAt" | "oversightOnly">, todayIso: string): Age | null {
  const basis: AgeBasis | null = item.dueDate ? "due" : item.createdAt ? "created" : null
  if (!basis) return null
  const from = (basis === "due" ? item.dueDate : item.createdAt)!.slice(0, 10)
  const days = Math.max(0, calendarDaysSince(from, todayIso))
  const raw: Stage = days >= CEO_ESCALATION_DAYS ? 2 : days >= OUTSTANDING_DAYS ? 1 : 0
  return { basis, from, days, outstanding: days >= OUTSTANDING_DAYS, stage: Math.min(raw, maxStage(item)) as Stage }
}

/**
 * What the 5/10-day rule means for one item today. `days` = calendar days past
 * due (or since actionable); `escalated` = already raised to the RAID log.
 */
export function escalationStateLabel(days: number, escalated: boolean): string {
  if (days >= CEO_ESCALATION_DAYS) return `Further escalation at ${CEO_ESCALATION_DAYS} days`
  if (days >= OUTSTANDING_DAYS) return escalated ? "Escalated to RAID" : `Due for RAID escalation at ${OUTSTANDING_DAYS} days`
  return `Not yet due — escalates to RAID at ${OUTSTANDING_DAYS} days`
}

export function ageDaysLabel(days: number): string {
  return `Age ${days} day${days === 1 ? "" : "s"}`
}

export function ageLabel(a: Age): string {
  const since = a.basis === "due" ? `due ${a.from}` : `actionable since ${a.from}`
  return a.days === 0 ? since : `${a.days} day${a.days === 1 ? "" : "s"} · ${since}`
}

/**
 * Clock basis for items whose source has no explicit date. Weekly inputs are due
 * the Monday after their Saturday week ending; a daily takings entry is due that day.
 * Items that already carry dueDate/createdAt are left alone.
 */
export function stampDates(items: RoutedItem[], weekEnding: string | null): RoutedItem[] {
  return items.map((i) => {
    if (i.dueDate || i.createdAt) return i
    const parts = i.key.split(":")
    if (i.key.startsWith("takings-self-day:")) return { ...i, dueDate: parts[2] ?? null }
    const weekFromKey =
      i.key.startsWith("takings-self-week:") || i.key.startsWith("takings-manager:")
        ? parts[2]
        : i.key.startsWith("role-confirm:")
          ? parts[2]
          : i.key.startsWith("submission:")
            ? weekEnding
            : null
    return weekFromKey && /^\d{4}-\d{2}-\d{2}$/.test(weekFromKey)
      ? { ...i, dueDate: addDays(weekFromKey, WEEKLY_DUE_OFFSET_DAYS) }
      : i
  })
}

/** Attach each item's RAID link id (for the two-way link in My actions / oversight). */
export function attachLinks(items: RoutedItem[], links: ActionRaidLink[]): RoutedItem[] {
  const by = new Map(links.filter((l) => !l.closedByActionAt).map((l) => [l.actionKey, l.raidItemId]))
  return items.map((i) => (by.has(i.key) ? { ...i, raidItemId: by.get(i.key)! } : i))
}

/** Idempotency key: one RAID item per action, ever. */
export const actionLinkKey = (actionKey: string) => `my-actions:${actionKey}`

/**
 * Narrow, explicit exclusions. Everything else that is a My actions item or an
 * oversight-queue item ages.
 */
export function ageingExclusion(item: RoutedItem): string | null {
  if (item.key.startsWith("raid:")) return "Already a RAID item (RAID has its own escalation)"
  if (item.key.includes(":escalation") || item.key.includes(":raid-escalation"))
    return "Escalation copy of another action (the original action is aged)"
  return null
}

const AREA_BY_CATEGORY: Partial<Record<RoutedCategory, FeedArea>> = {
  Training: "training",
  HR: "people",
  Payslip: "people",
  Holiday: "people",
  Marketing: "customer",
}

/** Payroll, HR and leave are people-sensitive: one level more serious than ops items of the same age. */
const SENSITIVE: RoutedCategory[] = ["Payslip", "HR", "Holiday"]

/** Ageing items are always "high"; the escalation stage lives on action_raid_links.escalation_level. */
export function severityFor(item: RoutedItem, _age: Age): { severity: Level; impact: Level } {
  const sensitive = SENSITIVE.includes(item.category)
  return { severity: "high", impact: sensitive ? "high" : "medium" }
}

export type AgeingContext = { people: Person[]; dir: RoutingDirectory; todayIso: string }

/** RAID owner: the action owner; oversight queues -> HR lead; unrouted -> Cosmin. */
export function raidOwnerFor(item: RoutedItem, ctx: AgeingContext): Person | null {
  if (item.oversightOnly) return ctx.dir.hr ?? ctx.dir.coo
  if (item.unrouted || !item.ownerUserIds.length) return ctx.dir.coo
  return ctx.people.find((p) => p.userId === item.ownerUserIds[0]) ?? ctx.dir.coo
}

export function raidDraftFor(item: RoutedItem, age: Age, ctx: AgeingContext): RaidDraft | null {
  const owner = raidOwnerFor(item, ctx)
  if (!owner) return null
  const { severity, impact } = severityFor(item, age)
  const type = item.raidType ?? "I"
  const reviewDate = addDays(ctx.todayIso, 3)
  const decision: RaidDraft["decision"] = item.oversightOnly
    ? {
        needed: true,
        what: "HR: chase, or record how it was resolved (confirmed outside My actions, or waived by HR policy with reason). Never confirm on the person's behalf.",
        by: (ctx.dir.hr ?? owner).name,
        byDate: reviewDate,
      }
    : age.stage >= 2 && ctx.dir.coo
      ? { needed: true, what: `Outstanding ${age.days} days: decide how this is cleared`, by: ctx.dir.coo.name, byDate: reviewDate }
      : { needed: false }
  return {
    type,
    title: `Outstanding action: ${item.title}`.slice(0, 160),
    description:
      `${item.detail}. Routed to ${item.ownerLabel} (${item.reason}). ` +
      `Outstanding ${age.days} calendar days since ${age.basis === "due" ? "its due date" : "it became actionable"} ${age.from}. ` +
      `Auto-raised from My actions item ${item.key}${item.href ? ` (${item.href})` : ""}.`,
    ownerName: owner.name,
    ownerEmail: owner.email,
    area: AREA_BY_CATEGORY[item.category] ?? "ops",
    siteId: item.siteId,
    impact,
    severity,
    likelihood: type === "R" ? "high" : null,
    dueDate: addDays(ctx.todayIso, 7),
    reviewDate,
    source: { kind: "audit", detail: actionLinkKey(item.key) },
    links: { project: actionLinkKey(item.key) },
    nextAction: item.href ? `Complete the action in the app: ${item.href}` : "Complete the underlying action",
    decision,
  }
}

export type ActionRaidLink = {
  actionKey: string
  raidItemId: number
  escalationLevel: Stage
  /** Set when the job closed the RAID item because the action was completed. */
  closedByActionAt: string | null
}

export type AgeingOp =
  | { op: "create"; actionKey: string; draft: RaidDraft; stage: Stage }
  | { op: "link-existing"; actionKey: string; raidItemId: number; stage: Stage }
  /** Links to the RAID item created earlier in the same run for `primaryActionKey`. */
  | { op: "link-planned"; actionKey: string; primaryActionKey: string; stage: Stage }
  | { op: "escalate"; actionKey: string; raidItemId: number; from: Stage; to: Stage }
  | { op: "close"; actionKey: string; raidItemId: number }
  | { op: "settle"; actionKey: string; raidItemId: number }
  | { op: "reopen"; actionKey: string; raidItemId: number; stage: Stage }
  | { op: "warn-manual-close"; actionKey: string; raidItemId: number }
  | { op: "skip"; actionKey: string; reason: string }

export type AgedItem = { item: RoutedItem; age: Age }

/** The RAID item an action key already belongs to, without a link row (replay safety). */
function matchingOpenRaid(draft: RaidDraft, raid: RaidItem[]): RaidItem | null {
  const key = draft.source.kind === "audit" ? draft.source.detail : null
  const bySource = raid.find(
    (r) => isLive(r) && ((r.source.kind === "audit" && r.source.detail === key) || r.links.project === key),
  )
  if (bySource) return bySource
  const dup = findDuplicates(draft, raid.filter(isLive)).find((d) => d.strength === "block")
  return dup ? (raid.find((r) => r.id === dup.id) ?? null) : null
}

export function planAgeing(input: {
  items: RoutedItem[]
  links: ActionRaidLink[]
  raid: RaidItem[]
  ctx: AgeingContext
}): { ops: AgeingOp[]; aged: AgedItem[] } {
  const { items, links, raid, ctx } = input
  const linkBy = new Map(links.map((l) => [l.actionKey, l]))
  const raidBy = new Map(raid.map((r) => [r.id, r]))
  const ops: AgeingOp[] = []
  const aged: AgedItem[] = []
  const outstandingKeys = new Set<string>()
  const seen = new Set<string>()
  const plannedByTitle = new Map<string, string>()

  for (const item of items) {
    if (seen.has(item.key)) continue
    seen.add(item.key)
    if (ageingExclusion(item)) continue
    const age = ageOf(item, ctx.todayIso)
    if (!age) {
      ops.push({ op: "skip", actionKey: item.key, reason: "No due or created date: cannot age" })
      continue
    }
    if (!age.outstanding) continue
    outstandingKeys.add(item.key)
    aged.push({ item, age })

    const link = linkBy.get(item.key)
    const linked = link ? raidBy.get(link.raidItemId) : undefined
    if (link && linked) {
      if (isTerminal(linked.state)) {
        ops.push(
          link.closedByActionAt
            ? { op: "reopen", actionKey: item.key, raidItemId: linked.id, stage: age.stage }
            : { op: "warn-manual-close", actionKey: item.key, raidItemId: linked.id },
        )
      } else if (age.stage > link.escalationLevel) {
        ops.push({ op: "escalate", actionKey: item.key, raidItemId: linked.id, from: link.escalationLevel, to: age.stage })
      }
      continue
    }
    if (link) {
      // Linked once already: never raise a second RAID item for the same action.
      ops.push({ op: "skip", actionKey: item.key, reason: `Linked RAID item ${link.raidItemId} not loaded` })
      continue
    }

    const draft = raidDraftFor(item, age, ctx)
    if (!draft) {
      ops.push({ op: "skip", actionKey: item.key, reason: "No RAID owner resolvable (no HR lead or COO)" })
      continue
    }
    const errors = validateDraft(draft)
    if (errors.length) {
      ops.push({ op: "skip", actionKey: item.key, reason: `RAID draft invalid: ${errors.map((e) => e.field).join(", ")}` })
      continue
    }
    const existing = matchingOpenRaid(draft, raid)
    if (existing) {
      ops.push({ op: "link-existing", actionKey: item.key, raidItemId: existing.id, stage: age.stage })
      continue
    }
    // Two new items with the same title in one run would hit raid_items_live_title
    // on the second insert (21 Dec 2026 failure). Link the later one to the first.
    const titleKey = `${draft.type}|${normaliseTitle(draft.title)}`
    const primary = plannedByTitle.get(titleKey)
    if (primary) {
      ops.push({ op: "link-planned", actionKey: item.key, primaryActionKey: primary, stage: age.stage })
      continue
    }
    plannedByTitle.set(titleKey, item.key)
    ops.push({ op: "create", actionKey: item.key, draft, stage: age.stage })
  }

  for (const link of links) {
    if (outstandingKeys.has(link.actionKey) || link.closedByActionAt) continue
    const r = raidBy.get(link.raidItemId)
    if (!r) continue
    ops.push(isLive(r) ? { op: "close", actionKey: link.actionKey, raidItemId: r.id } : { op: "settle", actionKey: link.actionKey, raidItemId: r.id })
  }
  return { ops, aged }
}

// --- RAID transitions the job applies (bypass the manual close/retest gates on purpose) ---

export function closeForCompletedAction(item: RaidItem, actionKey: string, nowMs: number, actor = AGEING_ACTOR): RaidItem {
  const at = new Date(nowMs).toISOString()
  return {
    ...item,
    state: "closed",
    closure: {
      evidence: `Action completed (My actions ${actionKey})`,
      residual: "None: the underlying action was completed",
      retestOutcome: null,
      at,
      actor,
    },
    history: [...item.history, { at, actor, kind: "closed", from: item.state, to: "closed", reason: `Action completed (${actionKey})` }],
  }
}

export function reopenForAction(item: RaidItem, actionKey: string, nowMs: number, actor = AGEING_ACTOR): RaidItem {
  const at = new Date(nowMs).toISOString()
  return {
    ...item,
    state: "reopened",
    closure: null,
    history: [...item.history, { at, actor, kind: "transition", from: item.state, to: "reopened", reason: `Action outstanding again (${actionKey})` }],
  }
}

export function escalateForAge(item: RaidItem, to: Stage, days: number, nowMs: number, actor = AGEING_ACTOR): RaidItem {
  const at = new Date(nowMs).toISOString()
  const severity: Level = "high"
  const who = to >= 2 ? "Cosmin (COO), level 2" : "owner + Cosmin (ops)"
  return {
    ...item,
    severity,
    history: [...item.history, { at, actor, kind: "escalation", reason: `Action outstanding ${days} days: escalated to ${who}` }],
  }
}

/**
 * Explicit escalation items once a RAID link exists: stage 1 -> Cosmin (unless
 * already an owner), stage 2 -> Martin. This is the only way routine items reach Martin.
 */
export function escalationItems(aged: AgedItem[], links: ActionRaidLink[], dir: RoutingDirectory): RoutedItem[] {
  const linkBy = new Map(links.map((l) => [l.actionKey, l]))
  const out: RoutedItem[] = []
  for (const { item, age } of aged) {
    const link = linkBy.get(item.key)
    if (!link || link.closedByActionAt) continue
    const level = Math.min(link.escalationLevel, age.stage)
    const base = {
      category: item.category,
      href: `/raid/${link.raidItemId}`,
      siteId: item.siteId,
      rule: "escalation" as const,
      unrouted: false,
      escalated: true,
      overdue: true,
      dueDate: item.dueDate,
      createdAt: item.createdAt,
    }
    if (level >= 1 && dir.coo && !item.ownerUserIds.includes(dir.coo.userId)) {
      out.push({
        ...base,
        key: `${item.key}:raid-escalation:coo`,
        title: `Escalated: ${item.title}`,
        detail: `${item.ownerLabel} · outstanding ${age.days} days · RAID #${link.raidItemId}`,
        ownerUserIds: [dir.coo.userId],
        ownerLabel: dir.coo.name,
        reason: `Escalated to ops after ${OUTSTANDING_DAYS} days outstanding`,
      })
    }
    // Level 2 (CEO_ESCALATION_DAYS) stays with the COO: never routed to the CEO (Martin, 22 Dec 2026).
  }
  return out
}

export function summarisePlan(ops: AgeingOp[]) {
  const by = (k: AgeingOp["op"]) => ops.filter((o) => o.op === k).length
  return {
    create: by("create"),
    linkExisting: by("link-existing"),
    linkPlanned: by("link-planned"),
    escalate: by("escalate"),
    close: by("close"),
    settle: by("settle"),
    reopen: by("reopen"),
    warnManualClose: by("warn-manual-close"),
    skip: by("skip"),
  }
}
