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
// Booksy also exports a grouped layout where every staff block repeats its own
// header: staff name ("Alex - Senior Barber"), shop line, "Period from …" line,
// column headers, numbered rows, "Total". Both layouts are read.
//
// Takings = Service value + Add-ons value over Completed appointments ONLY.
// Booksy's "Revenue net"/"Total revenue" columns are checkout-only and read £0
// for LTZ, so they are never used. Booksy's per-staff "Total" row sums every
// status (incl. Cancelled and No-show) and is kept for reference only.
//
// Booksy's week runs Monday–Sunday; the app week ends Saturday. Rows dated
// outside the target app week are never counted in it: they are returned as
// out-of-week rows and carried to the week they belong to.
//
// Everything lands as "from Booksy import — unconfirmed"; the import never
// confirms anything and never touches a confirmed or locked week.

import { strFromU8, unzipSync } from "fflate"
import { addDaysIso, weekEndingFor } from "@/lib/dates-shared"

export const BOOKSY_IMPORT_LABEL = "From Booksy import — unconfirmed"
export const BOOKSY_IMPORT_SOURCE = "booksy-import"
export const BOOKSY_REVENUE_NOTE =
  "Takings are Service value plus Add-ons value of Completed appointments only. Booksy's Revenue columns are checkout-only (read £0 for LTZ) and are never used, and Booksy's per-staff Total row (all statuses) is never used as takings."

export type AppointmentStatus = "completed" | "cancelled" | "no-show" | "other"

export type StaffTakings = {
  /** Name used for matching, e.g. "Alex" from "Alex - Senior Barber". */
  staffName: string
  /** Staff header exactly as in the file. */
  staffLabel: string
  completedServiceValuePence: number
  completedAddonsPence: number
  completedCount: number
  cancelledCount: number
  noShowCount: number
  otherCount: number
  /** Booksy's per-barber "Total" row Service value, kept for reference only (all statuses, all dates in the file). */
  booksyTotalRowPence: number | null
  /** Booksy's per-barber "Total" row Add-ons value, reference only. */
  booksyTotalRowAddonsPence: number | null
}

/** An appointment dated outside the report's app week (e.g. Booksy's Sunday). Client names are never kept. */
export type OutOfWeekRow = {
  staffName: string
  bookingId: string | null
  date: string
  time: string | null
  service: string | null
  status: AppointmentStatus
  serviceValuePence: number
  addonsPence: number
  /** The app week this row belongs to. */
  weekEnding: string
}

export type AppointmentsReport = {
  businessName: string | null
  businessAddress: string | null
  periodFrom: string
  periodTo: string
  weekEnding: string
  dateOrder: DateOrder
  staff: StaffTakings[]
  /** Every data row in the file, in-week and out-of-week. */
  rowsInFile: number
  outOfWeek: OutOfWeekRow[]
  warnings: string[]
}

/** Takings for a staff line: Service value + Add-ons value of Completed appointments. */
export const takingsPence = (s: { completedServiceValuePence: number; completedAddonsPence: number }) =>
  s.completedServiceValuePence + s.completedAddonsPence

export type OccupancyRow = {
  staffName: string
  visitMinutes: number | null
  workingMinutes: number | null
  /** Booksy's Staff Occupancy %, exactly as shown (e.g. 72.5). */
  occupancyPercent?: number | null
}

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

/** Numeric dates are day-first (UK, "dmy") or month-first (Booksy's export, "mdy", e.g. 12/21/26). */
export type DateOrder = "dmy" | "mdy"

/** UK-style date text → ISO date. Accepts 21/12/2026, 21.12.2026, 21-12-2026, 21 Dec 2026, 2026-12-21. */
export function parseUkDate(text: string): string | null {
  return parseDateWithOrder(text, "dmy", false)
}

/**
 * Date (optionally followed by a time, e.g. "12/24/26 12:15 PM") → ISO date,
 * reading a numeric date in the given order. An Excel date serial (e.g. 46380.5)
 * is accepted too, in case a sheet stores the date as a number.
 */
