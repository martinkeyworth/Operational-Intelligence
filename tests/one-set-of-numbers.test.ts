import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  aggregateSubmissions,
  combinedIncome,
  confirmationTally,
  countActions,
  daysOverdueOf,
  isOpenAction,
  isOverdueAction,
  reportScorecard,
  takingsFromSites,
  takingsOnly,
  type ReportWeekFigures,
} from "../lib/numbers-shared"

const TODAY = "2026-12-29"

// A1 ------------------------------------------------------------------------

test("A1: open = not completed/closed; proposals are not actions", () => {
  assert.equal(isOpenAction("Open"), true)
  assert.equal(isOpenAction("In Progress"), true)
  assert.equal(isOpenAction("Closed"), false)
  assert.equal(isOpenAction("Completed"), false)
  assert.equal(isOpenAction("Done"), false)
  assert.equal(isOpenAction("Proposed"), false)
})

test("A1: overdue = open and due date strictly before today (UK)", () => {
  assert.equal(isOverdueAction({ status: "Open", dueDate: "2026-12-28" }, TODAY), true)
  assert.equal(isOverdueAction({ status: "Open", dueDate: TODAY }, TODAY), false)
  assert.equal(isOverdueAction({ status: "Open", dueDate: null }, TODAY), false)
  assert.equal(isOverdueAction({ status: "Closed", dueDate: "2026-01-01" }, TODAY), false)
  assert.equal(daysOverdueOf({ status: "Open", dueDate: "2026-12-22" }, TODAY), 7)
})

test("A1: per-area counts sum to the header by construction", () => {
  const rows = [
    { area: "HR", status: "Open", dueDate: "2026-12-01", escalated: true },
    { area: "HR", status: "In Progress", dueDate: "2027-01-05", escalated: false },
    { area: "RTB", status: "Open", dueDate: "2026-12-20", escalated: false },
    { area: "RTB", status: "Closed", dueDate: "2026-12-01", escalated: true },
    { area: "Training", status: "Proposed", dueDate: "2026-12-01", escalated: false },
    { area: "Training", status: "Open", dueDate: null, escalated: true },
  ]
  const header = countActions(rows, TODAY)
  assert.deepEqual(header, { open: 4, overdue: 2, escalated: 2, closed: 1 })
  const areas = ["HR", "RTB", "Training"].map((a) =>
    countActions(rows.filter((r) => r.area === a), TODAY),
  )
  assert.equal(areas.reduce((s, c) => s + c.open, 0), header.open)
  assert.equal(areas.reduce((s, c) => s + c.overdue, 0), header.overdue)
  assert.equal(areas.reduce((s, c) => s + c.escalated, 0), header.escalated)
})

test("A1: every action surface imports the shared definition", () => {
  for (const f of [
    "lib/data.ts",
    "components/register-toolbar.tsx",
    "components/area-log.tsx",
  ]) {
    const src = readFileSync(f, "utf8")
    assert.match(src, /@\/lib\/numbers-shared/, `${f} must use lib/numbers-shared`)
  }
})

// A2 ------------------------------------------------------------------------

test("A2: takings exclude subletting (w/e 26 Dec 2026 shape)", () => {
  const b = { chairRevenue: 8524, subletRevenue: 20, trainingRevenue: 0 }
  assert.equal(takingsOnly(b), 8524)
  assert.equal(combinedIncome(b), 8544)
  const sites = [
    { siteType: "barbershop", weekRevenue: 5000 },
    { siteType: "barbershop", weekRevenue: 3524 },
    { siteType: "training", weekRevenue: 300 },
  ]
  assert.equal(takingsFromSites(sites), takingsOnly(b))
})

// A3 ------------------------------------------------------------------------

test("A3: confirmation denominator = barbershops required to confirm", () => {
  const t = confirmationTally([
    { siteType: "barbershop", confirmed: true },
    { siteType: "barbershop", confirmed: true },
    { siteType: "barbershop", confirmed: false },
    { siteType: "training", confirmed: false },
  ])
  assert.equal(t.confirmed, 2)
  assert.equal(t.required, 3)
  assert.match(t.label, /^2\/3 barbershops required to confirm$/)
})

// A4 ------------------------------------------------------------------------

test("A4: Submissions header aggregates come from the per-site lines", () => {
  const agg = aggregateSubmissions([
    { category: "Takings", submitted: false, entered: 1, expected: 3, unit: "barbers" },
    { category: "Takings", submitted: false, entered: 3, expected: 7, unit: "barbers" },
    { category: "Takings", submitted: false, entered: 0, expected: 2, unit: "barbers" },
    { category: "Confirmation", submitted: false, entered: 0, expected: 1, unit: "sign-offs" },
  ])
  const takings = agg.categories.find((c) => c.category === "Takings")!
  assert.equal(takings.entered, 4)
  assert.equal(takings.expected, 12)
  assert.equal(agg.entered, 4)
  assert.equal(agg.expected, 13)
  assert.notEqual(agg.entered, 0)
})

test("A4: over-entry on one line never inflates the header", () => {
  const agg = aggregateSubmissions([
    { category: "Takings", submitted: true, entered: 5, expected: 3, unit: "barbers" },
  ])
  assert.equal(agg.entered, 3)
  assert.equal(agg.itemsComplete, 1)
})

// A5 ------------------------------------------------------------------------

const base: ReportWeekFigures = {
  week: "2026-12-26",
  takings: 8524,
  rtbReturned: 3582,
  rtbExpected: 5000,
  subletRevenue: 20,
  subletTarget: 180,
  trainingRevenue: 0,
  trainingTarget: 0,
  headcount: 8,
  chairs: 10,
  hrKpisEntered: 0,
  hrKpisTotal: 0,
  marketingKpisEntered: 6,
  marketingKpisTotal: 24,
  confirmation: { confirmed: 2, required: 3 },
}

test("A5: RTB metric is the week's actual returned/expected (71.6%)", () => {
  const rtb = reportScorecard(base).find((m) => m.key === "RTB")!
  assert.equal(rtb.pct, 71.6)
  assert.match(rtb.detail, /£3,582\.00 of £5,000\.00/)
})

test("A5: scorecard differs per week when the week's data differs", () => {
  const next = { ...base, week: "2027-01-02", rtbReturned: 1000, headcount: 6 }
  const a = reportScorecard(base)
  const b = reportScorecard(next)
  assert.notDeepEqual(
    a.map((m) => m.pct),
    b.map((m) => m.pct),
  )
})

test("A5: metrics with no computable denominator are removed, not shown static", () => {
  const keys = reportScorecard(base).map((m) => m.key)
  assert.ok(!keys.includes("Training"))
  assert.ok(!keys.includes("HR"))
  assert.ok(!keys.includes("Overall"))
  assert.ok(keys.includes("Marketing"))
})

test("A5: report page uses the computed scorecard and shows £ totals", () => {
  const src = readFileSync("app/reports/[week]/page.tsx", "utf8")
  assert.match(src, /reportScorecard\(figures\)/)
  assert.match(src, /RTB returned/)
  assert.match(src, /RTB expected/)
  assert.doesNotMatch(src, /buildComparison/)
})

test("no RAG or Critical wording in the new shared module", () => {
  const src = readFileSync("lib/numbers-shared.ts", "utf8")
  assert.doesNotMatch(src, /\bCritical\b/)
  assert.doesNotMatch(src, /\bRAG\b/)
})
