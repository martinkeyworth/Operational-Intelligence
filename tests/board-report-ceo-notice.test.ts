import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  blockedSubjectSummary,
  CEO_NOTICE_SUPERSEDED_WEEKS,
  ceoNoticeApplies,
  planCeoNotices,
  reportBlockers,
  saturdayEveningReached,
  type BlockerItem,
  type CeoNoticeReport,
} from "../lib/board-report-ceo-notice-shared"
import { ceoChaseBlocked } from "../lib/ceo-chase-policy-shared"

const WEEK = "2026-12-26"
const MARTIN = "martin@lessthanzerobarbers.com"

const takings: BlockerItem = { key: "takings-1", category: "Takings", label: "Soresby takings", ownerRole: "Cosmin", detail: "2 of 7 barbers entered" }
const confirm: BlockerItem = { key: "confirm-3", category: "Confirmation", label: "LTZ Woodseats confirmation", ownerRole: "Luke" }

const marketing: BlockerItem = { key: "kpi-Marketing", category: "KPI", label: "Marketing KPIs", ownerRole: "Mario" }

const drafted: CeoNoticeReport = {
  reportSentAt: null,
  analysisRunAt: null,
  cosminNarrativeAt: null,
  martinResponseAt: null,
  finalAnalysisAt: null,
}

// Sat 26 Dec 2026, London = UTC in winter.
const at = (hhmm: string, day = WEEK) => new Date(`${day}T${hhmm}:00Z`)

test("(a) drafted week with incomplete submissions still emails the CEO request", () => {
  const plan = planCeoNotices({
    weekEnding: WEEK,
    now: at("20:30"),
    report: drafted,
    outstanding: [takings, confirm],
    state: {},
  })
  assert.equal(plan.sendRequest, true)
})

test("(b) Saturday-evening ungenerated week sends the blocked notice naming blockers", () => {
  const plan = planCeoNotices({
    weekEnding: WEEK,
    now: at("20:30"),
    report: drafted,
    outstanding: [takings, confirm],
    state: {},
  })
  assert.equal(plan.sendBlocked, true)
  assert.deepEqual(plan.blockers, [
    "Missing submission: Soresby takings — 2 of 7 barbers entered",
    "Missing submission: LTZ Woodseats confirmation",
    "AI analysis not yet run (runs once the submissions are in)",
    "COO narrative (Cosmin) awaited",
    "CEO response (Martin) awaited",
  ])
  assert.equal(
    blockedSubjectSummary(plan.blockers),
    "2 submissions, COO narrative (Cosmin) and CEO response (Martin)",
  )
})

test("old unsent weeks (6 Jun, 4 Jul, 18 Jul 2026) are closed for notices; 26 Dec, 2 Jan and later still fire", () => {
  const now = new Date("2027-01-01T09:00:00Z")
  for (const week of ["2026-06-06", "2026-07-04", "2026-07-18", "2026-12-19"]) {
    assert.equal(ceoNoticeApplies(week), false, week)
    const plan = planCeoNotices({ weekEnding: week, now, report: drafted, outstanding: [takings], state: {} })
    assert.deepEqual(plan, { sendRequest: false, sendBlocked: false, blockers: [] }, week)
  }
  for (const week of ["2026-12-26", "2027-01-02", "2027-01-09"]) {
    assert.equal(ceoNoticeApplies(week), true, week)
  }
  const live = planCeoNotices({ weekEnding: "2026-12-26", now, report: drafted, outstanding: [takings], state: {} })
  assert.equal(live.sendRequest, true)
  assert.equal(live.sendBlocked, true)
  assert.deepEqual([...CEO_NOTICE_SUPERSEDED_WEEKS].sort(), ["2026-06-06", "2026-07-04", "2026-07-18"])
})

test("nothing before Saturday evening", () => {
  assert.equal(saturdayEveningReached(WEEK, at("20:29")), false)
  assert.equal(saturdayEveningReached(WEEK, at("20:30")), true)
  const plan = planCeoNotices({ weekEnding: WEEK, now: at("17:00"), report: drafted, outstanding: [takings], state: {} })
  assert.equal(plan.sendRequest, false)
  assert.equal(plan.sendBlocked, false)
})

