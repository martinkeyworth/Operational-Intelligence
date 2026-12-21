// Reporting loop-back: pipeline + crawl data -> weekly functional report,
// owner cadence actions and board summary. Pure (no DB, no IO, no AI).
//
// Every count is derived from candidate / stage-event / action records and
// carries the IDs it was counted from, so it reconciles to the candidate list.
// No RAG wording: movement is shown next to overdue items as a balanced view.

import { addDaysIso, dayOfWeek, londonToday } from "@/lib/dates-shared"
import {
  APPROVER,
  CANDIDATE_TYPES,
  FOLLOW_UP_OWNERS,
  PIPELINE_STAGES,
  routeOutreach,
  type CandidateType,
  type PipelineStage,
} from "./pipeline-shared"

export const CRAWL_KINDS = ["barbers", "training", "apprenticeships"] as const
export type CrawlKind = (typeof CRAWL_KINDS)[number]

/** Muse weekly crawl schedule (Europe/London), as reported by Martin. */
export const CRAWL_SCHEDULE: Record<CrawlKind, string> = {
  barbers: "Mon 09:30",
  training: "Mon 10:00",
  apprenticeships: "Mon 11:00",
}

export type FunctionalArea = "Capacity" | "People" | "Training"
export const FUNCTIONAL_AREAS: readonly FunctionalArea[] = ["Capacity", "People", "Training"]

export type Person = { name: string; email: string }

export const AREA_OWNER: Record<FunctionalArea, Person> = {
  Capacity: { name: "Cosmin Șustăr", email: "cosmin@lessthanzerobarbers.com" },
  People: { name: "Luke Dilly", email: "luke@lessthanzerobarbers.com" },
  Training: { name: "Ravi Bhachoo", email: "ravi@lessthanzerobarbers.com" },
}

export const AREA_LABEL: Record<FunctionalArea, string> = {
  Capacity: "Capacity / Expansion",
  People: "People / HR",
  Training: "Training",
}

/** Barbers / chair opportunities -> Capacity + People; training, apprenticeship and employer leads -> Training. */
const AREAS_FOR_TYPE: Record<CandidateType, readonly FunctionalArea[]> = {
  "barber-chair": ["Capacity", "People"],
  "apprentice-placement": ["Training"],
  "training-prospect": ["Training"],
  "employer-academy": ["Training"],
}

/** null = candidate type not set; the candidate is reported as unassigned, never guessed into an area. */
export function areasForType(type: CandidateType | null | undefined): readonly FunctionalArea[] | null {
  return type && type in AREAS_FOR_TYPE ? AREAS_FOR_TYPE[type] : null
}

/** Monday of the Monday–Sunday week containing `iso` (week commencing, Europe/London dates). */
export function weekCommencing(iso: string): string {
  return addDaysIso(iso, -((dayOfWeek(iso) + 6) % 7))
}

/** London calendar date of an instant. */
export function londonDateOf(instant: string): string {
  return londonToday(new Date(instant))
}

export type TypeKey = CandidateType | "type-not-set"
export const TYPE_KEYS: readonly TypeKey[] = [...CANDIDATE_TYPES, "type-not-set"]

export type LoopbackCandidate = {
  id: string
  name: string
  candidateType: CandidateType | null
  stage: PipelineStage
  /** London date the candidate entered the pipeline. */
  createdOn: string
  sourceCrawl: CrawlKind | null
  /** Actual crawl run time; null when not supplied (never filled from the schedule). */
  crawlRunAt: string | null
  /** seen.json ID or source URL; null when not supplied. */
  sourceRef: string | null
  onboardingLoadedOn: string | null
  startDate: string | null
  previewSeed: boolean
}

export type StageEvent = {
  id: string
  candidateId: string
  from: PipelineStage | null
  to: PipelineStage
  /** London date of the movement. */
  on: string
}

export type ActionTrigger = "Interested" | "Interview" | "Hired"

export type OwnerAction = {
  id: string
  candidateId: string
  sourceEventId: string
  trigger: ActionTrigger
  title: string
  owners: Person[]
  dueOn: string
  dueRule: string
  completedOn: string | null
  /** Set when the candidate type is missing, so the owner sets it before acting. */
  flag: string | null
}

// --- Cadence actions --------------------------------------------------------

export const ACTION_RULES: Record<ActionTrigger, { titles: string[]; dueDays: number; dueRule: string }> = {
  Interested: { titles: ["Call candidate back"], dueDays: 2, dueRule: "2 days after the Interested reply" },
  Interview: { titles: ["Arrange and confirm interview"], dueDays: 3, dueRule: "3 days after moving to Interview" },
  Hired: {
    titles: [
      "Complete onboarding record (site, role, start date, employment type)",
      "Right to work check",
      "Confirm first shift with site manager",
    ],
    dueDays: 7,
    dueRule: "Start date if set, otherwise 7 days after Hired",
  },
}

const isMartin = (p: Person) => p.email.toLowerCase() === APPROVER.email

/**
 * Owners for a candidate's actions follow its reply mailbox: hr@ -> Luke + Cosmin,
 * training@ -> Ravi. Type not set -> the pipeline follow-up owners (Luke + Cosmin)
 * with a flag to set the type. Martin is never an action owner.
 */
