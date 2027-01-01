import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  confirmationDeadlineFor,
  isPastConfirmationDeadline,
} from "../lib/site-closures-shared"
import {
  buildPartialCloseAcceptance,
  evaluateGeneration,
  missingBoardReportException,
  notSignedOffLines,
  type CloseItem,
} from "../lib/board-close-shared"
import { displayedRtbDifference, siteRtbExpected } from "../lib/rtb-target-shared"

const COO = "cosmin@lessthanzerobarbers.com"
const WEEK = "2026-12-26"

const marketing: CloseItem = { key: "kpi-Marketing", category: "KPI", label: "Marketing KPIs", ownerRole: "Mario" }
const siteConfirm: CloseItem = {
  key: "confirm-3",
  category: "Confirmation",
  label: "LTZ Woodseats confirmation",
  ownerRole: "Luke",
}
const hrKpi: CloseItem = { key: "kpi-HR", category: "KPI", label: "HR KPIs", ownerRole: "Luke" }

// 1. Closure-aware deadlines
test("w/e 26 Dec 2026 deadline falls on a closed day and moves to the next open day", () => {
  const d = confirmationDeadlineFor(3, WEEK)
  assert.equal(d.scheduledDate, "2026-12-26")
  assert.equal(d.deadlineDate, "2026-12-29")
  assert.equal(d.closureWeek, true)
  assert.match(d.closureReason ?? "", /Christmas/)
})

test("a closure does not read as a missed confirmation before the moved deadline", () => {
  const d = confirmationDeadlineFor(1, WEEK)
  assert.equal(isPastConfirmationDeadline(d, new Date("2026-12-27T12:00:00Z")), false)
  // Soresby's moved deadline = Tue 29 Dec close 18:00 + 2h = 20:00.
  assert.equal(isPastConfirmationDeadline(d, new Date("2026-12-29T19:59:00Z")), false)
  assert.equal(isPastConfirmationDeadline(d, new Date("2026-12-29T20:01:00Z")), true)
})

test("an ordinary week keeps its Saturday deadline (close + 2h) and is not a closure week", () => {
  const d = confirmationDeadlineFor(1, "2026-12-19")
  assert.equal(d.deadlineDate, "2026-12-19")
  assert.equal(d.closureWeek, false)
})

// 2. No silent non-generation
test("no board report by Sunday 09:00 is a named exception listing every blocker and owner", () => {
  const ex = missingBoardReportException({
    weekEnding: WEEK,
    reportSentAt: null,
    outstanding: [siteConfirm, marketing],
    acceptance: null,
    now: new Date("2026-12-27T09:00:00Z"),
  })
  assert.ok(ex)
  assert.equal(ex.title, "Board report not generated for w/e 2026-12-26")
  assert.deepEqual(
    ex.blockers.map((b) => [b.label, b.owner, b.financial]),
    [
      ["LTZ Woodseats confirmation", "Luke", true],
      ["Marketing KPIs", "Mario", false],
    ],
  )
})

test("before Sunday 09:00, or once the report is sent, there is no exception", () => {
  const base = { weekEnding: WEEK, outstanding: [marketing], acceptance: null }
  assert.equal(missingBoardReportException({ ...base, reportSentAt: null, now: new Date("2026-12-27T08:59:00Z") }), null)
  assert.equal(
    missingBoardReportException({ ...base, reportSentAt: "2026-12-27T10:00:00Z", now: new Date("2026-12-28T10:00:00Z") }),
    null,
  )
})

// 3. Partial close
test("COO acceptance with a non-financial sign-off outstanding generates the report marked not signed off", () => {
  const now = new Date("2026-12-29T10:15:00Z")
  const res = buildPartialCloseAcceptance({
    outstanding: [marketing],
    acceptKeys: ["kpi-Marketing"],
    actor: { name: "Cosmin", email: COO },
    cooEmail: COO,
    now,
  })
  assert.ok(res.ok)
  assert.equal(res.acceptance.acceptedBy, "Cosmin")
  assert.equal(res.acceptance.acceptedAt, now.toISOString())
  const gate = evaluateGeneration([marketing], res.acceptance)
  assert.equal(gate.canGenerate, true)
  assert.deepEqual(gate.notSignedOff.map((i) => i.key), ["kpi-Marketing"])
  assert.match(notSignedOffLines(res.acceptance)[0], /^Marketing KPIs: not signed off \(accepted by Cosmin, /)
})

test("a financial confirmation outstanding still blocks generation", () => {
  const res = buildPartialCloseAcceptance({
    outstanding: [siteConfirm, marketing],
    acceptKeys: ["kpi-Marketing"],
    actor: { name: "Cosmin", email: COO },
    cooEmail: COO,
    now: new Date(),
  })
  assert.ok(res.ok)
  const gate = evaluateGeneration([siteConfirm, marketing], res.acceptance)
  assert.equal(gate.canGenerate, false)
  assert.deepEqual(gate.hardBlockers.map((i) => i.key), ["confirm-3"])
})

test("financial items cannot be accepted, and only the COO can accept", () => {
  for (const item of [siteConfirm, hrKpi]) {
    const r = buildPartialCloseAcceptance({
      outstanding: [item],
      acceptKeys: [item.key],
      actor: { name: "Cosmin", email: COO },
      cooEmail: COO,
      now: new Date(),
    })
    assert.equal(r.ok, false)
  }
  const notCoo = buildPartialCloseAcceptance({
    outstanding: [marketing],
    acceptKeys: ["kpi-Marketing"],
    actor: { name: "Martin", email: "martin@lessthanzerobarbers.com" },
    cooEmail: COO,
    now: new Date(),
  })
  assert.equal(notCoo.ok, false)
})

// 4. Displayed shortfall
test("Woodseats w/e 26 Dec 2026: shortfall equals the displayed figures (1055 - 1500 = -445)", () => {
  assert.equal(displayedRtbDifference(1054.5, 1500), -445)
  assert.equal(displayedRtbDifference(1055, 1500), -445)
})

// 5. Single RTB target source
test("site page and Governance RTB target both come from getSiteRtbTarget", () => {
  const data = readFileSync(new URL("../lib/data.ts", import.meta.url), "utf8")
  const gov = readFileSync(new URL("../app/actions/governance.ts", import.meta.url), "utf8")
  const capacity = data.slice(data.indexOf("export async function getCapacityKpis"))
  assert.match(capacity.slice(0, 4000), /getSiteRtbTarget\(siteId, week\)/)
  assert.match(gov, /getSiteRtbTarget\(siteId, weekEnding\)/)
  assert.doesNotMatch(gov, /activeBarbers \* perBarber/)
  assert.doesNotMatch(capacity.slice(0, 4000), /staffedBarbers \* rtbPerBarber/)
})

test("the shared target is RTB headcount × stored £ per barber (default £500)", () => {
  assert.equal(siteRtbExpected(6, 500), 3000)
  assert.equal(siteRtbExpected(6, null), 3000)
  assert.equal(siteRtbExpected(3, "500"), 1500)
})
