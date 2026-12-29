// Booksy weekly import: pure parsing and counting rules. No DB, no IO.
//
// Booksy has no API, so the sync route is its report downloads:
//   1. "Appointments by staff member" (XLSX, one per business per week): business
//      name/address rows, a "Period from … to …" row, then one section per barber
//      with a column header row (incl. "Service value" and "Status"), appointment
//      rows and a per-barber "Total" row.
//   2. Staff Occupancy (per barber: Visit Time booked, Working Hours available),
//      uploaded as a file or typed in.
//
// Takings = sum of Service value over Completed appointments ONLY. Booksy's own
// "Revenue" column is checkout-only and reads £0 for LTZ, so it is never used.
// Everything lands as "from Booksy import — unconfirmed"; the import never
// confirms anything and never touches a confirmed or locked week.

import { strFromU8, unzipSync } from "fflate"
import { weekEndingFor } from "@/lib/dates-shared"

export const BOOKSY_IMPORT_LABEL = "From Booksy import — unconfirmed"
export const BOOKSY_IMPORT_SOURCE = "booksy-import"
export const BOOKSY_REVENUE_NOTE =
  "Takings are the Service value of Completed appointments only. Booksy's Revenue column is checkout-only (reads £0 for LTZ) and is never used."

export type AppointmentStatus = "completed" | "cancelled" | "no-show" | "other"

export type StaffTakings = {
  staffName: string
  completedServiceValuePence: number
  completedCount: number
  cancelledCount: number
  noShowCount: number
  otherCount: number
  /** Booksy's per-barber "Total" row Service value, kept for reference only (all statuses). */
  booksyTotalRowPence: number | null
}

export type AppointmentsReport = {
  businessName: string | null
  businessAddress: string | null
  periodFrom: string
  periodTo: string
  weekEnding: string
  staff: StaffTakings[]
  warnings: string[]
}

export type OccupancyRow = { staffName: string; visitMinutes: number | null; workingMinutes: number | null }

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string }

// ---------------------------------------------------------------- XLSX reader

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, "&")

const textOf = (xml: string) =>
  decodeXml(Array.from(xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g), (m) => m[1]).join(""))

function columnIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, "").toUpperCase()
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** First worksheet of an XLSX as a grid of trimmed strings (empty cells = ""). */
export function readXlsxRows(bytes: Uint8Array): ParseResult<string[][]> {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes)
  } catch {
    return { ok: false, error: "This isn't a readable XLSX file. Download the report from Booksy as Excel (.xlsx)." }
  }
  const sheetPath =
    Object.keys(files)
      .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/.test(p))
      .sort((a, b) => Number(a.match(/(\d+)\.xml$/)![1]) - Number(b.match(/(\d+)\.xml$/)![1]))[0] ?? null
  if (!sheetPath) return { ok: false, error: "No worksheet found in the file." }

  const shared: string[] = []
  const sst = files["xl/sharedStrings.xml"]
  if (sst) for (const m of strFromU8(sst).matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]))

  const rows: string[][] = []
  const sheet = strFromU8(files[sheetPath])
  for (const rm of sheet.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = []
    const body = rm[1] ?? ""
    let next = 0
    for (const cm of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]
      const inner = cm[2] ?? ""
      const ref = attrs.match(/\br="([A-Z]+\d+)"/i)?.[1]
      const idx = ref ? columnIndex(ref) : next
      const type = attrs.match(/\bt="([^"]+)"/)?.[1]
      const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1]
      let value = ""
      if (type === "s" && v !== undefined) value = shared[Number(v)] ?? ""
      else if (type === "inlineStr") value = textOf(inner)
      else if (v !== undefined) value = decodeXml(v)
      while (row.length < idx) row.push("")
      row[idx] = value.trim()
      next = idx + 1
    }
    rows.push(row)
  }
  return { ok: true, value: rows }
}

// ---------------------------------------------------------------- values

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}
const pad = (n: number) => String(n).padStart(2, "0")