test("nothing once the report has been sent", () => {
  const plan = planCeoNotices({
    weekEnding: WEEK,
    now: at("08:00", "2026-12-29"),
    report: { ...drafted, reportSentAt: "2026-12-26T22:08:00Z" },
    outstanding: [],
    state: {},
  })
  assert.deepEqual(plan, { sendRequest: false, sendBlocked: false, blockers: [] })
})

test("blocked notice still fires when only the CEO response is awaited; request left to the chain once it asked", () => {
  const report = { ...drafted, analysisRunAt: "x", cosminNarrativeAt: "x" }
  const plan = planCeoNotices({
    weekEnding: WEEK,
    now: at("22:00"),
    report,
    outstanding: [],
    chainRequestedAt: "2026-12-26T20:41:00Z",
    state: {},
  })
  assert.equal(plan.sendRequest, false)
  assert.equal(plan.sendBlocked, true)
  assert.deepEqual(plan.blockers, ["CEO response (Martin) awaited"])
  assert.equal(blockedSubjectSummary(plan.blockers), "CEO response (Martin)")
})

test("no CEO request once he has responded, but blocked notice continues for missing submissions", () => {
  const plan = planCeoNotices({
    weekEnding: WEEK,
    now: at("20:30"),
    report: { ...drafted, martinResponseAt: "2026-12-26T19:00:00Z" },
    outstanding: [takings],
    state: {},
  })
  assert.equal(plan.sendRequest, false)
  assert.equal(plan.sendBlocked, true)
})

test("repeats daily, not every tick", () => {
  const state = { lastRequestAt: "2026-12-26T20:30:00Z", lastBlockedAt: "2026-12-26T20:30:00Z" }
  const soon = planCeoNotices({ weekEnding: WEEK, now: at("21:00"), report: drafted, outstanding: [takings], state })
  assert.equal(soon.sendRequest || soon.sendBlocked, false)
  const nextDay = planCeoNotices({ weekEnding: WEEK, now: at("08:00", "2026-12-27"), report: drafted, outstanding: [takings], state })
  assert.equal(nextDay.sendRequest || nextDay.sendBlocked, false)
  const dayAfter = planCeoNotices({ weekEnding: WEEK, now: at("20:30", "2026-12-27"), report: drafted, outstanding: [takings], state })
  assert.equal(dayAfter.sendRequest && dayAfter.sendBlocked, true)
})

test("COO-accepted non-financial items are not listed as blockers", () => {
  const blockers = reportBlockers({
    report: drafted,
    outstanding: [takings, marketing],
    partialClose: {
      acceptedBy: "Cosmin",
      acceptedByEmail: "cosmin@lessthanzerobarbers.com",
      acceptedAt: "2026-12-27T09:00:00Z",
      notSignedOff: [{ key: "kpi-Marketing", label: "Marketing KPIs" }],
    },
  })
  assert.ok(blockers.some((b) => b.includes("Soresby takings")))
  assert.ok(!blockers.some((b) => b.includes("Marketing")))
})

test("the CEO no-chase guard never suppresses the CEO request or blocked notice", () => {
  assert.equal(ceoChaseBlocked("narrative_request", MARTIN), false)
  assert.equal(ceoChaseBlocked("board_report_blocked", MARTIN), false)
})

test("cadence wires the CEO notices before the stage gates", () => {
  const src = readFileSync(new URL("../lib/weekly-workflow.ts", import.meta.url), "utf8")
  const notify = src.indexOf("await notifyCeoWhileReportUngenerated(")
  const gate = src.indexOf("if (!status.complete && !gate.canGenerate) {")
  assert.ok(notify > 0 && gate > notify, "CEO notices must run before the collection gate returns")
  assert.match(src, /kind: "board_report_blocked"/)
})
