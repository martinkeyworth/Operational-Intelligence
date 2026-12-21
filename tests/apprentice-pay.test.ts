import { test } from "node:test"
import assert from "node:assert/strict"
import {
  apprenticeOn,
  weekTargetStatus,
  effectiveWeeklyTarget,
  rtbDueForWeek,
  rtbHeadcount,
  expectedToReportTakings,
  type RoleEvent,
} from "../lib/apprentice-target-shared"
import {
  payScope,
  canConfirmPaySide,
  buildPayWeek,
  payWeekStatusLabel,
  payAuditExportRow,
  canRecordPaySide,
  countHalfConfirmed,
  buildPayOversight,
  myPayWeeksToConfirm,
  type PayPerson,
  type PayWeekInput,
} from "../lib/pay-oversight-shared"

// ---------- B. Apprentice target / RTB ----------
const apprentice: RoleEvent[] = [{ effectiveFrom: "2026-10-20", role: "Apprentice" }]
const promotedWed: RoleEvent[] = [
  { effectiveFrom: "2026-10-20", role: "Apprentice" },
  { effectiveFrom: "2026-12-23", role: "Junior Barber" }, // Wed of w/e Sat 26 Dec
]

test("apprentice: no target, no RTB, not chased, zero headcount", () => {
  const s = weekTargetStatus("2026-12-19", apprentice, true)
  assert.equal(s.kind, "apprentice")
  assert.equal(effectiveWeeklyTarget(1000, s), 0)
  assert.equal(expectedToReportTakings(s), false)
  assert.equal(rtbHeadcount([s]), 0)
  const r = rtbDueForWeek({ status: s, weekly: { cash: 50, card: 50 }, barberPct: 50, cardCap: 160 })
  assert.equal(r.due, false)
})

test("barber: full target and RTB", () => {
  const s = weekTargetStatus("2026-12-19", [{ effectiveFrom: "2024-01-01", role: "Barber" }], false)
  assert.equal(s.kind, "full")
  assert.equal(effectiveWeeklyTarget(1000, s), 1000)
  assert.equal(expectedToReportTakings(s), true)
  const r = rtbDueForWeek({ status: s, weekly: { cash: 300, card: 300 }, barberPct: 50, cardCap: 160 })
  assert.equal(r.due, true)
})

test("junior barber (not apprentice): full target", () => {
  const s = weekTargetStatus("2026-12-19", [{ effectiveFrom: "2026-01-01", role: "Junior Barber" }], false)
  assert.equal(s.kind, "full")
  assert.equal(effectiveWeeklyTarget(1000, s), 1000)
})

test("promotion mid-week: target/RTB from promotion date only, no backdating", () => {
  const s = weekTargetStatus("2026-12-26", promotedWed, false)
  assert.equal(s.kind, "partial")
  assert.equal(s.startsOn, "2026-12-23")
  assert.equal(s.targetDays, 4) // Wed–Sat
  assert.equal(effectiveWeeklyTarget(1000, s), 571.43)
  // Earlier weeks stay apprentice even though live role is now junior.
  assert.equal(weekTargetStatus("2026-12-19", promotedWed, false).kind, "apprentice")
  assert.equal(apprenticeOn("2026-12-22", promotedWed, false), true)
  assert.equal(apprenticeOn("2026-12-23", promotedWed, false), false)
})

test("promotion mid-week: RTB only on days from promotion; held without daily split", () => {
  const s = weekTargetStatus("2026-12-26", promotedWed, false)
  const held = rtbDueForWeek({ status: s, weekly: { cash: 400, card: 400 }, barberPct: 50, cardCap: 160 })
  assert.equal(held.due, "held")
  const days = [
    { date: "2026-12-22", cash: 100, card: 100 }, // apprentice day — excluded
    { date: "2026-12-23", cash: 100, card: 100 },
    { date: "2026-12-24", cash: 100, card: 100 },
  ]
  const r = rtbDueForWeek({ status: s, weekly: { cash: 300, card: 300 }, days, barberPct: 50, cardCap: 160 })
  assert.equal(r.due, true)
  if (r.due === true) {
    assert.equal(r.basis, "days-from-promotion")
    assert.equal(r.rtb.cashRent + r.rtb.cardRent, 200) // 50% of £400, not £600
  }
})