export function parseDateWithOrder(text: string, order: DateOrder, allowTime = true): string | null {
  let t = text.trim()
  if (/^\d{5}(\.\d+)?$/.test(t)) {
    const serial = Math.floor(Number(t))
    const d = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000)
    return validIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
  }
  if (allowTime) t = t.replace(/[ ,T]+\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\s*(?:[ap]\.?m\.?)?\s*$/i, "").trim()
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/)
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
    const [a, b] = [Number(m[1]), Number(m[2])]
    return order === "dmy" ? validIso(y, b, a) : validIso(y, a, b)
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

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)

/**
 * Which way round the report's numeric dates are. A report period is at most
 * one week, so only one reading usually gives a valid 0–6 day span
 * ("12/21/26 to 12/27/26" can only be month-first). If both readings work,
 * a two-digit year means Booksy's own month-first export; otherwise day-first.
 */
export function detectDateOrder(fromText: string, toText: string): DateOrder | null {
  const fits = (o: DateOrder) => {
    const f = parseDateWithOrder(fromText, o)
    const t = parseDateWithOrder(toText, o)
    return !!f && !!t && daysBetween(f, t) >= 0 && daysBetween(f, t) <= 6
  }
  const dmy = fits("dmy")
  const mdy = fits("mdy")
  if (dmy && mdy) return /\/\d{2}\s*$/.test(fromText.trim().split(/\s+/)[0]) ? "mdy" : "dmy"
  if (dmy) return "dmy"
  if (mdy) return "mdy"
  return null
}

/**
 * The app week (Sunday–Saturday, keyed by its Saturday) a report belongs to.
 * Booksy's own week runs Monday–Sunday, so a Mon 21 – Sun 27 Dec report
 * belongs to week ending Sat 26 Dec (6 of its 7 days); the Sunday is carried.
 * Ties go to the week the report starts in.
 */
