// Explained takings variances. Pure and client-safe; all money is whole pence
// (amounts are parsed from text digit-by-digit, never via floating point).
//
// A barber's entered RTB (cash RTB + card RTB) can legitimately be below the RTB
// due, e.g. money taken off for a no-show. Each variance line records how much
// and why. The week reconciles only when entered + explained = due, exactly.

export const VARIANCE_REASONS = [
  "NO_SHOW",
  "LATE_CANCELLATION",
  "AUTHORISED_DISCOUNT",
  "CLIENT_REFUND",
  "OTHER",
] as const
export type VarianceReason = (typeof VARIANCE_REASONS)[number]

export const VARIANCE_REASON_LABEL: Record<VarianceReason, string> = {
  NO_SHOW: "No-show",
  LATE_CANCELLATION: "Late cancellation",
  AUTHORISED_DISCOUNT: "Authorised discount",
  CLIENT_REFUND: "Client refund",
  OTHER: "Other",
}

export const MAX_VARIANCE_LINES = 20
export const MAX_VARIANCE_NOTE = 500
export const MAX_VARIANCE_PENCE = 100_000_000

export const isVarianceReason = (v: unknown): v is VarianceReason =>
  typeof v === "string" && (VARIANCE_REASONS as readonly string[]).includes(v)

export type VarianceLine = {
  id: number | null
  amountPence: number
  reason: VarianceReason
  note: string | null
  createdBy?: string | null
  createdByName?: string | null
  createdAt?: string | null
}

/** "15", "15.5", "£1,015.50" → integer pence; null when it isn't a plain positive amount. */
export function parsePoundsToPence(raw: unknown): number | null {
  const s = String(raw ?? "").trim().replace(/^£/, "").replace(/,/g, "")
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(s)
  if (!m) return null
  const pence = parseInt(m[1], 10) * 100 + parseInt((m[2] ?? "").padEnd(2, "0"), 10)
  return Number.isSafeInteger(pence) ? pence : null
}

/** Integer pence → "£1,015.50" / "-£15.00", without floating-point division. */
export function formatPence(p: number): string {
  const sign = p < 0 ? "-" : ""
  const abs = Math.abs(Math.trunc(p))
  const pounds = Math.floor(abs / 100).toLocaleString("en-GB")
  return `${sign}£${pounds}.${String(abs % 100).padStart(2, "0")}`
}

export type VarianceDraft = { id?: unknown; amount: unknown; reason: unknown; note?: unknown }

export function parseVarianceLine(d: VarianceDraft, index: number): { ok: true; line: VarianceLine } | { ok: false; error: string } {
  const label = `Variance line ${index + 1}`
  const rawAmount = String(d?.amount ?? "").trim()
  if (rawAmount === "") return { ok: false, error: `${label}: enter the amount.` }
  if (/^-/.test(rawAmount)) return { ok: false, error: `${label}: enter the amount taken off as a positive figure.` }
  const amountPence = parsePoundsToPence(rawAmount)
  if (amountPence == null) return { ok: false, error: `${label}: amount must be in pounds and pence, e.g. 15.00.` }
  if (amountPence <= 0) return { ok: false, error: `${label}: amount must be more than £0.00.` }
  if (amountPence > MAX_VARIANCE_PENCE) return { ok: false, error: `${label}: amount is too large.` }
  if (!isVarianceReason(d?.reason)) return { ok: false, error: `${label}: choose a reason.` }
  const note = String(d?.note ?? "").trim()
  if (note.length > MAX_VARIANCE_NOTE) return { ok: false, error: `${label}: note must be ${MAX_VARIANCE_NOTE} characters or fewer.` }
  if (d.reason === "OTHER" && note === "") return { ok: false, error: `${label}: "Other" needs a note explaining the difference.` }
  const idNum = Number(d?.id)
  return {
    ok: true,
    line: {
      id: d?.id != null && Number.isInteger(idNum) && idNum > 0 ? idNum : null,
      amountPence,
      reason: d.reason,
      note: note === "" ? null : note,
    },
  }
}

/** Validate the full set of lines submitted for a week (JSON string or array). */
export function parseVarianceLines(raw: unknown): { ok: true; lines: VarianceLine[] } | { ok: false; error: string } {
  let arr: unknown = raw
  if (typeof raw === "string") {
    try {
      arr = JSON.parse(raw === "" ? "[]" : raw)
    } catch {
      return { ok: false, error: "The variance lines couldn't be read. Reload the page and try again." }
    }
  }
  if (!Array.isArray(arr)) return { ok: false, error: "The variance lines couldn't be read. Reload the page and try again." }
  if (arr.length > MAX_VARIANCE_LINES) return { ok: false, error: `Add at most ${MAX_VARIANCE_LINES} variance lines.` }
  const lines: VarianceLine[] = []
  for (let i = 0; i < arr.length; i++) {
    const r = parseVarianceLine(arr[i] as VarianceDraft, i)
    if (!r.ok) return r
    lines.push(r.line)
  }
  return { ok: true, lines }
}

