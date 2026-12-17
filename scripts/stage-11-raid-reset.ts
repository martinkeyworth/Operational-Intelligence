/**
 * Stage 11: permanently delete the legacy RAID (the `actions` table). NOT RUN.
 *
 * Run ONLY after Martin approves the preview, PR #25 is merged, and
 * scripts/stage-11-raid.sql is applied (the audit entry goes in raid_events).
 *
 *   Dry run (default, read-only transaction, deletes nothing):
 *     pnpm exec tsx scripts/stage-11-raid-reset.ts
 *
 *   Apply (one transaction; table locked; rolls back on any mismatch):
 *     RAID_RESET_CONFIRM=DELETE-87-LEGACY-RAID \
 *       pnpm exec tsx scripts/stage-11-raid-reset.ts --apply --expect-checksum <checksum from dry run>
 *
 *   If the live count is no longer 87, add --explain "<why>" (recorded in the audit entry).
 *
 * Old RAID content is NOT migrated into the new RAID. Re-running after success is a no-op.
 */
import pg from "pg"
import { buildManifest, CONFIRM_PHRASE, EXPECTED_LEGACY_COUNT, planReset, verifyReset, type LegacyRow } from "../lib/raid/reset-shared"

const args = process.argv.slice(2)
const flag = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? (args[i + 1] ?? null) : null
}
const mode = args.includes("--apply") ? "apply" : "dry-run"

async function main() {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
  await client.connect()
  try {
    await client.query(mode === "apply" ? "begin" : "begin read only")
    if (mode === "apply") await client.query("lock table actions in exclusive mode")
    const { rows } = await client.query<LegacyRow>(
      "select id, entry_type, status, title, to_char(updated_at, 'YYYY-MM-DD\"T\"HH24:MI:SS.US') as updated_at from actions order by id",
    )
    const manifest = buildManifest(rows)
    const dep = await client.query<{ n: number }>("select count(*)::int as n from decisions where source_action_id is not null")
    const auditReady = (await client.query<{ ok: boolean }>("select to_regclass('public.raid_events') is not null as ok")).rows[0].ok
    const already = auditReady
      ? (await client.query<{ n: number }>("select count(*)::int as n from raid_events where kind = 'legacy-reset'")).rows[0].n > 0
      : false

    console.log(JSON.stringify({ mode, manifest }, null, 2))

    if (mode === "apply" && !auditReady) {
      await client.query("rollback")
      console.error("ABORT: scripts/stage-11-raid.sql isn't applied yet (raid_events missing).")
      process.exitCode = 1
      return
    }

    const plan = planReset({
      mode,
      manifest,
      expected: EXPECTED_LEGACY_COUNT,
      explanation: flag("--explain"),
      confirm: process.env.RAID_RESET_CONFIRM ?? null,
      expectChecksum: flag("--expect-checksum"),
      alreadyReset: already,
      vercelEnv: process.env.VERCEL_ENV ?? null,
      dependents: dep.rows[0].n,
    })
    console.log(`${plan.action.toUpperCase()}: ${plan.reason}`)

    if (plan.action !== "delete") {
      await client.query("rollback")
      if (plan.action === "abort") process.exitCode = 1
      return
    }

    const del = await client.query("delete from actions")
    const remaining = (await client.query<{ n: number }>("select count(*)::int as n from actions")).rows[0].n
    const check = verifyReset(plan.willDelete, del.rowCount ?? 0, remaining)
    if (!check.ok) {
      await client.query("rollback")
      console.error(`ABORT: ${check.reason}`)
      process.exitCode = 1
      return
    }
    await client.query(
      "insert into raid_events (item_id, actor, kind, reason, detail) values (null, $1, 'legacy-reset', $2, $3::jsonb)",
      ["script:stage-11-raid-reset", `Legacy RAID deleted (${check.reason})${flag("--explain") ? ` Explanation: ${flag("--explain")}` : ""}`, JSON.stringify(manifest)],
    )
    await client.query("commit")
    console.log(`DONE: ${check.reason} Manifest checksum ${manifest.checksum}.`)
  } catch (e) {
    await client.query("rollback").catch(() => {})
    console.error("ABORT (rolled back):", e)
    process.exitCode = 1
  } finally {
    await client.end()
  }
}

if (mode === "apply" && process.env.RAID_RESET_CONFIRM !== CONFIRM_PHRASE) {
  console.error(`Refusing --apply without RAID_RESET_CONFIRM=${CONFIRM_PHRASE}.`)
  process.exit(1)
}
main()
