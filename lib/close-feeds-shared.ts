// Weekly close lines filled from source data, never chased from a person
// (CEO ruling, 2 Jan 2027). Pure: shared by the intake route, the submission
// tracker (close page + board report) and the tests.
//
//  - Academy throughput line  <- academyVleApprentices (LTZ apprentices on the VLE that week —
//                                 the apprentices drawing training funding via ATS; Martin, 2 Jan 2027)
//  - Training weekly KPI line <- trainingLearners (learners in the LTZ Google Classrooms that week)
//  - Marketing / social line  <- stored daily social snapshots for the week
//
// A received value is a number (0 included); an absent value is null. Nothing
// here uses truthiness on a count: 0 is a complete, received figure.
//
// Intake auth is the crawl intake HMAC used by /api/social/feed-intake:
// x-crawl-timestamp (unix seconds) + x-crawl-signature
// (sha256=HMAC(CRAWL_INTAKE_SECRET, `${ts}.${rawBody}`)).

import { CRAWL_INTAKE_SECRET_ENV, verifyCrawlSignature } from "@/lib/recruitment/crawl-intake-shared"
import { addDaysIso, dayOfWeek, isIsoDate } from "@/lib/dates-shared"

export { CRAWL_INTAKE_SECRET_ENV }

export const CLOSE_FEED_MAX_COUNT = 100_000

export type CloseFeedField = "academyVleApprentices" | "trainingLearners"
export const CLOSE_FEED_FIELDS: readonly CloseFeedField[] = ["academyVleApprentices", "trainingLearners"]

/** Source values held for one week. null = not received. */
export type CloseFeedValues = {
  academyVleApprentices: number | null
  trainingLearners: number | null
}

export const NO_CLOSE_FEEDS: CloseFeedValues = { academyVleApprentices: null, trainingLearners: null }

export type CloseFeedPayload = { weekEnding: string } & { [K in CloseFeedField]: number }

function isCount(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && Number.isInteger(v) && v >= 0 && v <= CLOSE_FEED_MAX_COUNT
}

export function parseCloseFeedPayload(
  rawBody: string,
): { ok: true; payload: CloseFeedPayload } | { ok: false; status: 400; reason: string } {
  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    return { ok: false, status: 400, reason: "Body is not valid JSON." }
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    return { ok: false, status: 400, reason: "Body must be a JSON object." }
  const b = body as Record<string, unknown>
  const weekEnding = b.weekEnding
  if (typeof weekEnding !== "string" || !isIsoDate(weekEnding))
    return { ok: false, status: 400, reason: "weekEnding must be a date in YYYY-MM-DD format." }
  if (dayOfWeek(weekEnding) !== 6)
    return { ok: false, status: 400, reason: "weekEnding must be the Saturday that ends the week." }
  for (const f of CLOSE_FEED_FIELDS) {
    if (!isCount(b[f]))
      return {
        ok: false,
        status: 400,
        reason: `${f} must be a whole number from 0 to ${CLOSE_FEED_MAX_COUNT}.`,
      }
  }
  return {
    ok: true,
    payload: {
      weekEnding,
      academyVleApprentices: b.academyVleApprentices as number,
      trainingLearners: b.trainingLearners as number,
    },
  }
}

export type CloseFeedStore = {
  /** Reason writes are blocked (preview, schema not applied), or null. */
  writeBlock(): Promise<string | null>
  /** Whether the line owner's own (manual) entry is already complete for each field. */
  manualPresent(weekEnding: string): Promise<Record<CloseFeedField, boolean>>
  /** Store the given fields for the week. A null field is left as it is. */
  record(input: { weekEnding: string; values: CloseFeedValues; rawBody: string; keptManual: CloseFeedField[] }): Promise<void>
}

export type CloseFeedIntakeResult = { status: number; body: Record<string, unknown> }

export async function handleCloseFeedIntake(a: {
  rawBody: string
  timestamp: string | null
  signature: string | null
  contentType: string | null
  secret: string | undefined
  nowMs: number
  store: CloseFeedStore
}): Promise<CloseFeedIntakeResult> {
  const fail = verifyCrawlSignature({
    timestamp: a.timestamp,
    signature: a.signature,
    rawBody: a.rawBody,
    secret: a.secret,
    nowMs: a.nowMs,
  })
  if (fail) return { status: fail.status, body: { error: fail.reason } }
  if (!a.contentType || !a.contentType.toLowerCase().startsWith("application/json"))
    return { status: 415, body: { error: "Content-Type must be application/json." } }

  const block = await a.store.writeBlock()
  if (block) return { status: 503, body: { error: block } }

  const parsed = parseCloseFeedPayload(a.rawBody)
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.reason } }
  const { weekEnding } = parsed.payload

  // Manual entry wins: a field the line owner has already completed is never
  // overwritten. The intake only fills fields with no manual entry.
  const manual = await a.store.manualPresent(weekEnding)
  const filled = CLOSE_FEED_FIELDS.filter((f) => !manual[f])
  const keptManual = CLOSE_FEED_FIELDS.filter((f) => manual[f])
  const values: CloseFeedValues = {
    academyVleApprentices: manual.academyVleApprentices ? null : parsed.payload.academyVleApprentices,
    trainingLearners: manual.trainingLearners ? null : parsed.payload.trainingLearners,
  }
  await a.store.record({ weekEnding, values, rawBody: a.rawBody, keptManual })
  return { status: 200, body: { weekEnding, result: "stored", filled, keptManual } }
}

