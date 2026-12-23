import { test } from "node:test"
import assert from "node:assert/strict"
import {
  OUTSIDE_WINDOW_LABEL,
  PAYSLIP_EVIDENCE,
  STATED_PERIODS,
  checkPayslipEvidence,
  evidenceInWindow,
  isHistoricalOnly,
  periodGapsInWindow,
  periodLabel,
  resolveStatedBarbers,
  sixYearWindowStart,
  windowScope,
  windowScopeLabel,
} from "../lib/nmw/history-shared"

const WINDOW = sixYearWindowStart("2026-12-23")
const byKey = (k: string) => STATED_PERIODS.find((p) => p.key === k)!
const noEvidence = { dateOfBirth: null, apprenticeStartDate: null, payslips: 0, wageWeeks: 0, evidenceWeeks: 0 }

test("window runs six years back from today", () => {
  assert.equal(WINDOW, "2020-12-23")
})

test("Brodie Best: dates kept, outside the window, no NMW gaps", () => {
  const b = byKey("brodie-best-listed")
  assert.equal(windowScope(b, WINDOW), "outside")
  assert.equal(windowScopeLabel("outside", WINDOW), OUTSIDE_WINDOW_LABEL)
  assert.match(periodLabel(b), /2017/)
  assert.match(periodLabel(b), /2018/)
  assert.deepEqual(periodGapsInWindow(b, noEvidence, WINDOW), [])
})

test("pre-window person is historical only and leaves the extract", () => {
  const b = byKey("brodie-best-listed")
  const periods = [{ scope: windowScope(b, WINDOW) }] as never
  assert.equal(isHistoricalOnly({ periods, weeks: [] }), true)
  assert.equal(isHistoricalOnly({ periods: [{ scope: "partial" }] as never, weeks: [] }), false)
})

test("Luke: apprenticeship 29 Oct 2019 to 3 Jun 2022 is partly in scope; self-employed from 4 Jun 2022", () => {
  const a = byKey("luke-apprentice")
  assert.equal(a.periodFrom, "2019-10-29")
  assert.equal(a.periodTo, "2022-06-03")
  assert.equal(windowScope(a, WINDOW), "partial")
  assert.match(windowScopeLabel("partial", WINDOW) ?? "", /2020/)
  assert.ok(!periodGapsInWindow(a, noEvidence, WINDOW).some((g) => /end/i.test(g)), "end date now stated")
  assert.equal(byKey("luke-self-employed").periodFrom, "2022-06-04")
})

test("Archie Barnes: left 11 Jan 2023, start and type flagged, no self-employment dates", () => {
  const a = byKey("archie-listed")
  assert.equal(a.personName, "Archie Barnes")
  assert.equal(a.periodTo, "2023-01-11")
  assert.equal(a.periodFrom ?? null, null)
  assert.notEqual(windowScope(a, WINDOW), "outside")
  assert.ok(!STATED_PERIODS.some((p) => p.key.startsWith("archie") && p.kind === "self-employed"))
})

test("Rowan Stancer: 28 May 2021 payslip passes, YTD explained not flagged", () => {
  const e = PAYSLIP_EVIDENCE.find((x) => x.key === "rowan-2021-w8")!
  assert.equal(e.payDate, "2021-05-28")
  const c = checkPayslipEvidence(e)
  assert.equal(c.result, "PASS")
  assert.equal(c.shortfall, 0)
  assert.match(e.ytdNote ?? "", /previous employer|P45/i)
  assert.ok(evidenceInWindow(e, WINDOW))
})

test("Ravi: 13 Aug 2021 £4.30 payslip passes; dates not inferred from YTD", () => {
  const e = PAYSLIP_EVIDENCE.find((x) => x.key === "ravi-2021-w19")!
  assert.equal(checkPayslipEvidence(e).result, "PASS")
  assert.equal(e.gross, 161.25)
  const r = byKey("ravi-apprentice")
  assert.equal(r.periodFrom ?? null, null)
})

test("no stored payslip evidence carries an NI number", () => {
  for (const e of PAYSLIP_EVIDENCE) assert.doesNotMatch(JSON.stringify(e), /\b[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/)
})

test("stated people with no id attach to a live record by exact name", () => {
  const out = resolveStatedBarbers([{ ...byKey("rowan-stancer-apprentice") }], [{ id: 40, name: "Rowan Stancer" }])
  assert.equal(out[0].barberId, 40)
})
