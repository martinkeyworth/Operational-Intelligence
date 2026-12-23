import { test } from "node:test"
import assert from "node:assert/strict"
import { buildNmwHrActions, nmwPersonAnchor } from "../lib/nmw/hr-actions-shared"
import type { PersonSummary, PersonWeek } from "../lib/nmw/compute-shared"
import type { RoutingDirectory } from "../lib/routing/routing-shared"

const luke = { userId: "luke", email: "luke@x", name: "Luke" }
const cosmin = { userId: "cosmin", email: "cosmin@x", name: "Cosmin" }
const martin = { userId: "martin", email: "martin@x", name: "Martin" }
const dir = (o: Partial<RoutingDirectory> = {}): RoutingDirectory =>
  ({ ceo: martin, coo: cosmin, hr: luke, training: null, marketing: null, siteManagers: {}, siteNames: {}, ...o }) as RoutingDirectory

const s = (o: Partial<PersonSummary>): PersonSummary => ({
  weeks: 0, checked: 0, pass: 0, zeroHeadroom: 0, below: 0, insufficient: 0, shortfall: 0, topGaps: [], ...o,
})
const week = (end: string, result: string, shortfall = 0) =>
  ({ periodEnd: end, payDate: null, outcome: { result, shortfall } }) as unknown as PersonWeek

const jake = {
  barberId: 17,
  name: "Jake",
  active: true,
  weeks: [week("2026-10-24", "BELOW_NMW", 45.6), week("2026-10-31", "BELOW_NMW", 45.6), week("2026-11-07", "ZERO_HEADROOM")],
  summary: s({ below: 2, shortfall: 91.2, zeroHeadroom: 1 }),
}

test("arrears, records and headroom items go to the HR lead only", () => {
  const items = buildNmwHrActions(
    [jake, { barberId: 10, name: "Logan", active: false, weeks: [], summary: s({ insufficient: 27, zeroHeadroom: 3, topGaps: ["date of birth"] }) }],
    dir(),
    "2026-12-23",
  )
  assert.deepEqual(items.map((i) => i.key), ["nmw-below:b17", "nmw-headroom:b17", "nmw-records:b10"])
  for (const i of items) {
    assert.deepEqual(i.ownerUserIds, ["luke"])
    assert.equal(i.rule, "hr")
    assert.equal(i.category, "HR")
    assert.ok(!i.ownerUserIds.includes("martin"))
  }
  const below = items[0]
  assert.match(below.title, /£91\.20 over 2 weeks/)
  assert.equal(below.dueDate, "2026-10-31")
  assert.equal(below.overdue, true)
  assert.equal(below.href, `/admin/compliance/nmw#${nmwPersonAnchor(17, "Jake")}`)
  assert.equal(items[2].dueDate, "2027-01-01")
})

test("inactive people get no headroom item; clean people get nothing", () => {
  const items = buildNmwHrActions(
    [{ barberId: 3, name: "Old", active: false, weeks: [], summary: s({ zeroHeadroom: 4 }) }, { barberId: 4, name: "Ok", active: true, weeks: [], summary: s({ pass: 5 }) }],
    dir(),
    "2026-12-23",
  )
  assert.equal(items.length, 0)
})

test("no HR lead → Cosmin's unrouted queue; CEO never owns it", () => {
  const items = buildNmwHrActions([jake], dir({ hr: null }), "2026-12-23")
  assert.ok(items.every((i) => i.ownerUserIds[0] === "cosmin" && i.unrouted && i.rule === "unrouted"))
  const ceoAsHr = buildNmwHrActions([jake], dir({ hr: martin }), "2026-12-23")
  assert.ok(ceoAsHr.every((i) => i.ownerUserIds[0] === "cosmin"))
  assert.equal(buildNmwHrActions([jake], dir({ hr: martin, coo: null }), "2026-12-23").length, 0)
})

test("people without a record are keyed by name", () => {
  const items = buildNmwHrActions([{ barberId: null, name: "Tom Wood", active: false, weeks: [], summary: s({ insufficient: 1 }) }], dir(), "2026-12-23")
  assert.equal(items[0].key, "nmw-records:tom-wood")
})
