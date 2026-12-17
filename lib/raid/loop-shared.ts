// Stage 11 weekly RAID loop: pack -> meeting -> minutes submission -> approval -> next pack.
// Pure, client-safe and tested. Submissions only ever create pending proposals; the RAID log
// changes only when a named human approves a proposal (which runs the normal RAID rules).

import type { RuleUser } from "../access-rules"
import { AREA_OWNERS, FEED_AREAS, type FeedArea } from "../feeds/registry-shared"
import {
  MINUTES_GRACE_DAYS,
  canonical,
  canChair,
  confirmOutcome,
  extractOutcomes,
  generateAgenda,
  hasFullMeetingAccess,
  meetingDateFor,
  snapshotAgenda,
  weekOf,
  type Agenda,
  type AgendaInput,
  type Outcome,
  type OutcomeKind,
  type RaidMeeting,
} from "./meeting-shared"
import {
  CEO,
  COO,
  dayMs,
  escalationFor,
  findDuplicates,
  isLive,
  isoDay,
  normaliseTitle,
  type RaidDraft,
  type RaidItem,
  type Result,
} from "./raid-shared"

const ISO = /^\d{4}-\d{2}-\d{2}$/
const isDate = (s: unknown): s is string => typeof s === "string" && ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
const blank = (s: unknown) => typeof s !== "string" || s.trim().length === 0
const addDays = (iso: string, n: number) => isoDay(Date.parse(`${iso}T00:00:00Z`) + n * dayMs)
const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "")
const MARIO = AREA_OWNERS.customer
const emailOf = (u: { email?: string | null }) => (u.email ?? "").trim().toLowerCase()

function fnv1a(s: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, "0")
}
export const contentHash = (v: unknown) => fnv1a(canonical(v))

// --- who does what ----------------------------------------------------------------

/** Intake sources. Each has its own secret and may only do what its scope allows. */
export type LoopSource = "martin-muse" | "cosmin-muse" | "mario-muse"
export type LoopScope = "pack" | "minutes"

export const LOOP_SOURCES: Record<LoopSource, { label: string; onBehalfOf: { name: string; email: string }; scopes: LoopScope[] }> = {
  "martin-muse": { label: "Martin's Muse", onBehalfOf: { name: CEO.name, email: CEO.email }, scopes: ["pack"] },
  "cosmin-muse": { label: "Cosmin's Muse", onBehalfOf: { name: COO.name, email: COO.email }, scopes: ["minutes"] },
  "mario-muse": { label: "Mario's Muse", onBehalfOf: { name: MARIO.name, email: MARIO.email }, scopes: ["minutes"] },
}
export const LOOP_SOURCE_IDS = Object.keys(LOOP_SOURCES) as LoopSource[]
export const isLoopSource = (s: unknown): s is LoopSource => typeof s === "string" && s in LOOP_SOURCES

/** Env var NAME holding a source's secret. Values are never in code, chat or logs. */
export const loopSecretEnv = (s: LoopSource) => `RAID_INTAKE_SECRET_${s.toUpperCase().replace(/-/g, "_")}`

/** Martin and Cosmin start packs in the app; Martin's Muse can also start one through intake. */
export const canGeneratePack = hasFullMeetingAccess
/** Cosmin (chair), Martin, and Mario can import structured minutes in the app. */
export const canImportMinutes = (u: RuleUser) => canChair(u) || (!!u.isCompany && emailOf(u) === MARIO.email)
export const canSeeLoop = canImportMinutes

// --- packs ------------------------------------------------------------------------

export type PackOrigin = "app" | "martin-muse"
export type PackTimeliness = "on-time" | "late"

export type OwnerRequest = { ownerName: string; ownerEmail: string; area: FeedArea; asks: { ref: string; title: string; ask: string }[] }

export type RaidPack = {
  /** Stable, human-quotable: PACK-<week>-v<version>. */
  id: string
  weekOf: string
  version: number
  supersedes: string | null
  origin: PackOrigin
  generatedBy: string
  onBehalfOf: string
  generatedAt: string
  timeliness: PackTimeliness
  agenda: Agenda
  ownerRequests: OwnerRequest[]
  synthetic?: boolean
}

/** Pack due by the end of Monday (the week start), the day before Tuesday's meeting. */
export const packDueBy = (week: string) => week
export const packTimeliness = (week: string, generatedAt: string): PackTimeliness => (generatedAt.slice(0, 10) <= packDueBy(week) ? "on-time" : "late")
export const packIdFor = (week: string, version: number) => `PACK-${week}-v${version}`

export function ownerRequestsFrom(agenda: Agenda): OwnerRequest[] {
  const owners = agenda.sections.find((s) => s.key === "owner-updates")?.entries ?? []
  return owners
    .filter((e) => e.area && e.ownerEmail && e.owner)
    .map((e) => ({
      ownerName: e.owner!,
      ownerEmail: e.ownerEmail!,
      area: e.area!,
      asks: (e.lines ?? []).filter((l) => l.mustUpdate).map((l) => ({ ref: l.ref, title: l.title, ask: l.mustUpdate! })),
    }))
}

export type LoopAuditAction =
  | "pack-generated"
  | "submission-received"
  | "submission-replayed"
  | "proposal-edited"
  | "proposal-approved"
  | "proposal-rejected"

export type LoopAudit = {
  at: string
  actor: string
  via: string
  onBehalfOf: string | null
  action: LoopAuditAction
  weekOf: string
  ref: string | null
  detail: string
}

