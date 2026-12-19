import { test } from "node:test"
import assert from "node:assert/strict"
import {
  RECONCILE_BLOCK_PREFIX,
  auditLinesFor,
  barberAttestValues,
  barberTakingsKey,
  buildDayBreakdowns,
  checkBarberAttest,
  checkWeeklyEdit,
  moneyChanges,
  parseMoneyInput,
  planRentSave,
  reconcileWeek,
  sumDays,
  type DailyStored,
  type WeeklyStored,
} from "@/lib/takings-week-shared"
import { ATTESTATION_VERSION, attestationState, buildAttestation } from "@/lib/confirmation-rules-shared"
import { planReattestation } from "@/lib/reattestation-shared"
import { computeRtb } from "@/lib/rtb"
import { takingsDateEditable } from "@/lib/takings-self-shared"

const WEEK = "2026-12-19" // Saturday
const DATES = ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"]
const fmt = (n: number) => `£${n.toFixed(2)}`

const stored: DailyStored[] = [
  { date: "2026-12-14", cash: 120.5, card: 80.25, tips: 10, unconfirmedNoShows: 15, retailSales: 12.5, retailItems: 1, source: "line-entries" },
  { date: "2026-12-15", cash: 0, card: 0, tips: 0, unconfirmedNoShows: 0, retailSales: 0, retailItems: 0, source: "entry-app" },
  // Rolled-up row left behind after every line was deleted: not "entered".
  { date: "2026-12-16", cash: 0, card: 0, tips: 0, unconfirmedNoShows: 0, retailSales: 0, retailItems: 0, source: "line-entries" },
]
const lineCounts = { "2026-12-14": 4 }
const days = buildDayBreakdowns(DATES, stored, lineCounts)
const daily = sumDays(days)
const rtb = computeRtb({ cash: daily.cash, card: daily.card, barberPct: 50, cardCap: 160 })
const weeklyOk: WeeklyStored = { cash: daily.cash, card: daily.card, cashRent: rtb.cashRent, cardRent: rtb.cardRent }

// (a) daily view populates amounts and keeps empty distinct from £0 -------------

test("daily breakdown shows each entered day's real amounts (regression: amounts were never rendered)", () => {
  const mon = days.find((d) => d.date === "2026-12-14")!
  assert.equal(mon.state, "entered")
  assert.deepEqual(
    { cash: mon.cash, card: mon.card, tips: mon.tips, noShows: mon.noShows, retail: mon.retail, retailItems: mon.retailItems },
    { cash: 120.5, card: 80.25, tips: 10, noShows: 15, retail: 12.5, retailItems: 1 },
  )
})

test("day total = cash + card; tips, no-shows and retail are shown but not in the total", () => {
  const mon = days.find((d) => d.date === "2026-12-14")!
  assert.equal(mon.total, 200.75)
})

test("a real £0 day is 'entered'; an unentered day is 'empty'", () => {
  assert.equal(days.find((d) => d.date === "2026-12-15")!.state, "entered")
  assert.equal(days.find((d) => d.date === "2026-12-15")!.total, 0)
  assert.equal(days.find((d) => d.date === "2026-12-13")!.state, "empty")
  assert.equal(days.find((d) => d.date === "2026-12-16")!.state, "empty", "lines all removed → empty again")
  assert.equal(days.length, 7)
})

test("weekly totals equal the sum of the days to the penny", () => {
  const d = buildDayBreakdowns(
    ["2026-12-14", "2026-12-15", "2026-12-16"],
    [
      { date: "2026-12-14", cash: 0.1, card: 0.2, tips: 0, unconfirmedNoShows: 0, retailSales: 0, retailItems: 0 },
      { date: "2026-12-15", cash: 0.1, card: 0.2, tips: 0, unconfirmedNoShows: 0, retailSales: 0, retailItems: 0 },
      { date: "2026-12-16", cash: 0.1, card: 0.2, tips: 0, unconfirmedNoShows: 0, retailSales: 0, retailItems: 0 },
    ],
    {},
  )
  const t = sumDays(d)
  assert.equal(t.cash, 0.3)
  assert.equal(t.card, 0.6)
  assert.equal(t.total, 0.9)
})

