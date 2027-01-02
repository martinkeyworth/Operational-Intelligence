import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { PgDialect } from "drizzle-orm/pg-core"
import { closeFeedReadQuery, closeFeedRecordQuery, rowToCloseFeedRecord } from "../lib/close-feeds-sql"
import { areaInputsRollup, trainingWeeksRollup } from "../lib/leadership/close-feed-rollup-shared"
import { INPUTS, auditRollup, statusFor } from "../lib/leadership/rollup-shared"

const dialect = new PgDialect()
const WEEKS = ["2026-12-26", "2027-01-02"]
const ACADEMY = [{ id: 4, bucket: "training" as const }]
// The live shape: 3 Training KPI pairs expected, none entered by hand; HR untouched.
const PAIRS_NONE = [
  { bucket: "training" as const, entered: false },
  { bucket: "training" as const, entered: false },
  { bucket: "training" as const, entered: false },
  { bucket: "hr" as const, entered: false },
]

async function dbWithBothWeeks() {
  const pg = new PGlite()
  await pg.exec(readFileSync("scripts/close-feed-intake.sql", "utf8"))
  for (const weekEnding of WEEKS) {
    const body = { weekEnding, academyVleApprentices: 6, trainingLearners: 0 }
    const q = dialect.sqlToQuery(
      closeFeedRecordQuery({ weekEnding, values: body, rawBody: JSON.stringify(body), keptManual: [] }),
    )
    await pg.query(q.sql, q.params)
  }
  return pg
}

async function readWeek(pg: PGlite, week: string) {
  const q = dialect.sqlToQuery(closeFeedReadQuery(week))
  const res = await pg.query<Record<string, unknown>>(q.sql, q.params)
  return rowToCloseFeedRecord(res.rows[0])
}

test("leadership weekly reads both weeks' Training lines as complete from stored feed values", async () => {
  const pg = await dbWithBothWeeks()
  for (const week of WEEKS) {
    const rec = await readWeek(pg, week)
    assert.equal(rec.values.academyVleApprentices, 6, week)
    assert.equal(rec.values.trainingLearners, 0, `${week}: 0 is a received figure, not null`)
    assert.ok(rec.receivedAt.academyVleApprentices && rec.receivedAt.trainingLearners, week)

    const academy = trainingWeeksRollup({
      sites: ACADEMY.map((s) => ({ ...s, manualEntered: false, manualConfirmed: false })),
      feeds: rec.values,
    })
    const tw = statusFor("training-weeks", academy.parts, { asOf: rec.receivedAt.academyVleApprentices, note: academy.note })
    assert.equal(tw.completeness, "complete", week)
    assert.deepEqual([tw.entered, tw.expected], [1, 1])
    assert.match(tw.note, /6 LTZ apprentices on the VLE/)

    const area = areaInputsRollup({ pairs: PAIRS_NONE, feeds: rec.values })
    const ai = statusFor("area-weekly-inputs", area.parts, { asOf: rec.receivedAt.trainingLearners, note: area.note })
    assert.deepEqual(ai.byBucket.training, { expected: 3, entered: 3 }, `${week}: Training 3/3, not 0/3`)
    assert.deepEqual(ai.byBucket.hr, { expected: 1, entered: 0 }, "other areas untouched")
    assert.match(ai.note, /0 learners in the LTZ Google Classrooms/)

    assert.deepEqual(
      auditRollup(INPUTS.filter((d) => d.id === "training-weeks" || d.id === "area-weekly-inputs"), [tw, ai]),
      [],
      "reconciled and with provenance",
    )
  }
})

test("a week with no stored feed row still reads missing (nothing invented)", async () => {
  const pg = await dbWithBothWeeks()
  const rec = await readWeek(pg, "2026-12-19")
  assert.deepEqual(rec.values, { academyVleApprentices: null, trainingLearners: null })
  const academy = trainingWeeksRollup({
    sites: ACADEMY.map((s) => ({ ...s, manualEntered: false, manualConfirmed: false })),
    feeds: rec.values,
  })
  assert.equal(statusFor("training-weeks", academy.parts, { asOf: null }).completeness, "missing")
  const area = areaInputsRollup({ pairs: PAIRS_NONE, feeds: rec.values })
  assert.deepEqual(area.parts.find((p) => p.bucket === "training"), { bucket: "training", expected: 3, entered: 0 })
  assert.equal(area.usedFeed, false)
})

test("manual entries win over feed values on the leadership lines", () => {
  const feeds = { academyVleApprentices: 6, trainingLearners: 0 }
  const academy = trainingWeeksRollup({
    sites: ACADEMY.map((s) => ({ ...s, manualEntered: true, manualConfirmed: true })),
    feeds,
  })
  assert.equal(academy.usedFeed, false)
  assert.equal(academy.note, "")
  assert.deepEqual(academy.parts, [{ bucket: "training", expected: 1, entered: 1 }])

  const allManual = areaInputsRollup({
    pairs: PAIRS_NONE.map((p) => ({ ...p, entered: p.bucket === "training" })),
    feeds,
  })
  assert.equal(allManual.usedFeed, false)
  assert.equal(allManual.note, "")
  assert.deepEqual(allManual.parts.find((p) => p.bucket === "training"), { bucket: "training", expected: 3, entered: 3 })
})

test("an entered-but-unconfirmed Academy week is completed by the feed; without a feed it stays open", () => {
  const sites = ACADEMY.map((s) => ({ ...s, manualEntered: true, manualConfirmed: false }))
  assert.equal(trainingWeeksRollup({ sites, feeds: { academyVleApprentices: 6, trainingLearners: null } }).parts[0].entered, 1)
  assert.equal(trainingWeeksRollup({ sites, feeds: { academyVleApprentices: null, trainingLearners: null } }).parts[0].entered, 0)
})