/**
 * Builds a versioned pack. Regenerating in the same week makes a new version that supersedes
 * the last; earlier versions are kept unchanged.
 */
export function generatePack(
  items: RaidItem[],
  existing: RaidPack[],
  input: AgendaInput & { origin: PackOrigin; actor: string; onBehalfOf: string },
): Result<{ pack: RaidPack; audit: LoopAudit }> {
  if (blank(input.actor)) return { ok: false, error: "A named generator is required." }
  if (input.origin === "martin-muse" && input.onBehalfOf.trim().toLowerCase() !== CEO.name.toLowerCase())
    return { ok: false, error: "Martin's Muse can only generate a pack on Martin's behalf." }
  if (new Date(`${input.weekOf}T00:00:00Z`).getUTCDay() !== 1) return { ok: false, error: "Packs are for a Monday-starting week." }
  const prior = existing.filter((p) => p.weekOf === input.weekOf).sort((a, b) => b.version - a.version)[0]
  const version = (prior?.version ?? 0) + 1
  const agenda = snapshotAgenda(generateAgenda(items, input))
  const generatedAt = new Date(input.nowMs).toISOString()
  const pack: RaidPack = {
    id: packIdFor(input.weekOf, version),
    weekOf: input.weekOf,
    version,
    supersedes: prior?.id ?? null,
    origin: input.origin,
    generatedBy: input.actor.trim(),
    onBehalfOf: input.onBehalfOf.trim(),
    generatedAt,
    timeliness: packTimeliness(input.weekOf, generatedAt),
    agenda,
    ownerRequests: ownerRequestsFrom(agenda),
  }
  const via = input.origin === "martin-muse" ? LOOP_SOURCES["martin-muse"].label : "RAID app"
  const audit: LoopAudit = {
    at: generatedAt,
    actor: pack.generatedBy,
    via,
    onBehalfOf: pack.onBehalfOf,
    action: "pack-generated",
    weekOf: pack.weekOf,
    ref: pack.id,
    detail: `${pack.id} generated ${pack.timeliness} (checksum ${agenda.checksum}${pack.supersedes ? `, supersedes ${pack.supersedes}` : ""}).`,
  }
  return { ok: true, value: { pack, audit } }
}

export const latestPack = (packs: RaidPack[], week: string) => packs.filter((p) => p.weekOf === week).sort((a, b) => b.version - a.version)[0] ?? null

/** Plain-text pack for sharing into the meeting. */
export function exportPack(p: RaidPack): string {
  const a = p.agenda
  const out: string[] = [
    `# RAID meeting pack ${p.id}`,
    ``,
    `Week of ${p.weekOf}; meeting ${a.meetingDate}; chair ${COO.name}.`,
    `Generated ${p.generatedAt} by ${p.generatedBy} (${p.origin === "martin-muse" ? "Martin's Muse" : "RAID app"}, on behalf of ${p.onBehalfOf}); ${p.timeliness}.`,
    `Source: ${a.source}. As of: ${a.asOf}. Checksum: ${a.checksum}.${p.supersedes ? ` Supersedes ${p.supersedes}.` : ""}`,
    ``,
  ]
  for (const s of a.sections) {
    out.push(`## ${s.title} (${s.entries.length})`)
    if (!s.entries.length) out.push(`- Nothing this week.`)
    for (const e of s.entries) {
      out.push(`- ${e.ref ? `${e.ref} ` : ""}${e.title}${e.owner ? ` (${e.owner})` : ""}: ${e.detail}`)
      for (const l of e.lines ?? []) out.push(`  - ${l.ref} ${l.title}${l.mustUpdate ? `: ${l.mustUpdate}` : ""}`)
    }
    out.push(``)
  }
  out.push(`## Owner update requests`)
  for (const r of p.ownerRequests) {
    out.push(`- ${r.ownerName}: ${r.asks.length ? r.asks.map((x) => `${x.ref} (${x.ask})`).join("; ") : "no updates requested"}`)
  }
  out.push(``, `Submit minutes against pack ${p.id}.`)
  return out.join("\n")
}

// --- submissions + proposals -----------------------------------------------------------

export type ProposalKind = OutcomeKind | "update"
export const PROPOSAL_LABEL: Record<ProposalKind, string> = {
  decision: "Decision",
  action: "Action",
  "new-item": "New item",
  closure: "Closure",
  retest: "Retest",
  update: "Item update",
}
export type ProposalStatus = "pending" | "approved" | "rejected"
export type Approver = "chair" | "ceo"

export type Proposal = {
  id: string
  submissionId: number
  packId: string
  weekOf: string
  kind: ProposalKind
  ref: string | null
  fields: Record<string, string>
  original: Record<string, string>
  dedupeKey: string
  status: ProposalStatus
  submittedVia: string
  onBehalfOf: string
  createdAt: string
  edits: { at: string; actor: string; before: Record<string, string>; after: Record<string, string> }[]
  decidedBy: string | null
  decidedAt: string | null
  reason: string | null
  resultRef: string | null
  changed: string | null
}

export type SubmissionChannel = "intake" | "import"

export type Submission = {
  id: number
  packId: string
  weekOf: string
  channel: SubmissionChannel
  source: LoopSource | "in-app"
  submittedVia: string
  onBehalfOf: string
  externalId: string
  bodyHash: string
  minutesText: string
  minutesHash: string
  receivedAt: string
  proposalIds: string[]
}