export function targetWeekEnding(periodFrom: string, periodTo: string): string {
  const counts = new Map<string, number>()
  for (let d = periodFrom; d <= periodTo; d = addDaysIso(d, 1)) {
    const we = weekEndingFor(d)
    counts.set(we, (counts.get(we) ?? 0) + 1)
  }
  let best = weekEndingFor(periodFrom)
  for (const [we, n] of counts) if (n > (counts.get(best) ?? 0)) best = we
  return best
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

const PERIOD_RE = /period\s+from\s*:?\s*(.+?)\s+to\s*:?\s*(.+)$/i
const isPeriodLine = (text: string) => PERIOD_RE.test(text)

/** "Alex - Senior Barber" → "Alex"; "Staff member: Mario" → "Mario". */
export function cleanStaffName(label: string): string {
  return label
    .replace(/^staff(?:\s+member)?\s*:\s*/i, "")
    .split(/\s+[-–—]\s+/)[0]
    .trim()
}

/** Splits a one-cell shop line "LESS THAN ZERO - Woodseats, 623 Chesterfield Road, S8 0RX, Sheffield" into name and address. */
function splitShopLine(cells: string[]): { name: string; address: string | null } {
  if (cells.length > 1) return { name: cells[0], address: cells.slice(1).join(", ") }
  const [name, ...rest] = cells[0].split(/,\s*/)
  return { name: name.trim(), address: rest.join(", ").trim() || null }
}

type Pending = { text: string; cells: string[] }
type Cols = { value: number; addons: number; status: number; date: number; booking: number; service: number }

/**
 * Parses Booksy's "Appointments by staff member" export. Reads the original
 * layout (business rows, one period row, then staff sections) and the grouped
 * layout (each staff block repeats its own shop line and period line).
 */
export function parseAppointmentsReport(rows: string[][]): ParseResult<AppointmentsReport> {
  const warnings: string[] = []

  const periodTexts: { from: string; to: string; row: number }[] = []
  rows.forEach((r, i) => {
    const m = nonEmpty(r).join(" ").match(PERIOD_RE)
    if (m) periodTexts.push({ from: m[1].trim(), to: m[2].trim(), row: i })
  })
  if (periodTexts.length === 0) {
    return { ok: false, error: 'No "Period from … to …" row found. Is this the "Appointments by staff member" report?' }
  }
  const distinct = new Set(periodTexts.map((p) => `${p.from}|${p.to}`))
  if (distinct.size > 1) return { ok: false, error: "Staff sections in this file cover different periods. Download one week per file." }

  const order = detectDateOrder(periodTexts[0].from, periodTexts[0].to)
  const periodFrom = order ? parseDateWithOrder(periodTexts[0].from, order) : null
  const periodTo = order ? parseDateWithOrder(periodTexts[0].to, order) : null
  if (!order || !periodFrom || !periodTo) {
    const f = parseDateWithOrder(periodTexts[0].from, "dmy") ?? parseDateWithOrder(periodTexts[0].from, "mdy")
    const t = parseDateWithOrder(periodTexts[0].to, "dmy") ?? parseDateWithOrder(periodTexts[0].to, "mdy")
    if (f && t) {
      return {
        ok: false,
        error: t < f ? "The report period ends before it starts." : "The report covers more than one week. Download one week per file.",
      }
    }
    return { ok: false, error: "The report's period dates couldn't be read." }
  }
  const weekEnding = targetWeekEnding(periodFrom, periodTo)
  const spansTwoWeeks = weekEndingFor(periodFrom) !== weekEndingFor(periodTo)

  const sections: StaffTakings[] = []
  const outOfWeek: OutOfWeekRow[] = []
  let current: StaffTakings | null = null
  let cols: Cols | null = null
  let pending: Pending[] = []
  let grouped = false
  let shop: { name: string; address: string | null } | null = null
  let rowsInFile = 0

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (isBlankRow(row)) continue
    const lower = row.map(norm)
    const valueCol = lower.indexOf("service value")
    const statusCol = lower.indexOf("status")
    if (valueCol >= 0 && statusCol >= 0) {
      const last = pending[pending.length - 1]
      let label: string | undefined
      if (last && isPeriodLine(last.text)) {
        grouped = true
        const labels = pending.filter((p) => !isPeriodLine(p.text))
        label = labels[0]?.text
        const shopLine = labels.length >= 2 ? labels[labels.length - 1] : null
        if (shopLine && !shop) shop = splitShopLine(shopLine.cells)
      } else {
        label = [...pending].reverse().find((p) => p.cells.length === 1 && !isPeriodLine(p.text))?.text
      }
      pending = []
      if (!label || !cleanStaffName(label)) {
        warnings.push(`Row ${i + 1}: a staff section has no name above its column headers; skipped.`)
        current = null
        cols = null
        continue
      }
      current = {
        staffName: cleanStaffName(label),
        staffLabel: label.trim(),
        completedServiceValuePence: 0,
        completedAddonsPence: 0,
        completedCount: 0,
        cancelledCount: 0,
        noShowCount: 0,
        otherCount: 0,
        booksyTotalRowPence: null,
        booksyTotalRowAddonsPence: null,
      }
      sections.push(current)
      cols = {
        value: valueCol,
        addons: lower.findIndex((h) => /^add[\s-]?ons?(?: value)?$/.test(h)),
        status: statusCol,
        date: lower.findIndex((h) => h === "date & time" || h === "date and time" || h === "date"),
        booking: lower.indexOf("booking id"),
        service: lower.indexOf("service"),
      }
      continue
    }
    const cells = nonEmpty(row)
    if (/^total\b/i.test(cells[0] ?? "")) {
      if (current && cols) {
        current.booksyTotalRowPence = parseMoneyPence(row[cols.value] ?? "")
        current.booksyTotalRowAddonsPence = cols.addons >= 0 ? parseMoneyPence(row[cols.addons] ?? "") : null
      }
      current = null
      cols = null
      pending = []
      continue
    }
    if (current && cols) {
      rowsInFile++
      const status = classifyStatus(row[cols.status] ?? "")
      const serviceRaw = row[cols.value] ?? ""
      const addonsRaw = cols.addons >= 0 ? (row[cols.addons] ?? "") : ""
      const servicePence = parseMoneyPence(serviceRaw)
      const addonsPence = parseMoneyPence(addonsRaw)
      const dateText = cols.date >= 0 ? (row[cols.date] ?? "") : ""
      const date = dateText ? parseDateWithOrder(dateText, order) : null

      if (spansTwoWeeks) {
        if (!date) {
          warnings.push(`Row ${i + 1}: date "${dateText}" couldn't be read, so it can't be placed in a week; not imported.`)
          continue
        }
        const rowWeek = weekEndingFor(date)
        if (rowWeek !== weekEnding) {
          const time = dateText.match(/\d{1,2}:\d{2}\s*(?:[ap]m)?/i)?.[0] ?? null
          outOfWeek.push({
            staffName: current.staffName,
            bookingId: cols.booking >= 0 ? (row[cols.booking] ?? "").trim() || null : null,
            date,
            time,
            service: cols.service >= 0 ? (row[cols.service] ?? "").trim() || null : null,
            status,
            serviceValuePence: servicePence ?? 0,
            addonsPence: addonsPence ?? 0,
            weekEnding: rowWeek,
          })
          continue
        }
      }
      if (date && (date < periodFrom || date > periodTo)) {
        warnings.push(`Row ${i + 1}: dated ${date}, outside the report period.`)
      }
      if (status === "completed") {
        if (servicePence === null) warnings.push(`Row ${i + 1}: Service value "${serviceRaw}" couldn't be read; counted as £0.`)
        if (addonsPence === null) warnings.push(`Row ${i + 1}: Add-ons value "${addonsRaw}" couldn't be read; counted as £0.`)
        current.completedServiceValuePence += servicePence ?? 0
        current.completedAddonsPence += addonsPence ?? 0
        current.completedCount++
      } else if (status === "cancelled") current.cancelledCount++
      else if (status === "no-show") current.noShowCount++
      else current.otherCount++
      continue
    }
    pending.push({ text: cells.join(" "), cells })
  }

  if (sections.length === 0) {
    return { ok: false, error: 'No staff sections found (looking for a header row with "Service value" and "Status").' }
  }

  let businessName: string | null
  let businessAddress: string | null
  if (grouped) {
    businessName = shop?.name ?? null
    businessAddress = shop?.address ?? null
  } else {
    const headerLines = rows
      .slice(0, periodTexts[0].row)
      .map((r) => nonEmpty(r).join(" "))
      .filter(Boolean)
    businessName = headerLines[0] ?? null
    businessAddress = headerLines.slice(1).join(", ") || null
  }

  const merged = new Map<string, StaffTakings>()
  for (const s of sections) {
    const k = norm(s.staffName)
    const prev = merged.get(k)
    if (!prev) {
      merged.set(k, { ...s })
      continue
    }
    warnings.push(`${s.staffName} appears in more than one section; sections are added together.`)
    prev.completedServiceValuePence += s.completedServiceValuePence
    prev.completedAddonsPence += s.completedAddonsPence
    prev.completedCount += s.completedCount
    prev.cancelledCount += s.cancelledCount
    prev.noShowCount += s.noShowCount
    prev.otherCount += s.otherCount
    prev.booksyTotalRowPence =
      prev.booksyTotalRowPence === null || s.booksyTotalRowPence === null ? null : prev.booksyTotalRowPence + s.booksyTotalRowPence
    prev.booksyTotalRowAddonsPence =
      prev.booksyTotalRowAddonsPence === null || s.booksyTotalRowAddonsPence === null
        ? null
        : prev.booksyTotalRowAddonsPence + s.booksyTotalRowAddonsPence
  }

  if (outOfWeek.length > 0) {
    warnings.push(
      `${outOfWeek.length} appointment${outOfWeek.length === 1 ? "" : "s"} fall outside week ending ${weekEnding} (Booksy's week runs Monday–Sunday) and ${outOfWeek.length === 1 ? "is" : "are"} carried to the week ${outOfWeek.length === 1 ? "it belongs" : "they belong"} to, not counted here.`,
    )
  }

  return {
    ok: true,
    value: {
      businessName,
      businessAddress,
      periodFrom,
      periodTo,
      weekEnding,
      dateOrder: order,
      staff: Array.from(merged.values()),
      rowsInFile,
      outOfWeek,
      warnings,
    },
  }
}

