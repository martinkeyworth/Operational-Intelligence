// Pure, client-safe payslip import parsing + classification. No DB, no session:
// the server re-runs exactly this code on every committed row, so the browser
// preview can never be trusted on its own.
//
// Money and hours are held as integer hundredths (pence / centi-hours) so
// sums never drift; they're converted to "0.00" strings only for storage.

export type ImportRecord = {
  employee: string
  taxWeek: number
  taxYear: string
  payDate: string
  hours: number
  basicHours: number
  rate: number
  grossPay: number
  incomeTax: number
  nationalInsurance: number
  ssp: number
  sspYtd: number
  pensionEmployee: number
  pensionEmployeeYtd: number
  totalDeductions: number
  netPay: number
  payMethod: string
  sourceFilename: string
  file: string
  /** Lower-cased PDF basenames this record accepts (from file, then source_filename). */
  pdfCandidates: string[]
}

export type ParsedRow = {
  index: number
  employee: string
  record: ImportRecord | null
  errors: string[]
  warnings: string[]
}

export type ParsedFile = {
  header: { count: number | null; counts: Record<string, number> }
  rows: ParsedRow[]
  fileErrors: string[]
  fileWarnings: string[]
}

export type RowStatus = "create" | "duplicate" | "unmatched" | "missing-pdf" | "error"

export type ClassifiedRow = {
  index: number
  employee: string
  taxYear: string | null
  taxWeek: number | null
  payDate: string | null
  netPay: number | null
  barberId: number | null
  pdfName: string | null
  status: RowStatus
  reasons: string[]
  warnings: string[]
}

export type Classification = {
  rows: ClassifiedRow[]
  counts: Record<RowStatus, number>
  extraPdfs: string[]
  fileErrors: string[]
  fileWarnings: string[]
  /** True when there is at least one row to create and no file-level error. */
  canCommit: boolean
}

const MONEY_FIELDS = [
  ["rate", "rate"],
  ["gross_pay", "grossPay"],
  ["income_tax", "incomeTax"],
  ["national_insurance", "nationalInsurance"],
  ["ssp", "ssp"],
  ["ssp_ytd", "sspYtd"],
  ["pension_employee", "pensionEmployee"],
  ["pension_employee_ytd", "pensionEmployeeYtd"],
  ["total_deductions", "totalDeductions"],
  ["net_pay", "netPay"],
] as const

const HOUR_FIELDS = [
  ["hours", "hours"],
  ["basic_hours", "basicHours"],
] as const

export const MAX_PDF_BYTES = 3 * 1024 * 1024

export function normName(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase()
}

export function basename(p: string): string {
  const parts = p.trim().split(/[\\/]/)
  return parts[parts.length - 1] ?? ""
}

export function dedupeKey(barberId: number, taxYear: string, taxWeek: number): string {
  return `${barberId}|${taxYear}|${taxWeek}`
}

/** Hundredths (pence / centi-hours) from a JSON number; error text when invalid. */
export function toHundredths(v: unknown, field: string): number | string {
  if (typeof v !== "number" || !Number.isFinite(v)) return `${field} must be a number`
  if (v < 0) return `${field} can't be negative`
  if (v > 1_000_000) return `${field} is implausibly large`
  const h = Math.round(v * 100)
  if (Math.abs(v * 100 - h) > 1e-6) return `${field} has more than 2 decimal places`
  return h
}

export function fromHundredths(h: number): string {
  return (h / 100).toFixed(2)
}

export function fmtPence(h: number): string {
  return `£${fromHundredths(h)}`
}

export function isValidTaxYear(s: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(s)
  if (!m) return false
  return (Number(m[1]) + 1) % 100 === Number(m[2])
}