export type LoopState = { packs: RaidPack[]; submissions: Submission[]; proposals: Proposal[]; audit: LoopAudit[] }
export const emptyLoop = (): LoopState => ({ packs: [], submissions: [], proposals: [], audit: [] })

/**
 * Intake / import contract (JSON):
 * { packId, submissionId, onBehalfOf, minutes,
 *   decisions: [{ ref, decision, decisionMaker, date, rationale, options? }],
 *   actions:   [{ ref, owner, due, text }],
 *   updates:   [{ ref, kind: "update"|"close"|"retest", note?, evidence?, residual?, result? }],
 *   newItems:  [{ type, area, owner, title, nextAction?, project?, strategy? }] }
 */
export type SubmissionPayload = {
  packId: string
  submissionId: string
  onBehalfOf: string
  minutes: string
  decisions: Record<string, unknown>[]
  actions: Record<string, unknown>[]
  updates: Record<string, unknown>[]
  newItems: Record<string, unknown>[]
}

export const MAX_PROPOSALS = 200
const REF = /^[RAID]-\d{3,}$/
const SUBMISSION_ID = /^[\w.:-]{1,100}$/

export type ProposalDraft = { kind: ProposalKind; ref: string | null; fields: Record<string, string> }

const mainText = (d: ProposalDraft) => d.fields.decision || d.fields.text || d.fields.title || d.fields.evidence || d.fields.note || ""
/** Content key shared by every source, so the same decision sent by either Muse collapses to one. */
export const proposalKey = (week: string, d: ProposalDraft) => `${week}|${d.kind}|${d.ref ?? d.fields.type ?? ""}|${normaliseTitle(mainText(d))}|${d.fields.due ?? d.fields.date ?? ""}`
const ref = (v: unknown) => {
  const s = str(v, 20).toUpperCase()
  return REF.test(s) ? s : null
}

export type ParsedSubmission = { payload: SubmissionPayload; drafts: ProposalDraft[]; rejected: { path: string; error: string }[] }

/** Validates and minimises a payload. Unknown fields are dropped; nothing is applied. */
export function parseSubmission(body: unknown, packs: RaidPack[], expectedOnBehalfOf: string | null): Result<ParsedSubmission> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Body must be a JSON object." }
  const b = body as Record<string, unknown>
  const packId = str(b.packId, 40)
  if (!packs.some((p) => p.id === packId)) return { ok: false, error: `Unknown pack "${packId || "(missing)"}". Submit against the pack used in the meeting.` }
  const submissionId = str(b.submissionId, 100)
  if (!SUBMISSION_ID.test(submissionId)) return { ok: false, error: "submissionId must be 1-100 characters of [A-Za-z0-9_.:-]." }
  const onBehalfOf = str(b.onBehalfOf, 60)
  if (blank(onBehalfOf)) return { ok: false, error: "onBehalfOf is required." }
  if (expectedOnBehalfOf && onBehalfOf.toLowerCase() !== expectedOnBehalfOf.toLowerCase())
    return { ok: false, error: `This source can only submit on behalf of ${expectedOnBehalfOf}.` }
  const minutes = typeof b.minutes === "string" ? b.minutes.slice(0, 100_000) : ""
  if (blank(minutes)) return { ok: false, error: "minutes text is required." }
  const list = (k: string) => (Array.isArray(b[k]) ? (b[k] as unknown[]) : b[k] === undefined ? [] : null)
  const lists = { decisions: list("decisions"), actions: list("actions"), updates: list("updates"), newItems: list("newItems") }
  for (const [k, v] of Object.entries(lists)) if (v === null) return { ok: false, error: `${k} must be an array.` }

  const drafts: ProposalDraft[] = []
  const rejected: { path: string; error: string }[] = []
  const take = (path: string, raw: unknown, build: (r: Record<string, unknown>) => ProposalDraft | string) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void rejected.push({ path, error: "must be an object" })
    const d = build(raw as Record<string, unknown>)
    if (typeof d === "string") rejected.push({ path, error: d })
    else drafts.push(d)
  }
  lists.decisions!.forEach((r, i) =>
    take(`decisions[${i}]`, r, (x) => {
      const d: ProposalDraft = {
        kind: "decision",
        ref: ref(x.ref),
        fields: {
          decision: str(x.decision),
          decisionMaker: str(x.decisionMaker, 60),
          date: str(x.date, 10),
          rationale: str(x.rationale),
          options: Array.isArray(x.options) ? x.options.map((o) => str(o, 200)).filter(Boolean).join("; ") : "",
        },
      }
      if (!d.ref) return "ref must be an item reference like I-003"
      if (blank(d.fields.decision)) return "decision is required"
      if (blank(d.fields.decisionMaker)) return "decisionMaker is required"
      if (!isDate(d.fields.date)) return "date must be YYYY-MM-DD"
      return d
    }),
  )
  lists.actions!.forEach((r, i) =>
    take(`actions[${i}]`, r, (x) => {
      const d: ProposalDraft = { kind: "action", ref: ref(x.ref), fields: { owner: str(x.owner, 60), due: str(x.due, 10), text: str(x.text) } }
      if (!d.ref) return "ref must be an item reference"
      if (blank(d.fields.owner)) return "owner is required"
      if (!isDate(d.fields.due)) return "due must be YYYY-MM-DD"
      if (blank(d.fields.text)) return "text is required"
      return d
    }),
  )
  lists.updates!.forEach((r, i) =>
    take(`updates[${i}]`, r, (x): string | ProposalDraft => {
      const k = str(x.kind, 10).toLowerCase()
      const at = ref(x.ref)
      if (!at) return "ref must be an item reference"
      if (k === "close") return { kind: "closure", ref: at, fields: { evidence: str(x.evidence), residual: str(x.residual), retestOutcome: str(x.result, 10).toLowerCase() } }
      if (k === "retest") return { kind: "retest", ref: at, fields: { result: str(x.result, 10).toLowerCase(), evidence: str(x.evidence) } }
      if (k === "update") return blank(x.note) ? "note is required for an update" : { kind: "update", ref: at, fields: { note: str(x.note) } }
      return "kind must be update, close or retest"
    }),
  )
  lists.newItems!.forEach((r, i) =>
    take(`newItems[${i}]`, r, (x) => {
      const d: ProposalDraft = {
        kind: "new-item",
        ref: null,
        fields: {
          type: str(x.type, 12),
          area: str(x.area, 20).toLowerCase(),
          owner: str(x.owner, 60),
          title: str(x.title, 200),
          nextAction: str(x.nextAction, 500),
          project: str(x.project, 100),
          strategy: x.strategy === true ? "yes" : "",
        },
      }
      if (blank(d.fields.title)) return "title is required"
      if (!FEED_AREAS.includes(d.fields.area as FeedArea)) return `area must be one of ${FEED_AREAS.join(", ")}`
      return d
    }),
  )
  if (drafts.length > MAX_PROPOSALS) return { ok: false, error: `At most ${MAX_PROPOSALS} proposals per submission.` }
  return {
    ok: true,
    value: {
      payload: { packId, submissionId, onBehalfOf, minutes, decisions: lists.decisions as never, actions: lists.actions as never, updates: lists.updates as never, newItems: lists.newItems as never },
      drafts,
      rejected,
    },
  }
}

