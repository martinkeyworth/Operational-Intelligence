import { test } from "node:test"
import assert from "node:assert/strict"
import { BRADLEY_UPDATE, NAME_CHECKS, payrollFor, dayAfter } from "../lib/nmw/payroll-overrides-shared"

test("Bradley moves to Woodseats and resigns without changing his payroll spell", () => {
  const spell = payrollFor("bradley-allott")
  assert.equal(spell.firstPaid?.date, "2021-08-13")
  assert.equal(spell.lastPaid?.date, "2021-10-29")
  assert.equal(BRADLEY_UPDATE.toSiteId, 3)
  assert.equal(BRADLEY_UPDATE.leavingReason, "Resigned")
  assert.equal(BRADLEY_UPDATE.leavingDate, spell.lastPaid?.date)
  assert.equal(BRADLEY_UPDATE.lifecycleFrom, dayAfter(spell.lastPaid!.date))
})

test("payroll spelling wins for Tom Wood and James Ingram", () => {
  assert.deepEqual(NAME_CHECKS.map((c) => c.name), ["Tom Wood", "James Ingram"])
  assert.ok(!NAME_CHECKS.some((c) => /woods|ingman$/i.test(c.name)))
})
