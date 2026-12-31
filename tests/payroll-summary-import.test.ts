import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import {
  SUMMARY_COLUMNS,
  canCommitSummary,
  checkHeader,
  classifySummary,
  excludeHistoricalSummary,
  isChaseOrComplianceEligible,
  matchPerson,
  nameKey,
  parseMoney,
  parseSummaryCsv,
  reconcile,
  summaryKey,
  type PersonMatch,
} from "../lib/payroll-summary-import-shared"

const HEADER = SUMMARY_COLUMNS.join(",")
const csv = (...rows: string[]) => [HEADER, ...rows].join("\n")

const PEOPLE = [
  { id: 1, name: "Cosmin Focsa" },
  { id: 3, name: "Ravi Bhachoo" },
  { id: 4, name: "Luke Dilly" },
  { id: 10, name: "Logan" },
  { id: 20, name: "Sam Jones" },
  { id: 21, name: "Sam Jones" },
]

function classify(text: string, existing: string[] = []) {
  const parsed = parseSummaryCsv(text)
  const matches: Record<string, PersonMatch> = {}
  for (const r of parsed.rows) if (r.personName) matches[nameKey(r.personName)] = matchPerson(r.personName, PEOPLE)
  const c = classifySummary({
    parsed,
    matches,
    existingKeys: new Set(existing),
    peopleById: new Map(PEOPLE.map((p) => [p.id, { name: p.name }])),
  })
  return { parsed, c }
}

// --- parsing / validation ---------------------------------------------------

test("header must be exactly the ten columns", () => {
  assert.deepEqual(checkHeader([...SUMMARY_COLUMNS]), [])
  assert.ok(checkHeader(["person_name", "tax_year"]).length > 0)
  assert.ok(checkHeader([...SUMMARY_COLUMNS, "extra"]).length > 0)
})

test("a file with a wrong header is a file error and nothing parses as create", () => {
  const { c } = classify("name,year\nRavi Bhachoo,2021-22")
  assert.ok(c.fileErrors.length > 0)
  assert.equal(c.counts.create, 0)
})

test("money: two decimals, >= 0, pence exact", () => {
  assert.equal(parseMoney("161.25", "gross_pay"), 16125)
  assert.equal(parseMoney("0.00", "income_tax"), 0)
  assert.equal(parseMoney("0.10", "x") , 10)
  assert.equal(typeof parseMoney("-1.00", "x"), "string")
  assert.equal(typeof parseMoney("1.234", "x"), "string")
  assert.equal(typeof parseMoney("abc", "x"), "string")
})

test("row validation: tax year range, period type, period number, pay date", () => {
  const { c } = classify(
    csv(
      "Ravi Bhachoo,2021-22,weekly,19,2021-08-13,161.25,0.00,0.00,0.00,161.25",
      "Ravi Bhachoo,2019-20,weekly,1,2019-04-12,1.00,0.00,0.00,0.00,1.00",
      "Ravi Bhachoo,2021-22,fortnightly,2,2021-04-16,1.00,0.00,0.00,0.00,1.00",
      "Ravi Bhachoo,2021-22,weekly,54,2021-04-16,1.00,0.00,0.00,0.00,1.00",
      "Ravi Bhachoo,2021-22,monthly,13,2021-04-16,1.00,0.00,0.00,0.00,1.00",
      "Ravi Bhachoo,2021-22,weekly,3,2021-02-31,1.00,0.00,0.00,0.00,1.00",
      "Ravi Bhachoo,2021-22,weekly,4,2021-04-30,1.505,0.00,0.00,0.00,1.50",
    ),
  )
  assert.deepEqual(
    c.rows.map((r) => r.status),
    ["create", "error", "error", "error", "error", "error", "error"],
  )
  for (const r of c.rows.slice(1)) assert.ok(r.reasons.length > 0, `row ${r.index} has a reason`)
})

test("all six allowed tax years parse", () => {
  const years = ["2020-21", "2021-22", "2022-23", "2023-24", "2024-25", "2025-26"]
  const startYear = (y: string) => Number(y.slice(0, 4))
  const { c } = classify(
    csv(...years.map((y, i) => `Luke Dilly,${y},monthly,${i + 1},${startYear(y)}-0${i + 4 > 9 ? 9 : i + 4}-28,10.00,0.00,0.00,0.00,10.00`)),
  )
  assert.equal(c.counts.create, 6, JSON.stringify(c.rows.map((r) => r.reasons)))
})

// --- person matching --------------------------------------------------------

test("matching: exact first, then normalised", () => {
  assert.equal(matchPerson("Ravi Bhachoo", PEOPLE).kind, "exact")
  assert.equal(matchPerson("  ravi   BHACHOO ", PEOPLE).kind, "exact")
  const m = matchPerson("Ravi Bhachoo.", PEOPLE)
  assert.equal(m.kind, "normalised")
  assert.equal(m.personId, 3)
})