/** Turns line-grammar minutes (DECISION:/ACTION:/NEW:/CLOSE:/RETEST:) into the same payload, for in-app import. */
export function payloadFromMinutesText(text: string, packId: string, submissionId: string, onBehalfOf: string): SubmissionPayload {
  const outs = extractOutcomes(text, 0)
  const pick = (k: OutcomeKind) => outs.filter((o) => o.kind === k)
  return {
    packId,
    submissionId,
    onBehalfOf,
    minutes: text,
    decisions: pick("decision").map((o) => ({ ref: o.ref, decision: o.fields.decision, decisionMaker: o.fields.decisionMaker, date: o.fields.date, rationale: o.fields.rationale, options: o.fields.options ? o.fields.options.split(";") : undefined })),
    actions: pick("action").map((o) => ({ ref: o.ref, owner: o.fields.owner, due: o.fields.due, text: o.fields.text })),
    updates: [
      ...pick("closure").map((o) => ({ ref: o.ref, kind: "close", evidence: o.fields.evidence, residual: o.fields.residual, result: o.fields.retestOutcome })),
      ...pick("retest").map((o) => ({ ref: o.ref, kind: "retest", result: o.fields.result, evidence: o.fields.evidence })),
    ],
    newItems: pick("new-item").map((o) => ({ type: o.fields.type, area: o.fields.area, owner: o.fields.owner, title: o.fields.title, nextAction: o.fields.nextAction, project: o.fields.project })),
  }
}

export type SubmitMeta = { channel: SubmissionChannel; source: LoopSource | "in-app"; submittedVia: string; actor: string; nowMs: number }

export type SubmitResult = {
  state: LoopState
  submission: Submission
  /** True when this exact submission was already received: the originals come back, nothing is added. */
  replay: boolean
  created: Proposal[]
  /** Proposals that already existed (from any source) and were returned instead of re-created. */
  originals: Proposal[]
  minutesDuplicate: boolean
}

/**
 * Records a submission as pending proposals. Idempotent: the same source + submissionId with the
 * same content returns the original; the same content under a new id (or from the other Muse)
 * returns the existing proposals rather than adding copies. Never touches the RAID log.
 */