/** In-memory store with the same fill/keep rules as the database (tests). */
export function memoryCloseFeedStore(opts: {
  block?: string | null
  manual?: Partial<Record<string, Partial<Record<CloseFeedField, boolean>>>>
} = {}) {
  const weeks = new Map<string, CloseFeedValues>()
  const store: CloseFeedStore & { weeks: typeof weeks; valuesFor(w: string): CloseFeedValues } = {
    weeks,
    valuesFor: (w) => weeks.get(w) ?? NO_CLOSE_FEEDS,
    async writeBlock() {
      return opts.block ?? null
    },
    async manualPresent(w) {
      const m = opts.manual?.[w] ?? {}
      return { academyVleApprentices: m.academyVleApprentices === true, trainingLearners: m.trainingLearners === true }
    },
    async record({ weekEnding, values }) {
      const prev = weeks.get(weekEnding) ?? NO_CLOSE_FEEDS
      weeks.set(weekEnding, {
        academyVleApprentices: values.academyVleApprentices ?? prev.academyVleApprentices,
        trainingLearners: values.trainingLearners ?? prev.trainingLearners,
      })
    },
  }
  return store
}

// ---------------------------------------------------------------------------
// Close line resolution. Same shape as the submission tracker's line fields.
// ---------------------------------------------------------------------------

export type CloseLineState = {
  submitted: boolean
  awaitingConfirmation: boolean
  detail: string
  /** Where the completing figure came from. */
  source: "manual" | "feed" | "none"
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Academy throughput: manual confirmation wins; otherwise the count of LTZ apprentices on the VLE. */
export function academyThroughputLine(a: {
  manualEntered: boolean
  manualConfirmed: boolean
  vleApprentices: number | null
}): CloseLineState {
  if (a.manualConfirmed) return { submitted: true, awaitingConfirmation: false, detail: "Confirmed", source: "manual" }
  if (a.vleApprentices !== null)
    return {
      submitted: true,
      awaitingConfirmation: false,
      detail: `${plural(a.vleApprentices, "LTZ apprentice", "LTZ apprentices")} on the VLE (from the VLE feed)`,
      source: "feed",
    }
  if (a.manualEntered)
    return { submitted: false, awaitingConfirmation: true, detail: "Entered, not confirmed", source: "none" }
  return { submitted: false, awaitingConfirmation: false, detail: "No learners/apprentices entered", source: "none" }
}

/** Training weekly KPIs: all manual KPIs entered wins; otherwise the Classroom learner count. */
export function trainingKpiLine(a: {
  enteredCount: number
  total: number
  learners: number | null
}): CloseLineState {
  if (a.total > 0 && a.enteredCount === a.total)
    return { submitted: true, awaitingConfirmation: false, detail: `${a.enteredCount}/${a.total} KPIs entered`, source: "manual" }
  if (a.learners !== null)
    return {
      submitted: true,
      awaitingConfirmation: false,
      detail: `${plural(a.learners, "learner", "learners")} in the LTZ Google Classrooms (from the Classroom feed)`,
      source: "feed",
    }
  return { submitted: false, awaitingConfirmation: false, detail: `${a.enteredCount}/${a.total} KPIs entered`, source: "none" }
}

export type SocialCountLine = {
  brandLabel: string
  typeLabel: string
  /** Posts counted from the snapshots; null when the account is not tracked. */
  actual: number | null
  /** Weekly minimum from the app's cadence targets; null = no target. */
  minimum: number | null
}

/** Any stored snapshot dated inside the week (Sun..Sat) or the Sunday after (which captures Saturday). */
export function socialWeekHasSnapshots(snapshotDates: readonly string[], weekEnding: string): boolean {
  const from = addDaysIso(weekEnding, -6)
  const to = addDaysIso(weekEnding, 1)
  return snapshotDates.some((d) => d >= from && d <= to)
}

export function socialCountsDetail(lines: readonly SocialCountLine[]): { text: string; below: number } {
  const targeted = lines.filter((l) => l.minimum !== null)
  const below = targeted.filter((l) => l.actual !== null && l.actual < (l.minimum as number)).length
  const parts = targeted.map((l) =>
    l.actual === null
      ? `${l.brandLabel} ${l.typeLabel} not tracked`
      : `${l.brandLabel} ${l.typeLabel} ${l.actual}/${l.minimum}`,
  )
  const text = parts.length ? `Social feed: ${parts.join("; ")}` : "Social feed received"
  return { text: below > 0 ? `${text} · ${below} below target` : text, below }
}

/**
 * Marketing / social: complete whenever snapshots exist for the week (the
 * counts are shown, a shortfall is a figure not a missing submission) or Mario
 * has confirmed. Missing only with no snapshots and no confirmation.
 */
export function marketingSocialLine(a: {
  confirmed: boolean
  sitesEntered: number
  sitesTotal: number
  social: { hasSnapshots: boolean; lines: readonly SocialCountLine[] } | null
}): CloseLineState {
  const hasSocial = a.social !== null && a.social.hasSnapshots
  const counts = hasSocial ? socialCountsDetail(a.social!.lines).text : null
  if (a.confirmed)
    return {
      submitted: true,
      awaitingConfirmation: false,
      detail: counts ? `Confirmed by Mario · ${counts}` : "Confirmed by Mario",
      source: "manual",
    }
  if (counts) return { submitted: true, awaitingConfirmation: false, detail: counts, source: "feed" }
  const allEntered = a.sitesEntered === a.sitesTotal
  return {
    submitted: false,
    awaitingConfirmation: allEntered,
    detail: allEntered
      ? "All sites entered, awaiting Mario's sign-off"
      : `${a.sitesEntered}/${a.sitesTotal} sites entered`,
    source: "none",
  }
}