test("matching: middle name/initial only when first+last are unique", () => {
  const m = matchPerson("Luke J Dilly", PEOPLE)
  assert.equal(m.personId, 4)
  assert.equal(m.kind, "first-last")
})

test("matching: never guesses — first-name-only record, ambiguity and unknowns stay unmatched", () => {
  assert.equal(matchPerson("Logan Stead", PEOPLE).personId, null)
  assert.equal(matchPerson("Sam Jones", PEOPLE).kind, "ambiguous")
  assert.equal(matchPerson("Connor Breen", PEOPLE).personId, null)
  assert.equal(matchPerson("Ravi", PEOPLE).personId, null)
})

test("unmatched rows go to the HR queue and are never committed (no auto-create)", () => {
  const { parsed, c } = classify(
    csv(
      "Connor Breen,2022-23,weekly,19,2022-08-12,180.38,0.00,0.00,0.00,180.38",
      "Connor Breen,2022-23,weekly,20,2022-08-19,180.38,0.00,0.00,0.00,180.38",
      "Ravi Bhachoo,2022-23,weekly,19,2022-08-12,180.38,0.00,0.00,0.00,180.38",
    ),
  )
  assert.equal(c.counts.unmatched, 2)
  assert.equal(c.unmatched.length, 1)
  assert.equal(c.unmatched[0].name, "Connor Breen")
  assert.deepEqual(c.unmatched[0].rows, [1, 2])
  const r = reconcile(parsed, c)
  assert.equal(r.commitTotals.gross_pay, 18038, "only the matched row is in the commit")
  assert.ok(c.rows.filter((x) => x.status === "unmatched").every((x) => x.personId === null))
})

// --- dedupe -----------------------------------------------------------------

test("dedupe: stored period is a duplicate, never create", () => {
  const { c } = classify(csv("Ravi Bhachoo,2021-22,weekly,19,2021-08-13,161.25,0.00,0.00,0.00,161.25"), [
    summaryKey(3, "2021-22", "weekly", 19),
  ])
  assert.equal(c.rows[0].status, "duplicate")
  assert.equal(c.counts.create, 0)
})

test("dedupe: the same person/period twice in one file is an error on the second row", () => {
  const { c } = classify(
    csv(
      "Ravi Bhachoo,2021-22,weekly,19,2021-08-13,161.25,0.00,0.00,0.00,161.25",
      "ravi bhachoo,2021-22,weekly,19,2021-08-13,161.25,0.00,0.00,0.00,161.25",
    ),
  )
  assert.deepEqual(
    c.rows.map((r) => r.status),
    ["create", "error"],
  )
})

test("re-importing an identical file creates nothing", () => {
  const text = csv(
    "Ravi Bhachoo,2021-22,weekly,19,2021-08-13,161.25,0.00,0.00,0.00,161.25",
    "Cosmin Focsa,2022-23,weekly,19,2022-08-12,600.60,40.00,30.00,35.00,530.60",
  )
  const first = classify(text)
  const keys = first.c.rows.filter((r) => r.status === "create").map((r) => summaryKey(r.personId!, r.taxYear!, r.periodType!, r.periodNumber!))
  const second = classify(text, keys)
  assert.equal(second.c.counts.create, 0)
  assert.equal(second.c.counts.duplicate, 2)
})

// --- preview counts / totals ------------------------------------------------

test("preview: counts and totals by status", () => {
  const { c } = classify(
    csv(
      "Ravi Bhachoo,2021-22,weekly,19,2021-08-13,161.25,0.00,0.00,0.00,161.25",
      "Connor Breen,2022-23,weekly,19,2022-08-12,180.38,0.00,0.00,0.00,180.38",
      "Luke Dilly,2021-22,weekly,1,bad,1.00,0.00,0.00,0.00,1.00",
    ),
  )
  assert.deepEqual(c.counts, { create: 1, duplicate: 0, unmatched: 1, error: 1 })
  assert.equal(c.totalsByStatus.create.gross_pay, 16125)
  assert.equal(c.totalsByStatus.unmatched.gross_pay, 18038)
})

// --- reconciliation ---------------------------------------------------------

test("reconciliation: to the penny on create rows (no float drift)", () => {
  const rows = Array.from({ length: 30 }, (_, i) => `Ravi Bhachoo,2021-22,weekly,${i + 1},2021-05-${String((i % 28) + 1).padStart(2, "0")},0.10,0.01,0.02,0.03,0.07`)
  const { parsed, c } = classify(csv(...rows))
  const r = reconcile(parsed, c)
  assert.ok(r.ok)
  assert.equal(r.fileTotals.gross_pay, 300)
  assert.equal(r.commitTotals.net_pay, 210)
  assert.ok(canCommitSummary(c, r))
})