export function submitMinutes(state: LoopState, parsed: ParsedSubmission, meta: SubmitMeta): Result<SubmitResult> {
  const { payload, drafts } = parsed
  const pack = state.packs.find((p) => p.id === payload.packId)
  if (!pack) return { ok: false, error: "Unknown pack." }
  const bodyHash = contentHash({ ...payload, submissionId: undefined })
  const same = state.submissions.find((s) => s.source === meta.source && s.externalId === payload.submissionId)
  if (same) {
    if (same.bodyHash !== bodyHash) return { ok: false, error: `submissionId ${payload.submissionId} was already used for different content. Use a new submissionId.` }
    const originals = state.proposals.filter((p) => same.proposalIds.includes(p.id))
    const audit: LoopAudit = { at: new Date(meta.nowMs).toISOString(), actor: meta.actor, via: meta.submittedVia, onBehalfOf: payload.onBehalfOf, action: "submission-replayed", weekOf: pack.weekOf, ref: pack.id, detail: `Resubmission of ${payload.submissionId} returned the originals; nothing applied.` }
    return { ok: true, value: { state: { ...state, audit: [...state.audit, audit] }, submission: same, replay: true, created: [], originals, minutesDuplicate: true } }
  }
  const minutesHash = contentHash(payload.minutes.replace(/\s+/g, " ").trim().toLowerCase())
  const minutesDuplicate = state.submissions.some((s) => s.weekOf === pack.weekOf && s.minutesHash === minutesHash)
  const at = new Date(meta.nowMs).toISOString()
  const id = Math.max(0, ...state.submissions.map((s) => s.id)) + 1
  const byKey = new Map(state.proposals.filter((p) => p.status !== "rejected").map((p) => [p.dedupeKey, p]))
  const created: Proposal[] = []
  const originals: Proposal[] = []
  for (const d of drafts) {
    const key = proposalKey(pack.weekOf, d)
    const prior = byKey.get(key)
    if (prior) {
      if (!originals.includes(prior)) originals.push(prior)
      continue
    }
    const p: Proposal = {
      id: `P-${pack.weekOf.replace(/-/g, "")}-${contentHash(key).slice(0, 6)}`,
      submissionId: id,
      packId: pack.id,
      weekOf: pack.weekOf,
      kind: d.kind,
      ref: d.ref,
      fields: d.fields,
      original: d.fields,
      dedupeKey: key,
      status: "pending",
      submittedVia: meta.submittedVia,
      onBehalfOf: payload.onBehalfOf,
      createdAt: at,
      edits: [],
      decidedBy: null,
      decidedAt: null,
      reason: null,
      resultRef: null,
      changed: null,
    }
    byKey.set(key, p)
    created.push(p)
  }
  const submission: Submission = {
    id,
    packId: pack.id,
    weekOf: pack.weekOf,
    channel: meta.channel,
    source: meta.source,
    submittedVia: meta.submittedVia,
    onBehalfOf: payload.onBehalfOf,
    externalId: payload.submissionId,
    bodyHash,
    minutesText: payload.minutes,
    minutesHash,
    receivedAt: at,
    proposalIds: [...created, ...originals].map((p) => p.id),
  }
  const audit: LoopAudit = {
    at,
    actor: meta.actor,
    via: meta.submittedVia,
    onBehalfOf: payload.onBehalfOf,
    action: "submission-received",
    weekOf: pack.weekOf,
    ref: pack.id,
    detail: `${meta.channel === "intake" ? "Intake" : "Import"} ${payload.submissionId}: ${created.length} new pending, ${originals.length} already pending/decided${minutesDuplicate ? ", minutes text already received" : ""}. Nothing applied.`,
  }
  return {
    ok: true,
    value: { state: { ...state, submissions: [...state.submissions, submission], proposals: [...state.proposals, ...created], audit: [...state.audit, audit] }, submission, replay: false, created, originals, minutesDuplicate },
  }
}

// --- approval ----------------------------------------------------------------------------

/** Martin approves strategy items and anything escalated to him; Cosmin (or Martin) the rest. */
export function requiredApprover(p: Proposal, items: RaidItem[], nowMs: number): Approver {
  if (p.kind === "new-item") return p.fields.area === "strategy" || p.fields.strategy === "yes" ? "ceo" : "chair"
  const item = items.find((i) => i.ref === p.ref)
  if (!item) return "chair"
  return item.area === "strategy" || escalationFor(item, nowMs).level === 2 ? "ceo" : "chair"
}

export function canApprove(u: RuleUser, p: Proposal, items: RaidItem[], nowMs: number): boolean {
  if (!u.isCompany) return false
  const e = emailOf(u)
  if (e === CEO.email) return true
  return requiredApprover(p, items, nowMs) === "chair" && e === COO.email
}

export type DedupeWarning = { level: "block" | "warn"; message: string }

/** Shown beside each pending proposal so the approver sees clashes before applying anything. */
export function dedupeWarnings(p: Proposal, items: RaidItem[], all: Proposal[]): DedupeWarning[] {
  const out: DedupeWarning[] = []
  const item = p.ref ? items.find((i) => i.ref === p.ref) : null
  if (p.kind !== "new-item" && !item) out.push({ level: "block", message: `No RAID item ${p.ref ?? "(missing ref)"}.` })
  if (p.kind === "new-item") {
    for (const m of findDuplicates(draftFor(p) as RaidDraft, items)) out.push({ level: m.strength, message: `Possible duplicate of ${m.ref} "${m.title}" (${m.why.toLowerCase()}).` })
  }
  if (item) {
    const t = normaliseTitle(p.fields.text ?? "")
    if (p.kind === "action" && item.actions.some((a) => !a.done && normaliseTitle(a.text) === t)) out.push({ level: "block", message: `${item.ref} already has this open action.` })
    if (p.kind === "action" && !isLive(item)) out.push({ level: "block", message: `${item.ref} is closed.` })
    if (p.kind === "decision" && item.decisions.some((d) => normaliseTitle(d.decision) === normaliseTitle(p.fields.decision))) out.push({ level: "block", message: `${item.ref} already has this decision.` })
    if (p.kind === "closure" && item.state === "closed") out.push({ level: "block", message: `${item.ref} is already closed.` })
    if (item.state === "merged") out.push({ level: "block", message: `${item.ref} was merged into another item.` })
  }
  const clash = all.filter((o) => o.id !== p.id && o.status === "pending" && o.ref && o.ref === p.ref && o.kind === p.kind)
  for (const c of clash) out.push({ level: "warn", message: `Another pending ${PROPOSAL_LABEL[c.kind].toLowerCase()} for ${c.ref}: ${c.id}.` })
  return out
}

