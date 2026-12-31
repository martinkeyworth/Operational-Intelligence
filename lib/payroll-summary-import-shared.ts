// Pure, client-safe parsing + classification for the accountant payroll-summary
// import ("LTZ Barbers Ltd Employee Pay Details"). Separate from the TaxAssist
// payslip import in lib/payslip-import-shared.ts.
//
// Money is held as integer pence parsed straight from the decimal text (never
// through a float), so totals reconcile to the penny. The server re-runs this
// exact code at commit; the browser preview is never trusted.

export const SUMMARY_SOURCE = "accountant_payroll_summary" as const
export const SUMMARY_SOURCE_LABEL = "LTZ Barbers Ltd Employee Pay Details" as const
/** The only label these records may carry anywhere they are shown. */
export const SUMMARY_DISPLAY_LABEL = "Payroll summary" as const
export const SUMMARY_DISPLAY_LONG = "Payroll-summary-derived" as const

export const SUMMARY_COLUMNS = [
  "person_name",
  "tax_year",
  "period_type",
  "period_number",
  "pay_date",
  "gross_pay",
  "income_tax",
  "employee_nic",
  "employer_nic",
  "net_pay",
] as const

export const MONEY_COLUMNS = ["gross_pay", "income_tax", "employee_nic", "employer_nic", "net_pay"] as const
export type MoneyColumn = (typeof MONEY_COLUMNS)[number]
export type MoneyTotals = Record<MoneyColumn, number>

export const ALLOWED_TAX_YEARS = ["2020-21", "2021-22", "2022-23", "2023-24", "2024-25", "2025-26"] as const
export const MAX_SUMMARY_ROWS = 5000
export const MAX_SUMMARY_BYTES = 2_000_000

export type PeriodType = "weekly" | "monthly"

export type SummaryRecord = {
  personName: string
  taxYear: string
  periodType: PeriodType
  periodNumber: number
  payDate: string
  /** Pence. */
  money: MoneyTotals
}

export type ParsedSummaryRow = {
  /** 1-based data row number (header excluded) — what HR sees. */
  index: number
  personName: string
  record: SummaryRecord | null
  /** The raw money cells as typed in the file, for the independent file-side total. */
  rawMoney: Partial<Record<MoneyColumn, string>>
  errors: string[]
  warnings: string[]
}

export type ParsedSummaryFile = {
  rows: ParsedSummaryRow[]
  fileErrors: string[]
}

// --- primitives ------------------------------------------------------------

export const zeroTotals = (): MoneyTotals => ({ gross_pay: 0, income_tax: 0, employee_nic: 0, employer_nic: 0, net_pay: 0 })

/**
 * Pence from a money cell. Accepts "1234.56", "1,234.56", "£12.30", "12.3", "12".
 * At most two decimal places, never negative. Parsed as text, never via float.
 */
export function parseMoney(raw: string, field: string): number | string {
  const s = raw.trim().replace(/^£/, "").replace(/,(?=\d{3}(\D|$))/g, "")
  if (!s) return `${field} is missing`
  if (s.startsWith("-")) return `${field} can't be negative`
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(s)
  if (!m) {
    if (/^\d+\.\d{3,}$/.test(s)) return `${field} "${raw.trim()}" has more than 2 decimal places`
    return `${field} "${raw.trim()}" is not an amount`
  }
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"))
}

export function penceToDecimal(p: number): string {
  const neg = p < 0
  const a = Math.abs(p)
  return `${neg ? "-" : ""}${Math.floor(a / 100)}.${String(a % 100).padStart(2, "0")}`
}

export function fmtPounds(p: number): string {
  const neg = p < 0
  const a = Math.abs(p)
  const pounds = Math.floor(a / 100).toLocaleString("en-GB")
  return `${neg ? "−" : ""}£${pounds}.${String(a % 100).padStart(2, "0")}`
}

export function isAllowedTaxYear(s: string): boolean {
  return (ALLOWED_TAX_YEARS as readonly string[]).includes(s)
}