// ---------------------------------------------------------------- shop check

/** The Booksy businesses the app imports, and how to recognise each from the file's shop line. */
export const BOOKSY_SHOPS = [
  { siteId: 1, slug: "soresby", label: "LTZ Soresby (Chesterfield)", match: /soresby|less than zero\s*-\s*chesterfield/i },
  { siteId: 3, slug: "woodseats", label: "LTZ Woodseats", match: /woodseats/i },
] as const

export function shopBySlugOrId(value: unknown): (typeof BOOKSY_SHOPS)[number] | null {
  if (typeof value === "number") return BOOKSY_SHOPS.find((s) => s.siteId === value) ?? null
  if (typeof value === "string") {
    const v = value.trim().toLowerCase()
    return BOOKSY_SHOPS.find((s) => s.slug === v || String(s.siteId) === v) ?? null
  }
  return null
}

/**
 * Refuses a file whose shop line clearly names a different shop from the chosen
 * site (e.g. a Woodseats export uploaded against Soresby). Unknown shop lines pass.
 */
export function shopMismatch(report: Pick<AppointmentsReport, "businessName" | "businessAddress">, siteId: number): string | null {
  const text = `${report.businessName ?? ""} ${report.businessAddress ?? ""}`
  const named = BOOKSY_SHOPS.filter((s) => s.match.test(text))
  if (named.length !== 1) return null
  if (named[0].siteId === siteId) return null
  return `This file is for ${named[0].label}, not the site chosen. Nothing was saved.`
}

