import test from "node:test"
import assert from "node:assert/strict"
import { PAYROLL_TYPE_ROWS, payrollTypeFor, JAMES_INGRAM_SOURCE } from "../lib/nmw/payroll-overrides-shared"

const james = PAYROLL_TYPE_ROWS.find((p) => p.barberId === 49)!

test("James Ingram (#49) classifies as Apprentice from the payroll rate pattern", () => {
  const r = payrollTypeFor(james.obs)
  assert.equal(r.type, "apprentice")
  assert.match(r.basis, /£4\.30 × 37\.5h on 2021-04-30/)
  assert.match(r.basis, /£4\.81 × 37\.5h on 2022-06-24/)
})

test("James Ingram observations reproduce the stated weekly gross and cite Martin's instruction", () => {
  const gross = james.obs.map((o) => Math.round(Math.round(o.rate * 100) * o.hours) / 100)
  assert.deepEqual(gross, [161.25, 180.38])
  assert.ok(james.obs.every((o) => o.source === JAMES_INGRAM_SOURCE))
  assert.equal(james.setApprenticeFlag, true)
})

test("James Collins (#47) is unchanged: still no rate × hours, still Employed", () => {
  const collins = PAYROLL_TYPE_ROWS.find((p) => p.barberId === 47)!
  assert.equal(payrollTypeFor(collins.obs).type, "employed")
})