export function actionOwners(type: CandidateType | null | undefined): { owners: Person[]; flag: string | null } {
  const route = routeOutreach(type)
  const owners = route
    ? route.replyOwners.map((o) => ({ name: o.name, email: o.email }))
    : FOLLOW_UP_OWNERS.map((o) => ({ name: o.name, email: o.email }))
  return {
    owners: owners.filter((o) => !isMartin(o)),
    flag: route ? null : "Candidate type not set — set it before acting (mailbox and reply owner depend on it).",
  }
}

/** Next owner actions for one stage movement. Deterministic IDs make re-runs idempotent. */
export function actionsForEvent(event: StageEvent, candidate: LoopbackCandidate): OwnerAction[] {
  if (event.to !== "Interested" && event.to !== "Interview" && event.to !== "Hired") return []
  const rule = ACTION_RULES[event.to]
  const { owners, flag } = actionOwners(candidate.candidateType)
  const dueOn =
    event.to === "Hired" && candidate.startDate ? candidate.startDate : addDaysIso(event.on, rule.dueDays)
  return rule.titles.map((title, i) => ({
    id: `${event.id}:${i + 1}`,
    candidateId: candidate.id,
    sourceEventId: event.id,
    trigger: event.to as ActionTrigger,
    title,
    owners,
    dueOn,
    dueRule: rule.dueRule,
    completedOn: null,
    flag,
  }))
}

export function deriveActions(candidates: LoopbackCandidate[], events: StageEvent[]): OwnerAction[] {
  const byId = new Map(candidates.map((c) => [c.id, c]))
  return events.flatMap((e) => {
    const c = byId.get(e.candidateId)
    return c ? actionsForEvent(e, c) : []
  })
}

/** Stalled = not completed and its due date has passed. */
export function isStalled(a: OwnerAction, today: string): boolean {
  return a.completedOn === null && a.dueOn < today
}

