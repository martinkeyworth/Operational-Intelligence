import { test } from "node:test"
import assert from "node:assert/strict"
import {
  routeBarberTakings,
  isSelfTakingsKey,
  canWriteTakingsFor,
  isDuplicateLine,
  takingsDateEditable,
  previousWeekEnding,
  type BarberTakingsInput,
} from "../lib/takings-self-shared"

const base: BarberTakingsInput = {
  barberId: 10,
  barberName: "Logan",
  barberUserId: "u-logan",
  siteId: 3,
  isCeo: false,
  suspended: false,
  reportWeekEnding: "2026-12-12",
  reportWeekHasEntry: false,
  reportWeekConfirmed: false,
  onHolidayReportWeek: false,
  today: "2026-12-17",
  todayHasEntry: false,
  currentWeekConfirmed: false,
  onHolidayToday: false,
}

test("plain barber gets own weekly + daily takings items, owned only by them", () => {
  const items = routeBarberTakings(base)
  assert.equal(items.length, 2)
  for (const i of items) {
    assert.deepEqual(i.ownerUserIds, ["u-logan"])
    assert.equal(i.rule, "takings-self")
    assert.ok(isSelfTakingsKey(i.key))
  }
  assert.equal(items[0].overdue, true)
})

test("no items once entered, confirmed, on holiday, suspended, CEO, or no login", () => {
  assert.equal(routeBarberTakings({ ...base, reportWeekHasEntry: true, todayHasEntry: true }).length, 0)
  assert.equal(routeBarberTakings({ ...base, reportWeekConfirmed: true, currentWeekConfirmed: true }).length, 0)
  assert.equal(routeBarberTakings({ ...base, onHolidayReportWeek: true, onHolidayToday: true }).length, 0)
  assert.equal(routeBarberTakings({ ...base, suspended: true }).length, 0)
  assert.equal(routeBarberTakings({ ...base, isCeo: true }).length, 0)
  assert.equal(routeBarberTakings({ ...base, barberUserId: null }).length, 0)
})

test("non-dashboard user may only write their own takings", () => {
  const me = { userId: "u-logan", canViewDashboard: false, ownBarberId: 10 }
  assert.deepEqual(canWriteTakingsFor(me, 10), { ok: true })
  assert.equal(canWriteTakingsFor(me, 11).ok, false)
  assert.equal(canWriteTakingsFor({ ...me, ownBarberId: null }, 10).ok, false)
  assert.equal(canWriteTakingsFor(me, 0).ok, false)
})

test("dashboard (oversight) user may write for any barber", () => {
  assert.deepEqual(canWriteTakingsFor({ userId: "u-cosmin", canViewDashboard: true, ownBarberId: null }, 11), { ok: true })
})

test("identical line within the window is a duplicate; outside it is not", () => {
  const now = 1_000_000
  const recent = [{ amount: 20, method: "cash", kind: "cut", createdAtMs: now - 3_000 }]
  assert.equal(isDuplicateLine(recent, { amount: 20, method: "cash", kind: "cut" }, now), true)
  assert.equal(isDuplicateLine(recent, { amount: 20, method: "card", kind: "cut" }, now), false)
  assert.equal(isDuplicateLine(recent, { amount: 20, method: "cash", kind: "cut" }, now + 20_000), false)
})

test("editable window: this week + unconfirmed last week only, never future", () => {
  const cur = "2026-12-19"
  const today = "2026-12-17"
  assert.equal(previousWeekEnding(cur), "2026-12-12")
  const ok = (date: string, wk: string, conf = false) =>
    takingsDateEditable({ date, today, currentWeekEnding: cur, dateWeekEnding: wk, dateWeekConfirmed: conf }).ok
  assert.equal(ok("2026-12-17", cur), true)
  assert.equal(ok("2026-12-10", "2026-12-12"), true)
  assert.equal(ok("2026-12-10", "2026-12-12", true), false)
  assert.equal(ok("2026-12-03", "2026-12-05"), false)
  assert.equal(ok("2026-12-18", cur), false)
})
