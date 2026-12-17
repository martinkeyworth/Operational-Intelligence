import { test } from "node:test"
import assert from "node:assert/strict"
import {
  buildDeductionLedger,
  checkReasonConfirmation,
  decideDay,
  deductionAuditEntry,
  ledgerDeductedHours,
  publicHolidayOn,
  reviewDatesForYear,
  type DayInput,
  type OpeningBalance,
} from "../lib/holiday-deduction-shared"
import { personalFor, routeAbsenceReason, type RoutingDirectory } from "../lib/routing/routing-shared"
import { recognisedHolidayOn } from "../lib/confirmation-rules-shared"

const P = (userId: string, name: string) => ({ userId, name, email: `${userId}@x.test` })
const dir = {
  ceo: P("martin", "Martin"),
  coo: P("cosmin", "Cosmin"),
  hr: P("luke", "Luke"),
  training: P("ravi", "Ravi"),
  marketing: P("mario", "Mario"),
  siteManagers: {},
  siteNames: {},
} as unknown as RoutingDirectory

const day = (o: Partial<DayInput> & { date: string }): DayInput => ({
  rosteredHours: 8,
  rotaSource: "2026-01-05",
  worked: false,
  reason: null,
  confirmedByName: null,
  confirmedAt: null,
  snapshotHours: null,
  coveredByBooking: false,
  ...o,
})

const opening: OpeningBalance = { accruedHours: 40, carriedInHours: 0, takenHours: 0, approvedAheadHours: 0, pendingReservedHours: 0 }
const BOXING = "2026-12-26"
const BOXING_SUB = "2026-12-28"

test("rostered + off Boxing Day (manager confirms holiday) deducts the rostered hours", () => {
  const [r] = buildDeductionLedger("employed", opening, [day({ date: BOXING, rosteredHours: 7.5, reason: "holiday", confirmedByName: "Luke" })])
  assert.equal(r.outcome, "deduct")
  assert.equal(r.hoursDeducted, 7.5)
  assert.equal(r.balanceAfter, 32.5)
  assert.equal(r.publicHoliday, "Boxing Day")
  assert.equal(r.recognised, false)
})

test("rostered + worked Boxing Day: no deduction", () => {
  assert.equal(decideDay("employed", day({ date: BOXING, worked: true })).outcome, "worked")
  assert.equal(decideDay("employed", day({ date: BOXING, worked: null, reason: "worked" })).hoursToDeduct, 0)
})

test("not rostered on Boxing Day / another bank holiday: no deduction", () => {
  for (const d of [BOXING, BOXING_SUB, "2026-08-31", "2026-04-03"]) {
    const dec = decideDay("employed", day({ date: d, rosteredHours: 0, reason: "holiday" }))
    assert.equal(dec.outcome, "not-rostered", d)
    assert.equal(dec.hoursToDeduct, 0)
  }
})

test("Christmas Day and New Year's Day off, rostered or not: never deducted", () => {
  for (const d of ["2026-12-25", "2027-01-01", "2026-01-01"])
    for (const rosteredHours of [0, 8]) {
      const [r] = buildDeductionLedger("employed", opening, [day({ date: d, rosteredHours, reason: "holiday" })])
      assert.equal(r.outcome, "recognised-holiday", `${d} ${rosteredHours}`)
      assert.equal(r.hoursDeducted, 0)
      assert.equal(r.needsManager, false)
    }
})

test("no substitute recognised day is invented: 27 Dec 2027 (Christmas substitute) is an ordinary bank holiday", () => {
  const dec = decideDay("employed", day({ date: "2027-12-27", reason: "holiday" }))
  assert.equal(dec.outcome, "deduct")
  assert.equal(checkReasonConfirmation("2027-12-27", "recognised-holiday").ok, false)
  assert.equal(checkReasonConfirmation("2026-12-25", "recognised-holiday").ok, true)
})

test("Martin's policy: only 25 Dec and 1 Jan recognised; Boxing Day and Mon 28 Dec 2026 are NOT", () => {
  assert.equal(recognisedHolidayOn("2026-12-25"), "Christmas Day")
  assert.equal(recognisedHolidayOn("2027-01-01"), "New Year's Day")
  for (const d of [BOXING, BOXING_SUB, "2027-12-27", "2027-12-28", "2026-08-31", "2026-05-04"]) {
    assert.equal(recognisedHolidayOn(d), null, d)
    assert.equal(checkReasonConfirmation(d, "recognised-holiday").ok, false, d)
  }
})

test("Mon 28 Dec 2026 is rota-driven: rostered+off+confirmed holiday deducts, not rostered or worked does not", () => {
  const [off] = buildDeductionLedger("employed", opening, [day({ date: BOXING_SUB, rosteredHours: 7, reason: "holiday", confirmedByName: "Luke" })])
  assert.equal(off.outcome, "deduct")
  assert.equal(off.hoursDeducted, 7)
  assert.equal(off.recognised, false)
  assert.equal(decideDay("employed", day({ date: BOXING_SUB, rosteredHours: 0, reason: "holiday" })).hoursToDeduct, 0)
  assert.equal(decideDay("employed", day({ date: BOXING_SUB, worked: true })).hoursToDeduct, 0)
  assert.equal(decideDay("employed", day({ date: BOXING_SUB, reason: null })).outcome, "awaiting-confirmation")
})

