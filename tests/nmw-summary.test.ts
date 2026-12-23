import { test } from "node:test"
import assert from "node:assert/strict"
import { summariseForCompliance } from "../lib/nmw/summary-shared"
import type { PersonSummary } from "../lib/nmw/compute-shared"

const s = (o: Partial<PersonSummary>): PersonSummary => ({
  weeks: 0, checked: 0, pass: 0, zeroHeadroom: 0, below: 0, insufficient: 0, shortfall: 0, topGaps: [], ...o,
})

test("rolls up periods and people, below-NMW sorted by shortfall", () => {
  const r = summariseForCompliance([
    { barberId: 1, name: "A", summary: s({ below: 1, shortfall: 10.1 }) },
    { barberId: 17, name: "Jake", summary: s({ below: 2, shortfall: 91.2, zeroHeadroom: 7 }) },
    { barberId: 10, name: "Logan", summary: s({ insufficient: 27 }) },
    { barberId: null, name: "Shell", summary: s({}) },
  ])
  assert.equal(r.people, 4)
  assert.deepEqual(r.peopleBelow.map((p) => p.name), ["Jake", "A"])
  assert.equal(r.weeksBelow, 3)
  assert.equal(r.shortfall, 101.3)
  assert.equal(r.peopleZeroHeadroom, 1)
  assert.equal(r.weeksZeroHeadroom, 7)
  assert.equal(r.peopleInsufficient, 1)
  assert.equal(r.weeksInsufficient, 27)
})

test("insufficient data is never counted as below or a pass", () => {
  const r = summariseForCompliance([{ barberId: 2, name: "B", summary: s({ insufficient: 5 }) }])
  assert.equal(r.weeksBelow, 0)
  assert.equal(r.peopleBelow.length, 0)
  assert.equal(r.weeksInsufficient, 5)
})