export function isValidIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** Validate one JSON record. Never throws. */
export function parseRecord(raw: unknown, index: number): ParsedRow {
  const errors: string[] = []
  const warnings: string[] = []
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { index, employee: "", record: null, errors: ["Row is not an object"], warnings }
  }
  const r = raw as Record<string, unknown>
  const str = (k: string, max = 200): string => {
    const v = r[k]
    if (typeof v !== "string" || !v.trim()) {
      errors.push(`${k} is missing`)
      return ""
    }
    if (v.length > max) errors.push(`${k} is too long`)
    return v.trim()
  }

  const employee = str("employee", 120)
  const taxYear = str("tax_year", 7)
  if (taxYear && !isValidTaxYear(taxYear)) errors.push(`tax_year "${taxYear}" must look like 2025-26`)
  const taxWeek = r.tax_week
  if (typeof taxWeek !== "number" || !Number.isInteger(taxWeek) || taxWeek < 1 || taxWeek > 53) {
    errors.push("tax_week must be a whole number 1–53")
  }
  const payDate = str("pay_date", 10)
  if (payDate && !isValidIsoDate(payDate)) errors.push(`pay_date "${payDate}" is not a valid YYYY-MM-DD date`)
  const payMethod = str("pay_method", 40)
  const sourceFilename = str("source_filename", 255)
  const file = str("file", 255)
  if (file && !/\.pdf$/i.test(file)) errors.push("file must point to a .pdf")

  const nums: Record<string, number> = {}
  for (const [key, prop] of [...MONEY_FIELDS, ...HOUR_FIELDS]) {
    const h = toHundredths(r[key], key)
    if (typeof h === "string") errors.push(h)
    else nums[prop] = h
  }

  if (errors.length) return { index, employee, record: null, errors, warnings }

  const rec: ImportRecord = {
    employee,
    taxWeek: taxWeek as number,
    taxYear,
    payDate,
    payMethod,
    sourceFilename,
    file,
    pdfCandidates: [...new Set([basename(file), basename(sourceFilename)].filter(Boolean).map((s) => s.toLowerCase()))],
    hours: nums.hours,
    basicHours: nums.basicHours,
    rate: nums.rate,
    grossPay: nums.grossPay,
    incomeTax: nums.incomeTax,
    nationalInsurance: nums.nationalInsurance,
    ssp: nums.ssp,
    sspYtd: nums.sspYtd,
    pensionEmployee: nums.pensionEmployee,
    pensionEmployeeYtd: nums.pensionEmployeeYtd,
    totalDeductions: nums.totalDeductions,
    netPay: nums.netPay,
  }

  warnings.push(...arithmeticWarnings(rec))
  return { index, employee, record: rec, errors, warnings }
}

/** Flags figures that don't add up. A warning, never a silent pass or a block. */
export function arithmeticWarnings(rec: Pick<ImportRecord,
  "grossPay" | "totalDeductions" | "netPay" | "incomeTax" | "nationalInsurance" | "pensionEmployee"
>): string[] {
  const out: string[] = []
  const expectedNet = rec.grossPay - rec.totalDeductions
  if (expectedNet !== rec.netPay) {
    out.push(
      `gross ${fmtPence(rec.grossPay)} − deductions ${fmtPence(rec.totalDeductions)} = ${fmtPence(expectedNet)}, but net is ${fmtPence(rec.netPay)}`,
    )
  }
  const parts = rec.incomeTax + rec.nationalInsurance + rec.pensionEmployee
  if (parts !== rec.totalDeductions) {
    out.push(
      `tax + NI + pension = ${fmtPence(parts)}, but total deductions is ${fmtPence(rec.totalDeductions)}`,
    )
  }
  return out
}