test("no role history: falls back to live flag", () => {
  assert.equal(weekTargetStatus("2026-12-19", [], true).kind, "apprentice")
  assert.equal(weekTargetStatus("2026-12-19", [], false).kind, "full")
})

// ---------- Dual confirmation ----------
const JAKE = "u-jake"
const COSMIN = "u-cosmin"
const MARTIN = "u-martin"
const person = (scope = payScope(null, true)): PayPerson => ({
  barberId: 17,
  name: "Jake Wright",
  userId: JAKE,
  managerUserId: COSMIN,
  managerName: "Cosmin",
  scope,
})
const pay = (over: Partial<PayWeekInput> = {}): PayWeekInput => ({
  weekEnding: "2026-11-28",
  finished: true,
  hours: { status: "confirmed", paidMins: 960, confirmedByName: "Cosmin", confirmedAt: "2026-11-29T10:00:00Z" },
  wage: { gross: 128, ssp: 0 },
  payments: [
    { id: 1, amount: 128, paidOn: "2026-12-05", method: "cash", recordedByName: "Martin", receivedAt: "2026-12-05T18:00:00Z", receivedByUserId: JAKE, receivedByName: "Jake Wright", disputedAt: null },
  ],
  confirmations: [],
  ...over,
})
const wk = { finished: true, gross: 128, paid: 128 }

test("scope: apprentice + employed included; self-employed excluded; unknown flagged", () => {
  assert.equal(payScope(null, true).kind, "included")
  assert.equal(payScope("employed", false).kind, "included")
  assert.equal(payScope("self-employed", false).kind, "excluded")
  assert.equal(payScope(null, false).kind, "flagged")
  assert.equal(payScope("self-employed", true).kind, "included") // apprentice is always employed
})

test("only the person confirms receipt; only the manager in force confirms payment made", () => {
  const p = person()
  assert.equal(canConfirmPaySide(JAKE, "individual", p, wk).ok, true)
  assert.equal(canConfirmPaySide(COSMIN, "individual", p, wk).ok, false)
  assert.equal(canConfirmPaySide(MARTIN, "individual", p, wk).ok, false) // HR cannot forge
  assert.equal(canConfirmPaySide(COSMIN, "manager", p, wk).ok, true)
  assert.equal(canConfirmPaySide(JAKE, "manager", p, wk).ok, false)
  assert.equal(canConfirmPaySide(MARTIN, "manager", p, wk).ok, false) // HR cannot forge
  assert.equal(canConfirmPaySide(JAKE, "individual", { ...p, managerUserId: JAKE }, wk).ok, true)
  assert.equal(canConfirmPaySide(JAKE, "manager", { ...p, managerUserId: JAKE }, wk).ok, false) // never self as manager
})

test("cannot confirm before week ends, with no pay, or when out of scope", () => {
  const p = person()
  assert.equal(canConfirmPaySide(JAKE, "individual", p, { ...wk, finished: false }).ok, false)
  assert.equal(canConfirmPaySide(JAKE, "individual", p, { ...wk, paid: 0 }).ok, false)
  assert.equal(canConfirmPaySide(JAKE, "individual", person(payScope("self-employed", false)), wk).ok, false)
})

test("cash receipt is a separate record: never counts as the individual's weekly-pay confirmation", () => {
  const r = buildPayWeek(person(), pay())
  assert.equal(r.individual.state, "missing")
  assert.equal(r.cashReceipt.state, "all")
  assert.equal(r.cashReceipt.confirmed, 1)
  assert.equal(r.manager.state, "missing")
  assert.equal(r.dual, "outstanding")
  assert.equal(r.fullyConfirmed, false)
  assert.deepEqual(r.awaiting.map((a) => a.side), ["individual", "manager"])
})

