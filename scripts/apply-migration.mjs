// The only supported way to apply a SQL migration to production.
//
//   node scripts/apply-migration.mjs scripts/<file>.sql            # dry run (rolled back)
//   node scripts/apply-migration.mjs scripts/<file>.sql --apply    # commit
//
// Refuses unless the exact file bytes are on origin/main (its PR is merged).
// Run from the project root with the env loaded:
//   set -a; . ./.env.development.local; set +a
// See docs/data-integrity.md.

import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { requireMergedOnMain, sha256 } from "./lib/script-gate.mjs"

const require = createRequire(path.join(process.cwd(), "package.json"))
const pg = require("pg")

const file = process.argv[2]
const APPLY = process.argv.includes("--apply")
if (!file || !file.startsWith("scripts/") || !file.endsWith(".sql")) {
  console.error("usage: node scripts/apply-migration.mjs scripts/<file>.sql [--apply]")
  process.exit(2)
}

const checksum = requireMergedOnMain(file)
const id = path.basename(file, ".sql")
const raw = fs.readFileSync(file, "utf8")
const body = raw.replace(/^\s*begin;\s*$/im, "").replace(/^\s*commit;\s*$/im, "")

const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED })
await client.connect()
try {
  const done = await client.query("select checksum from schema_migrations where id = $1", [id])
  if (done.rowCount) {
    console.log(`${id} already in schema_migrations (checksum ${done.rows[0].checksum}); nothing to do`)
    process.exit(0)
  }
  await client.query("begin")
  await client.query(body)
  await client.query(
    `insert into schema_migrations (id, file, checksum, description, applied_by, notes)
     values ($1, $2, $3, $4, current_user, $5)
     on conflict (id) do update set checksum = excluded.checksum`,
    [id, file, sha256(raw), `Applied via apply-migration.mjs`, `origin/main sha256 ${checksum}`],
  )
  await client.query(APPLY ? "commit" : "rollback")
  console.log(APPLY ? `COMMITTED ${id} at ${new Date().toISOString()}` : `DRY RUN ${id}: executed and rolled back`)
} catch (e) {
  await client.query("rollback").catch(() => {})
  console.error(`FAILED ${id}:`, e.message)
  process.exitCode = 1
} finally {
  await client.end()
}
