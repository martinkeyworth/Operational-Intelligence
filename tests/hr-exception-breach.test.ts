import { test } from "node:test"
import assert from "node:assert/strict"
import { confirmStatus, canConfirm } from "../lib/payslip-confirm-shared"
import {
  EXCEPTION_LABEL,
  countIndividualSides,
  exceptionEligibility,
  validateExceptionReason,
  canRecordException,
} from "../lib/confirmation-exception-shared"
import {
  LATE_CHARGE_COPY,
  allocateBreaches,
  canPlaceBreach,
  lateCharge,
  validatePlaceBreach,
  type BreachPaymentRecord,
  type BreachRecord,
} from "../lib/breach-shared"
import { hrReportLinkFor, HR_REPORT_INDEX } from "../lib/hr-report-shared"

/* eslint-disable @typescript-eslint/no-explicit-any */
const mgr = { kind: "assigned", userId: "m1", name: "Cosmin", basis: "manager" } as any
const unableInd = { kind: "unable", reason: "Login suspended" } as any
const exc = { id: 7, recordedByUserId: "hr1", recordedByName: "Luke", at: "2026-12-21T10:00:00.000Z", reason: "Leaver uncontactable" }

// ---- Part 2: confirmation exception ----------------------------------------

test("exception is a distinct state, never 'confirmed'", () => {
  const s = confirmStatus(mgr, unableInd, [], exc)
  assert.equal(s.individual.state, "exception")
  assert.notEqual(s.individual.state, "confirmed")
  assert.equal(canConfirm("hr1", s.individual), false)
})

test("a genuine individual confirmation wins over an exception", () => {
  const live = [{ side: "individual", byUserId: "u1", byName: "Leland", basis: "self", at: "2026-12-20T00:00:00Z", note: null }] as any
  const s = confirmStatus(mgr, unableInd, live, exc)
  assert.equal(s.individual.state, "confirmed")
})

test("counts exclude exceptions from individual confirmations", () => {
  const c = countIndividualSides(["confirmed", "exception", "exception", "pending"])
  assert.equal(c.confirmed, 1)
  assert.equal(c.exceptions, 2)
  assert.equal(c.total, 4)
  assert.equal(c.confirmedPct, 25)
})

test("exception label is exact", () => {
  assert.equal(EXCEPTION_LABEL, "HR exception — individual confirmation not obtained")
})

test("exception eligibility: historical only, never over confirmed/disputed", () => {
  assert.equal(exceptionEligibility({ individualState: "unable", dueDate: null, today: "2026-12-21", kind: "payslip" }).ok, true)
  assert.equal(exceptionEligibility({ individualState: "pending", dueDate: "2026-12-01", today: "2026-12-21", kind: "payslip" }).ok, true)
  assert.equal(exceptionEligibility({ individualState: "pending", dueDate: "2026-12-30", today: "2026-12-21", kind: "payslip" }).ok, false)
  assert.equal(exceptionEligibility({ individualState: "confirmed", dueDate: null, today: "2026-12-21", kind: "payslip" }).ok, false)
  assert.equal(exceptionEligibility({ individualState: "disputed", dueDate: null, today: "2026-12-21", kind: "payslip" }).ok, false)
  assert.equal(exceptionEligibility({ individualState: "exception", dueDate: null, today: "2026-12-21", kind: "payslip" }).ok, false)
})

test("exception reason is required", () => {
  assert.equal(validateExceptionReason("").ok, false)
  assert.equal(validateExceptionReason("short").ok, false)
  assert.equal(validateExceptionReason("Leaver uncontactable, verified against payslip").ok, true)
})

test("only HR leads can record exceptions or place breaches", () => {
  const barber = { isOwner: false, isHrLead: false } as any
  assert.equal(canRecordException(barber), false)
  assert.equal(canPlaceBreach(barber), false)
  const luke = { isOwner: false, isHrLead: true } as any
  assert.equal(canRecordException(luke), true)
  assert.equal(canPlaceBreach(luke), true)
})

// ---- Part 3: breach of contract --------------------------------------------

const breach = (id: number, owing: number, at: string): BreachRecord => ({
  id,
  barberId: 1,
  amountOwingPence: owing,
  chargePence: lateCharge(owing),
  placedAt: at,
})
const pay = (id: number, breachId: number, amount: number, at: string): BreachPaymentRecord => ({
  id,
  barberId: 1,
  breachId,
  amountPence: amount,
  paidOn: at.slice(0, 10),
  recordedAt: at,
})

test("late charge is 10% of the amount owing", () => {
  assert.equal(lateCharge(10000), 1000)
  assert.equal(lateCharge(12345), 1235)
  assert.equal(LATE_CHARGE_COPY, "10% of amount owing")
})

test("place-in-breach validation requires amount, relates-to, period and reason", () => {
  assert.equal(validatePlaceBreach({ amount: "", relatesTo: "pay", periodLabel: "w/e 12 Dec", weekEnding: "", reason: "Confirmed not paid" }).ok, false)
  assert.equal(validatePlaceBreach({ amount: "100", relatesTo: "x", periodLabel: "w/e 12 Dec", weekEnding: "", reason: "Confirmed not paid" }).ok, false)
  assert.equal(validatePlaceBreach({ amount: "100", relatesTo: "rtb", periodLabel: "", weekEnding: "", reason: "Confirmed not paid" }).ok, false)
  assert.equal(validatePlaceBreach({ amount: "100", relatesTo: "rtb", periodLabel: "w/e 12 Dec", weekEnding: "", reason: "" }).ok, false)
  const ok = validatePlaceBreach({ amount: "100.50", relatesTo: "rtb", periodLabel: "w/e 12 Dec", weekEnding: "", reason: "Confirmed RTB, not paid over" })
  assert.equal(ok.ok, true)
})