// ---------------------------------------------------------------- staff occupancy

/** Booksy's Staff Occupancy % → number. "72.5%" → 72.5. Blank/unreadable → null. */
export function parsePercent(text: string): number | null {
  const t = text.trim().replace(/%$/, "").trim()
  if (t === "" || t === "-") return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 && n <= 1000 ? Math.round(n * 100) / 100 : null
}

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
  const pctCol = header.findIndex((h) => h === "occupancy" || h === "occupancy %" || h === "staff occupancy")
  const nameCol = header.findIndex((h) => /staff|name|employee/.test(h))
  const nameAt = nameCol >= 0 ? nameCol : 0
  const out: OccupancyRow[] = []
  for (const row of rows.slice(headerIdx + 1)) {
    const name = (row[nameAt] ?? "").trim()
    if (!name || /^total\b/i.test(name)) continue
    const o: OccupancyRow = {
      staffName: name,
      visitMinutes: parseDurationMinutes(row[visitCol] ?? ""),
      workingMinutes: parseDurationMinutes(row[workCol] ?? ""),
    }
    if (pctCol >= 0) o.occupancyPercent = parsePercent(row[pctCol] ?? "")
    out.push(o)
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
  const n = norm(cleanStaffName(staffName))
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
  completedAddonsPence: number
  completedCount: number
  cancelledCount: number
  noShowCount: number
  otherCount: number
  booksyTotalRowPence: number | null
  booksyTotalRowAddonsPence: number | null
  visitMinutes: number | null
  workingMinutes: number | null
  occupancyPercent: number | null
  /** Appointments carried in from an earlier file (Booksy's Sunday before this week). */
  carriedInCount: number
}

/** Joins takings with occupancy (by cleaned name; occupancy-only barbers get £0 takings) and matches app barbers. */
export function buildImportLines(report: AppointmentsReport, occupancy: OccupancyRow[], barbers: SiteBarber[]): ImportLine[] {
  const key = (n: string) => norm(cleanStaffName(n))
  const occ = new Map(occupancy.map((o) => [key(o.staffName), o]))
  const lines: ImportLine[] = report.staff.map((s) => {
    const o = occ.get(key(s.staffName))
    occ.delete(key(s.staffName))
    return {
      staffName: s.staffName,
      barberId: matchStaff(s.staffName, barbers).barberId,
      completedServiceValuePence: s.completedServiceValuePence,
      completedAddonsPence: s.completedAddonsPence,
      completedCount: s.completedCount,
      cancelledCount: s.cancelledCount,
      noShowCount: s.noShowCount,
      otherCount: s.otherCount,
      booksyTotalRowPence: s.booksyTotalRowPence,
      booksyTotalRowAddonsPence: s.booksyTotalRowAddonsPence,
      visitMinutes: o?.visitMinutes ?? null,
      workingMinutes: o?.workingMinutes ?? null,
      occupancyPercent: o?.occupancyPercent ?? null,
      carriedInCount: 0,
    }
  })
  for (const o of occ.values()) {
    lines.push({
      staffName: cleanStaffName(o.staffName),
      barberId: matchStaff(o.staffName, barbers).barberId,
      completedServiceValuePence: 0,
      completedAddonsPence: 0,
      completedCount: 0,
      cancelledCount: 0,
      noShowCount: 0,
      otherCount: 0,
      booksyTotalRowPence: null,
      booksyTotalRowAddonsPence: null,
      visitMinutes: o.visitMinutes,
      workingMinutes: o.workingMinutes,
      occupancyPercent: o.occupancyPercent ?? null,
      carriedInCount: 0,
    })
  }
  return lines
}

