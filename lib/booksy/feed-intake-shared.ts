// Automatic Booksy feed intake. Pure handler shared by the route and the tests.
// Auth = the crawl intake HMAC used by the social feed intake (x-crawl-timestamp +
// x-crawl-signature, sha256=HMAC(CRAWL_INTAKE_SECRET, `${ts}.${body}`)).
//
// The weekly pull posts one "Appointments by staff member" export per shop, plus
// that week's per-staff Staff Occupancy %. It creates the SAME unconfirmed import
// rows as the manual upload. Unlike the manual upload (which replaces the
// previous unconfirmed import), a re-send for a shop + week that already has an
// import is skipped, never duplicated or overwritten. Nothing is ever confirmed:
// the site manager still confirms in-app.

import { CRAWL_INTAKE_SECRET_ENV, verifyCrawlSignature } from "@/lib/recruitment/crawl-intake-shared"
import {
  bookingIdsInRows,
  buildImportLines,
  decideImport,
  mergeCarriedRows,
  parseAppointmentsReport,
  parsePercent,
  readXlsxRows,
  shopBySlugOrId,
  shopMismatch,
  takingsPence,
  type CarriedRow,
  type ImportLine,
  type ImportMode,
  type OccupancyRow,
  type OutOfWeekRow,
  type SiteBarber,
  type SiteWeekState,
} from "./import-shared"

export { CRAWL_INTAKE_SECRET_ENV }

export const BOOKSY_FEED_KIND = "booksy-appointments-by-staff"
export const BOOKSY_FEED_USER = { id: "system:booksy-feed", name: "Booksy automatic feed" }
/** Base64 of the XLSX; Vercel's request limit is 4.5 MB, so the file itself must stay under ~3 MB. */
export const BOOKSY_FEED_MAX_BODY_BYTES = 4_400_000
export const BOOKSY_FEED_MAX_FILE_BYTES = 3 * 1024 * 1024

export type FeedSaveInput = {
  siteId: number
  weekEnding: string
  periodFrom: string
  periodTo: string
  businessName: string | null
  sourceFile: string | null
  occupancySource: "feed" | "none"
  lines: ImportLine[]
  outOfWeek: OutOfWeekRow[]
  bookingIdsInFile: Set<string>
  barbers: SiteBarber[]
  mode: ImportMode
  user: { id: string; name: string }
}

export type FeedSaveResult =
  | { ok: true; importId: string; replaced: number; written: number; carriedIn: number; carriedOut: number }
  | { ok: false; reason: string; error: string }

export type BooksyFeedStore = {
  /** Reason writes are blocked (preview, schema not applied), or null. */
  writeBlock(): Promise<string | null>
  siteBarbers(siteId: number): Promise<SiteBarber[]>
  save(input: FeedSaveInput): Promise<FeedSaveResult>
  recordDelivery(row: {
    siteId: number | null
    weekEnding: string | null
    bodySha256: string
    result: "stored" | "duplicate" | "refused"
    detail: string | null
    importId: string | null
  }): Promise<void>
}

export type BooksyFeedPayload = {
  kind: typeof BOOKSY_FEED_KIND
  shop: string | number
  weekEnding?: string
  fileName?: string
  fileBase64: string
  occupancy?: { staff: string; occupancyPercent: number | string | null }[]
}

type Parsed =
  | { ok: true; value: { siteId: number; weekEnding: string | null; fileName: string | null; bytes: Uint8Array; occupancy: OccupancyRow[] } }
  | { ok: false; status: number; reason: string }

