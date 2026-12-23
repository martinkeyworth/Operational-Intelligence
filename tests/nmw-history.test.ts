import { test } from "node:test"
import assert from "node:assert/strict"
import {
  APPRENTICE_AUDIT_ACTION,
  STATED_PERIODS,
  apprenticePopulation,
  auditDetailShowsApprentice,
  nmwApplies,
  periodCheckable,
  periodGaps,
  periodInWindow,
  periodLabel,
} from "../lib/nmw/history-shared"

const noEvidence = { dateOfBirth: null, apprenticeStartDate: null, payslips: 0, wageWeeks: 0 }
const byKey = (k: string) => STATED_PERIODS.find((p) => p.key === k)!

test("Cosmin: employed up to July 2025, then COO (not NMW-checked)", () => {
  const emp = byKey("cosmin-employed")
  assert.equal(emp.kind, "employed")
  assert.equal(emp.toMonth, "2025-07")
  assert.equal(emp.status, "closed")
  assert.match(periodLabel(emp), /Jul 2025/)
  assert.ok(periodGaps(emp, noEvidence).some((g) => g.includes("exact end date (stated Jul 2025)")))
  const coo = byKey("cosmin-coo")
  assert.equal(nmwApplies(coo.kind), false)
  assert.equal(coo.fromMonth, "2025-07")
  assert.equal(periodCheckable(coo, { ...noEvidence, dateOfBirth: "1990-01-01", payslips: 5 }), false)
})

test("Daniel Somerset left: employed 2021-2024 period is closed", () => {
  const d = byKey("daniel-somerset-employed")
  assert.equal(d.status, "closed")
  assert.equal(d.barberId, null)
  assert.match(d.note ?? "", /Left the business/)
})

test("Luke and Ravi: apprentice period NMW-checked, self-employed period not", () => {
  for (const who of ["luke", "ravi"]) {
    const a = byKey(`${who}-apprentice`)
    const s = byKey(`${who}-self-employed`)
    assert.equal(a.kind, "apprentice")
    assert.equal(nmwApplies(a.kind), true)
    assert.equal(s.kind, "self-employed")
    assert.equal(nmwApplies(s.kind), false)
    assert.deepEqual(periodGaps(s, noEvidence), ["date the move took effect"])
    assert.ok(!periodGaps(s, noEvidence).includes("date of birth"))
  }
})

test("Tom Woods: shell apprentice record, not on the system, every gap flagged", () => {
  const t = byKey("tom-woods-apprentice")
  assert.equal(t.barberId, null)
  assert.equal(t.kind, "apprentice")
  const gaps = periodGaps(t, noEvidence)
  for (const g of ["start date", "end date", "date of birth", "apprenticeship start date", "weekly gross pay for the period"]) {
    assert.ok(gaps.includes(g), g)
  }
  assert.ok(gaps.some((g) => g.startsWith("personnel record")))
  assert.equal(periodInWindow(t, "2020-12-23"), true)
})

test("current periods stay in the six-year window", () => {
  assert.equal(periodInWindow(byKey("cosmin-coo"), "2020-12-23"), true)
  assert.equal(periodInWindow(byKey("cosmin-employed"), "2025-08-01"), false)
})

test("audit detail recognises a past apprenticeship", () => {
  assert.equal(auditDetailShowsApprentice({ changes: { is_apprentice: { from: true, to: false } } }), true)
  assert.equal(auditDetailShowsApprentice({ changes: { role: { from: "Apprentice", to: "Barber" } } }), true)
  assert.equal(auditDetailShowsApprentice({ changes: { role: { from: "Barber", to: "Manager" } } }), false)
  assert.equal(auditDetailShowsApprentice(null), false)
})

test("population is evidence-based, not a fixed list, and merges stated periods", () => {
  const pop = apprenticePopulation([
    { id: 3, name: "Ravi", isApprentice: false, apprenticeStartDate: null, auditShowsApprentice: false },
    { id: 11, name: "Leland Procter", isApprentice: false, apprenticeStartDate: null, auditShowsApprentice: true },
    { id: 17, name: "Jake Wright", isApprentice: true, apprenticeStartDate: "2026-10-26", auditShowsApprentice: false },
    { id: 50, name: "Someone New", isApprentice: true, apprenticeStartDate: null, auditShowsApprentice: false },
    { id: 60, name: "Plain Barber", isApprentice: false, apprenticeStartDate: null, auditShowsApprentice: false },
  ])
  const names = pop.map((p) => p.personName)
  assert.ok(names.includes("Someone New"), "unknown flagged apprentice included")
  assert.ok(names.includes("Leland Procter"), "audit history included")
  assert.ok(!names.includes("Plain Barber"))
  assert.ok(names.includes("Tom Woods"))
  assert.ok(names.includes("Ravi Bhachoo"), "short app name replaced by stated full name")
  assert.ok(names.includes("Luke Dilly"))
  assert.deepEqual(pop.find((p) => p.personName === "Jake Wright")!.evidence, ["apprentice-flag", "apprentice-start-date"])
  assert.equal(pop.find((p) => p.personName === "Tom Woods")!.onSystem, false)
  assert.ok(!names.includes("Cosmin Sustar"), "employed (not apprentice) periods are not in the apprentice list")
  assert.equal(new Set(pop.map((p) => p.key)).size, pop.length)
})

test("HR action: Luke + Cosmin, due 9 Jan 2027, exact title", () => {
  assert.deepEqual([...APPRENTICE_AUDIT_ACTION.owners], ["luke", "cosmin"])
  assert.equal(APPRENTICE_AUDIT_ACTION.dueDate, "2027-01-09")
  assert.equal(
    APPRENTICE_AUDIT_ACTION.title,
    "Identify every LTZ apprentice from the last 6 years from payroll/accountant records and confirm each has an NMW record",
  )
  assert.doesNotMatch(APPRENTICE_AUDIT_ACTION.description, /martin@/i)
})