/** Parse the whole payslips-N.json text and check it against its own header. */
export function parseImportFile(text: string): ParsedFile {
  const empty: ParsedFile = { header: { count: null, counts: {} }, rows: [], fileErrors: [], fileWarnings: [] }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { ...empty, fileErrors: ["File is not valid JSON"] }
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return { ...empty, fileErrors: ["Top level must be an object with count, counts and payslips"] }
  }
  const top = json as Record<string, unknown>
  if (!Array.isArray(top.payslips)) return { ...empty, fileErrors: ["payslips must be an array"] }
  if (top.payslips.length > 2000) return { ...empty, fileErrors: ["Too many payslips in one file (max 2000)"] }

  const fileErrors: string[] = []
  const fileWarnings: string[] = []
  const count = typeof top.count === "number" && Number.isInteger(top.count) ? top.count : null
  if (count == null) fileErrors.push("count is missing or not a whole number")

  const counts: Record<string, number> = {}
  if (top.counts && typeof top.counts === "object" && !Array.isArray(top.counts)) {
    for (const [k, v] of Object.entries(top.counts as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isInteger(v)) counts[k] = v
      else fileErrors.push(`counts["${k}"] is not a whole number`)
    }
  } else {
    fileErrors.push("counts is missing")
  }

  const rows = top.payslips.map((r, i) => parseRecord(r, i + 1))

  if (count != null && count !== rows.length) {
    fileErrors.push(`Header says count ${count}, but the file has ${rows.length} payslips`)
  }

  const actual = new Map<string, { label: string; n: number }>()
  for (const r of rows) {
    if (!r.employee) continue
    const k = normName(r.employee)
    const e = actual.get(k) ?? { label: r.employee, n: 0 }
    e.n += 1
    actual.set(k, e)
  }
  const declared = new Map(Object.entries(counts).map(([k, v]) => [normName(k), { label: k, n: v }]))
  for (const [k, d] of declared) {
    const a = actual.get(k)?.n ?? 0
    if (a !== d.n) fileErrors.push(`Header says ${d.label} has ${d.n} payslips, but the file has ${a}`)
  }
  for (const [k, a] of actual) {
    if (!declared.has(k)) fileErrors.push(`${a.label} has ${a.n} payslips but isn't listed in counts`)
  }

  return { header: { count, counts }, rows, fileErrors, fileWarnings }
}

/**
 * Decide what happens to each row. `matches` maps normName(employee) → barber
 * id (or null when HR hasn't matched them); `existingKeys` holds dedupeKey()s
 * already in the database; `pdfNames` are the uploaded PDF file names.
 */
export function classifyImport(input: {
  parsed: ParsedFile
  matches: Record<string, number | null>
  existingKeys: Set<string>
  pdfNames: string[]
}): Classification {
  const { parsed, matches, existingKeys } = input
  const uploaded = new Map<string, string>()
  for (const n of input.pdfNames) uploaded.set(basename(n).toLowerCase(), basename(n))
  const usedPdfs = new Map<string, number>()
  const seenKeys = new Map<string, number>()

  const rows: ClassifiedRow[] = parsed.rows.map((p) => {
    const rec = p.record
    const barberId = p.employee ? (matches[normName(p.employee)] ?? null) : null
    const base: ClassifiedRow = {
      index: p.index,
      employee: p.employee,
      taxYear: rec?.taxYear ?? null,
      taxWeek: rec?.taxWeek ?? null,
      payDate: rec?.payDate ?? null,
      netPay: rec?.netPay ?? null,
      barberId,
      pdfName: null,
      status: "create",
      reasons: [],
      warnings: [...p.warnings],
    }
    if (!rec) return { ...base, status: "error", reasons: p.errors }

    const pdfKey = rec.pdfCandidates.find((c) => uploaded.has(c)) ?? null
    if (pdfKey) {
      const prior = usedPdfs.get(pdfKey)
      if (prior != null) {
        return { ...base, status: "error", reasons: [`PDF ${uploaded.get(pdfKey)} is already used by row ${prior}`] }
      }
      usedPdfs.set(pdfKey, p.index)
      base.pdfName = uploaded.get(pdfKey)!
    }

    if (barberId == null) {
      return { ...base, status: "unmatched", reasons: [`No person record matched to "${p.employee}"`] }
    }

    const key = dedupeKey(barberId, rec.taxYear, rec.taxWeek)
    const firstInFile = seenKeys.get(key)
    if (firstInFile != null) {
      return {
        ...base,
        status: "error",
        reasons: [`Duplicate of row ${firstInFile} (same person, ${rec.taxYear} week ${rec.taxWeek})`],
      }
    }
    seenKeys.set(key, p.index)

    if (existingKeys.has(key)) {
      return { ...base, status: "duplicate", reasons: [`Already on file for ${rec.taxYear} week ${rec.taxWeek} — skipped`] }
    }
    if (!pdfKey) {
      return { ...base, status: "missing-pdf", reasons: [`No uploaded PDF named ${rec.pdfCandidates.join(" or ")}`] }
    }
    return base
  })

  const extraPdfs = [...uploaded.entries()].filter(([k]) => !usedPdfs.has(k)).map(([, v]) => v)
  const fileWarnings = [...parsed.fileWarnings]
  if (extraPdfs.length) fileWarnings.push(`${extraPdfs.length} uploaded PDF(s) don't match any payslip`)

  const counts: Record<RowStatus, number> = { create: 0, duplicate: 0, unmatched: 0, "missing-pdf": 0, error: 0 }
  for (const r of rows) counts[r.status] += 1

  return {
    rows,
    counts,
    extraPdfs,
    fileErrors: parsed.fileErrors,
    fileWarnings,
    canCommit: parsed.fileErrors.length === 0 && counts.create > 0,
  }
}

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v)
  // Neutralise spreadsheet formula injection, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return `"${safe.replace(/"/g, '""')}"`
}