/** Cadence exceptions, one per stalled action, addressed to the action owners only. */
export function stalledExceptions(actions: OwnerAction[], today: string) {
  return actions
    .filter((a) => isStalled(a, today))
    .map((a) => ({
      actionId: a.id,
      candidateId: a.candidateId,
      title: a.title,
      owners: a.owners,
      dueOn: a.dueOn,
      daysOverdue: Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${a.dueOn}T12:00:00Z`)) / 86_400_000),
    }))
}

// --- Weekly report ----------------------------------------------------------

export type Counted = { count: number; ids: string[] }
const counted = (ids: string[]): Counted => ({ count: ids.length, ids: [...ids].sort() })

export type AreaWeek = {
  area: FunctionalArea
  owner: Person
  weekCommencing: string
  newByType: Record<TypeKey, Counted>
  newCandidates: Counted
  movements: Record<PipelineStage, Counted>
  opportunitiesFound: Counted
  hiresLoaded: Counted
  actionsDue: Counted
  actionsCompleted: Counted
  overdue: Counted
}

export type WeeklyLoopback = {
  weekCommencing: string
  areas: AreaWeek[]
  unassigned: { newCandidates: Counted; movements: Record<PipelineStage, Counted>; overdue: Counted }
  group: {
    newCandidates: Counted
    newByType: Record<TypeKey, Counted>
    newByCrawl: Record<CrawlKind | "not-from-crawl", Counted>
    movements: Record<PipelineStage, Counted>
    hiresLoaded: Counted
    overdue: Counted
  }
  reconciliation: { ok: boolean; checks: { label: string; ok: boolean; detail: string }[] }
}

function emptyBy<K extends string>(keys: readonly K[]): Record<K, string[]> {
  return Object.fromEntries(keys.map((k) => [k, [] as string[]])) as Record<K, string[]>
}
function countAll<K extends string>(m: Record<K, string[]>): Record<K, Counted> {
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, counted(v as string[])])) as Record<K, Counted>
}

export function weeklyLoopback(input: {
  candidates: LoopbackCandidate[]
  events: StageEvent[]
  actions: OwnerAction[]
  weekCommencing: string
  today: string
}): WeeklyLoopback {
  const wk = weekCommencing(input.weekCommencing)
  const inWeek = (d: string | null) => d !== null && weekCommencing(d) === wk
  const byId = new Map(input.candidates.map((c) => [c.id, c]))
  const areasOf = (candidateId: string) => areasForType(byId.get(candidateId)?.candidateType) ?? null

  const newThisWeek = input.candidates.filter((c) => inWeek(c.createdOn))
  const eventsThisWeek = input.events.filter((e) => inWeek(e.on) && byId.has(e.candidateId))
  const hires = input.candidates.filter((c) => inWeek(c.onboardingLoadedOn))
  const due = input.actions.filter((a) => inWeek(a.dueOn))
  const completed = input.actions.filter((a) => inWeek(a.completedOn))
  const overdue = input.actions.filter((a) => isStalled(a, input.today))

  const areas: AreaWeek[] = FUNCTIONAL_AREAS.map((area) => {
    const inArea = (candidateId: string) => areasOf(candidateId)?.includes(area) ?? false
    const newByType = emptyBy(TYPE_KEYS)
    const mine = newThisWeek.filter((c) => inArea(c.id))
    for (const c of mine) newByType[c.candidateType ?? "type-not-set"].push(c.id)
    const movements = emptyBy(PIPELINE_STAGES)
    for (const e of eventsThisWeek.filter((e) => inArea(e.candidateId))) movements[e.to].push(e.id)
    return {
      area,
      owner: AREA_OWNER[area],
      weekCommencing: wk,
      newByType: countAll(newByType),
      newCandidates: counted(mine.map((c) => c.id)),
      movements: countAll(movements),
      opportunitiesFound: counted(mine.filter((c) => c.sourceCrawl !== null).map((c) => c.id)),
      hiresLoaded: counted(hires.filter((c) => inArea(c.id)).map((c) => c.id)),
      actionsDue: counted(due.filter((a) => inArea(a.candidateId)).map((a) => a.id)),
      actionsCompleted: counted(completed.filter((a) => inArea(a.candidateId)).map((a) => a.id)),
      overdue: counted(overdue.filter((a) => inArea(a.candidateId)).map((a) => a.id)),
    }
  })

  const unassignedNew = newThisWeek.filter((c) => areasForType(c.candidateType) === null)
  const unassignedMoves = emptyBy(PIPELINE_STAGES)
  for (const e of eventsThisWeek.filter((e) => areasOf(e.candidateId) === null)) unassignedMoves[e.to].push(e.id)

  const groupByType = emptyBy(TYPE_KEYS)
  for (const c of newThisWeek) groupByType[c.candidateType ?? "type-not-set"].push(c.id)
  const groupByCrawl = emptyBy([...CRAWL_KINDS, "not-from-crawl"] as const)
  for (const c of newThisWeek) groupByCrawl[c.sourceCrawl ?? "not-from-crawl"].push(c.id)
  const groupMoves = emptyBy(PIPELINE_STAGES)
  for (const e of eventsThisWeek) groupMoves[e.to].push(e.id)

  const group = {
    newCandidates: counted(newThisWeek.map((c) => c.id)),
    newByType: countAll(groupByType),
    newByCrawl: countAll(groupByCrawl),
    movements: countAll(groupMoves),
    hiresLoaded: counted(hires.map((c) => c.id)),
    overdue: counted(overdue.map((a) => a.id)),
  }

  const sum = (r: Record<string, Counted>) => Object.values(r).reduce((n, c) => n + c.count, 0)
  const typedArea = (area: FunctionalArea, types: CandidateType[]) =>
    types.reduce((n, t) => n + group.newByType[t].count, 0) ===
    areas.find((a) => a.area === area)!.newCandidates.count
  const checks = [
    {
      label: "New candidates by type sum to the candidate list",
      ok: sum(group.newByType) === group.newCandidates.count,
      detail: `${sum(group.newByType)} by type vs ${group.newCandidates.count} candidates created in the week`,
    },
    {
      label: "New candidates by crawl sum to the candidate list",
      ok: sum(group.newByCrawl) === group.newCandidates.count,
      detail: `${sum(group.newByCrawl)} by crawl vs ${group.newCandidates.count}`,
    },
    {
      label: "Capacity and People each equal the barber-chair candidates",
      ok: typedArea("Capacity", ["barber-chair"]) && typedArea("People", ["barber-chair"]),
      detail: `barber-chair ${group.newByType["barber-chair"].count}; one person appears in both areas but once in the group total`,
    },
    {
      label: "Training equals apprenticeship + training + employer candidates",
      ok: typedArea("Training", ["apprentice-placement", "training-prospect", "employer-academy"]),
      detail: `Training ${areas.find((a) => a.area === "Training")!.newCandidates.count}`,
    },
    {
      label: "Candidates with type not set are reported, not assigned to an area",
      ok: unassignedNew.length === group.newByType["type-not-set"].count,
      detail: `${unassignedNew.length} type not set`,
    },
  ]

  return {
    weekCommencing: wk,
    areas,
    unassigned: { newCandidates: counted(unassignedNew.map((c) => c.id)), movements: countAll(unassignedMoves), overdue: counted([]) },
    group,
    reconciliation: { ok: checks.every((c) => c.ok), checks },
  }
}

/** Board-level summary for Martin: counts only, no candidate names, no actions addressed to him. */
export function boardSummary(r: WeeklyLoopback) {
  const moved = (m: Record<PipelineStage, Counted>) =>
    PIPELINE_STAGES.filter((s) => s !== "Connected").reduce((n, s) => n + m[s].count, 0)
  return {
    weekCommencing: r.weekCommencing,
    rows: r.areas.map((a) => ({
      area: AREA_LABEL[a.area],
      owner: a.owner.name,
      newCandidates: a.newCandidates.count,
      movedOn: moved(a.movements),
      hiresLoaded: a.hiresLoaded.count,
      overdueActions: a.overdue.count,
    })),
    groupNew: r.group.newCandidates.count,
    typeNotSet: r.group.newByType["type-not-set"].count,
  }
}
