import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { LEVELS, LEVEL_LABEL, LEVEL_OPTION_LABEL, CADENCE_DAYS } from "../lib/raid/raid-shared"

const ROOT = path.join(__dirname, "..")
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8")
const RAG_WORDING = /\b(rag|critical|amber)\b/i

function filesUnder(dir: string): string[] {
  const abs = path.join(ROOT, dir)
  if (!fs.existsSync(abs)) return []
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name)
    if (e.isDirectory()) return filesUnder(rel)
    return /\.(ts|tsx)$/.test(e.name) ? [rel] : []
  })
}

test("RAID levels top out at high: no 'critical' value or label", () => {
  assert.deepEqual(LEVELS, ["low", "medium", "high"])
  for (const label of [...Object.values(LEVEL_LABEL), ...Object.values(LEVEL_OPTION_LABEL)]) assert.doesNotMatch(label, RAG_WORDING)
  assert.deepEqual(Object.keys(CADENCE_DAYS).sort(), ["high", "low", "medium"])
})

test("no RAID code path can write or show severity 'critical'", () => {
  const files = [
    ...filesUnder("lib/raid"),
    ...filesUnder("app/raid"),
    ...filesUnder("components/raid"),
    "lib/routing/ageing-shared.ts",
    "lib/routing/ageing-store.ts",
    "lib/muse/inputs.ts",
  ]
  const hits = files.filter((f) => /["'`]critical["'`]/.test(read(f)))
  assert.deepEqual(hits, [])
})

test("migration changes only the 16 items, writes audit rows and forbids 'critical' afterwards", () => {
  const sql = read("scripts/raid-severity-high.sql")
  assert.match(sql, /id IN \(4,5,6,7,8,9,10,11,12,13,14,15,16,17,23,24\)/)
  assert.match(sql, /INSERT INTO raid_events/)
  assert.match(sql, /INSERT INTO hr_audit_log/)
  for (const col of ["severity", "impact", "likelihood"]) {
    assert.match(sql, new RegExp(`raid_items_${col}_check CHECK \\(${col} IN \\('low', 'medium', 'high'\\)\\)`))
  }
})

const DB = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL

test("stored RAID data has no 'critical' severity and no RAG wording", { skip: DB ? false : "no database URL in env" }, async () => {
  const { default: pg } = await import("pg")
  const c = new pg.Client({ connectionString: DB })
  await c.connect()
  try {
    await c.query("begin read only")
    const levels = await c.query(
      "select id from raid_items where 'critical' in (severity, impact, coalesce(likelihood, '')) order by id",
    )
    assert.deepEqual(levels.rows, [], "RAID items still stored as 'critical'")
    const items = await c.query(
      `select id from raid_items where concat_ws(' ', title, description, next_action, source::text, links::text,
         decision_need::text, closure::text) ~* '\\m(rag|critical|amber)\\M'`,
    )
    assert.deepEqual(items.rows, [], "RAG wording in stored RAID items")
    const events = await c.query(
      `select id from raid_events where coalesce(detail->>'migration', '') <> 'raid-severity-high'
         and concat_ws(' ', reason, detail::text, from_state, to_state) ~* '\\m(rag|critical|amber)\\M'`,
    )
    assert.deepEqual(events.rows, [], "RAG wording in stored RAID history")
  } finally {
    await c.query("rollback").catch(() => {})
    await c.end()
  }
})