/** Downloadable per-row report (preview or result). */
export function buildReportCsv(c: Pick<Classification, "rows" | "fileErrors" | "fileWarnings" | "extraPdfs">, outcome?: Record<number, string>): string {
  const lines = [["row", "employee", "tax_year", "tax_week", "pay_date", "status", "outcome", "reasons", "warnings"].join(",")]
  for (const r of c.rows) {
    lines.push(
      [r.index, r.employee, r.taxYear, r.taxWeek, r.payDate, r.status, outcome?.[r.index] ?? "", r.reasons.join("; "), r.warnings.join("; ")]
        .map(csvCell)
        .join(","),
    )
  }
  for (const e of c.fileErrors) lines.push(["file", "", "", "", "", "error", "", e, ""].map(csvCell).join(","))
  for (const w of c.fileWarnings) lines.push(["file", "", "", "", "", "warning", "", "", w].map(csvCell).join(","))
  for (const p of c.extraPdfs) lines.push(["pdf", "", "", "", "", "extra-pdf", "", `Unused PDF ${p}`, ""].map(csvCell).join(","))
  return lines.join("\n")
}

/** Suggest existing people for an unmatched name: same first name or surname. Never auto-applied. */
export function suggestMatches<T extends { id: number; name: string }>(employee: string, people: T[]): T[] {
  const tokens = normName(employee).split(" ")
  return people.filter((p) => {
    const pt = normName(p.name).split(" ")
    return pt[0] === tokens[0] || (tokens.length > 1 && pt.includes(tokens[tokens.length - 1]))
  })
}

export const MANUAL_MONEY_FIELDS = [
  "rate",
  "gross_pay",
  "income_tax",
  "national_insurance",
  "ssp",
  "ssp_ytd",
  "pension_employee",
  "pension_employee_ytd",
  "total_deductions",
  "net_pay",
] as const
export const MANUAL_HOUR_FIELDS = ["hours", "basic_hours"] as const
type ManualNumField = (typeof MANUAL_MONEY_FIELDS)[number] | (typeof MANUAL_HOUR_FIELDS)[number]

export type ManualPayslip = {
  taxYear: string
  taxWeek: number
  payDate: string
  payMethod: string | null
  note: string | null
  /** Hundredths, or null when left blank. gross_pay and net_pay are always set. */
  values: Record<ManualNumField, number | null>
}