export const explainedPence = (lines: Pick<VarianceLine, "amountPence">[]): number =>
  lines.reduce((s, l) => s + l.amountPence, 0)

const sameLine = (a: VarianceLine, b: VarianceLine) =>
  a.amountPence === b.amountPence && a.reason === b.reason && (a.note ?? null) === (b.note ?? null)

/**
 * Compare submitted lines with the stored live ones. An unchanged line that
 * carries its stored id is kept as-is; anything else is a removal + new line.
 */
export function planVarianceSave(existing: VarianceLine[], next: VarianceLine[]): {
  keepIds: number[]
  add: VarianceLine[]
  remove: VarianceLine[]
  changed: boolean
} {
  const byId = new Map(existing.filter((l) => l.id != null).map((l) => [l.id as number, l]))
  const keepIds: number[] = []
  const add: VarianceLine[] = []
  for (const l of next) {
    const old = l.id != null ? byId.get(l.id) : undefined
    if (old && sameLine(old, l) && !keepIds.includes(old.id as number)) keepIds.push(old.id as number)
    else add.push({ ...l, id: null })
  }
  const remove = existing.filter((l) => l.id == null || !keepIds.includes(l.id))
  return { keepIds, add, remove, changed: add.length > 0 || remove.length > 0 }
}

type Covered = Record<string, string | number | boolean | null>

/**
 * The explanations an attestation covers. Empty when there are no lines, so a
 * week without variances fingerprints exactly as it did before this existed.
 */
export function varianceCovered(lines: VarianceLine[]): Covered {
  if (!lines.length) return {}
  const out: Covered = { varianceExplainedPence: explainedPence(lines) }
  lines.forEach((l, i) => {
    out[`variance:${i + 1}:amountPence`] = l.amountPence
    out[`variance:${i + 1}:reason`] = l.reason
    out[`variance:${i + 1}:note`] = l.note ?? null
  })
  return out
}

export type VarianceRow = {
  key: string
  reason: VarianceReason
  reasonLabel: string
  amount: string
  amountPence: number
  note: string | null
  by: string | null
  at: string | null
}

/** Rows for showing variance lines in full (barber, manager confirmation, weekly close). */
export function varianceRows(lines: VarianceLine[]): VarianceRow[] {
  return lines.map((l, i) => ({
    key: l.id != null ? `v${l.id}` : `n${i}`,
    reason: l.reason,
    reasonLabel: VARIANCE_REASON_LABEL[l.reason],
    amount: formatPence(l.amountPence),
    amountPence: l.amountPence,
    note: l.note,
    by: l.createdByName ?? null,
    at: l.createdAt ?? null,
  }))
}

// --- Weekly close: explained variances by reason per site -------------------------

export type SiteVarianceInput = VarianceLine & { siteId: number; siteName: string; barberId: number; barberName: string }

export type SiteVarianceSummary = {
  siteId: number
  siteName: string
  totalPence: number
  byReason: { reason: VarianceReason; label: string; pence: number; count: number }[]
  lines: (VarianceRow & { barberName: string })[]
}

export function summariseVariancesBySite(rows: SiteVarianceInput[]): SiteVarianceSummary[] {
  const sites = new Map<number, SiteVarianceSummary & { _reason: Map<VarianceReason, { pence: number; count: number }> }>()
  for (const r of rows) {
    let s = sites.get(r.siteId)
    if (!s) {
      s = { siteId: r.siteId, siteName: r.siteName, totalPence: 0, byReason: [], lines: [], _reason: new Map() }
      sites.set(r.siteId, s)
    }
    s.totalPence += r.amountPence
    const agg = s._reason.get(r.reason) ?? { pence: 0, count: 0 }
    agg.pence += r.amountPence
    agg.count += 1
    s._reason.set(r.reason, agg)
    s.lines.push({ ...varianceRows([r])[0], barberName: r.barberName })
  }
  return [...sites.values()]
    .map(({ _reason, ...s }) => ({
      ...s,
      byReason: VARIANCE_REASONS.filter((code) => _reason.has(code)).map((code) => ({
        reason: code,
        label: VARIANCE_REASON_LABEL[code],
        ..._reason.get(code)!,
      })),
    }))
    .sort((a, b) => a.siteName.localeCompare(b.siteName))
}
