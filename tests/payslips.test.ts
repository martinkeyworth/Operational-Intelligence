import { test } from "node:test"
import assert from "node:assert/strict"
import {
  canDownloadPayslipPdf,
  canManagePayslips,
  canViewPayslips,
  payslipSearchScope,
  type RuleUser,
} from "../lib/access-rules"
import {
  buildConfirmJobs,
  buildReportCsv,
  classifyImport,
  parseRecord,
  dedupeKey,
  parseImportFile,
  parseManualPayslip,
  toHundredths,
} from "../lib/payslip-import-shared"

const base: RuleUser = { id: "u", isCompany: false, isOwner: false, isHrLead: false, canViewDashboard: false }
const owner: RuleUser = { ...base, id: "martin", isCompany: true, isOwner: true, canViewDashboard: true }
const hrLead: RuleUser = { ...base, id: "luke", isCompany: true, isHrLead: true, canViewDashboard: true }
const leader: RuleUser = { ...base, id: "mario", isCompany: true, canViewDashboard: true, managesTeam: true }
const siteManager: RuleUser = { ...base, id: "rossco", managesTeam: true, siteManagerSiteIds: [2], managedSiteIds: [2] }
const apprentice: RuleUser = { ...base, id: "logan" }
const otherApprentice: RuleUser = { ...base, id: "leland" }

const logansRecord = { userId: "logan" }
const externalRecord = { userId: null }

test("payslips: self and HR can view; site managers, leaders and other apprentices cannot", () => {
  assert.equal(canViewPayslips(apprentice, logansRecord), true)
  assert.equal(canViewPayslips(owner, logansRecord), true)
  assert.equal(canViewPayslips(hrLead, logansRecord), true)
  assert.equal(canViewPayslips(siteManager, logansRecord), false)
  assert.equal(canViewPayslips(leader, logansRecord), false)
  assert.equal(canViewPayslips(otherApprentice, logansRecord), false)
})

test("payslips: external (no-login) records are HR only — a null userId never matches", () => {
  assert.equal(canViewPayslips(owner, externalRecord), true)
  assert.equal(canViewPayslips({ ...base, id: null as unknown as string }, externalRecord), false)
  assert.equal(canViewPayslips(apprentice, externalRecord), false)
})

test("payslip PDF download follows the view rule and refuses anonymous", () => {
  assert.equal(canDownloadPayslipPdf(null, logansRecord), false)
  assert.equal(canDownloadPayslipPdf(apprentice, logansRecord), true)
  assert.equal(canDownloadPayslipPdf(hrLead, logansRecord), true)
  assert.equal(canDownloadPayslipPdf(siteManager, logansRecord), false)
  assert.equal(canDownloadPayslipPdf(otherApprentice, logansRecord), false)
})

test("payslip add/edit/delete/import is HR only", () => {
  assert.equal(canManagePayslips(owner), true)
  assert.equal(canManagePayslips(hrLead), true)
  for (const u of [null, leader, siteManager, apprentice]) assert.equal(canManagePayslips(u), false)
})

test("payslip search scope: HR all, self own, everyone else nothing", () => {
  assert.deepEqual(payslipSearchScope(owner, null), { kind: "all" })
  assert.deepEqual(payslipSearchScope(hrLead, 7), { kind: "all" })
  assert.deepEqual(payslipSearchScope(apprentice, 7), { kind: "own", barberId: 7 })
  assert.deepEqual(payslipSearchScope(siteManager, null), { kind: "none" })
  assert.deepEqual(payslipSearchScope(leader, null), { kind: "none" })
  assert.deepEqual(payslipSearchScope(null, 7), { kind: "none" })
})

// ---- import parsing -------------------------------------------------------

