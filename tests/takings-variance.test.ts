import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import {
  RECONCILE_BLOCK_PREFIX,
  barberAttestValues,
  buildDayBreakdowns,
  checkBarberAttest,
  reconcileWeek,
  toPence,
  type WeeklyStored,
} from "@/lib/takings-week-shared"
import {
  explainedPence,
  parsePoundsToPence,
  parseVarianceLines,
  planVarianceSave,
  summariseVariancesBySite,
  varianceCovered,
  type VarianceLine,
} from "@/lib/takings-variance-shared"
import { ATTESTATION_VERSION } from "@/lib/confirmation-rules-shared"
import { TakingsVarianceList } from "@/components/takings-variance-list"

const fmt = (n: number) => `£${n.toFixed(2)}`
// Brief's example: RTB due £377.50, entered £200 cash RTB + £162.50 card RTB = £362.50, variance −£15.
// 100% business share of £207.50 cash + £170 card = £377.50 due.
const days = buildDayBreakdowns(
  ["2026-12-21", "2026-12-22"],
  [{ date: "2026-12-21", cash: 207.5, card: 170, tips: 0, unconfirmedNoShows: 0, retailSales: 0, retailItems: 0 }],
  {},
)
const weekly: WeeklyStored = { cash: 207.5, card: 170, cashRent: 200, cardRent: 162.5 }
const recon = (explained: number) => reconcileWeek({ days, weekly, barberPct: 0, cardCap: 1000, explainedPence: explained })
const attest = (explained: number, over: Partial<Parameters<typeof checkBarberAttest>[0]> = {}) =>
  checkBarberAttest({
    ticked: "on",
    version: ATTESTATION_VERSION,
    viewerBarberId: 17,
    targetBarberId: 17,
    anyEntered: true,
    reconciliation: recon(explained),
    fmt,
    ...over,
  })

test("example week: RTB due £377.50, entered £362.50 → £15.00 difference to explain", () => {
  const r = recon(0)
  assert.equal(toPence(r.expectedRtb.total), 37750)
  assert.deepEqual(r.rtbExplanation, { differencePence: 1500, explainedPence: 0, remainderPence: 1500 })
})

test("(a) attestation is blocked while any variance is unexplained", () => {
  const none = attest(0)
  assert.equal(none.ok, false)
  assert.ok(!none.ok && none.error.startsWith(RECONCILE_BLOCK_PREFIX))
  const partial = attest(1000) // £10 of £15 explained
  assert.equal(partial.ok, false)
  assert.ok(!partial.ok && /unexplained/.test(partial.error))
  assert.equal(attest(1499).ok, false, "one penny short still blocks")
  assert.equal(attest(1501).ok, false, "one penny over still blocks")
})

test("(b) attestation is allowed when the lines explain the difference to the penny", () => {
  const parsed = parseVarianceLines([
    { amount: "10.00", reason: "NO_SHOW" },
    { amount: "5", reason: "LATE_CANCELLATION", note: "Cancelled 1h before" },
  ])
  assert.ok(parsed.ok)
  const p = parsed.ok ? explainedPence(parsed.lines) : 0
  assert.equal(p, 1500)
  assert.equal(recon(p).ok, true)
  assert.equal(attest(p).ok, true)
})

test("(b) explained variances never loosen other rules", () => {
  assert.equal(attest(1500, { viewerBarberId: 9 }).ok, false, "nobody attests on another's behalf")
  assert.equal(attest(1500, { ticked: null }).ok, false)
  assert.equal(attest(1500, { anyEntered: false }).ok, false)
  // A cash vs days mismatch can't be explained away.
  const r = reconcileWeek({ days, weekly: { ...weekly, cash: 207.49 }, barberPct: 0, cardCap: 1000, explainedPence: 1500 })
  assert.equal(r.ok, false)
  assert.ok(r.mismatches.some((m) => m.key === "cash"))
})

test("(c) OTHER without a note is rejected; other reasons may omit it", () => {
  const bad = parseVarianceLines([{ amount: "15", reason: "OTHER", note: "   " }])
  assert.equal(bad.ok, false)
  assert.ok(!bad.ok && /note/i.test(bad.error))
  assert.equal(parseVarianceLines([{ amount: "15", reason: "OTHER", note: "Till error" }]).ok, true)
  assert.equal(parseVarianceLines([{ amount: "15", reason: "CLIENT_REFUND" }]).ok, true)
})

