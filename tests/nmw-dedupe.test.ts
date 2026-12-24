import { test } from "node:test"
import assert from "node:assert/strict"
import { dedupePayWeeks, summarise, nmwWeekFor, type PersonWeek } from "../lib/nmw/compute-shared"

const outcome = (result: string, shortfall = 0) =>
  ({ result, shortfall, gaps: [] }) as unknown as PersonWeek["outcome"]

const wage = (we: string, locked: boolean, result = "ZERO_HEADROOM", shortfall = 0): PersonWeek =>
  ({
    source: "wage-record",
    ref: `wage w/e ${we}`,
    periodStart: null,
    periodEnd: we,
    payDate: null,
    basis: {} as PersonWeek["basis"],
    bandName: null,
    hours: 16,
    grossPay: 128,
    ssp: 0,
    holiday: 0,
    deductions: 0,
    outcome: outcome(result, shortfall),
    confirmations: [],
    hrException: null,
    payrollLocked: locked,
  }) as PersonWeek

const slip = (id: number, start: string | null, end: string | null, result = "ZERO_HEADROOM", shortfall = 0): PersonWeek =>
  ({
    ...wage(end ?? "x", false, result, shortfall),
    source: "payslip",
    ref: `payslip #${id}`,
    periodStart: start,
    periodEnd: end,
    payDate: "2026-10-30",
    payrollLocked: undefined,
  }) as PersonWeek

const JAKE_WEEKS = [
  "2026-10-24", "2026-10-31", "2026-11-07", "2026-11-14", "2026-11-21",
  "2026-11-28", "2026-12-05", "2026-12-12", "2026-12-19",
]
const sun = (sat: string) => {
  const d = new Date(`${sat}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 6)
  return d.toISOString().slice(0, 10)
}

test("Jake: 9 locked wage weeks + 9 TaxAssist payslips count as 9 weeks, £91.20 below", () => {
  const weeks = [
    ...JAKE_WEEKS.map((we, i) => wage(we, true, i < 2 ? "BELOW_NMW" : "ZERO_HEADROOM", i < 2 ? 45.6 : 0)),
    ...JAKE_WEEKS.map((we, i) => slip(85 + i, sun(we), we, i < 2 ? "BELOW_NMW" : "ZERO_HEADROOM", i < 2 ? 45.6 : 0)),
  ]
  assert.equal(summarise(weeks).weeks, 18, "old behaviour double-counts")
  const out = dedupePayWeeks(weeks)
  const s = summarise(out)
  assert.equal(s.weeks, 9)
  assert.equal(s.below, 2)
  assert.equal(s.shortfall, 91.2)
  assert.equal(s.zeroHeadroom, 7)
  assert.ok(out.every((w) => w.source === "wage-record" && w.payrollLocked))
  assert.deepEqual(out[0].alsoEvidencedBy, ["payslip #85"])
})

test("locked wage record stays the source of truth and keeps confirmations", () => {
  const w = { ...wage("2026-11-14", true), confirmations: [{ side: "individual", byName: "Jake", at: "x", outcome: "confirmed" }] } as PersonWeek
  const out = dedupePayWeeks([w, slip(88, "2026-11-08", "2026-11-14")])
  assert.equal(out.length, 1)
  assert.equal(out[0].source, "wage-record")
  assert.equal(out[0].confirmations.length, 1)
  assert.equal(nmwWeekFor(out, "2026-11-14")?.ref, "wage w/e 2026-11-14")
})

test("unlocked wage record is replaced by the covering payslip (payroll wins)", () => {
  const out = dedupePayWeeks([wage("2026-11-14", false), slip(7, "2026-11-08", "2026-11-14")])
  assert.equal(out.length, 1)
  assert.equal(out[0].source, "payslip")
  assert.deepEqual(out[0].alsoEvidencedBy, ["wage w/e 2026-11-14"])
})

test("payslip with no stated period is never matched and stays", () => {
  const out = dedupePayWeeks([wage("2026-11-14", true), slip(9, null, null)])
  assert.equal(out.length, 2)
})

test("non-overlapping records are untouched", () => {
  const weeks = [wage("2026-11-14", true), slip(10, "2026-11-15", "2026-11-21")]
  assert.deepEqual(dedupePayWeeks(weeks), weeks)
})