/** UK-style date text → ISO date. Accepts 21/12/2026, 21.12.2026, 21-12-2026, 21 Dec 2026, 2026-12-21. */
export function parseUkDate(text: string): string | null {
  const t = text.trim()
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/)
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
    return validIso(y, Number(m[2]), Number(m[1]))
  }
  m = t.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,})\.?,?\s+(\d{4})$/)
  if (m) {
    const mon = MONTHS[m[2].slice(0, 3).toLowerCase()]
    return mon ? validIso(Number(m[3]), mon, Number(m[1])) : null
  }
  return null
}

function validIso(y: number, mo: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${pad(mo)}-${pad(d)}`
}

/** Money text or number → pence. "£1,234.50" → 123450. Blank → 0. Unreadable → null. */
export function parseMoneyPence(text: string): number | null {
  const t = text.replace(/[£,\s]/g, "").replace(/GBP/i, "")
  if (t === "" || t === "-") return 0
  const neg = /^\(.*\)$/.test(t)
  const n = Number(t.replace(/[()]/g, ""))
  if (!Number.isFinite(n)) return null
  return Math.round((neg ? -n : n) * 100)
}

/** Duration text → minutes. "12h 30m", "12h", "45m", "12:30", "12.5" (hours). Blank → null. */
export function parseDurationMinutes(text: string): number | null {
  const t = text.trim().toLowerCase()
  if (t === "" || t === "-") return null
  let m = t.match(/^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?$/)
  if (m && (m[1] !== undefined || m[2] !== undefined)) {
    return Math.round(Number(m[1] ?? 0) * 60) + Number(m[2] ?? 0)
  }
  m = t.match(/^(\d+):(\d{2})(?::\d{2})?$/)
  if (m) return Number(m[1]) * 60 + Number(m[2])
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t) * 60)
  return null
}

export function classifyStatus(text: string): AppointmentStatus {
  const t = text.trim().toLowerCase().replace(/[\s_-]+/g, "")
  if (t === "completed" || t === "finished") return "completed"
  if (t.startsWith("cancel")) return "cancelled"
  if (t === "noshow") return "no-show"
  return "other"
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ")
const isBlankRow = (r: string[]) => r.every((c) => c === "")
const nonEmpty = (r: string[]) => r.filter((c) => c !== "")

// ---------------------------------------------------------------- appointments report

export function parseAppointmentsReport(rows: string[][]): ParseResult<AppointmentsReport> {
  const warnings: string[] = []
  let periodFrom: string | null = null
  let periodTo: string | null = null
  let periodRow = -1
  for (let i = 0; i < rows.length && periodRow < 0; i++) {
    const line = nonEmpty(rows[i]).join(" ")
    const m = line.match(/period\s+from\s*:?\s*(.+?)\s+to\s*:?\s*(.+)$/i)
    if (m) {
      periodFrom = parseUkDate(m[1])
      periodTo = parseUkDate(m[2])
      periodRow = i
    }
  }
  if (periodRow < 0) return { ok: false, error: 'No "Period from … to …" row found. Is this the "Appointments by staff member" report?' }
  if (!periodFrom || !periodTo) return { ok: false, error: "The report's period dates couldn't be read." }
  if (periodTo < periodFrom) return { ok: false, error: "The report period ends before it starts." }
  if (weekEndingFor(periodFrom) !== weekEndingFor(periodTo)) {
    return { ok: false, error: "The report covers more than one week. Download one week (Sunday to Saturday) per file." }
  }

  const headerLines = rows.slice(0, periodRow).map((r) => nonEmpty(r).join(" ")).filter(Boolean)
  const businessName = headerLines[0] ?? null
  const businessAddress = headerLines.slice(1).join(", ") || null

  const staff: StaffTakings[] = []
  let current: StaffTakings | null = null
  let cols: { value: number; status: number; revenue: number } | null = null
  let lastLabel: string | null = null

  for (let i = periodRow + 1; i < rows.length; i++) {
    const row = rows[i]
    if (isBlankRow(row)) continue
    const lower = row.map(norm)
    const valueCol = lower.indexOf("service value")
    const statusCol = lower.indexOf("status")
    if (valueCol >= 0 && statusCol >= 0) {
      const name = lastLabel?.replace(/^staff(?:\s+member)?\s*:\s*/i, "").trim()
      if (!name) {
        warnings.push(`Row ${i + 1}: a barber section has no name above its column headers; skipped.`)
        current = null
        cols = null
        continue
      }
      current = {
        staffName: name,
        completedServiceValuePence: 0,
        completedCount: 0,
        cancelledCount: 0,
        noShowCount: 0,
        otherCount: 0,
        booksyTotalRowPence: null,
      }
      staff.push(current)
      cols = { value: valueCol, status: statusCol, revenue: lower.indexOf("revenue") }
      lastLabel = null
      continue
    }
    const cells = nonEmpty(row)
    if (/^total\b/i.test(cells[0] ?? "")) {
      if (current && cols) current.booksyTotalRowPence = parseMoneyPence(row[cols.value] ?? "")
      current = null
      cols = null
      continue
    }
    if (current && cols) {
      const status = classifyStatus(row[cols.status] ?? "")
      if (status === "completed") {
        const pence = parseMoneyPence(row[cols.value] ?? "")
        if (pence === null) warnings.push(`Row ${i + 1}: Service value "${row[cols.value]}" couldn't be read; counted as £0.`)
        current.completedServiceValuePence += pence ?? 0
        current.completedCount++
      } else if (status === "cancelled") current.cancelledCount++
      else if (status === "no-show") current.noShowCount++
      else current.otherCount++
      continue
    }
    if (cells.length === 1) lastLabel = cells[0]
  }

  if (staff.length === 0) return { ok: false, error: 'No barber sections found (looking for a header row with "Service value" and "Status").' }
  const seen = new Set<string>()
  for (const s of staff) {
    if (seen.has(norm(s.staffName))) warnings.push(`${s.staffName} appears in more than one section; sections are added together.`)
    seen.add(norm(s.staffName))
  }
  const merged = new Map<string, StaffTakings>()
  for (const s of staff) {
    const k = norm(s.staffName)
    const prev = merged.get(k)
    if (!prev) merged.set(k, { ...s })
    else {
      prev.completedServiceValuePence += s.completedServiceValuePence
      prev.completedCount += s.completedCount
      prev.cancelledCount += s.cancelledCount
      prev.noShowCount += s.noShowCount
      prev.otherCount += s.otherCount
      prev.booksyTotalRowPence =
        prev.booksyTotalRowPence === null || s.booksyTotalRowPence === null ? null : prev.booksyTotalRowPence + s.booksyTotalRowPence
    }
  }

  return {
    ok: true,
    value: {
      businessName,
      businessAddress,
      periodFrom,
      periodTo,
      weekEnding: weekEndingFor(periodTo),
      staff: Array.from(merged.values()),
      warnings,
    },
  }
}