test("reconciliation: any mismatch blocks commit and reports the per-field difference", () => {
  const { parsed, c } = classify(csv("Ravi Bhachoo,2021-22,weekly,19,2021-08-13,161.25,0.00,0.00,0.00,161.25"))
  const tampered = [{ ...c.rows[0].money!, gross_pay: 16126 }]
  const r = reconcile(parsed, c, tampered)
  assert.equal(r.ok, false)
  assert.deepEqual(r.differences, { gross_pay: 1 })
  assert.equal(canCommitSummary(c, r), false)
})

test("nothing to create → cannot commit", () => {
  const { parsed, c } = classify(csv("Connor Breen,2022-23,weekly,19,2022-08-12,180.38,0.00,0.00,0.00,180.38"))
  assert.equal(canCommitSummary(c, reconcile(parsed, c)), false)
})

// --- historical exclusion ---------------------------------------------------

test("historical / summary-derived rows are never chase or compliance eligible", () => {
  assert.equal(isChaseOrComplianceEligible({ isHistorical: true, isSummaryDerived: true }), false)
  assert.equal(isChaseOrComplianceEligible({ isHistorical: true }), false)
  assert.equal(isChaseOrComplianceEligible({ isSummaryDerived: true }), false)
  assert.equal(isChaseOrComplianceEligible({}), true)
  const mixed = [{ id: 1 }, { id: 2, isHistorical: true, isSummaryDerived: true }]
  assert.deepEqual(excludeHistoricalSummary(mixed).map((r) => r.id), [1])
})

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(f)) out.push(p)
  }
  return out
}

test("chase, receipt-confirmation, NMW and compliance code never reads summary periods", () => {
  const root = join(__dirname, "..")
  const allowed = new Set(
    [
      "lib/db/schema.ts",
      "lib/payroll-summary.ts",
      "lib/payroll-summary-import-shared.ts",
      "lib/retention-shared.ts",
      "app/admin/payslips/import-summary/actions.ts",
      "app/admin/payslips/import-summary/page.tsx",
      "components/payroll-summary-importer.tsx",
      "components/payroll-summary-history.tsx",
      "app/people/[id]/page.tsx",
      "app/team/page.tsx",
    ].map((p) => join(root, p)),
  )
  const offenders = [...walk(join(root, "lib")), ...walk(join(root, "app")), ...walk(join(root, "components"))]
    .filter((f) => !allowed.has(f))
    .filter((f) => /payroll_summary_periods|payrollSummaryPeriods|getSummaryPeriodsFor|payroll-summary"/.test(readFileSync(f, "utf8")))
  assert.deepEqual(offenders, [], "only the importer and pay-history display may read summary periods")
})

test("summary periods are labelled Payroll summary, never as TaxAssist payslips", () => {
  const root = join(__dirname, "..")
  const history = readFileSync(join(root, "components/payroll-summary-history.tsx"), "utf8")
  assert.match(history, /SUMMARY_DISPLAY_LABEL|Payroll summary/)
  assert.doesNotMatch(history, /TaxAssist payslip/i)
  assert.doesNotMatch(history, /\/api\/payslips\//, "no PDF link")
})

// --- access -----------------------------------------------------------------

test("import-summary route and actions are HR-only on the server", () => {
  const root = join(__dirname, "..")
  const page = readFileSync(join(root, "app/admin/payslips/import-summary/page.tsx"), "utf8")
  const actions = readFileSync(join(root, "app/admin/payslips/import-summary/actions.ts"), "utf8")
  assert.match(page, /requirePayslipAdmin|requirePayAdmin|canManagePayslips/)
  const exported = actions.match(/export async function \w+/g) ?? []
  assert.ok(exported.length > 0)
  assert.match(actions, /function hrOnly\(\)[\s\S]*?canManagePayslips\(user\)/)
  const guards = actions.match(/await hrOnly\(\)\s*\n\s*if \(!user\) return/g) ?? []
  assert.ok(guards.length >= exported.length, "every exported action checks HR access before doing anything")
})

test("migration is standalone, idempotent and records the ledger", () => {
  const sql = readFileSync(join(__dirname, "..", "scripts/payroll-summary-import.sql"), "utf8")
  assert.match(sql, /create table if not exists payroll_summary_periods/i)
  assert.match(sql, /create table if not exists payroll_summary_batches/i)
  assert.match(sql, /person_id,\s*tax_year,\s*period_type,\s*period_number/i)
  assert.match(sql, /schema_migrations/i)
})