/** A carried appointment as stored (from an earlier file), for merging into its own week. */
export type CarriedRow = Omit<OutOfWeekRow, "time">

/**
 * Adds appointments carried in from an earlier file (e.g. Booksy's Sunday that
 * belongs to this app week) to this week's lines. A booking that also appears in
 * this file is never counted twice: the file's own row wins.
 */
export function mergeCarriedRows(lines: ImportLine[], carried: CarriedRow[], bookingIdsInFile: Set<string>, barbers: SiteBarber[]): ImportLine[] {
  const out = lines.map((l) => ({ ...l }))
  for (const c of carried) {
    if (c.bookingId && bookingIdsInFile.has(c.bookingId)) continue
    let line = out.find((l) => norm(l.staffName) === norm(c.staffName))
    if (!line) {
      line = {
        staffName: c.staffName,
        barberId: matchStaff(c.staffName, barbers).barberId,
        completedServiceValuePence: 0,
        completedAddonsPence: 0,
        completedCount: 0,
        cancelledCount: 0,
        noShowCount: 0,
        otherCount: 0,
        booksyTotalRowPence: null,
        booksyTotalRowAddonsPence: null,
        visitMinutes: null,
        workingMinutes: null,
        occupancyPercent: null,
        carriedInCount: 0,
      }
      out.push(line)
    }
    line.carriedInCount++
    if (c.status === "completed") {
      line.completedServiceValuePence += c.serviceValuePence
      line.completedAddonsPence += c.addonsPence
      line.completedCount++
    } else if (c.status === "cancelled") line.cancelledCount++
    else if (c.status === "no-show") line.noShowCount++
    else line.otherCount++
  }
  return out
}

/** Booking IDs of every row in the file (in-week rows are needed to stop double counting carried rows). */
export function bookingIdsInRows(rows: string[][]): Set<string> {
  const ids = new Set<string>()
  let col = -1
  for (const r of rows) {
    const l = r.map(norm)
    if (l.includes("service value") && l.includes("status")) {
      col = l.indexOf("booking id")
      continue
    }
    if (col >= 0) {
      const v = (r[col] ?? "").trim()
      if (/^\d+$/.test(v)) ids.add(v)
    }
  }
  return ids
}

export type SiteWeekState = {
  /** The site manager has confirmed this site + week. */
  confirmed: boolean
  /** The week is locked (board report sent / week closed). */
  locked: boolean
}

export type ImportMode = "manual" | "feed"

export type ImportDecision =
  | { ok: true; replacesPrevious: boolean }
  | { ok: false; reason: "confirmed" | "locked" | "future" | "empty" | "duplicate"; message: string }

/**
 * Whether an import may be written for this site + week. A confirmed or locked
 * week is never touched. A manual upload replaces the previous unconfirmed
 * import for that site + week; the automatic feed never replaces anything —
 * a re-send for a site + week that already has an import is skipped.
 */
export function decideImport(input: {
  state: SiteWeekState
  weekEnding: string
  todayIso: string
  lines: ImportLine[]
  previousUnconfirmedRows: number
  mode?: ImportMode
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
  if ((input.mode ?? "manual") === "feed" && input.previousUnconfirmedRows > 0) {
    return { ok: false, reason: "duplicate", message: "This site and week has already been imported; the re-send was skipped." }
  }
  return { ok: true, replacesPrevious: input.previousUnconfirmedRows > 0 }
}


export const penceToPounds = (p: number) => `£${(p / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function formatMinutes(min: number | null): string {
  if (min === null) return "Not given"
  return `${Math.floor(min / 60)}h ${pad(min % 60)}m`
}
