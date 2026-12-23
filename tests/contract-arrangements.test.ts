import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  arrangementBasis,
  ascertainArrangement,
  needsTakingsCapture,
  percentageDue,
  validateReceipt,
  type TakingsWeekInput,
} from "../lib/contracts/arrangement-shared"
import type { ContractInput } from "../lib/contracts/contract-register-shared"

const base: ContractInput = {
  status: "on-file",
  contractType: "sublet",
  contractDate: "2026-11-01",
  driveUrl: null,
  splitPercent: null,
  fixedAmountPence: null,
  paymentFrequency: null,
  paymentDueDays: 0,
  graceDays: 0,
  noticePeriodDays: null,
  lateInterestTerms: null,
  note: null,
}
const fixed = (o: Partial<ContractInput> = {}): ContractInput => ({ ...base, fixedAmountPence: 45000, paymentFrequency: "weekly", ...o })
const pct = (o: Partial<ContractInput> = {}): ContractInput => ({ ...base, splitPercent: 20, ...o })
const wk = (weekEnding: string, takingsPence: number, confirmed = true): TakingsWeekInput => ({
  weekEnding,
  takingsPence,
  rtbPence: 0,
  transferCompleted: false,
  confirmed,
})

test("basis: fixed needs amount + frequency; percentage needs %; both or neither is not assessed", () => {
  assert.equal(arrangementBasis(fixed()).ok, true)
  assert.equal((arrangementBasis(fixed()) as { basis: string }).basis, "fixed")
  assert.equal((arrangementBasis(pct()) as { basis: string }).basis, "percentage")
  assert.equal(arrangementBasis(fixed({ paymentFrequency: null })).ok, false)
  assert.equal(arrangementBasis(fixed({ splitPercent: 20 })).ok, false)
  assert.equal(arrangementBasis(base).ok, false)
  assert.equal(arrangementBasis({ ...fixed(), status: "missing" }).ok, false)
  assert.equal(arrangementBasis(fixed({ contractDate: null })).ok, false)
})

test("fixed: expected is the recorded amount per period, no takings used", () => {
  const r = ascertainArrangement({
    barberId: 1,
    contract: fixed(),
    todayIso: "2026-11-20",
    leavingIso: null,
    takings: [],
    receipts: [{ periodEnd: "2026-11-07", amountPence: 45000 }],
  })
  assert.notEqual(r.kind, "not-assessed")
  if (r.kind === "not-assessed") return
  assert.equal(r.basis, "fixed")
  assert.ok(r.rows.length >= 2)
  assert.ok(r.rows.every((x) => x.status === "assessed" && x.expectedPence === 45000))
  assert.equal(r.rows[0].receivedPence, 45000)
  assert.equal(r.rows[0].shortfallPence, 0)
  assert.equal(r.gaps.length, 0)
})

test("percentage: expected = % x confirmed takings", () => {
  assert.equal(percentageDue(100000, 20), 20000)
  assert.equal(percentageDue(33333, 12.5), 4167)
  const r = ascertainArrangement({
    barberId: 2,
    contract: pct({ contractDate: "2026-11-01" }),
    todayIso: "2026-11-16",
    leavingIso: null,
    takings: [wk("2026-11-07", 100000), wk("2026-11-14", 50000)],
    receipts: [],
  })
  if (r.kind === "not-assessed") assert.fail(r.reason)
  const due = r.rows.filter((x) => x.status === "assessed").map((x) => x.expectedPence)
  assert.deepEqual(due, [20000, 10000])
})

test("percentage: missing or unconfirmed takings is a data gap, never £0", () => {
  const r = ascertainArrangement({
    barberId: 3,
    contract: pct(),
    todayIso: "2026-11-23",
    leavingIso: null,
    takings: [wk("2026-11-07", 100000), wk("2026-11-14", 80000, false)],
    receipts: [],
  })
  if (r.kind === "not-assessed") assert.fail(r.reason)
  const gaps = r.rows.filter((x) => x.status === "insufficient-data")
  assert.equal(gaps.length, 2)
  for (const g of gaps) {
    assert.equal(g.expectedPence, null)
    assert.equal(g.shortfallPence, null)
    assert.equal(g.outstandingBeyondTerms, false)
  }
  assert.deepEqual(gaps.map((g) => g.gapReason), ["Takings entered but not confirmed", "Takings not entered"])
  assert.equal(r.gaps.length, 2)
})

test("percentage with only gaps never becomes a potential breach", () => {
  const r = ascertainArrangement({ barberId: 4, contract: pct(), todayIso: "2027-02-01", leavingIso: null, takings: [], receipts: [] })
  if (r.kind === "not-assessed") assert.fail(r.reason)
  assert.equal(r.kind, "insufficient-data")
  assert.equal(r.flagKey, null)
  assert.equal(r.totalShortfallPence, 0)
})

test("takings capture follows the contract terms automatically", () => {
  assert.equal(needsTakingsCapture(pct(), "2026-11-07", null), true)
  assert.equal(needsTakingsCapture(fixed(), "2026-11-07", null), false)
  assert.equal(needsTakingsCapture(null, "2026-11-07", null), false)
  assert.equal(needsTakingsCapture(pct(), "2026-12-26", "2026-11-30"), false)
})

test("receipt validation", () => {
  const ok = validateReceipt({ periodEnd: "2026-11-07", receivedOn: "2026-11-08", amount: "£450.00", method: "bank-transfer" }, "2026-12-23")
  assert.equal(ok.ok, true)
  if (ok.ok) assert.equal(ok.value.amountPence, 45000)
  assert.equal(validateReceipt({ periodEnd: "2026-11-07", receivedOn: "2027-01-01", amount: "1", method: "cash" }, "2026-12-23").ok, false)
  assert.equal(validateReceipt({ periodEnd: "2026-11-07", receivedOn: "2026-11-08", amount: "0", method: "cash" }, "2026-12-23").ok, false)
  assert.equal(validateReceipt({ periodEnd: "2026-11-07", receivedOn: "2026-11-08", amount: "10", method: "cheque" }, "2026-12-23").ok, false)
})

test("this build sends no email", () => {
  for (const f of [
    "lib/contracts/arrangement-shared.ts",
    "lib/contracts/arrangements.ts",
    "app/people/contract-actions.ts",
    "components/people/contract-receipts.tsx",
  ]) {
    const src = readFileSync(f, "utf8")
    assert.ok(!/sendEmail|resend|nodemailer/i.test(src), `${f} must not send email`)
  }
})