test("amounts are penny-exact integers; bad amounts and reasons are rejected", () => {
  assert.equal(parsePoundsToPence("£1,015.50"), 101550)
  assert.equal(parsePoundsToPence("0.1"), 10)
  assert.equal(parsePoundsToPence("1.005"), null)
  assert.equal(parseVarianceLines([{ amount: "-5", reason: "NO_SHOW" }]).ok, false)
  assert.equal(parseVarianceLines([{ amount: "0", reason: "NO_SHOW" }]).ok, false)
  assert.equal(parseVarianceLines([{ amount: "5", reason: "TIPS" }]).ok, false)
  const sum = parseVarianceLines(Array.from({ length: 3 }, () => ({ amount: "0.10", reason: "NO_SHOW" })))
  assert.ok(sum.ok && explainedPence(sum.lines) === 30, "0.1 × 3 = 30p exactly")
})

test("saving keeps unchanged stored lines and replaces edited ones", () => {
  const stored: VarianceLine[] = [
    { id: 1, amountPence: 1000, reason: "NO_SHOW", note: null },
    { id: 2, amountPence: 500, reason: "OTHER", note: "x" },
  ]
  const plan = planVarianceSave(stored, [
    { id: 1, amountPence: 1000, reason: "NO_SHOW", note: null },
    { id: 2, amountPence: 400, reason: "OTHER", note: "x" },
  ])
  assert.deepEqual(plan.keepIds, [1])
  assert.equal(plan.add.length, 1)
  assert.deepEqual(plan.remove.map((l) => l.id), [2])
  assert.equal(planVarianceSave(stored, stored).changed, false)
})

test("the attestation fingerprint covers the explanations (changing one invalidates it)", () => {
  const base = { barberId: 17, weekEnding: "2026-12-26", days, weekly }
  const a = barberAttestValues({ ...base, variances: varianceCovered([{ id: 1, amountPence: 1500, reason: "NO_SHOW", note: null }]) })
  const b = barberAttestValues({ ...base, variances: varianceCovered([{ id: 1, amountPence: 1500, reason: "CLIENT_REFUND", note: null }]) })
  assert.notDeepEqual(a, b)
  assert.deepEqual(barberAttestValues({ ...base, variances: varianceCovered([]) }), barberAttestValues(base), "no lines → unchanged fingerprint")
})

test("(d) the manager confirmation view shows every variance line in full", () => {
  const lines: VarianceLine[] = [
    { id: 7, amountPence: 1000, reason: "NO_SHOW", note: "Client didn't arrive 10:30", createdByName: "Jake", createdAt: "2026-12-26T17:00:00Z" },
    { id: 8, amountPence: 500, reason: "OTHER", note: "Till rounding" },
  ]
  const html = renderToStaticMarkup(createElement(TakingsVarianceList, { lines }))
  for (const s of ["No-show", "£10.00", "Client didn&#x27;t arrive 10:30", "Jake", "Other", "£5.00", "Till rounding", "£15.00"])
    assert.ok(html.includes(s), `missing ${s}`)
  const page = readFileSync("app/team/takings-confirm/[barberId]/page.tsx", "utf8")
  assert.match(page, /loadVarianceLines\(barberId, weekEnding\)/)
  assert.match(page, /<TakingsVarianceList lines=\{varianceLines\} \/>/)
})

test("weekly close: totals per reason per site, with the lines", () => {
  const row = (id: number, siteId: number, reason: VarianceLine["reason"], p: number) => ({
    id, amountPence: p, reason, note: null, siteId, siteName: siteId === 1 ? "Soresby" : "Woodseats", barberId: id, barberName: `B${id}`,
  })
  const s = summariseVariancesBySite([row(1, 1, "NO_SHOW", 1000), row(2, 1, "NO_SHOW", 250), row(3, 1, "CLIENT_REFUND", 500), row(4, 3, "NO_SHOW", 700)])
  assert.deepEqual(s.map((x) => [x.siteName, x.totalPence]), [["Soresby", 1750], ["Woodseats", 700]])
  assert.deepEqual(s[0].byReason.map((r) => [r.reason, r.pence, r.count]), [["NO_SHOW", 1250, 2], ["CLIENT_REFUND", 500, 1]])
  assert.equal(s[0].lines.length, 3)
})

test("migration: one new table with pence integer + reason check, references week and person", () => {
  const sqlText = readFileSync("scripts/takings-variance-lines.sql", "utf8")
  assert.match(sqlText, /create table if not exists takings_variance_lines/i)
  assert.match(sqlText, /amount_pence\s+integer/i)
  for (const r of ["NO_SHOW", "LATE_CANCELLATION", "AUTHORISED_DISCOUNT", "CLIENT_REFUND", "OTHER"]) assert.ok(sqlText.includes(`'${r}'`))
  assert.match(sqlText, /references barbers/i)
})