// ---------------------------------------------------------------- staff occupancy

/** Rows of the Staff Occupancy export: a header with "Visit Time" and "Working Hours", name in the first column. */
export function parseOccupancy(rows: string[][]): ParseResult<OccupancyRow[]> {
  const headerIdx = rows.findIndex((r) => {
    const l = r.map(norm)
    return l.includes("visit time") && l.includes("working hours")
  })
  if (headerIdx < 0) return { ok: false, error: 'No header row with "Visit Time" and "Working Hours" found in the occupancy file.' }
  const header = rows[headerIdx].map(norm)
  const visitCol = header.indexOf("visit time")
  const workCol = header.indexOf("working hours")
  const nameCol = header.findIndex((h) => /staff|name|employee/.test(h))
  const nameAt = nameCol >= 0 ? nameCol : 0
  const out: OccupancyRow[] = []
  for (const row of rows.slice(headerIdx + 1)) {
    const name = (row[nameAt] ?? "").trim()
    if (!name || /^total\b/i.test(name)) continue
    out.push({
      staffName: name,
      visitMinutes: parseDurationMinutes(row[visitCol] ?? ""),
      workingMinutes: parseDurationMinutes(row[workCol] ?? ""),
    })
  }
  return { ok: true, value: out }
}

// ---------------------------------------------------------------- matching to app records