// (b) weekly cash/card RTB editable with strict validation ---------------------

test("money input: valid pounds/pence accepted in whole pence", () => {
  assert.deepEqual(parseMoneyInput("120.5", "Cash RTB"), { ok: true, pence: 12050 })
  assert.deepEqual(parseMoneyInput("£1,000.05", "Cash RTB"), { ok: true, pence: 100005 })
  assert.deepEqual(parseMoneyInput("0", "Cash RTB"), { ok: true, pence: 0 })
})

test("money input: blank, NaN, negative, >2dp and absurd values are rejected, never £0", () => {
  for (const bad of ["", "  ", "abc", "NaN", "-5", "-0.01", "1.234", "1e3", "10000000"]) {
    const r = parseMoneyInput(bad, "Card RTB")
    assert.equal(r.ok, false, `expected "${bad}" to be rejected`)
  }
  assert.match((parseMoneyInput("-5", "Card RTB") as { error: string }).error, /negative/)
  assert.match((parseMoneyInput("", "Card RTB") as { error: string }).error, /required/)
})

test("RTB save plan: edits persist as the new cash/card RTB and list the changed fields", () => {
  const p = planRentSave({ before: { cashRent: 50, cardRent: 50.37 }, rawCashRent: "60.00", rawCardRent: "40.37" })
  assert.equal(p.ok, true)
  if (!p.ok) return
  assert.deepEqual(p.next, { cashRent: 60, cardRent: 40.37 })
  assert.deepEqual(p.changes, [
    { field: "cashRent", old: 50, new: 60 },
    { field: "cardRent", old: 50.37, new: 40.37 },
  ])
})

test("RTB save plan: invalid values are rejected", () => {
  assert.equal(planRentSave({ before: { cashRent: 0, cardRent: 0 }, rawCashRent: "-1", rawCardRent: "0" }).ok, false)
  assert.equal(planRentSave({ before: { cashRent: 0, cardRent: 0 }, rawCashRent: "1", rawCardRent: "" }).ok, false)
})

test("RTB save plan: a no-change save lists no changes", () => {
  const p = planRentSave({ before: { cashRent: 60, cardRent: 40.37 }, rawCashRent: "60", rawCardRent: "40.370".slice(0, 5) })
  assert.equal(p.ok, true)
  if (p.ok) assert.deepEqual(p.changes, [])
})

// (c) own week only, locked weeks stay locked -----------------------------------

const open = { ok: true } as const

test("a barber can edit only their own week", () => {
  assert.deepEqual(checkWeeklyEdit({ viewer: { ownBarberId: 17 }, targetBarberId: 17, editable: open, hasWeek: true }), { ok: true })
  assert.equal(checkWeeklyEdit({ viewer: { ownBarberId: 17 }, targetBarberId: 10, editable: open, hasWeek: true }).ok, false)
  assert.equal(checkWeeklyEdit({ viewer: { ownBarberId: null }, targetBarberId: 17, editable: open, hasWeek: true }).ok, false)
  assert.equal(checkWeeklyEdit({ viewer: { ownBarberId: 17 }, targetBarberId: Number("x"), editable: open, hasWeek: true }).ok, false)
})

test("a manager-confirmed (locked) week cannot be edited", () => {
  const editable = takingsDateEditable({
    date: "2026-12-12",
    today: "2026-12-14",
    currentWeekEnding: WEEK,
    dateWeekEnding: "2026-12-12",
    dateWeekConfirmed: true,
  })
  assert.equal(editable.ok, false)
  assert.equal(checkWeeklyEdit({ viewer: { ownBarberId: 17 }, targetBarberId: 17, editable, hasWeek: true }).ok, false)
})

test("an older week (before last week) cannot be edited", () => {
  const editable = takingsDateEditable({
    date: "2026-11-28",
    today: "2026-12-14",
    currentWeekEnding: WEEK,
    dateWeekEnding: "2026-11-28",
    dateWeekConfirmed: false,
  })
  assert.equal(editable.ok, false)
})

// (d) reconciliation gates attestation ------------------------------------------