/** Validate the HR single add/edit form (strings from FormData). */
export function parseManualPayslip(f: Record<string, string | undefined>): {
  payslip: ManualPayslip | null
  errors: string[]
  warnings: string[]
} {
  const errors: string[] = []
  const taxYear = (f.tax_year ?? "").trim()
  if (!isValidTaxYear(taxYear)) errors.push("Tax year must look like 2025-26")
  const taxWeek = Number((f.tax_week ?? "").trim())
  if (!Number.isInteger(taxWeek) || taxWeek < 1 || taxWeek > 53) errors.push("Tax week must be 1–53")
  const payDate = (f.pay_date ?? "").trim()
  if (!isValidIsoDate(payDate)) errors.push("Pay date is required")

  const values = {} as Record<ManualNumField, number | null>
  for (const k of [...MANUAL_MONEY_FIELDS, ...MANUAL_HOUR_FIELDS]) {
    const raw = (f[k] ?? "").trim()
    if (!raw) {
      values[k] = null
      continue
    }
    if (!/^\d+(\.\d+)?$/.test(raw)) {
      errors.push(`${k.replace(/_/g, " ")} must be a number`)
      continue
    }
    const h = toHundredths(Number(raw), k.replace(/_/g, " "))
    if (typeof h === "string") errors.push(h)
    else values[k] = h
  }
  if (values.gross_pay == null && !errors.some((e) => e.startsWith("gross"))) errors.push("Gross pay is required")
  if (values.net_pay == null && !errors.some((e) => e.startsWith("net"))) errors.push("Net pay is required")

  const payMethod = (f.pay_method ?? "").trim().slice(0, 40) || null
  const note = (f.note ?? "").trim().slice(0, 500) || null
  if (errors.length) return { payslip: null, errors, warnings: [] }

  const warnings =
    values.total_deductions == null
      ? []
      : arithmeticWarnings({
          grossPay: values.gross_pay!,
          netPay: values.net_pay!,
          totalDeductions: values.total_deductions,
          incomeTax: values.income_tax ?? 0,
          nationalInsurance: values.national_insurance ?? 0,
          pensionEmployee: values.pension_employee ?? 0,
        })
  return { payslip: { taxYear, taxWeek, payDate, payMethod, note, values }, errors, warnings }
}

/** True when the bytes start with the PDF magic header. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46
}

/** Exact (case/space-insensitive) full-name match only. */
export function autoMatch<T extends { id: number; name: string }>(employee: string, people: T[]): T | null {
  const hits = people.filter((p) => normName(p.name) === normName(employee))
  return hits.length === 1 ? hits[0] : null
}

export type ConfirmJob<F> = { index: number; barberId: number; row: unknown; pdf: F }

/**
 * Packages each "create" row for the confirm step. Row `index` is the 1-based
 * row number shown to HR, so the raw record lives at `payslips[index - 1]`.
 * Each row is re-parsed and must still be the record the preview classified,
 * and its PDF is chosen by that record's own file names — never by position.
 */
export function buildConfirmJobs<F extends { name: string }>(
  rows: ClassifiedRow[],
  payslips: unknown[],
  pdfs: F[],
): { jobs: ConfirmJob<F>[]; errors: Record<number, string> } {
  const byName = new Map<string, F>()
  for (const f of pdfs) byName.set(basename(f.name).toLowerCase(), f)
  const jobs: ConfirmJob<F>[] = []
  const errors: Record<number, string> = {}

  for (const r of rows) {
    if (r.status !== "create") continue
    const raw = payslips[r.index - 1]
    const parsed = raw === undefined ? null : parseRecord(raw, r.index)
    const rec = parsed?.record
    if (!rec || r.barberId == null) {
      errors[r.index] = "error: row could not be read for import"
      continue
    }
    if (rec.taxYear !== r.taxYear || rec.taxWeek !== r.taxWeek || normName(rec.employee) !== normName(r.employee)) {
      errors[r.index] = "error: row no longer matches the preview — check the files again"
      continue
    }
    const key = rec.pdfCandidates.find((c) => byName.has(c))
    if (!key) {
      errors[r.index] = `error: no uploaded PDF named ${rec.pdfCandidates.join(" or ")}`
      continue
    }
    jobs.push({ index: r.index, barberId: r.barberId, row: raw, pdf: byName.get(key)! })
  }
  return { jobs, errors }
}