function rec(over: Record<string, unknown> = {}) {
  const week = (over.tax_week as number) ?? 5
  const nn = String(week).padStart(2, "0")
  return {
    employee: "Logan Stead",
    tax_week: week,
    tax_year: "2025-26",
    pay_date: "2025-05-09",
    hours: 30,
    basic_hours: 30,
    rate: 7.55,
    gross_pay: 226.5,
    income_tax: 0,
    national_insurance: 0,
    ssp: 0,
    ssp_ytd: 0,
    pension_employee: 0,
    pension_employee_ytd: 0,
    total_deductions: 0,
    net_pay: 226.5,
    pay_method: "Bank",
    source_filename: `logan-${nn}.pdf`,
    file: `files/logan-stead/2025-26-week-${nn}-2025-05-09.pdf`,
    ...over,
  }
}

function file(payslips: unknown[], counts?: Record<string, number>, count?: number) {
  const c: Record<string, number> = counts ?? {}
  if (!counts) {
    for (const p of payslips as { employee?: string }[]) if (p?.employee) c[p.employee] = (c[p.employee] ?? 0) + 1
  }
  return JSON.stringify({ count: count ?? payslips.length, counts: c, payslips })
}

const pdfFor = (week: number) => `2025-26-week-${String(week).padStart(2, "0")}-2025-05-09.pdf`

test("confirm pairs every row (incl. the last) with its own PDF, regardless of upload order", () => {
  const who = (employee: string, slug: string, week: number) => {
    const nn = String(week).padStart(2, "0")
    return rec({
      employee,
      tax_week: week,
      source_filename: `${slug}-${nn}.pdf`,
      file: `files/${slug}/2025-26-week-${nn}-${slug}.pdf`,
    })
  }
  const payslips = [
    who("Logan Stead", "logan-stead", 16),
    who("Logan Stead", "logan-stead", 17),
    who("Leland Procter", "leland-procter", 20),
    who("Finlay Wattam", "finlay-wattam", 47),
    who("Finlay Wattam", "finlay-wattam", 48),
  ]
  const pdfName = (p: { file: unknown }) => String(p.file).split("/").pop()!
  // Uploaded in reverse, a different order from the JSON rows.
  const pdfs = [...payslips].reverse().map((p) => ({ name: pdfName(p) }))

  const parsed = parseImportFile(file(payslips))
  const c = classifyImport({
    parsed,
    matches: { "logan stead": 10, "leland procter": 11, "finlay wattam": 19 },
    existingKeys: new Set(),
    pdfNames: pdfs.map((f) => f.name),
  })
  assert.equal(c.counts.create, 5)

  const { jobs, errors } = buildConfirmJobs(c.rows, JSON.parse(file(payslips)).payslips, pdfs)
  assert.deepEqual(errors, {})
  assert.equal(jobs.length, 5)
  for (const job of jobs) {
    // What the server re-checks: the row sent must parse and accept the PDF sent with it.
    const sent = parseRecord(JSON.parse(JSON.stringify(job.row)), job.index)
    assert.ok(sent.record, `row ${job.index} must be valid JSON`)
    assert.ok(sent.record.pdfCandidates.includes(job.pdf.name.toLowerCase()), `row ${job.index} got ${job.pdf.name}`)
    assert.deepEqual(job.row, payslips[job.index - 1])
  }
  const last = jobs.find((j) => j.index === payslips.length)!
  assert.equal(last.pdf.name, pdfName(payslips[4]))
  assert.equal(last.barberId, 19)
})

test("confirm refuses a row whose data no longer matches the preview", () => {
  const payslips = [rec({ tax_week: 5 }), rec({ tax_week: 6 })]
  const parsed = parseImportFile(file(payslips))
  const c = classifyImport({
    parsed,
    matches: { "logan stead": 10 },
    existingKeys: new Set(),
    pdfNames: [pdfFor(5), pdfFor(6)],
  })
  const { jobs, errors } = buildConfirmJobs(c.rows, [payslips[1], payslips[0]], [{ name: pdfFor(5) }, { name: pdfFor(6) }])
  assert.equal(jobs.length, 0)
  assert.match(errors[1], /no longer matches/)
  assert.match(errors[2], /no longer matches/)
})

