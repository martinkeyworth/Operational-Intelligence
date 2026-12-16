// Item 3: HMRC evidence pack. Pure, client-safe, tested.

export const MAX_PACK_DAYS = 2200 // ~6 years, the HR retention period

export type PackScope = { barberId: number; from: string; to: string }

const ISO = /^\d{4}-\d{2}-\d{2}$/

export function parseScope(raw: { barberId: unknown; from: unknown; to: unknown }):
  | { ok: true; scope: PackScope }
  | { ok: false; error: string } {
  const barberId = Number(raw.barberId)
  const from = String(raw.from ?? "")
  const to = String(raw.to ?? "")
  if (!Number.isInteger(barberId) || barberId <= 0) return { ok: false, error: "Choose a person." }
  if (!ISO.test(from) || !ISO.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
    return { ok: false, error: "Choose a valid from and to date." }
  }
  if (to < from) return { ok: false, error: "The to date is before the from date." }
  const days = (Date.parse(to) - Date.parse(from)) / 86400000
  if (days > MAX_PACK_DAYS) return { ok: false, error: "Keep the period to six years or less." }
  return { ok: true, scope: { barberId, from, to } }
}

/** A row belongs in the pack only if it is the chosen person's and dated inside the period. */
export function inScope(scope: PackScope, row: { barberId: number | null; date: string | null }): boolean {
  if (row.barberId !== scope.barberId || !row.date) return false
  const d = row.date.slice(0, 10)
  return d >= scope.from && d <= scope.to
}

/** Overlap for ranges (holiday/sickness spanning the period edge). */
export function overlaps(scope: PackScope, row: { barberId: number | null; start: string | null; end: string | null }): boolean {
  if (row.barberId !== scope.barberId || !row.start) return false
  const end = (row.end ?? row.start).slice(0, 10)
  return row.start.slice(0, 10) <= scope.to && end >= scope.from
}

function cell(v: unknown): string {
  if (v == null) return ""
  const s = v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v)
  // Neutralise spreadsheet formula injection, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return `"${safe.replace(/"/g, '""')}"`
}

export function toCsv(rows: Record<string, unknown>[], columns?: string[]): string {
  const cols = columns ?? [...new Set(rows.flatMap((r) => Object.keys(r)))]
  const lines = [cols.map(cell).join(",")]
  for (const r of rows) lines.push(cols.map((c) => cell(r[c])).join(","))
  return lines.join("\r\n") + "\r\n"
}

export function safeFileName(s: string): string {
  return s.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "file"
}

export const PACK_SECTIONS = [
  "payslips",
  "hours",
  "wages",
  "payments",
  "ssp",
  "holiday",
  "declarations",
  "confirmations",
  "audit",
] as const
export type PackSection = (typeof PACK_SECTIONS)[number]