const EDITABLE: Record<ProposalKind, string[]> = {
  decision: ["decision", "decisionMaker", "date", "rationale", "options"],
  action: ["owner", "due", "text"],
  "new-item": ["type", "area", "owner", "title", "nextAction", "project", "strategy"],
  closure: ["evidence", "residual", "retestOutcome"],
  retest: ["result", "evidence"],
  update: ["note"],
}
export const editableFields = (k: ProposalKind) => EDITABLE[k]

export function editProposal(state: LoopState, id: string, patch: Record<string, string>, actor: string, nowMs: number): Result<{ state: LoopState; proposal: Proposal }> {
  const p = state.proposals.find((x) => x.id === id)
  if (!p) return { ok: false, error: "Proposal not found." }
  if (p.status !== "pending") return { ok: false, error: `Already ${p.status}; it can't be edited.` }
  if (blank(actor)) return { ok: false, error: "A named editor is required." }
  const allowed = EDITABLE[p.kind]
  const bad = Object.keys(patch).filter((k) => !allowed.includes(k))
  if (bad.length) return { ok: false, error: `Can't edit ${bad.join(", ")} on a ${PROPOSAL_LABEL[p.kind].toLowerCase()}.` }
  const after = { ...p.fields, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, String(v).trim().slice(0, 2000)])) }
  if (canonical(after) === canonical(p.fields)) return { ok: false, error: "Nothing changed." }
  const at = new Date(nowMs).toISOString()
  const proposal: Proposal = { ...p, fields: after, edits: [...p.edits, { at, actor, before: p.fields, after }] }
  const changed = Object.keys(patch).filter((k) => p.fields[k] !== after[k])
  const audit: LoopAudit = { at, actor, via: "RAID app", onBehalfOf: null, action: "proposal-edited", weekOf: p.weekOf, ref: p.id, detail: `Edited ${changed.join(", ")} before approval.` }
  return { ok: true, value: { state: { ...state, proposals: state.proposals.map((x) => (x.id === id ? proposal : x)), audit: [...state.audit, audit] }, proposal } }
}

export function rejectProposal(state: LoopState, id: string, actor: string, reason: string, nowMs: number): Result<{ state: LoopState; proposal: Proposal }> {
  const p = state.proposals.find((x) => x.id === id)
  if (!p) return { ok: false, error: "Proposal not found." }
  if (p.status !== "pending") return { ok: false, error: `Already ${p.status}.` }
  if (blank(reason)) return { ok: false, error: "Say why it's being rejected." }
  const at = new Date(nowMs).toISOString()
  const proposal: Proposal = { ...p, status: "rejected", decidedBy: actor, decidedAt: at, reason: reason.trim() }
  const audit: LoopAudit = { at, actor, via: "RAID app", onBehalfOf: null, action: "proposal-rejected", weekOf: p.weekOf, ref: p.id, detail: `Rejected (${reason.trim()}). Submitted via ${p.submittedVia} for ${p.onBehalfOf}. RAID log unchanged.` }
  return { ok: true, value: { state: { ...state, proposals: state.proposals.map((x) => (x.id === id ? proposal : x)), audit: [...state.audit, audit] }, proposal } }
}

function toOutcome(p: Proposal): Outcome {
  const kind: OutcomeKind = p.kind === "update" ? "action" : p.kind
  return { id: p.id, kind, minutesId: p.submissionId, line: 0, raw: `${PROPOSAL_LABEL[p.kind]} via ${p.submittedVia} (${p.id})`, ref: p.ref, fields: p.fields, status: "proposed", resolvedBy: null, resolvedAt: null, note: null, resultRef: null }
}

function draftFor(p: Proposal) {
  return { type: ({ r: "R", risk: "R", a: "A", assumption: "A", i: "I", issue: "I", d: "D", dependency: "D" } as Record<string, RaidDraft["type"]>)[p.fields.type?.trim().toLowerCase() ?? ""], title: p.fields.title ?? "", source: { kind: "meeting", detail: p.id }, ownerEmail: AREA_OWNERS[p.fields.area as FeedArea]?.email ?? "", area: p.fields.area as FeedArea }
}

export type Approval = { state: LoopState; proposal: Proposal; before: RaidItem | null; after: RaidItem | null; draft: RaidDraft | null; warnings: DedupeWarning[] }

/**
 * The only way a submission reaches the log. Requires the right approver, the meeting recorded
 * as held, and no blocking duplicate; then runs the normal RAID rule and audits who did what.
 */