test("money is held in pence with no float drift", () => {
  assert.equal(toHundredths(7.55, "rate"), 755)
  assert.equal(toHundredths(226.5, "gross"), 22650)
  assert.equal(toHundredths(0.1 + 0.2, "x"), 30)
  assert.match(String(toHundredths(1.234, "x")), /more than 2 decimal places/)
  assert.match(String(toHundredths(-1, "x")), /negative/)
  assert.match(String(toHundredths("1", "x")), /must be a number/)
})

test("a clean file classifies every row as create", () => {
  const parsed = parseImportFile(file([rec({ tax_week: 5 }), rec({ tax_week: 6 })]))
  assert.deepEqual(parsed.fileErrors, [])
  const c = classifyImport({
    parsed,
    matches: { "logan stead": 11 },
    existingKeys: new Set(),
    pdfNames: [pdfFor(5), pdfFor(6)],
  })
  assert.deepEqual(c.counts, { create: 2, duplicate: 0, unmatched: 0, "missing-pdf": 0, error: 0 })
  assert.equal(c.canCommit, true)
  assert.deepEqual(c.extraPdfs, [])
})

test("PDFs match by basename of file, falling back to source_filename", () => {
  const parsed = parseImportFile(file([rec({ tax_week: 7 })]))
  const c = classifyImport({ parsed, matches: { "logan stead": 11 }, existingKeys: new Set(), pdfNames: ["logan-07.pdf"] })
  assert.equal(c.rows[0].status, "create")
  assert.equal(c.rows[0].pdfName, "logan-07.pdf")
})

test("unmatched employee is reported, never auto-created", () => {
  const parsed = parseImportFile(file([rec({ employee: "Finlay Wattam", tax_year: "2024-25", tax_week: 39 })]))
  const c = classifyImport({ parsed, matches: {}, existingKeys: new Set(), pdfNames: [] })
  assert.equal(c.rows[0].status, "unmatched")
  assert.equal(c.canCommit, false)
})