export function parseFeedPayload(rawBody: string): Parsed {
  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    return { ok: false, status: 400, reason: "Body is not valid JSON." }
  }
  if (!body || typeof body !== "object") return { ok: false, status: 400, reason: "Body must be a JSON object." }
  const b = body as Record<string, unknown>
  if (b.kind !== BOOKSY_FEED_KIND) return { ok: false, status: 400, reason: `kind must be "${BOOKSY_FEED_KIND}".` }
  const shop = shopBySlugOrId(b.shop)
  if (!shop) return { ok: false, status: 400, reason: 'shop must be "soresby" (site 1) or "woodseats" (site 3).' }
  let weekEnding: string | null = null
  if (b.weekEnding !== undefined) {
    if (typeof b.weekEnding !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.weekEnding))
      return { ok: false, status: 400, reason: "weekEnding must be YYYY-MM-DD (a Saturday)." }
    weekEnding = b.weekEnding
  }
  if (typeof b.fileBase64 !== "string" || b.fileBase64.length === 0)
    return { ok: false, status: 400, reason: "fileBase64 (the XLSX export, base64) is required." }
  if (!/^[A-Za-z0-9+/=\s]+$/.test(b.fileBase64)) return { ok: false, status: 400, reason: "fileBase64 is not base64." }
  const bytes = new Uint8Array(Buffer.from(b.fileBase64, "base64"))
  if (bytes.length === 0) return { ok: false, status: 400, reason: "fileBase64 decodes to an empty file." }
  if (bytes.length > BOOKSY_FEED_MAX_FILE_BYTES) return { ok: false, status: 413, reason: "The export file is larger than 3 MB." }
  const fileName = typeof b.fileName === "string" ? b.fileName.slice(0, 200) : null

  const occupancy: OccupancyRow[] = []
  if (b.occupancy !== undefined) {
    if (!Array.isArray(b.occupancy) || b.occupancy.length > 100)
      return { ok: false, status: 400, reason: "occupancy must be an array of { staff, occupancyPercent } (max 100)." }
    for (const [i, o] of b.occupancy.entries()) {
      if (!o || typeof o !== "object") return { ok: false, status: 400, reason: `occupancy[${i}] must be an object.` }
      const { staff, occupancyPercent } = o as Record<string, unknown>
      if (typeof staff !== "string" || !staff.trim() || staff.length > 120)
        return { ok: false, status: 400, reason: `occupancy[${i}].staff must be the Booksy staff name.` }
      let pct: number | null = null
      if (occupancyPercent !== null && occupancyPercent !== undefined) {
        pct = typeof occupancyPercent === "number" ? occupancyPercent : parsePercent(String(occupancyPercent))
        if (pct === null || !Number.isFinite(pct) || pct < 0 || pct > 1000)
          return { ok: false, status: 400, reason: `occupancy[${i}].occupancyPercent must be a percentage like 72.5.` }
        pct = Math.round(pct * 100) / 100
      }
      occupancy.push({ staffName: staff.trim(), visitMinutes: null, workingMinutes: null, occupancyPercent: pct })
    }
  }
  return { ok: true, value: { siteId: shop.siteId, weekEnding, fileName, bytes, occupancy } }
}

export type BooksyFeedResult = { status: number; body: Record<string, unknown> }

export async function handleBooksyFeedIntake(a: {
  rawBody: string
  timestamp: string | null
  signature: string | null
  contentType: string | null
  secret: string | undefined
  nowMs: number
  bodySha256: string
  store: BooksyFeedStore
}): Promise<BooksyFeedResult> {
  const fail = verifyCrawlSignature({ timestamp: a.timestamp, signature: a.signature, rawBody: a.rawBody, secret: a.secret, nowMs: a.nowMs })
  if (fail) return { status: fail.status, body: { error: fail.reason } }
  if (!a.contentType || !a.contentType.toLowerCase().startsWith("application/json"))
    return { status: 415, body: { error: "Content-Type must be application/json." } }

  const block = await a.store.writeBlock()
  if (block) return { status: 503, body: { error: block } }

  const refuse = async (status: number, error: string, siteId: number | null = null, weekEnding: string | null = null) => {
    await a.store.recordDelivery({ siteId, weekEnding, bodySha256: a.bodySha256, result: "refused", detail: error, importId: null })
    return { status, body: { result: "refused", error } }
  }

  const payload = parseFeedPayload(a.rawBody)
  if (!payload.ok) return refuse(payload.status, payload.reason)
  const p = payload.value

  const rows = readXlsxRows(p.bytes)
  if (!rows.ok) return refuse(400, rows.error, p.siteId)
  const parsed = parseAppointmentsReport(rows.value)
  if (!parsed.ok) return refuse(400, parsed.error, p.siteId)
  const report = parsed.value
  const mismatch = shopMismatch(report, p.siteId)
  if (mismatch) return refuse(409, mismatch, p.siteId, report.weekEnding)
  if (p.weekEnding && p.weekEnding !== report.weekEnding)
    return refuse(409, `weekEnding ${p.weekEnding} does not match the file's app week (${report.weekEnding}).`, p.siteId, report.weekEnding)

  const barbers = await a.store.siteBarbers(p.siteId)
  const lines = buildImportLines(report, p.occupancy, barbers)
  const res = await a.store.save({
    siteId: p.siteId,
    weekEnding: report.weekEnding,
    periodFrom: report.periodFrom,
    periodTo: report.periodTo,
    businessName: report.businessName,
    sourceFile: p.fileName,
    occupancySource: p.occupancy.length > 0 ? "feed" : "none",
    lines,
    outOfWeek: report.outOfWeek,
    bookingIdsInFile: bookingIdsInRows(rows.value),
    barbers,
    mode: "feed",
    user: BOOKSY_FEED_USER,
  })

  if (!res.ok) {
    if (res.reason === "duplicate") {
      await a.store.recordDelivery({
        siteId: p.siteId,
        weekEnding: report.weekEnding,
        bodySha256: a.bodySha256,
        result: "duplicate",
        detail: res.error,
        importId: null,
      })
      return {
        status: 200,
        body: { result: "duplicate", skipped: true, siteId: p.siteId, weekEnding: report.weekEnding, detail: res.error },
      }
    }
    return refuse(409, res.error, p.siteId, report.weekEnding)
  }

  await a.store.recordDelivery({
    siteId: p.siteId,
    weekEnding: report.weekEnding,
    bodySha256: a.bodySha256,
    result: "stored",
    detail: null,
    importId: res.importId,
  })
  return {
    status: 201,
    body: {
      result: "stored",
      status: "unconfirmed",
      importId: res.importId,
      siteId: p.siteId,
      weekEnding: report.weekEnding,
      periodFrom: report.periodFrom,
      periodTo: report.periodTo,
      rowsInFile: report.rowsInFile,
      staffRows: res.written,
      completed: report.staff.reduce((n, s) => n + s.completedCount, 0),
      takingsPence: report.staff.reduce((n, s) => n + takingsPence(s), 0),
      carriedToOtherWeeks: report.outOfWeek.map((r) => ({ staff: r.staffName, date: r.date, bookingId: r.bookingId, weekEnding: r.weekEnding })),
      carriedInFromEarlierFile: res.carriedIn,
      occupancyMatched: lines.filter((l) => l.occupancyPercent !== null).length,
      warnings: report.warnings,
    },
  }
}

