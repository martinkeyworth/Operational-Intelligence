// Applies scripts/hmrc-nmw-compliance.sql. Dry run (rolled back) by default; pass --apply to commit.
// Rehearses the append-only and self-confirmation guards inside savepoints so no rows are left behind.
import fs from "node:fs"
import path from "node:path"
import pg from "pg"

const APPLY = process.argv.includes("--apply")
const sqlPath = path.join(process.cwd(), "scripts/hmrc-nmw-compliance.sql")
const body = fs
  .readFileSync(sqlPath, "utf8")
  .replace(/^\s*begin;\s*$/m, "")
  .replace(/^\s*commit;\s*$/m, "")

const c = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED })
await c.connect()

const FINGERPRINT = `select
  (select count(*) from barbers) barbers,
  (select count(*) from barbers where active) active,
  (select count(*) from apprentice_payslips) payslips,
  (select count(*) from payslip_confirmations) payslip_confs,
  (select count(*) from pay_week_confirmations) pay_week_confs,
  (select count(*) from email_log) email_log,
  (select max(id) from hr_audit_log) audit_max,
  (select count(*) from person_attribute_history) history,
  (select count(*) from schema_migrations) ledger`
const fingerprint = async () => (await c.query(FINGERPRINT)).rows[0]

async function expectRejected(label, sql, params = []) {
  await c.query("savepoint t")
  let succeeded = false
  try {
    await c.query(sql, params)
    succeeded = true
  } catch (e) {
    console.log(`  ok  ${label} rejected: ${e.message}`)
  }
  await c.query("rollback to savepoint t")
  if (succeeded) throw new Error(`guard missing: ${label} succeeded`)
}

try {
  console.log("before", await fingerprint())
  await c.query("begin")
  await c.query(body)

  const tables = (
    await c.query(
      "select table_name from information_schema.tables where table_name in ('standing_confirmations','nmw_weekly_statements') order by 1",
    )
  ).rows.map((r) => r.table_name)
  console.log("tables", tables)
  if (tables.length !== 2) throw new Error("tables missing after migration")

  const jake = (await c.query("select id, user_id from barbers where id = 17")).rows[0]
  console.log("guard rehearsal (savepoints, rolled back):")
  await expectRejected(
    "individual side confirmed by someone else",
    `insert into standing_confirmations
      (barber_id,kind,side,fingerprint,terms,statement,confirmed_by_user_id,confirmed_by_name)
      values (17,'contract','individual','x','{}','t','not-the-person','Rehearsal')`,
  )
  await expectRejected(
    "HR side confirmed by the person themselves",
    `insert into standing_confirmations
      (barber_id,kind,side,fingerprint,terms,statement,confirmed_by_user_id,confirmed_by_name)
      values (17,'contract','hr','x','{}','t',$1,'Rehearsal')`,
    [jake.user_id],
  )

  await c.query("savepoint s")
  const row = await c.query(
    `insert into nmw_weekly_statements (barber_id,period_key,source,result,statement,checksum)
     values (17,'rehearsal','wage-record','PASS','{}','rehearsal') returning id`,
  )
  await expectRejected("update of an NMW statement", "update nmw_weekly_statements set result='BELOW_NMW' where id=$1", [row.rows[0].id])
  await expectRejected("delete of an NMW statement", "delete from nmw_weekly_statements where id=$1", [row.rows[0].id])
  await c.query("rollback to savepoint s")

  const counts = (
    await c.query(
      "select (select count(*) from standing_confirmations) standing, (select count(*) from nmw_weekly_statements) statements",
    )
  ).rows[0]
  console.log("rows in new tables", counts)
  if (Number(counts.standing) !== 0 || Number(counts.statements) !== 0) throw new Error("new tables not empty")

  if (APPLY) {
    await c.query("commit")
    console.log("COMMITTED", new Date().toISOString())
  } else {
    await c.query("rollback")
    console.log("DRY RUN, rolled back")
  }
  console.log("after", await fingerprint())
  console.log(
    "ledger",
    (await c.query("select id, checksum, applied_at, applied_by from schema_migrations where id='hmrc-nmw-compliance'")).rows,
  )
} catch (e) {
  await c.query("rollback").catch(() => {})
  console.error("FAILED, rolled back:", e.message)
  process.exitCode = 1
} finally {
  await c.end()
}
