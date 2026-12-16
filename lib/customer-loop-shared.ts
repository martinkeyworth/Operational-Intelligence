// Item 11: customer loop (owner Mario). Pure, client-safe, tested.
// Facts only: counts and lists. No RAG, no scores, no star averages.
//
// INTEGRATION STATUS: no Booksy, Google Business Profile or Wix API access is
// connected to this app, so every source is MANUAL entry or CSV import.
// Nothing here pretends to be an automatic feed.

export const SIGNAL_SOURCES = ["booksy", "google", "wix", "other"] as const
export const SIGNAL_KINDS = ["review", "enquiry", "booking", "complaint"] as const
export type SignalSource = (typeof SIGNAL_SOURCES)[number]
export type SignalKind = (typeof SIGNAL_KINDS)[number]
export type SignalStatus = "open" | "actioned" | "closed"

export const SOURCE_AUTOMATION: Record<SignalSource, "manual"> = {
  booksy: "manual",
  google: "manual",
  wix: "manual",
  other: "manual",
}

export const STALE_AFTER_DAYS = 3

export type SignalInput = {
  source: SignalSource
  kind: SignalKind
  siteId: number | null
  receivedOn: string
  customerRef: string | null
  summary: string
  externalRef: string | null
}

export function parseSignal(f: Record<string, string | undefined>, today: string):
  | { ok: true; value: SignalInput }
  | { ok: false; error: string } {
  const source = (f.source ?? "").toLowerCase() as SignalSource
  const kind = (f.kind ?? "").toLowerCase() as SignalKind
  if (!SIGNAL_SOURCES.includes(source)) return { ok: false, error: "Choose Booksy, Google, Wix or other." }
  if (!SIGNAL_KINDS.includes(kind)) return { ok: false, error: "Choose review, enquiry, booking or complaint." }
  const receivedOn = (f.receivedOn ?? "").trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn) || receivedOn > today) return { ok: false, error: "Give the date received (not in the future)." }
  const summary = (f.summary ?? "").trim()
  if (summary.length < 3 || summary.length > 1000) return { ok: false, error: "Summary must be 3-1000 characters." }
  const site = Number(f.siteId)
  return {
    ok: true,
    value: {
      source, kind, receivedOn, summary,
      siteId: Number.isInteger(site) && site > 0 ? site : null,
      customerRef: (f.customerRef ?? "").trim().slice(0, 120) || null,
      externalRef: (f.externalRef ?? "").trim().slice(0, 200) || null,
    },
  }
}

/** CSV import: header source,kind,site_id,received_on,customer_ref,summary,external_ref */
export function parseSignalCsv(text: string, today: string): { rows: SignalInput[]; errors: string[] } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  const rows: SignalInput[] = []
  const errors: string[] = []
  if (!lines.length) return { rows, errors: ["The file is empty."] }
  const header = splitCsv(lines[0]).map((h) => h.trim().toLowerCase())
  const idx = (k: string) => header.indexOf(k)
  for (const need of ["source", "kind", "received_on", "summary"]) {
    if (idx(need) < 0) return { rows, errors: [`Missing column ${need}.`] }
  }
  lines.slice(1, 1001).forEach((line, i) => {
    const c = splitCsv(line)
    const get = (k: string) => (idx(k) >= 0 ? c[idx(k)] : undefined)
    const r = parseSignal({
      source: get("source"), kind: get("kind"), siteId: get("site_id"), receivedOn: get("received_on"),
      customerRef: get("customer_ref"), summary: get("summary"), externalRef: get("external_ref"),
    }, today)
    if (r.ok) rows.push(r.value)
    else errors.push(`Row ${i + 2}: ${r.error}`)
  })
  return { rows, errors }
}

function splitCsv(line: string): string[] {
  const out: string[] = []
  let cur = ""
  let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ }
      else if (ch === '"') q = false
      else cur += ch
    } else if (ch === '"') q = true
    else if (ch === ",") { out.push(cur); cur = "" }
    else cur += ch
  }
  out.push(cur)
  return out
}

export type SignalFact = { source: SignalSource; kind: SignalKind; status: SignalStatus; receivedOn: string }

/** Plain counts by source x kind x status, plus stale open items. Nothing else. */
export function signalCounts(rows: SignalFact[], today: string) {
  const bySource = Object.fromEntries(SIGNAL_SOURCES.map((s) => [s, 0])) as Record<SignalSource, number>
  const byKind = Object.fromEntries(SIGNAL_KINDS.map((k) => [k, 0])) as Record<SignalKind, number>
  const byStatus: Record<SignalStatus, number> = { open: 0, actioned: 0, closed: 0 }
  let stale = 0
  for (const r of rows) {
    bySource[r.source] += 1
    byKind[r.kind] += 1
    byStatus[r.status] += 1
    if (r.status === "open" && isStale(r.receivedOn, today)) stale += 1
  }
  return { total: rows.length, bySource, byKind, byStatus, stale }
}

export function isStale(receivedOn: string, today: string): boolean {
  const age = (Date.parse(`${today}T12:00:00Z`) - Date.parse(`${receivedOn}T12:00:00Z`)) / 86400000
  return age > STALE_AFTER_DAYS
}

/** open -> actioned needs a response; actioned -> closed; no going back. */
export function transitionBlock(from: SignalStatus, to: string, response: string): string | null {
  if (from === "open" && to === "actioned") return response.trim().length >= 3 ? null : "Record the response or action taken."
  if (from === "open" && to === "closed") return response.trim().length >= 3 ? null : "Record what was done before closing."
  if (from === "actioned" && to === "closed") return null
  return "That status change isn't allowed."
}