// ---------------------------------------------------------------- in-memory store (tests)

export type MemoryImportRow = ImportLine & {
  importId: string
  siteId: number
  weekEnding: string
  status: "unconfirmed"
  source: ImportMode
}

/**
 * Same write rules as the Postgres store: decideImport (confirmed/locked/future,
 * manual replaces, feed skips), carried rows merged once, never confirmed.
 */
export function memoryBooksyStore(opts: {
  barbers?: Record<number, SiteBarber[]>
  todayIso: string
  state?: (siteId: number, weekEnding: string) => SiteWeekState
  block?: string | null
}) {
  const rows: MemoryImportRow[] = []
  const carried = new Map<string, CarriedRow & { siteId: number; key: string }>()
  const deliveries: Parameters<BooksyFeedStore["recordDelivery"]>[0][] = []
  let n = 0
  const store: BooksyFeedStore & { rows: typeof rows; carried: typeof carried; deliveries: typeof deliveries } = {
    rows,
    carried,
    deliveries,
    async writeBlock() {
      return opts.block ?? null
    },
    async siteBarbers(siteId) {
      return opts.barbers?.[siteId] ?? []
    },
    async save(input) {
      const previous = rows.filter((r) => r.siteId === input.siteId && r.weekEnding === input.weekEnding)
      const inWeekCarried = Array.from(carried.values()).filter((c) => c.siteId === input.siteId && c.weekEnding === input.weekEnding)
      const lines = mergeCarriedRows(input.lines, inWeekCarried, input.bookingIdsInFile, input.barbers)
      const decision = decideImport({
        state: opts.state?.(input.siteId, input.weekEnding) ?? { confirmed: false, locked: false },
        weekEnding: input.weekEnding,
        todayIso: opts.todayIso,
        lines,
        previousUnconfirmedRows: previous.length,
        mode: input.mode,
      })
      if (!decision.ok) return { ok: false, reason: decision.reason, error: decision.message }
      if (input.mode === "manual") {
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i].siteId === input.siteId && rows[i].weekEnding === input.weekEnding) rows.splice(i, 1)
        }
      }
      const importId = `mem-${++n}`
      for (const l of lines) rows.push({ ...l, importId, siteId: input.siteId, weekEnding: input.weekEnding, status: "unconfirmed", source: input.mode })
      for (const r of input.outOfWeek) {
        const key = `${input.siteId}|${r.bookingId ?? `${r.date}|${r.time}|${r.staffName}`}`
        if (!carried.has(key)) carried.set(key, { ...r, siteId: input.siteId, key })
      }
      return {
        ok: true,
        importId,
        replaced: input.mode === "manual" ? previous.length : 0,
        written: lines.length,
        carriedIn: lines.reduce((s, l) => s + l.carriedInCount, 0),
        carriedOut: input.outOfWeek.length,
      }
    },
    async recordDelivery(row) {
      deliveries.push(row)
    },
  }
  return store
}