const attestInput = (weekly: WeeklyStored | null, over: Partial<Parameters<typeof checkBarberAttest>[0]> = {}) => ({
  ticked: "on",
  version: ATTESTATION_VERSION,
  viewerBarberId: 17,
  targetBarberId: 17,
  anyEntered: true,
  reconciliation: reconcileWeek({ days, weekly, barberPct: 50, cardCap: 160 }),
  fmt,
  ...over,
})

test("cash + card reconcile with the days and cash RTB + card RTB = RTB due → attestation allowed", () => {
  const r = reconcileWeek({ days, weekly: weeklyOk, barberPct: 50, cardCap: 160 })
  assert.equal(r.ok, true)
  assert.equal(r.rtbTotal, rtb.totalRent)
  assert.equal(checkBarberAttest(attestInput(weeklyOk)).ok, true)
})

test("an RTB edit that no longer sums to RTB due blocks attestation server-side, with the variance", () => {
  const off = { ...weeklyOk, cashRent: weeklyOk.cashRent + 0.01 }
  const r = reconcileWeek({ days, weekly: off, barberPct: 50, cardCap: 160 })
  assert.equal(r.ok, false)
  assert.equal(r.mismatches[0].key, "rtb")
  assert.equal(r.mismatches[0].variance, 0.01)
  const res = checkBarberAttest(attestInput(off))
  assert.equal(res.ok, false)
  if (!res.ok) {
    assert.ok(res.error.startsWith(RECONCILE_BLOCK_PREFIX))
    assert.match(res.error, /variance \+£0\.01/)
  }
})

test("moving RTB between cash and card keeps it reconciled when the total still matches", () => {
  const moved = { ...weeklyOk, cashRent: weeklyOk.cashRent + 5, cardRent: weeklyOk.cardRent - 5 }
  assert.equal(reconcileWeek({ days, weekly: moved, barberPct: 50, cardCap: 160 }).ok, true)
})

test("weekly cash/card that disagree with the days block attestation", () => {
  const off = { ...weeklyOk, card: weeklyOk.card - 1 }
  const r = reconcileWeek({ days, weekly: off, barberPct: 50, cardCap: 160 })
  assert.equal(r.ok, false)
  assert.equal(r.mismatches[0].key, "card")
  assert.equal(r.mismatches[0].variance, -1)
  assert.equal(checkBarberAttest(attestInput(off)).ok, false)
})

test("RTB taken from cash beyond the cash taken is a mismatch", () => {
  const off = { ...weeklyOk, cashRent: daily.cash + 1, cardRent: rtb.totalRent - daily.cash - 1 }
  const r = reconcileWeek({ days, weekly: off, barberPct: 50, cardCap: 160 })
  assert.ok(r.mismatches.some((m) => m.key === "cashRentCover"))
})

test("attestation is the barber's own, needs the tick + current wording, and an entered week", () => {
  assert.equal(checkBarberAttest(attestInput(weeklyOk, { viewerBarberId: 10 })).ok, false)
  assert.equal(checkBarberAttest(attestInput(weeklyOk, { ticked: null })).ok, false)
  assert.equal(checkBarberAttest(attestInput(weeklyOk, { version: "old" })).ok, false)
  assert.equal(checkBarberAttest(attestInput(weeklyOk, { anyEntered: false })).ok, false)
})

// Audit lines for each edited field -------------------------------------------

test("audit: one value-changed line per edited field with old/new, week and barber", () => {
  const changes = moneyChanges({ cashRent: 50, cardRent: 50 }, { cashRent: 60, cardRent: 50 })
  const lines = auditLinesFor({ scope: "weekly", barberId: 17, weekEnding: WEEK, changes, by: "Jake" })
  assert.equal(lines.length, 1)
  assert.equal(lines[0].action, "value-changed")
  assert.deepEqual(lines[0].detail, { barberId: 17, weekEnding: WEEK, field: "cashRent", old: 50, new: 60 })
  assert.match(lines[0].summary, /cash RTB 50 → 60 by Jake/)
})

