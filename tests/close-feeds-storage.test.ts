import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { sql } from "drizzle-orm"
import { PgDialect } from "drizzle-orm/pg-core"
import { signBody } from "../lib/feeds/intake-shared"
import { handleCloseFeedIntake, type CloseFeedStore } from "../lib/close-feeds-shared"
import { closeFeedRecordQuery, textArrayParam } from "../lib/close-feeds-sql"

const SECRET = "test-secret"
const NOW = Date.parse("2027-01-02T10:00:00Z")
const TS = String(Math.floor(NOW / 1000))
const dialect = new PgDialect()

async function freshDb() {
  const pg = new PGlite()
  await pg.exec(readFileSync("scripts/close-feed-intake.sql", "utf8"))
  return pg
}

function pgStore(pg: PGlite, manual = { academyVleApprentices: false, trainingLearners: false }): CloseFeedStore {
  return {
    writeBlock: async () => null,
    manualPresent: async () => manual,
    async record(args) {
      const q = dialect.sqlToQuery(closeFeedRecordQuery(args))
      await pg.query(q.sql, q.params)
    },
  }
}

function signed(body: unknown, store: CloseFeedStore) {
  const rawBody = JSON.stringify(body)
  return handleCloseFeedIntake({
    rawBody,
    timestamp: TS,
    signature: signBody(SECRET, TS, rawBody),
    contentType: "application/json",
    secret: SECRET,
    nowMs: NOW,
    store,
  })
}

test("array params render as one jsonb parameter, never an expanded list", () => {
  for (const values of [[], ["a"], ["a", "b"]]) {
    const q = dialect.sqlToQuery(sql`select ${textArrayParam(values)} as x`)
    assert.equal(q.params.length, 1)
    assert.equal(q.params[0], JSON.stringify(values))
    assert.doesNotMatch(q.sql, /\(\s*\)::text\[\]|\$\d+,\s*\$\d+/)
  }
})

test("signed Saturday delivery is stored end to end (values + delivery row)", async () => {
  const pg = await freshDb()
  const body = { weekEnding: "2026-12-26", academyVleApprentices: 6, trainingLearners: 0 }
  const res = await signed(body, pgStore(pg))
  assert.equal(res.status, 200)

  const v = await pg.query<Record<string, unknown>>(
    `select week_ending::text w, academy_vle_apprentices a, training_learners t,
       academy_received_at is not null ar, training_received_at is not null tr from close_feed_values`,
  )
  assert.deepEqual(v.rows, [{ w: "2026-12-26", a: 6, t: 0, ar: true, tr: true }])

  const d = await pg.query<Record<string, unknown>>(
    `select week_ending::text w, filled, kept_manual k, raw, body_sha256 from close_feed_deliveries`,
  )
  assert.equal(d.rows.length, 1)
  assert.equal(d.rows[0].w, "2026-12-26")
  assert.deepEqual(d.rows[0].filled, ["academyVleApprentices", "trainingLearners"])
  assert.deepEqual(d.rows[0].k, [])
  assert.deepEqual(d.rows[0].raw, body)
  assert.match(String(d.rows[0].body_sha256), /^[0-9a-f]{64}$/)
  await pg.close()
})

test("manually completed line is kept: stored value untouched, kept_manual recorded", async () => {
  const pg = await freshDb()
  assert.equal((await signed({ weekEnding: "2026-12-26", academyVleApprentices: 6, trainingLearners: 0 }, pgStore(pg))).status, 200)
  const res = await signed(
    { weekEnding: "2026-12-26", academyVleApprentices: 9, trainingLearners: 4 },
    pgStore(pg, { academyVleApprentices: true, trainingLearners: false }),
  )
  assert.equal(res.status, 200)
  const v = await pg.query<Record<string, unknown>>(`select academy_vle_apprentices a, training_learners t from close_feed_values`)
  assert.deepEqual(v.rows, [{ a: 6, t: 4 }])
  const d = await pg.query<Record<string, unknown>>(`select filled, kept_manual k from close_feed_deliveries order by id`)
  assert.equal(d.rows.length, 2)
  assert.deepEqual(d.rows[1].k, ["academyVleApprentices"])
  assert.deepEqual(d.rows[1].filled, ["trainingLearners"])
  await pg.close()
})