test("missing PDF and extra PDFs are both flagged", () => {
  const parsed = parseImportFile(file([rec({ tax_week: 8 })]))
  const c = classifyImport({ parsed, matches: { "logan stead": 11 }, existingKeys: new Set(), pdfNames: ["stray.pdf"] })
  assert.equal(c.rows[0].status, "missing-pdf")
  assert.deepEqual(c.extraPdfs, ["stray.pdf"])
  assert.ok(c.fileWarnings.some((w) => /don't match any payslip/.test(w)))
})

test("duplicate week inside the file is an error on the second row", () => {
  const parsed = parseImportFile(file([rec({ tax_week: 9 }), rec({ tax_week: 9, source_filename: "b.pdf", file: "files/x/b.pdf" })]))
  const c = classifyImport({
    parsed,
    matches: { "logan stead": 11 },
    existingKeys: new Set(),
    pdfNames: [pdfFor(9), "b.pdf"],
  })
  assert.equal(c.rows[0].status, "create")
  assert.equal(c.rows[1].status, "error")
  assert.match(c.rows[1].reasons[0], /Duplicate of row 1/)
})

test("re-importing the same file is idempotent: everything already stored is a duplicate", () => {
  const text = file([rec({ tax_week: 5 }), rec({ tax_week: 6 })])
  const existing = new Set([dedupeKey(11, "2025-26", 5), dedupeKey(11, "2025-26", 6)])
  const c = classifyImport({
    parsed: parseImportFile(text),
    matches: { "logan stead": 11 },
    existingKeys: existing,
    pdfNames: [pdfFor(5), pdfFor(6)],
  })
  assert.equal(c.counts.duplicate, 2)
  assert.equal(c.counts.create, 0)
  assert.equal(c.canCommit, false)
})

test("the same week for different people is not a duplicate", () => {
  const parsed = parseImportFile(
    file([rec({ tax_week: 10 }), rec({ employee: "Leland Procter", tax_week: 10, source_filename: "l.pdf", file: "files/l/l.pdf" })]),
  )
  const c = classifyImport({
    parsed,
    matches: { "logan stead": 11, "leland procter": 12 },
    existingKeys: new Set(),
    pdfNames: [pdfFor(10), "l.pdf"],
  })
  assert.equal(c.counts.create, 2)
})

test("malformed rows give per-row reasons", () => {
  const parsed = parseImportFile(
    file(
      [
        rec({ tax_week: 0 }),
        rec({ tax_year: "2025" }),
        rec({ pay_date: "2025-02-30" }),
        rec({ net_pay: "226.50" }),
        rec({ file: "files/x.txt" }),
        "not an object",
      ],
      { "Logan Stead": 5 },
    ),
  )
  const c = classifyImport({ parsed, matches: { "logan stead": 11 }, existingKeys: new Set(), pdfNames: [] })
  assert.equal(c.counts.error, 6)
  const reasons = c.rows.map((r) => r.reasons.join(" "))
  assert.match(reasons[0], /tax_week/)
  assert.match(reasons[1], /tax_year/)
  assert.match(reasons[2], /pay_date/)
  assert.match(reasons[3], /net_pay must be a number/)
  assert.match(reasons[4], /\.pdf/)
  assert.match(reasons[5], /not an object/)
})

test("header count and per-employee counts are checked against the rows", () => {
  const p1 = parseImportFile(file([rec()], { "Logan Stead": 1 }, 39))
  assert.ok(p1.fileErrors.some((e) => /count 39/.test(e)))
  const p2 = parseImportFile(file([rec()], { "Logan Stead": 27 }))
  assert.ok(p2.fileErrors.some((e) => /Logan Stead has 27/.test(e)))
  const p3 = parseImportFile(file([rec()], {}))
  assert.ok(p3.fileErrors.some((e) => /isn't listed in counts/.test(e)))
  const c = classifyImport({ parsed: p2, matches: { "logan stead": 11 }, existingKeys: new Set(), pdfNames: [pdfFor(5)] })
  assert.equal(c.canCommit, false, "a header mismatch blocks the whole commit")
})

test("non-JSON and wrong top-level shapes are file errors", () => {
  assert.deepEqual(parseImportFile("{nope").fileErrors, ["File is not valid JSON"])
  assert.match(parseImportFile("[]").fileErrors[0], /Top level/)
  assert.match(parseImportFile('{"count":0,"counts":{}}').fileErrors[0], /payslips must be an array/)
})

test("gross − deductions ≠ net is a warning, not a pass and not a block", () => {
  const parsed = parseImportFile(file([rec({ net_pay: 200 })]))
  assert.equal(parsed.rows[0].errors.length, 0)
  assert.ok(parsed.rows[0].warnings.some((w) => /but net is £200.00/.test(w)))
  const c = classifyImport({ parsed, matches: { "logan stead": 11 }, existingKeys: new Set(), pdfNames: [pdfFor(5)] })
  assert.equal(c.rows[0].status, "create")
  assert.equal(c.rows[0].warnings.length > 0, true)
})

test("the error report CSV neutralises spreadsheet formulas", () => {
  const parsed = parseImportFile(file([rec({ employee: "=HYPERLINK(1)" })]))
  const csv = buildReportCsv(classifyImport({ parsed, matches: {}, existingKeys: new Set(), pdfNames: [] }))
  assert.ok(csv.includes(`"'=HYPERLINK(1)"`))
})

test("manual add form validates the same way", () => {
  const ok = parseManualPayslip({
    barber_id: "11",
    tax_year: "2025-26",
    tax_week: "12",
    pay_date: "2025-06-27",
    hours: "30",
    basic_hours: "30",
    rate: "7.55",
    gross_pay: "226.50",
    total_deductions: "0",
    net_pay: "226.50",
  })
  assert.equal(ok.errors.length, 0)
  const bad = parseManualPayslip({ barber_id: "x", tax_year: "25-26", tax_week: "60", pay_date: "nope", gross_pay: "abc" })
  assert.ok(bad.errors.length >= 4)
})