test("audit: daily edits record the day and every changed component", () => {
  const changes = moneyChanges(
    { cash: 100, card: 50, tips: 0, unconfirmedNoShows: 0, retailSales: 0, retailItems: 0 },
    { cash: 100, card: 75, tips: 5, unconfirmedNoShows: 0, retailSales: 12.5, retailItems: 1 },
  )
  const lines = auditLinesFor({ scope: "daily", barberId: 17, weekEnding: WEEK, date: "2026-12-14", changes, by: "Jake" })
  assert.deepEqual(
    lines.map((l) => l.detail.field),
    ["card", "tips", "retailSales", "retailItems"],
  )
  assert.equal(lines[0].detail.date, "2026-12-14")
  assert.deepEqual([lines[0].detail.old, lines[0].detail.new], [50, 75])
})

test("audit: a no-change save writes nothing", () => {
  assert.deepEqual(moneyChanges({ cash: 10.1 }, { cash: 10.1 }), [])
})

// (e) edits after attestation invalidate it; a no-change save does not ----------

const attested = buildAttestation({
  scope: "takings-barber",
  recordKey: barberTakingsKey(17, WEEK),
  period: WEEK,
  attestedByUserId: "u-jake",
  attestedByName: "Jake",
  attestedAt: "2026-12-19T18:00:00.000Z",
  values: barberAttestValues({ barberId: 17, weekEnding: WEEK, days, weekly: weeklyOk }),
})

test("attestation is valid while nothing changes, and a no-change save does not invalidate it", () => {
  const same = barberAttestValues({ barberId: 17, weekEnding: WEEK, days, weekly: { ...weeklyOk } })
  assert.equal(attestationState(attested, same).state, "valid")
  assert.equal(planReattestation(attested, same, "2026-12-19T19:00:00.000Z", "Jake"), null)
})

test("editing a daily amount after attestation invalidates it", () => {
  const editedDays = days.map((d) => (d.date === "2026-12-14" ? { ...d, card: d.card + 10, total: d.total + 10 } : d))
  const next = barberAttestValues({ barberId: 17, weekEnding: WEEK, days: editedDays, weekly: weeklyOk })
  assert.equal(attestationState(attested, next).state, "stale")
  const plan = planReattestation(attested, next, "2026-12-19T19:00:00.000Z", "Jake")
  assert.ok(plan, "a changed day must produce an invalidation")
})

test("editing a daily tip (outside the total) after attestation still invalidates it", () => {
  const editedDays = days.map((d) => (d.date === "2026-12-14" ? { ...d, tips: d.tips + 1 } : d))
  const next = barberAttestValues({ barberId: 17, weekEnding: WEEK, days: editedDays, weekly: weeklyOk })
  assert.ok(planReattestation(attested, next, "2026-12-19T19:00:00.000Z", "Jake"))
})

test("editing weekly cash/card after attestation invalidates it", () => {
  const next = barberAttestValues({ barberId: 17, weekEnding: WEEK, days, weekly: { ...weeklyOk, cash: weeklyOk.cash + 1 } })
  assert.ok(planReattestation(attested, next, "2026-12-19T19:00:00.000Z", "Jake"))
})

test("editing RTB after attestation invalidates it", () => {
  const next = barberAttestValues({
    barberId: 17,
    weekEnding: WEEK,
    days,
    weekly: { ...weeklyOk, cashRent: weeklyOk.cashRent + 5, cardRent: weeklyOk.cardRent - 5 },
  })
  const plan = planReattestation(attested, next, "2026-12-19T19:00:00.000Z", "Jake")
  assert.ok(plan)
  assert.equal(attestationState(attested, next).state, "stale")
})

test("an invalidated attestation stays stale — it is never re-attested automatically", () => {
  const next = barberAttestValues({ barberId: 17, weekEnding: WEEK, days, weekly: { ...weeklyOk, cardRent: weeklyOk.cardRent + 1 } })
  const plan = planReattestation(attested, next, "2026-12-19T19:00:00.000Z", "Jake")!
  const invalidated = plan.attestation
  assert.ok(invalidated.invalidatedAt, "the stored attestation is marked invalidated")
  assert.ok(plan.audits.some((a) => a.action === "attestation-invalidated"))
  const back = barberAttestValues({ barberId: 17, weekEnding: WEEK, days, weekly: weeklyOk })
  assert.equal(attestationState(invalidated, back).state, "stale", "reverting the figure does not restore the attestation")
})