export function approveProposal(
  state: LoopState,
  id: string,
  ctx: { meeting: RaidMeeting | null; items: RaidItem[]; approver: RuleUser & { name: string }; nowMs: number; createAnyway?: boolean },
): Result<Approval> {
  const p = state.proposals.find((x) => x.id === id)
  if (!p) return { ok: false, error: "Proposal not found." }
  if (p.status !== "pending") return { ok: false, error: `Already ${p.status}.` }
  if (!canApprove(ctx.approver, p, ctx.items, ctx.nowMs))
    return { ok: false, error: requiredApprover(p, ctx.items, ctx.nowMs) === "ceo" ? "This is an escalated or strategy item: only Martin can approve it." : "Only Cosmin (chair) or Martin can approve." }
  if (!ctx.meeting || ctx.meeting.weekOf !== p.weekOf || !ctx.meeting.heldAt) return { ok: false, error: `Record the w/c ${p.weekOf} meeting as held before approving its minutes.` }
  const warnings = dedupeWarnings(p, ctx.items, state.proposals)
  // Blocking clashes always stop approval; "warn" matches on a new item need createAnyway (checked by the RAID rule).
  const blocking = warnings.find((w) => w.level === "block")
  if (blocking) return { ok: false, error: `Resolve before approving: ${blocking.message}` }
  const at = new Date(ctx.nowMs).toISOString()
  const tag = `[${p.id} via ${p.submittedVia} for ${p.onBehalfOf}, approved by ${ctx.approver.name}]`
  let before: RaidItem | null = null
  let after: RaidItem | null = null
  let draft: RaidDraft | null = null
  let resultRef: string | null = null

  if (p.kind === "update") {
    const item = ctx.items.find((i) => i.ref === p.ref)!
    before = item
    after = { ...item, history: [...item.history, { at, actor: ctx.approver.name, kind: "edit", reason: `${tag} Owner update: ${p.fields.note}` }] }
    resultRef = item.ref
  } else {
    const meeting: RaidMeeting = { ...ctx.meeting, outcomes: [toOutcome(p)] }
    const r = confirmOutcome(meeting, p.id, ctx.items, ctx.approver.name, ctx.nowMs, { createAnyway: ctx.createAnyway })
    if (!r.ok) return r
    if (r.value.outcome.status !== "confirmed") return { ok: false, error: `Resolve before approving: ${r.value.outcome.note}` }
    before = r.value.before
    draft = r.value.draft
    if (r.value.after) {
      const h = r.value.after.history
      const last = h[h.length - 1]
      after = { ...r.value.after, history: [...h.slice(0, -1), { ...last, reason: `${tag} ${last.reason.replace(/^\[RAID meeting w\/c [^\]]+\]\s*/, "")}` }] }
    }
    if (draft) draft = { ...draft, description: `${tag} ${draft.description}` }
    resultRef = r.value.outcome.resultRef
  }
  const changed =
    p.kind === "new-item" ? `New ${draft?.type ?? ""} item "${draft?.title ?? p.fields.title}" in ${p.fields.area}` : `${PROPOSAL_LABEL[p.kind]} applied to ${p.ref}`
  const proposal: Proposal = { ...p, status: "approved", decidedBy: ctx.approver.name, decidedAt: at, resultRef, changed }
  const audit: LoopAudit = {
    at,
    actor: ctx.approver.name,
    via: "RAID app",
    onBehalfOf: null,
    action: "proposal-approved",
    weekOf: p.weekOf,
    ref: p.id,
    detail: `${changed}. Submitted via ${p.submittedVia} on behalf of ${p.onBehalfOf}${p.edits.length ? `, edited ${p.edits.length}x before approval` : ""}.`,
  }
  return {
    ok: true,
    value: { state: { ...state, proposals: state.proposals.map((x) => (x.id === id ? proposal : x)), audit: [...state.audit, audit] }, proposal, before, after, draft, warnings },
  }
}

// --- full-loop cadence proof -------------------------------------------------------------

/** Pending proposals must be decided within this many days of submission. */
export const APPROVAL_GRACE_DAYS = 2

export type StageStatus = "done" | "late" | "missing" | "pending" | "upcoming" | "n/a"
export type LoopExceptionKind = "pack-missing" | "pack-late" | "meeting-missed" | "meeting-late" | "minutes-missing" | "minutes-late" | "approval-overdue" | "not-carried"
export const LOOP_EXCEPTION_LABEL: Record<LoopExceptionKind, string> = {
  "pack-missing": "No pack generated",
  "pack-late": "Pack generated late",
  "meeting-missed": "Meeting not held",
  "meeting-late": "Meeting held late",
  "minutes-missing": "No minutes submitted",
  "minutes-late": "Minutes submitted late",
  "approval-overdue": "Proposals awaiting approval",
  "not-carried": "Approved outcomes missing from next pack",
}
export type LoopException = { weekOf: string; kind: LoopExceptionKind; detail: string; routeTo: string[] }

export type LoopWeek = {
  weekOf: string
  meetingDate: string
  pack: { status: StageStatus; id: string | null; by: string | null; at: string | null }
  meeting: { status: StageStatus; heldOn: string | null; chair: string }
  minutes: { status: StageStatus; via: string[]; at: string | null }
  approval: { status: StageStatus; pending: number; approved: number; rejected: number }
  carried: { status: StageStatus; missing: string[] }
  exceptions: LoopException[]
}

const ROUTE = [COO.email, CEO.email]

function refsIn(a: Agenda) {
  const live = new Set<string>()
  for (const s of a.sections) for (const e of s.entries) {
    if (e.ref) live.add(e.ref)
    for (const l of e.lines ?? []) live.add(l.ref)
  }
  return live
}

