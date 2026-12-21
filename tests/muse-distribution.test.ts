import { test } from "node:test"
import assert from "node:assert/strict"
import { distributionLine, factPackNote, narrativeDistribution, type BoardReportRecord } from "../lib/muse/distribution-shared"

const wk19: BoardReportRecord = {
  weekEnding: "2026-12-19",
  reportSentAt: "2026-12-19T22:08:15.611Z",
  cooNarrativeAt: null,
  ceoResponseAt: "2026-12-19T22:08:12.870Z",
  recipients: 7,
}

test("CEO narrative distributed via the w/e 19 Dec board report shows the exact line", () => {
  const dist = narrativeDistribution("ceo", "2026-12-19", wk19)
  assert.deepEqual(dist, { channel: "board-report", weekEnding: "2026-12-19", distributedAt: "2026-12-19T22:08:15.611Z", recipients: 7 })
  assert.equal(
    distributionLine(dist!, "2026-12-21T15:22:52.113Z"),
    "Generated and distributed 19 Dec 22:08 via board report (7 recipients) · Muse submission approved 21 Dec",
  )
})

test("approval date is the real decision date, never the distribution date", () => {
  const line = distributionLine(narrativeDistribution("ceo", "2026-12-19", wk19)!, "2026-12-21T15:22:52.113Z")
  assert.match(line, /approved 21 Dec$/)
  assert.doesNotMatch(line, /approved 19 Dec/)
})

test("pending submission shows distribution without an approval part", () => {
  assert.equal(
    distributionLine(narrativeDistribution("ceo", "2026-12-19", wk19)!, null),
    "Generated and distributed 19 Dec 22:08 via board report (7 recipients)",
  )
})

test("not distributed when the report was not sent, input missing, input after send, wrong week, or no sent emails", () => {
  assert.equal(narrativeDistribution("ceo", "2026-12-19", { ...wk19, reportSentAt: null }), null)
  assert.equal(narrativeDistribution("coo", "2026-12-19", wk19), null)
  assert.equal(narrativeDistribution("ceo", "2026-12-19", { ...wk19, ceoResponseAt: "2026-12-20T09:00:00.000Z" }), null)
  assert.equal(narrativeDistribution("ceo", "2026-12-12", wk19), null)
  assert.equal(narrativeDistribution("ceo", "2026-12-19", { ...wk19, recipients: 0 }), null)
  assert.equal(narrativeDistribution("ceo", "2026-12-19", undefined), null)
})

test("summer times are shown in UK time", () => {
  const d = narrativeDistribution("coo", "2026-07-04", {
    weekEnding: "2026-07-04", reportSentAt: "2026-07-04T21:08:00.000Z", cooNarrativeAt: "2026-07-04T20:00:00.000Z", ceoResponseAt: null, recipients: 1,
  })!
  assert.equal(distributionLine(d, null), "Generated and distributed 4 Jul 22:08 via board report (1 recipient)")
})

test("fact pack note keeps the change but says it does not affect a distributed narrative", () => {
  const base = { submissionWeek: "2026-12-19", currentWeek: "2026-12-19", submissionHash: "219d92598c7ef8d4", currentHash: "aaaa" }
  assert.equal(
    factPackNote({ ...base, distributed: true }),
    "The fact pack has changed since this was validated. This does not affect the narrative already distributed in the board report.",
  )
  assert.equal(factPackNote({ ...base, distributed: false }), "The fact pack has changed since this was validated. Consider exporting again.")
  assert.equal(factPackNote({ ...base, currentHash: base.submissionHash, distributed: true }), null)
  assert.match(factPackNote({ ...base, currentWeek: "2026-12-26", distributed: true })!, /week ending 2026-12-19 fact pack; this page now shows week ending 2026-12-26/)
})