test("fully confirmed only with BOTH sides", () => {
  const r = buildPayWeek(
    person(),
    pay({
      confirmations: [
        { id: 1, side: "manager", confirmedByUserId: COSMIN, confirmedByName: "Cosmin", confirmedAt: "2026-12-06T09:00:00Z", withdrawnAt: null },
        { id: 2, side: "individual", confirmedByUserId: JAKE, confirmedByName: "Jake Wright", confirmedAt: "2026-12-06T10:00:00Z", withdrawnAt: null },
      ],
    }),
  )
  assert.equal(r.dual, "both")
  assert.equal(r.fullyConfirmed, true)
  assert.equal(payWeekStatusLabel(r), "Fully confirmed (individual + manager)")
  const row = payAuditExportRow(person(), r, 0)
  assert.equal(row.manager_name, "Cosmin")
  assert.equal(row.manager_role, "Manager (payment made)")
  assert.equal(row.individual_name, "Jake Wright")
  assert.equal(row.fully_confirmed, "yes")
  assert.equal(row.payslip_status, "none generated")
})

test("forged confirmations (HR / wrong person) are rejected, not counted", () => {
  const r = buildPayWeek(
    person(),
    pay({
      payments: [{ ...pay().payments[0], receivedAt: null, receivedByUserId: null, receivedByName: null }],
      confirmations: [
        { id: 1, side: "individual", confirmedByUserId: MARTIN, confirmedByName: "Martin", confirmedAt: "2026-12-06T09:00:00Z", withdrawnAt: null },
        { id: 2, side: "manager", confirmedByUserId: MARTIN, confirmedByName: "Martin", confirmedAt: "2026-12-06T09:00:00Z", withdrawnAt: null },
      ],
    }),
  )
  assert.equal(r.individual.state, "missing")
  assert.equal(r.manager.state, "missing")
  assert.equal(r.individual.rejected.length, 1)
  assert.equal(r.manager.rejected.length, 1)
  assert.equal(r.fullyConfirmed, false)
})

test("receipt recorded by someone else does not count for the individual", () => {
  const r = buildPayWeek(person(), pay({ payments: [{ ...pay().payments[0], receivedByUserId: MARTIN, receivedByName: "Martin" }] }))
  assert.equal(r.individual.state, "missing")
})

test("split payment: one of two cash receipts = 'some', individual still outstanding", () => {
  const p1 = pay().payments[0]
  const r = buildPayWeek(
    person(),
    pay({
      wage: { gross: 128.91, ssp: 24.91 },
      payments: [
        { ...p1, id: 1, amount: 104 },
        { ...p1, id: 2, amount: 24.91, receivedAt: null, receivedByUserId: null, receivedByName: null },
      ],
    }),
  )
  assert.equal(r.individual.state, "missing")
  assert.equal(r.cashReceipt.state, "some")
  assert.equal(r.ssp, 24.91)
})

const mgrRow = { id: 1, side: "manager" as const, confirmedByUserId: COSMIN, confirmedByName: "Cosmin", confirmedAt: "2026-12-06T09:00:00Z", withdrawnAt: null }
const indRow = { id: 2, side: "individual" as const, confirmedByUserId: JAKE, confirmedByName: "Jake Wright", confirmedAt: "2026-12-06T10:00:00Z", withdrawnAt: null }

test("individual record: only the person; manager/HR/another person cannot confirm or dispute as the individual", () => {
  const p = person()
  const none = { state: "missing" as const }
  assert.equal(canRecordPaySide(JAKE, "individual", "confirmed", p, wk, none).ok, true)
  assert.equal(canRecordPaySide(JAKE, "individual", "disputed", p, wk, none).ok, true)
  for (const other of [COSMIN, MARTIN, "someone-else", null]) {
    assert.equal(canRecordPaySide(other, "individual", "confirmed", p, wk, none).ok, false)
    assert.equal(canRecordPaySide(other, "individual", "disputed", p, wk, none).ok, false)
  }
  assert.equal(canRecordPaySide(COSMIN, "manager", "disputed", p, wk, none).ok, false) // disputes are individual-only
})