test("deduction blocked until the manager confirms the reason", () => {
  const [r] = buildDeductionLedger("employed", opening, [day({ date: BOXING })])
  assert.equal(r.outcome, "awaiting-confirmation")
  assert.equal(r.hoursDeducted, 0)
  assert.equal(r.needsManager, true)
  assert.equal(r.balanceAfter, 40)
})

test("sickness reason routes to sickness/SSP, not holiday", () => {
  const [r] = buildDeductionLedger("employed", opening, [day({ date: BOXING, reason: "sickness" })])
  assert.equal(r.outcome, "sickness-route")
  assert.equal(r.hoursDeducted, 0)
  assert.match(r.explanation, /SSP/)
})

test("other authorised / unauthorised absence is not taken from holiday", () => {
  for (const reason of ["other-authorised", "unauthorised"] as const)
    assert.equal(decideDay("employed", day({ date: BOXING, reason })).outcome, "no-deduction-reason")
})

test("insufficient accrued entitlement blocks the deduction and shows the figures", () => {
  const tight: OpeningBalance = { accruedHours: 10, carriedInHours: 0, takenHours: 4, approvedAheadHours: 0, pendingReservedHours: 2 }
  const [r] = buildDeductionLedger("employed", tight, [day({ date: BOXING, rosteredHours: 8, reason: "holiday" })])
  assert.equal(r.outcome, "blocked-insufficient")
  assert.equal(r.hoursDeducted, 0)
  assert.equal(r.needsManager, true)
  assert.deepEqual(
    { a: r.figures?.accruedHours, t: r.figures?.takenHours, p: r.figures?.pendingReservedHours, av: r.figures?.availableHours, req: r.figures?.requestedHours },
    { a: 10, t: 4, p: 2, av: 4, req: 8 },
  )
  assert.match(r.explanation, /requested 8h, available 4h/)
})

test("running balance: a later day is blocked once earlier deductions use up the accrual", () => {
  const rows = buildDeductionLedger("employed", { ...opening, accruedHours: 12 }, [
    day({ date: BOXING_SUB, rosteredHours: 8, reason: "holiday" }),
    day({ date: "2026-08-31", rosteredHours: 8, reason: "holiday" }),
  ])
  assert.deepEqual(rows.map((r) => r.date), ["2026-08-31", BOXING_SUB])
  assert.deepEqual(rows.map((r) => r.outcome), ["deduct", "blocked-insufficient"])
  assert.equal(ledgerDeductedHours(rows), 8)
})

test("self-employed: no entitlement, accrual or deduction", () => {
  const [r] = buildDeductionLedger("self-employed", opening, [day({ date: BOXING, reason: "holiday" })])
  assert.equal(r.outcome, "not-applicable")
  assert.equal(r.hoursDeducted, 0)
  assert.equal(r.balanceAfter, null)
})

test("period-correct: a confirmed deduction keeps its snapshot hours after a rota change", () => {
  const [r] = buildDeductionLedger("employed", opening, [day({ date: BOXING, rosteredHours: 4, snapshotHours: 8, reason: "holiday" })])
  assert.equal(r.hoursDeducted, 8)
  const audit = deductionAuditEntry(r, "Luke")
  assert.equal(audit.action, "holiday.day_deducted")
  assert.equal(audit.details.hoursDeducted, 8)
})

test("a day already deducted through an approved booking is not counted twice", () => {
  const [r] = buildDeductionLedger("employed", opening, [day({ date: BOXING, reason: "holiday", coveredByBooking: true })])
  assert.equal(r.outcome, "deducted-via-booking")
  assert.equal(r.hoursDeducted, 0)
})

test("review dates include Boxing Day, bank holidays and both recognised holidays", () => {
  const ds = reviewDatesForYear(2026)
  for (const d of ["2026-01-01", "2026-04-03", BOXING, BOXING_SUB, "2026-12-25"]) assert.ok(ds.includes(d), d)
  assert.equal(publicHolidayOn("2026-12-24"), null)
})

test("reason confirmation routes to the person's manager, never Martin", () => {
  const base = { barberId: 7, barberName: "Jake", barberUserId: "jake", date: BOXING, rosteredHours: 8, outcome: "awaiting-confirmation" }
  const viaMgr = routeAbsenceReason({ ...base, managerUserId: "cav-mgr", managerName: "Cav Manager" }, dir)
  assert.deepEqual(viaMgr.ownerUserIds, ["cav-mgr"])
  assert.equal(viaMgr.rule, "absence-reason")

  const ceoMgr = routeAbsenceReason({ ...base, managerUserId: "martin", managerName: "Martin" }, dir)
  assert.deepEqual(ceoMgr.ownerUserIds, ["luke"])

  const none = routeAbsenceReason({ ...base, managerUserId: null, managerName: null }, dir)
  assert.equal(none.unrouted, true)
  assert.deepEqual(none.ownerUserIds, ["cosmin"])

  assert.equal(personalFor("martin", [viaMgr, ceoMgr, none], dir).length, 0)
})