test("part payment reduces balance; charge stays on original amount", () => {
  const l = allocateBreaches([breach(1, 10000, "2026-12-01T00:00:00Z")], [pay(1, 1, 4000, "2026-12-02T00:00:00Z")])
  const b = l.breaches[0]
  assert.equal(b.chargePence, 1000)
  assert.equal(b.totalPence, 11000)
  assert.equal(b.paidPence, 4000)
  assert.equal(b.balancePence, 7000)
  assert.equal(b.cleared, false)
})

test("breach clears only when balance reaches zero", () => {
  const l1 = allocateBreaches([breach(1, 10000, "2026-12-01T00:00:00Z")], [pay(1, 1, 10999, "2026-12-02T00:00:00Z")])
  assert.equal(l1.breaches[0].cleared, false)
  assert.equal(l1.breaches[0].balancePence, 1)
  const l2 = allocateBreaches(
    [breach(1, 10000, "2026-12-01T00:00:00Z")],
    [pay(1, 1, 10999, "2026-12-02T00:00:00Z"), pay(2, 1, 1, "2026-12-03T00:00:00Z")],
  )
  assert.equal(l2.breaches[0].cleared, true)
  assert.equal(l2.breaches[0].clearedOn, "2026-12-03")
})

test("overpayment goes to oldest other outstanding breach first, then credit", () => {
  const l = allocateBreaches(
    [breach(1, 10000, "2026-11-01T00:00:00Z"), breach(2, 5000, "2026-11-10T00:00:00Z"), breach(3, 5000, "2026-11-20T00:00:00Z")],
    // Payment against the newest breach (3) overpays by 6000 + 500.
    [pay(1, 3, 5500 + 6500, "2026-12-01T00:00:00Z")],
  )
  const [b1, b2, b3] = l.breaches
  assert.equal(b3.cleared, true)
  assert.equal(b1.paidPence, 6500) // oldest gets the excess
  assert.equal(b2.paidPence, 0)
  assert.equal(l.creditPence, 0)
})

test("excess beyond all breaches is carried as credit and applied to the next breach", () => {
  const first = allocateBreaches([breach(1, 1000, "2026-11-01T00:00:00Z")], [pay(1, 1, 2000, "2026-11-02T00:00:00Z")])
  assert.equal(first.breaches[0].cleared, true)
  assert.equal(first.creditPence, 900)
  const later = allocateBreaches(
    [breach(1, 1000, "2026-11-01T00:00:00Z"), breach(2, 5000, "2026-12-01T00:00:00Z")],
    [pay(1, 1, 2000, "2026-11-02T00:00:00Z")],
  )
  assert.equal(later.creditPence, 0)
  assert.equal(later.breaches[1].paidPence, 900)
  assert.ok(later.breaches[1].allocations.every((a) => a.viaCredit))
  assert.equal(later.outstandingPence, 5500 - 900)
})

// ---- Part 1: HR report for non-apprentices ---------------------------------

test("HR report links to per-person report for a non-apprentice with payslips", () => {
  const LOGAN = 10
  const LELAND = 11
  const reportable = new Set([LOGAN, LELAND, 17])
  assert.equal(hrReportLinkFor(LOGAN, reportable).href, `${HR_REPORT_INDEX}/${LOGAN}`)
  assert.equal(hrReportLinkFor(LELAND, reportable).href, `${HR_REPORT_INDEX}/${LELAND}`)
  assert.equal(hrReportLinkFor(99, reportable).href, HR_REPORT_INDEX)
})

// ---- CEO exclusion -----------------------------------------------------------

test("Martin (CEO) is excluded from breach placement, lists and chasing", async () => {
  const { isBreachExcludedEmail, breachEligible, BREACH_EXCLUDED_REASON } = await import("../lib/breach-shared")
  assert.equal(isBreachExcludedEmail("martin@lessthanzerobarbers.com"), true)
  assert.equal(isBreachExcludedEmail("Martin@LessThanZeroBarbers.com"), true)
  assert.equal(isBreachExcludedEmail("cosmin@lessthanzerobarbers.com"), false)
  assert.equal(isBreachExcludedEmail(null), false)
  const MARTIN = 14
  const people = [
    { barberId: 10, name: "Logan" },
    { barberId: MARTIN, name: "Martin Wallis-Keyworth" },
    { barberId: 11, name: "Leland Procter" },
  ]
  const shown = breachEligible(people, new Set([MARTIN]))
  assert.deepEqual(shown.map((p) => p.barberId), [10, 11])
  assert.ok(!shown.some((p) => p.name.startsWith("Martin")))
  assert.match(BREACH_EXCLUDED_REASON, /CEO/)
})

test("breach surfaces apply the CEO exclusion and never send email", async () => {
  const { readFileSync } = await import("node:fs")
  const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8")
  assert.match(src("app/pay-oversight/page.tsx"), /breachEligible\(/)
  assert.match(src("app/people/[id]/page.tsx"), /breachExcludedBarberIds\(\)/)
  assert.match(src("app/hr/breach-actions.ts"), /breachExcludedBarberIds\(\)\)\.has\(barberId\)\) return fail\(BREACH_EXCLUDED_REASON\)/)
  for (const f of ["lib/breach-shared.ts", "lib/hr-exception-breach.ts", "app/hr/breach-actions.ts", "components/hr/breach-panel.tsx"])
    assert.doesNotMatch(src(f), /sendEmail|resend/i, `${f} must not send email`)
})
