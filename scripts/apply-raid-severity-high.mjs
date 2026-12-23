// Applies scripts/raid-severity-high.sql. Dry run (rolled back) by default; pass --apply to commit.
// Refuses unless the stored 'critical' rows are exactly the expected 16 ids (or none, on a re-run).
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import pg from "pg"

const APPLY = process.argv.includes("--apply")
const EXPECTED_IDS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 23, 24]
const file = "scripts/raid-severity-high.sql"
const raw = fs.readFileSync(path.join(process.cwd(), file), "utf8")
const checksum = crypto.createHash("sha256").update(raw).digest("hex")
const body = raw.replace(/^\s*BEGIN;\s*$/m, "").replace(/^\s*COMMIT;\s*$/m, "")

const c = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED })
await c.connect()

const FINGERPRINT = `select
  (select count(*) from raid_items) raid_items,
  (select count(*) from raid_items where severity = 'critical') raid_critical,
  (select count(*) from raid_items where severity = 'high') raid_high,
  (select count(*) from raid_events) raid_events,
  (select count(*) from email_log) email_log,
  (select max(id) from hr_audit_log) audit_max,
  (select count(*) from schema_migrations) ledger`
const fingerprint = async () => (await c.query(FINGERPRINT)).rows[0]

try {
  const before = await fingerprint()
  console.log("before", before)
  const ids = (await c.query("select id from raid_items where severity = 'critical' order by id")).rows.map((r) => r.id)
  if (ids.length && JSON.stringify(ids) !== JSON.stringify(EXPECTED_IDS)) {
    throw new Error(`unexpected critical rows ${JSON.stringify(ids)}; expected ${JSON.stringify(EXPECTED_IDS)} or none`)
  }

  await c.query("begin")
  await c.query(body)
  await c.query(
    `insert into schema_migrations (id, file, checksum, description, applied_by, notes, before_counts)
     values ('raid-severity-high', $1, $2, 'RAID severity critical -> high; CHECKs allow low/medium/high only', current_user,
             'Martin approved 23 Dec 2026; ' || $3::text || ' row(s) changed', $4::jsonb)
     on conflict (id) do nothing`,
    [file, checksum, String(ids.length), JSON.stringify(before)],
  )

  const after = await fingerprint()
  console.log("after (in transaction)", after)
  if (Number(after.raid_critical) !== 0) throw new Error("critical rows remain")
  if (after.email_log !== before.email_log) throw new Error("email_log changed")
  const audit = await c.query(
    "select count(*)::int n from raid_events where detail->>'migration' = 'raid-severity-high'",
  )
  console.log("raid_events audit rows for this migration", audit.rows[0].n)

  await c.query(APPLY ? "commit" : "rollback")
  console.log(APPLY ? "COMMITTED" : "dry run: rolled back")
  if (APPLY) await c.query("update schema_migrations set after_counts = $1::jsonb where id = 'raid-severity-high' and after_counts is null", [JSON.stringify(await fingerprint())])
  console.log("final", await fingerprint())
} catch (e) {
  await c.query("rollback").catch(() => {})
  console.error("FAILED, rolled back:", e.message)
  process.exitCode = 1
} finally {
  await c.end()
}
