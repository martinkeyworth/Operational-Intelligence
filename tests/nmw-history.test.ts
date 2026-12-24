import { test } from "node:test"
import assert from "node:assert/strict"
import {
  APPRENTICE_AUDIT_ACTION,
  STATED_PERIODS,
  apprenticePopulation,
  auditDetailShowsApprentice,
  completenessNote,
  nmwApplies,
  periodCheckable,
  periodGaps,
  periodInWindow,
  periodLabel,
} from "../lib/nmw/history-shared"

const noEvidence = { dateOfBirth: null, apprenticeStartDate: null, payslips: 0, wageWeeks: 0 }
const byKey = (k: string) => STATED_PERIODS.find((p) => p.key === k)!

test("Cosmin: employed Apr 2021 to 25 Oct 2022, self-employed from 26 Oct 2022, COO from Jul 2025", () => {
  const emp = byKey("cosmin-employed")
  assert.equal(emp.kind, "employed")
  assert.equal(emp.periodTo, "2022-10-25")
  assert.equal(emp.toMonth, null)
  assert.equal(emp.status, "closed")
  assert.doesNotMatch(emp.note ?? "", /CONFLICT/)
  assert.ok(!periodGaps(emp, noEvidence).some((g) => /end date/.test(g)))
  assert.equal(STATED_PERIODS.some((p) => p.key === "cosmin-not-recorded"), false)
  const se = byKey("cosmin-self-employed")
  assert.equal(se.kind, "self-employed")
  assert.equal(se.periodFrom, "2022-10-26")
  assert.equal(nmwApplies(se.kind), false)
  const coo = byKey("cosmin-coo")
  assert.equal(nmwApplies(coo.kind), false)
  assert.equal(coo.fromMonth, "2025-07")
  assert.equal(periodCheckable(coo, { ...noEvidence, dateOfBirth: "1990-01-01", payslips: 5 }), false)
})

test("Daniel Somerset left: employed Jul 2020 – Apr 2022 (payroll), period closed", () => {
  const d = byKey("daniel-somerset-employed")
  assert.equal(d.status, "closed")
  assert.equal(d.barberId, 28)
  assert.equal(d.fromMonth, "2020-07")
  assert.equal(d.toYear, 2022)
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
    if (who === "ravi") assert.deepEqual(periodGaps(s, noEvidence), ["date the move took effect"])
    else assert.deepEqual(periodGaps(s, noEvidence), [], "Luke's move date (4 Jun 2022) is stated")
    assert.ok(!periodGaps(s, noEvidence).includes("date of birth"))
  }
})

test("Tom Wood: historical inactive record #29, payroll dates in the gaps, end uncertain", () => {
  const t = byKey("tom-woods-apprentice")
  assert.equal(t.barberId, 29)
  assert.equal(t.kind, "apprentice")
  const gaps = periodGaps(t, noEvidence)
  for (const g of [
    "exact start date (first payroll payment 28 Jul 2023)",
    "exact end date (last payroll payment spring 2024 (only 4 payments in 2024-25; exact last date uncertain))",
    "date of birth",
    "apprenticeship start date",
    "weekly gross pay for the period",
  ]) {
    assert.ok(gaps.includes(g), g)
  }
  assert.ok(!gaps.some((g) => g.startsWith("personnel record")))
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
  assert.ok(names.includes("Tom Wood"))
  assert.ok(names.includes("Ravi Bhachoo"), "short app name replaced by stated full name")
  assert.ok(names.includes("Luke Dilly"))
  const jakeEvidence = pop.find((p) => p.personName === "Jake Wright")!.evidence as string[]
  assert.ok(jakeEvidence.includes("apprentice-flag") && jakeEvidence.includes("apprentice-start-date"))
  assert.equal(pop.find((p) => p.personName === "Tom Wood")!.onSystem, true)
  for (const n of ["Brodie Best", "Archie Barnes", "Martin Wallis-Keyworth", "Cosmin Sustar", "Finlay Wattam", "Leighton Beaumont Linnett"]) {
    assert.ok(names.includes(n), `${n} on the apprentice/employed list`)
  }
  assert.equal(pop.find((p) => p.personName === "Brodie Best")!.onSystem, true)
  assert.equal(new Set(pop.map((p) => p.key)).size, pop.length)
})

test("Martin's list: years recorded, unstated type flagged, Brodie closed 2018", () => {
  const by = (k: string) => STATED_PERIODS.find((p) => p.key === k)!
  assert.equal(by("luke-apprentice").fromYear, 2019)
  assert.equal(by("ravi-apprentice").fromYear, 2021)
  assert.equal(by("ravi-apprentice").fromMonth, "2021-04")
  assert.equal(by("ravi-apprentice").toYear, 2022)
  assert.equal(by("martin-listed").fromYear, 2017)
  assert.deepEqual([by("brodie-best-listed").fromYear, by("brodie-best-listed").toYear], [2017, 2018])
  assert.ok(nmwApplies("apprentice-or-employed"))
  assert.ok(periodGaps(by("archie-listed"), { dateOfBirth: null, apprenticeStartDate: null, payslips: 0, wageWeeks: 0 }).some((g) => /apprentice or employed/.test(g)))
})

test("HR action widened: all four leaders, Luke + Cosmin accountable, due 1 Jan 2027", () => {
  assert.deepEqual([...APPRENTICE_AUDIT_ACTION.owners], ["luke", "cosmin", "mario", "ravi"])
  assert.deepEqual([...APPRENTICE_AUDIT_ACTION.accountable], ["luke", "cosmin"])
  assert.equal(APPRENTICE_AUDIT_ACTION.dueDate, "2027-01-01")
  assert.match(APPRENTICE_AUDIT_ACTION.title, /even short stays/)
  assert.match(APPRENTICE_AUDIT_ACTION.previousTitle, /^Identify every LTZ apprentice/)
  assert.doesNotMatch(APPRENTICE_AUDIT_ACTION.description, /martin@/i)
  assert.ok(!(APPRENTICE_AUDIT_ACTION.owners as readonly string[]).includes("martin"))
})

test("completeness note shows until the action is closed", () => {
  assert.match(completenessNote(null)!, /may be incomplete/)
  assert.match(completenessNote({ id: 191, status: "Open" })!, /HR action #191/)
  assert.equal(completenessNote({ id: 191, status: "Closed" }), null)
})