test("a week cannot be confirmed twice, nor before it ends (no pre-confirm)", () => {
  const p = person()
  assert.equal(canRecordPaySide(JAKE, "individual", "confirmed", p, wk, { state: "confirmed" }).ok, false)
  assert.equal(canRecordPaySide(JAKE, "individual", "disputed", p, wk, { state: "confirmed" }).ok, false)
  assert.equal(canRecordPaySide(JAKE, "individual", "confirmed", p, wk, { state: "disputed" }).ok, false)
  assert.equal(canRecordPaySide(JAKE, "individual", "confirmed", p, { ...wk, finished: false }, { state: "missing" }).ok, false)
  assert.equal(canRecordPaySide(COSMIN, "manager", "confirmed", p, wk, { state: "confirmed" }).ok, false)
})

test("individual row by another user is rejected even if stored", () => {
  const r = buildPayWeek(person(), pay({ confirmations: [{ ...indRow, confirmedByUserId: COSMIN, confirmedByName: "Cosmin" }] }))
  assert.equal(r.individual.state, "missing")
  assert.equal(r.individual.rejected.length, 1)
})

test("dispute does not count as confirmed", () => {
  const r = buildPayWeek(person(), pay({ confirmations: [mgrRow, { ...indRow, outcome: "disputed", note: "Short £10" }] }))
  assert.equal(r.individual.state, "disputed")
  assert.equal(r.dual, "disputed")
  assert.equal(r.fullyConfirmed, false)
  assert.ok(r.awaiting.some((a) => a.who.includes("disputed")))
})

test("half-confirmed flag: manager only / individual only, with chasers Cosmin/Luke and a count", () => {
  const mOnly = buildPayWeek(person(), pay({ confirmations: [mgrRow] }))
  const iOnly = buildPayWeek(person(), pay({ confirmations: [indRow] }))
  const both = buildPayWeek(person(), pay({ confirmations: [mgrRow, indRow] }))
  assert.equal(mOnly.dual, "half-manager-only")
  assert.equal(iOnly.dual, "half-individual-only")
  assert.equal(both.dual, "both")
  assert.equal(countHalfConfirmed([{ weeks: [mOnly, iOnly, both] }]), 2)
  const items = buildPayOversight({
    people: [{ person: person(), weeks: [mOnly, both], payslipCount: 1 }],
    taxassistRuns: [],
    payTerms: [],
  })
  const half = items.filter((i) => i.category === "Half-confirmed")
  assert.equal(half.length, 1)
  assert.equal(half[0].owner, "Cosmin / Luke (chase)")
  assert.ok(!half[0].owner.includes("Martin"))
})

test("my weeks to confirm: outstanding oldest first, nothing pre-confirmed", () => {
  const a = buildPayWeek(person(), pay({ weekEnding: "2026-12-12" }))
  const b = buildPayWeek(person(), pay({ weekEnding: "2026-11-28" }))
  const c = buildPayWeek(person(), pay({ weekEnding: "2026-12-05", confirmations: [indRow] }))
  const m = myPayWeeksToConfirm([a, b, c])
  assert.deepEqual(m.outstanding.map((w) => w.weekEnding), ["2026-11-28", "2026-12-12"])
  assert.equal(m.confirmedCount, 1)
})

test("hours not confirmed: awaiting manager first", () => {
  const r = buildPayWeek(person(), pay({ hours: null, wage: null, payments: [] }))
  assert.equal(r.awaiting[0].side, "hours")
  assert.equal(payWeekStatusLabel(r), "Hours not recorded")
})

test("self-employed week: excluded, never awaiting", () => {
  const r = buildPayWeek(person(payScope("self-employed", false)), pay())
  assert.equal(r.awaiting.length, 0)
  assert.equal(payWeekStatusLabel(r), "Out of scope")
})