export type SiteBarber = { id: number; name: string }

/**
 * Booksy staff name → app barber at the site. Exact full name first, then a
 * unique first-name match (app records like "Logan" with no surname). Never guesses
 * between two candidates.
 */
export function matchStaff(staffName: string, barbers: SiteBarber[]): { barberId: number | null; how: "exact" | "first-name" | "none" | "ambiguous" } {
  const n = norm(staffName)
  const exact = barbers.filter((b) => norm(b.name) === n)
  if (exact.length === 1) return { barberId: exact[0].id, how: "exact" }
  if (exact.length > 1) return { barberId: null, how: "ambiguous" }
  const first = n.split(" ")[0]
  const byFirst = barbers.filter((b) => norm(b.name).split(" ")[0] === first)
  if (byFirst.length === 1) return { barberId: byFirst[0].id, how: "first-name" }
  return { barberId: null, how: byFirst.length > 1 ? "ambiguous" : "none" }
}

// ---------------------------------------------------------------- import plan

export type ImportLine = {
  staffName: string
  barberId: number | null
  completedServiceValuePence: number
  completedCount: number
  cancelledCount: number
  noShowCount: number
  otherCount: number
  booksyTotalRowPence: number | null
  visitMinutes: number | null
  workingMinutes: number | null
}

/** Joins takings with occupancy (by normalised name; occupancy-only barbers get £0 takings) and matches app barbers. */
export function buildImportLines(report: AppointmentsReport, occupancy: OccupancyRow[], barbers: SiteBarber[]): ImportLine[] {
  const occ = new Map(occupancy.map((o) => [norm(o.staffName), o]))
  const lines: ImportLine[] = report.staff.map((s) => {
    const o = occ.get(norm(s.staffName))
    occ.delete(norm(s.staffName))
    return {
      ...s,
      barberId: matchStaff(s.staffName, barbers).barberId,
      visitMinutes: o?.visitMinutes ?? null,
      workingMinutes: o?.workingMinutes ?? null,
    }
  })
  for (const o of occ.values()) {
    lines.push({
      staffName: o.staffName,
      barberId: matchStaff(o.staffName, barbers).barberId,
      completedServiceValuePence: 0,
      completedCount: 0,
      cancelledCount: 0,
      noShowCount: 0,
      otherCount: 0,
      booksyTotalRowPence: null,
      visitMinutes: o.visitMinutes,
      workingMinutes: o.workingMinutes,
    })
  }
  return lines
}

export type SiteWeekState = {
  /** The site manager has confirmed this site + week. */
  confirmed: boolean
  /** The week is locked (board report sent / week closed). */
  locked: boolean
}

export type ImportDecision =
  | { ok: true; replacesPrevious: boolean }
  | { ok: false; reason: "confirmed" | "locked" | "future" | "empty"; message: string }

/**
 * Whether an import may be written for this site + week. A confirmed or locked
 * week is never touched; otherwise the new import replaces the previous
 * unconfirmed one for that site + week.
 */
export function decideImport(input: {
  state: SiteWeekState
  weekEnding: string
  todayIso: string
  lines: ImportLine[]
  previousUnconfirmedRows: number
}): ImportDecision {
  if (input.state.locked) return { ok: false, reason: "locked", message: "This week is locked, so the import was not saved. Nothing was changed." }
  if (input.state.confirmed) {
    return {
      ok: false,
      reason: "confirmed",
      message: "The site manager has already confirmed this site's week, so the import was not saved. Confirmed figures are never replaced.",
    }
  }
  if (weekEndingFor(input.todayIso) < input.weekEnding) {
    return { ok: false, reason: "future", message: "This report is for a week that hasn't started yet." }
  }
  if (input.lines.length === 0) return { ok: false, reason: "empty", message: "Nothing to import." }
  return { ok: true, replacesPrevious: input.previousUnconfirmedRows > 0 }
}

export const penceToPounds = (p: number) => `£${(p / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function formatMinutes(min: number | null): string {
  if (min === null) return "Not given"
  return `${Math.floor(min / 60)}h ${pad(min % 60)}m`
}