/** ISO date from "YYYY-MM-DD" or UK "DD/MM/YYYY"; null when not a real date. */
export function parsePayDate(raw: string): string | null {
  const s = raw.trim()
  let iso: string | null = null
  const uk = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s)
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) iso = s
  else if (uk) iso = `${uk[3]}-${uk[2].padStart(2, "0")}-${uk[1].padStart(2, "0")}`
  if (!iso) return null
  const d = new Date(`${iso}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null
}

/** UK tax year "2024-25" runs 6 Apr 2024 – 5 Apr 2025 (RTI: the pay date decides the year). */
export function taxYearBounds(taxYear: string): { from: string; to: string } {
  const start = Number(taxYear.slice(0, 4))
  return { from: `${start}-04-06`, to: `${start + 1}-04-05` }
}

export function summaryKey(personId: number, taxYear: string, periodType: PeriodType, periodNumber: number): string {
  return `${personId}|${taxYear}|${periodType}|${periodNumber}`
}

// --- CSV -------------------------------------------------------------------

/** RFC 4180 CSV: quoted fields, doubled quotes, CRLF/LF, BOM. Never throws. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "")
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += ch
      continue
    }
    if (ch === '"' && cell === "") quoted = true
    else if (ch === ",") {
      row.push(cell)
      cell = ""
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ""
    } else cell += ch
  }
  if (cell !== "" || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""))
}

/** Header problems, or [] when the header is exactly the ten required columns. */
export function checkHeader(header: string[]): string[] {
  const got = header.map((h) => h.trim().toLowerCase())
  const errors: string[] = []
  const missing = SUMMARY_COLUMNS.filter((c) => !got.includes(c))
  const extra = got.filter((c) => !(SUMMARY_COLUMNS as readonly string[]).includes(c))
  const dupes = got.filter((c, i) => got.indexOf(c) !== i)
  if (missing.length) errors.push(`Missing column${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`)
  if (extra.length) errors.push(`Unexpected column${extra.length === 1 ? "" : "s"}: ${extra.map((c) => c || "(blank)").join(", ")}`)
  if (dupes.length) errors.push(`Repeated column${dupes.length === 1 ? "" : "s"}: ${[...new Set(dupes)].join(", ")}`)
  return errors
}

/** Validate one data row (cells keyed by column). Never throws. */
export function parseSummaryRow(cells: Record<string, string>, index: number): ParsedSummaryRow {
  const errors: string[] = []
  const warnings: string[] = []
  const get = (k: string) => (cells[k] ?? "").trim()

  const personName = get("person_name").replace(/\s+/g, " ")
  if (!personName) errors.push("person_name is missing")
  else if (personName.length > 120) errors.push("person_name is too long")

  const taxYear = get("tax_year")
  if (!taxYear) errors.push("tax_year is missing")
  else if (!/^\d{4}-\d{2}$/.test(taxYear) || (Number(taxYear.slice(0, 4)) + 1) % 100 !== Number(taxYear.slice(5)))
    errors.push(`tax_year "${taxYear}" must look like 2024-25`)
  else if (!isAllowedTaxYear(taxYear)) errors.push(`tax_year ${taxYear} is outside 2020-21 to 2025-26`)

  const periodTypeRaw = get("period_type").toLowerCase()
  const periodType = periodTypeRaw === "weekly" || periodTypeRaw === "monthly" ? (periodTypeRaw as PeriodType) : null
  if (!periodType) errors.push(`period_type "${get("period_type")}" must be weekly or monthly`)

  const pn = get("period_number")
  const periodNumber = /^\d{1,2}$/.test(pn) ? Number(pn) : NaN
  if (!Number.isInteger(periodNumber)) errors.push(`period_number "${pn}" must be a whole number`)
  else if (periodType === "weekly" && (periodNumber < 1 || periodNumber > 53)) errors.push("Weekly period_number must be 1–53")
  else if (periodType === "monthly" && (periodNumber < 1 || periodNumber > 12)) errors.push("Monthly period_number must be 1–12")

  const payDateRaw = get("pay_date")
  const payDate = parsePayDate(payDateRaw)
  if (!payDateRaw) errors.push("pay_date is missing")
  else if (!payDate) errors.push(`pay_date "${payDateRaw}" is not a valid date (YYYY-MM-DD or DD/MM/YYYY)`)
  else if (taxYear && isAllowedTaxYear(taxYear)) {
    const b = taxYearBounds(taxYear)
    if (payDate < b.from || payDate > b.to) errors.push(`pay_date ${payDate} is outside tax year ${taxYear} (${b.from} to ${b.to})`)
  }

  const money = zeroTotals()
  const rawMoney: Partial<Record<MoneyColumn, string>> = {}
  for (const col of MONEY_COLUMNS) {
    rawMoney[col] = get(col)
    const p = parseMoney(get(col), col)
    if (typeof p === "string") errors.push(p)
    else money[col] = p
  }

  if (errors.length || !periodType || !payDate) {
    return { index, personName, record: null, rawMoney, errors, warnings }
  }

  if (money.net_pay > money.gross_pay) errors.push(`net_pay ${fmtPounds(money.net_pay)} is more than gross_pay ${fmtPounds(money.gross_pay)}`)
  else {
    const implied = money.gross_pay - money.income_tax - money.employee_nic - money.net_pay
    if (implied < 0)
      warnings.push(`gross − tax − employee NIC = ${fmtPounds(money.gross_pay - money.income_tax - money.employee_nic)}, less than net ${fmtPounds(money.net_pay)}`)
    else if (implied > 0) warnings.push(`${fmtPounds(implied)} of other deductions implied (e.g. pension, student loan)`)
  }
  if (errors.length) return { index, personName, record: null, rawMoney, errors, warnings }

  return {
    index,
    personName,
    record: { personName, taxYear, periodType, periodNumber, payDate, money },
    rawMoney,
    errors,
    warnings,
  }
}

/** Parse the whole CSV text. */
export function parseSummaryCsv(text: string): ParsedSummaryFile {
  if (text.length > MAX_SUMMARY_BYTES) return { rows: [], fileErrors: ["File is too large (max 2 MB)"] }
  const table = parseCsv(text)
  if (!table.length) return { rows: [], fileErrors: ["File is empty"] }
  const header = table[0].map((h) => h.trim().toLowerCase())
  const headerErrors = checkHeader(header)
  if (headerErrors.length) return { rows: [], fileErrors: headerErrors }
  const data = table.slice(1)
  if (!data.length) return { rows: [], fileErrors: ["File has a header but no rows"] }
  if (data.length > MAX_SUMMARY_ROWS) return { rows: [], fileErrors: [`Too many rows (max ${MAX_SUMMARY_ROWS})`] }

  const rows = data.map((cells, i) => {
    const index = i + 1
    if (cells.length !== header.length) {
      return {
        index,
        personName: (cells[header.indexOf("person_name")] ?? "").trim(),
        record: null,
        rawMoney: {},
        errors: [`Row has ${cells.length} values, expected ${header.length}`],
        warnings: [],
      } satisfies ParsedSummaryRow
    }
    const byCol: Record<string, string> = {}
    header.forEach((h, j) => (byCol[h] = cells[j] ?? ""))
    return parseSummaryRow(byCol, index)
  })
  return { rows, fileErrors: [] }
}

// --- person matching -------------------------------------------------------

/** Case/whitespace/punctuation/accent-insensitive name. */
export function normaliseName(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/** The key the import groups names by: exact text, case/space-insensitive. */
export function nameKey(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase()
}

export type MatchKind = "exact" | "normalised" | "first-last" | "hr-chosen"
export type PersonMatch =
  | { personId: number; kind: MatchKind; note: string }
  | { personId: null; kind: "none" | "ambiguous"; note: string; candidates: number[] }

/**
 * Conservative match of an accountant name to an existing person record.
 *  1. exact text (case/space-insensitive), unique
 *  2. normalised (punctuation/accents/hyphens ignored), unique
 *  3. same first and last name, ignoring only middle names/initials, unique,
 *     and only when the record itself has a first AND last name
 * Anything else — including two possible records — is left unmatched for HR.
 * Never guesses, never creates a record.
 */
export function matchPerson<T extends { id: number; name: string }>(name: string, people: T[]): PersonMatch {
  const exact = people.filter((p) => nameKey(p.name) === nameKey(name))
  if (exact.length === 1) return { personId: exact[0].id, kind: "exact", note: "Exact name match" }
  if (exact.length > 1)
    return { personId: null, kind: "ambiguous", note: `${exact.length} records share this exact name`, candidates: exact.map((p) => p.id) }

  const n = normaliseName(name)
  if (!n) return { personId: null, kind: "none", note: "No name", candidates: [] }
  const norm = people.filter((p) => normaliseName(p.name) === n)
  if (norm.length === 1) return { personId: norm[0].id, kind: "normalised", note: `Matched ignoring case/punctuation to ${norm[0].name}` }
  if (norm.length > 1)
    return { personId: null, kind: "ambiguous", note: `${norm.length} records match once punctuation is ignored`, candidates: norm.map((p) => p.id) }

  const t = n.split(" ")
  if (t.length >= 2) {
    const fl = people.filter((p) => {
      const pt = normaliseName(p.name).split(" ")
      if (pt.length < 2) return false
      if (pt.length > 2 && t.length > 2) return false
      return pt[0] === t[0] && pt[pt.length - 1] === t[t.length - 1] && pt[0].length > 1 && t[0].length > 1
    })
    if (fl.length === 1)
      return { personId: fl[0].id, kind: "first-last", note: `Matched on first and last name to ${fl[0].name} (middle name/initial ignored)` }
    if (fl.length > 1)
      return { personId: null, kind: "ambiguous", note: `${fl.length} records share this first and last name`, candidates: fl.map((p) => p.id) }
  }

  // Candidates for HR to look at, never auto-applied.
  const candidates = people
    .filter((p) => {
      const pt = normaliseName(p.name).split(" ")
      return pt[0] === t[0] || (t.length > 1 && pt.includes(t[t.length - 1]))
    })
    .map((p) => p.id)
  return { personId: null, kind: "none", note: "No person record matches this name", candidates }
}

// --- classification --------------------------------------------------------

export type SummaryStatus = "create" | "duplicate" | "unmatched" | "error"
export const SUMMARY_STATUSES: SummaryStatus[] = ["create", "duplicate", "unmatched", "error"]

export type ClassifiedSummaryRow = {
  index: number
  personName: string
  personId: number | null
  personLabel: string | null
  matchNote: string | null
  taxYear: string | null
  periodType: PeriodType | null
  periodNumber: number | null
  payDate: string | null
  money: MoneyTotals | null
  status: SummaryStatus
  reasons: string[]
  warnings: string[]
}

export type UnmatchedName = { key: string; name: string; rows: number[]; note: string; candidates: number[] }

export type SummaryClassification = {
  rows: ClassifiedSummaryRow[]
  counts: Record<SummaryStatus, number>
  totalsByStatus: Record<SummaryStatus, MoneyTotals>
  unmatched: UnmatchedName[]
  fileErrors: string[]
}

/**
 * Decide each row's fate. `matches` maps nameKey(person_name) → person id or
 * null (unmatched); `existingKeys` holds summaryKey()s already stored.
 */
export function classifySummary(input: {
  parsed: ParsedSummaryFile
  matches: Record<string, PersonMatch>
  existingKeys: Set<string>
  peopleById: Map<number, { name: string }>
}): SummaryClassification {
  const { parsed, matches, existingKeys, peopleById } = input
  const seen = new Map<string, number>()
  const unmatched = new Map<string, UnmatchedName>()

  const rows = parsed.rows.map((p): ClassifiedSummaryRow => {
    const rec = p.record
    const m = p.personName ? matches[nameKey(p.personName)] : undefined
    const personId = m?.personId ?? null
    const base: ClassifiedSummaryRow = {
      index: p.index,
      personName: p.personName,
      personId,
      personLabel: personId != null ? (peopleById.get(personId)?.name ?? null) : null,
      matchNote: m?.note ?? null,
      taxYear: rec?.taxYear ?? null,
      periodType: rec?.periodType ?? null,
      periodNumber: rec?.periodNumber ?? null,
      payDate: rec?.payDate ?? null,
      money: rec?.money ?? null,
      status: "create",
      reasons: [],
      warnings: [...p.warnings],
    }
    if (!rec) return { ...base, status: "error", reasons: p.errors }

    if (personId == null) {
      const key = nameKey(p.personName)
      const u = unmatched.get(key) ?? {
        key,
        name: p.personName,
        rows: [],
        note: m?.note ?? "Not matched",
        candidates: m && m.personId == null ? m.candidates : [],
      }
      u.rows.push(p.index)
      unmatched.set(key, u)
      return { ...base, status: "unmatched", reasons: [m?.note ?? "No person record matched — resolve it in the queue"] }
    }

    const key = summaryKey(personId, rec.taxYear, rec.periodType, rec.periodNumber)
    const first = seen.get(key)
    if (first != null) {
      return {
        ...base,
        status: "error",
        reasons: [`Same person and period as row ${first} (${rec.taxYear} ${rec.periodType} ${rec.periodNumber})`],
      }
    }
    seen.set(key, p.index)
    if (existingKeys.has(key)) {
      return { ...base, status: "duplicate", reasons: [`Already stored for ${rec.taxYear} ${rec.periodType} ${rec.periodNumber} — skipped, never overwritten`] }
    }
    return base
  })

  const counts: Record<SummaryStatus, number> = { create: 0, duplicate: 0, unmatched: 0, error: 0 }
  const totalsByStatus = Object.fromEntries(SUMMARY_STATUSES.map((s) => [s, zeroTotals()])) as Record<SummaryStatus, MoneyTotals>
  for (const r of rows) {
    counts[r.status] += 1
    if (r.money) for (const c of MONEY_COLUMNS) totalsByStatus[r.status][c] += r.money[c]
  }
  return { rows, counts, totalsByStatus, unmatched: [...unmatched.values()], fileErrors: parsed.fileErrors }
}

// --- reconciliation ----------------------------------------------------------

export type Reconciliation = {
  /** Sum of the raw money cells in the uploaded file, over the rows flagged create. */
  fileTotals: MoneyTotals
  /** Sum of the period records that would be written. */
  commitTotals: MoneyTotals
  differences: Partial<MoneyTotals>
  ok: boolean
}

/** Pence from the raw cell text by a separate path (digit-by-digit), so it cross-checks parseMoney. */
export function rawCellPence(raw: string | undefined): number {
  const s = (raw ?? "").trim().replace(/^£/, "").replace(/,/g, "")
  const [whole = "0", frac = ""] = s.split(".")
  let p = 0
  for (const ch of whole) p = p * 10 + (ch.charCodeAt(0) - 48)
  return p * 100 + Number((frac + "00").slice(0, 2))
}

/**
 * Totals reconciliation, computed over the rows flagged `create` ONLY (the
 * rows that will be written). The file side re-reads each row's raw cell text;
 * the commit side sums the period records built for insertion. Any difference
 * in any field blocks the commit.
 */
export function reconcile(parsed: ParsedSummaryFile, c: SummaryClassification, commitRecords?: MoneyTotals[]): Reconciliation {
  const createIdx = new Set(c.rows.filter((r) => r.status === "create").map((r) => r.index))
  const fileTotals = zeroTotals()
  for (const p of parsed.rows) {
    if (!createIdx.has(p.index)) continue
    for (const col of MONEY_COLUMNS) fileTotals[col] += rawCellPence(p.rawMoney[col])
  }
  const commitTotals = zeroTotals()
  const records = commitRecords ?? c.rows.filter((r) => r.status === "create" && r.money).map((r) => r.money!)
  for (const m of records) for (const col of MONEY_COLUMNS) commitTotals[col] += m[col]
  const differences: Partial<MoneyTotals> = {}
  for (const col of MONEY_COLUMNS) {
    const d = commitTotals[col] - fileTotals[col]
    if (d !== 0) differences[col] = d
  }
  return { fileTotals, commitTotals, differences, ok: Object.keys(differences).length === 0 }
}

export function canCommitSummary(c: SummaryClassification, r: Reconciliation): boolean {
  return c.fileErrors.length === 0 && c.counts.create > 0 && r.ok
}

// --- historical exclusion ----------------------------------------------------

/**
 * Summary-derived, historical records never feed pay-confirmation chases,
 * receipt confirmations or NMW/compliance checks. Those jobs read only
 * apprentice_payslips and the confirmation tables; this predicate is the
 * explicit rule for any code that ever sees a mixed list.
 */
export function isChaseOrComplianceEligible(r: { isHistorical?: boolean | null; isSummaryDerived?: boolean | null }): boolean {
  return r.isHistorical !== true && r.isSummaryDerived !== true
}

export function excludeHistoricalSummary<T extends { isHistorical?: boolean | null; isSummaryDerived?: boolean | null }>(rows: T[]): T[] {
  return rows.filter(isChaseOrComplianceEligible)
}

export function periodLabel(p: { taxYear: string | null; periodType: PeriodType | null; periodNumber: number | null }): string {
  if (!p.taxYear || !p.periodType || p.periodNumber == null) return "—"
  return `${p.taxYear} · ${p.periodType === "weekly" ? "week" : "month"} ${p.periodNumber}`
}

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v)
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return `"${safe.replace(/"/g, '""')}"`
}

/** Downloadable per-row report. */
export function buildSummaryReportCsv(c: SummaryClassification): string {
  const lines = [
    ["row", "person_name", "matched_person", "tax_year", "period_type", "period_number", "pay_date", ...MONEY_COLUMNS, "status", "reasons", "warnings"].join(","),
  ]
  for (const r of c.rows) {
    lines.push(
      [
        r.index,
        r.personName,
        r.personLabel ?? "",
        r.taxYear,
        r.periodType,
        r.periodNumber,
        r.payDate,
        ...MONEY_COLUMNS.map((m) => (r.money ? penceToDecimal(r.money[m]) : "")),
        r.status,
        r.reasons.join("; "),
        r.warnings.join("; "),
      ]
        .map(csvCell)
        .join(","),
    )
  }
  for (const e of c.fileErrors) lines.push(["file", "", "", "", "", "", "", "", "", "", "", "", "error", e, ""].map(csvCell).join(","))
  return lines.join("\n")
}