/** One row per week, newest first: pack -> meeting -> minutes -> approval -> next pack, with exceptions. */
export function loopProof(state: LoopState, meetings: RaidMeeting[], fromWeek: string, nowMs: number): LoopWeek[] {
  const today = isoDay(nowMs)
  const current = weekOf(nowMs)
  const out: LoopWeek[] = []
  for (let w = weekOf(Date.parse(`${fromWeek}T12:00:00Z`)); w <= current; w = addDays(w, 7)) {
    const ex: LoopException[] = []
    const push = (kind: LoopExceptionKind, detail: string) => ex.push({ weekOf: w, kind, detail, routeTo: ROUTE })
    const meetingDate = meetingDateFor(w)
    const firstPack = state.packs.filter((p) => p.weekOf === w).sort((a, b) => a.version - b.version)[0] ?? null
    const pack = latestPack(state.packs, w)
    let packStatus: StageStatus
    if (firstPack) packStatus = firstPack.timeliness === "on-time" ? "done" : "late"
    else packStatus = today > packDueBy(w) ? "missing" : "upcoming"
    if (packStatus === "missing") push("pack-missing", `No pack was generated for w/c ${w} (due ${packDueBy(w)}).`)
    if (packStatus === "late") push("pack-late", `${firstPack!.id} generated ${firstPack!.generatedAt.slice(0, 10)}, after ${packDueBy(w)}.`)

    const m = meetings.find((x) => x.weekOf === w) ?? null
    const heldOn = m?.heldAt?.slice(0, 10) ?? null
    let meetStatus: StageStatus
    if (heldOn) meetStatus = heldOn <= meetingDate ? "done" : "late"
    else meetStatus = today > meetingDate ? "missing" : "upcoming"
    if (meetStatus === "missing") push("meeting-missed", `Meeting due ${meetingDate} not recorded as held by ${COO.name}.`)
    if (meetStatus === "late") push("meeting-late", `Held ${heldOn}, after ${meetingDate}.`)

    const subs = state.submissions.filter((s) => s.weekOf === w).sort((a, b) => (a.receivedAt < b.receivedAt ? -1 : 1))
    const first = subs[0] ?? null
    let minStatus: StageStatus = "upcoming"
    if (heldOn) {
      const dueBy = addDays(heldOn, MINUTES_GRACE_DAYS)
      if (first) minStatus = first.receivedAt.slice(0, 10) <= dueBy ? "done" : "late"
      else minStatus = today > dueBy ? "missing" : "pending"
      if (minStatus === "missing") push("minutes-missing", `No minutes submitted by Cosmin's or Mario's Muse by ${dueBy}.`)
      if (minStatus === "late") push("minutes-late", `First minutes ${first!.receivedAt.slice(0, 10)}, after ${dueBy}.`)
    } else if (meetStatus === "missing") minStatus = "n/a"

    const props = state.proposals.filter((p) => p.weekOf === w)
    const pending = props.filter((p) => p.status === "pending")
    const approvedP = props.filter((p) => p.status === "approved")
    const overdue = pending.filter((p) => today > addDays(p.createdAt.slice(0, 10), APPROVAL_GRACE_DAYS))
    let apprStatus: StageStatus = first ? (pending.length ? (overdue.length ? "late" : "pending") : "done") : minStatus === "n/a" ? "n/a" : "upcoming"
    if (overdue.length) push("approval-overdue", `${overdue.length} proposal${overdue.length === 1 ? "" : "s"} pending more than ${APPROVAL_GRACE_DAYS} days.`)

    const next = latestPack(state.packs, addDays(w, 7))
    let carStatus: StageStatus = "upcoming"
    const missing: string[] = []
    if (approvedP.length) {
      if (!next) carStatus = today > packDueBy(addDays(w, 7)) ? "missing" : "pending"
      else {
        const refs = refsIn(next.agenda)
        for (const p of approvedP) {
          const target = p.kind === "new-item" ? null : p.ref
          if (next.generatedAt < (p.decidedAt ?? "")) missing.push(`${p.id} approved after ${next.id} was generated`)
          else if (target && p.kind !== "closure" && !refs.has(target)) missing.push(`${p.id} (${target}) not in ${next.id}`)
          else if (target && p.kind === "closure" && refs.has(target) && next.agenda.sections.find((s) => s.key === "owner-updates")?.entries.some((e) => e.lines?.some((l) => l.ref === target)))
            missing.push(`${p.id}: ${target} still live in ${next.id}`)
        }
        carStatus = missing.length ? "late" : "done"
      }
      if (carStatus === "missing" || missing.length) push("not-carried", missing.length ? missing.join("; ") : `No w/c ${addDays(w, 7)} pack to carry ${approvedP.length} approved outcome(s).`)
    } else if (apprStatus === "done" && first) carStatus = "n/a"

    out.push({
      weekOf: w,
      meetingDate,
      pack: { status: packStatus, id: pack?.id ?? null, by: firstPack ? `${firstPack.generatedBy} (${firstPack.origin === "martin-muse" ? "Martin's Muse" : "app"})` : null, at: firstPack?.generatedAt ?? null },
      meeting: { status: meetStatus, heldOn, chair: COO.name },
      minutes: { status: minStatus, via: [...new Set(subs.map((s) => s.submittedVia))], at: first?.receivedAt ?? null },
      approval: { status: apprStatus, pending: pending.length, approved: approvedP.length, rejected: props.filter((p) => p.status === "rejected").length },
      carried: { status: carStatus, missing },
      exceptions: ex,
    })
  }
  return out.reverse()
}

export const visibleLoopExceptions = (u: RuleUser, weeks: LoopWeek[]) => (hasFullMeetingAccess(u) ? weeks.flatMap((w) => w.exceptions) : [])

/** Mario sees his own Muse's submissions and their proposals; Cosmin and Martin see everything. */
export function visibleProposals(u: RuleUser, state: LoopState): Proposal[] {
  if (hasFullMeetingAccess(u)) return state.proposals
  if (!canImportMinutes(u)) return []
  const me = emailOf(u)
  const mine = new Set(state.submissions.filter((s) => s.onBehalfOf.toLowerCase() === MARIO.name.toLowerCase() && me === MARIO.email).map((s) => s.id))
  return state.proposals.filter((p) => mine.has(p.submissionId))
}
