import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import {
  BACKDATING_GUARDS,
  DEFAULT_POLICY,
  decideBackdating,
  policyValid,
} from "../lib/data-integrity/backdating-shared"
import {
  RETENTION_POLICIES,
  buildRetentionReport,
  nmwGuardViolations,
  purgeAllowed,
  purgeTargets,
} from "../lib/retention-shared"
import { findCronEntry } from "../lib/cron-register-shared"
import { checkApprovalArgs, mergedCheck } from "../scripts/lib/script-gate.mjs"

const sql = readFileSync("scripts/stage-3-data-integrity.sql", "utf8")
const now = new Date("2026-12-23T12:00:00Z")
const ago = (s: number) => new Date(now.getTime() - s * 1000)

// ---- 1. no-backdating ----------------------------------------------------------

test("every guarded column in code has a trigger row in the migration, and vice versa", () => {
  const block = sql.slice(sql.indexOf("for g in select * from (values"), sql.indexOf(") as t(tbl, col, kind)"))
  const rows = [...block.matchAll(/\('([a-z_]+)',\s*'([a-z_]+)',\s*'(tz|naive)'\)/g)].map((m) => `${m[1]}.${m[2]}.${m[3]}`)
  assert.deepEqual(rows.sort(), BACKDATING_GUARDS.map((g) => `${g.table}.${g.column}.${g.kind}`).sort())
})

test("brief's confirmation tables are all guarded (pay, Cavendish, CPD)", () => {
  const t = new Set(BACKDATING_GUARDS.map((g) => g.table))
  for (const x of ["pay_week_confirmations", "payslip_confirmations", "site_confirmations", "subletting_takings", "learning_plans", "hr_audit_log"]) {
    assert.ok(t.has(x), x)
  }
})

test("default policy is no-backdating and refuses past values", () => {
  assert.equal(DEFAULT_POLICY.mode, "no-backdating")
  assert.deepEqual(decideBackdating(ago(3600), now, null), { ok: false, reason: "backdated" })
  assert.deepEqual(decideBackdating(ago(86400 * 30), now, DEFAULT_POLICY), { ok: false, reason: "backdated" })
})

test("within tolerance the database clock is stored, not the caller's", () => {
  assert.deepEqual(decideBackdating(ago(5), now, null), { ok: true, stored: "server-now", logged: false })
})

test("future-dated values are refused in every mode", () => {
  const future = new Date(now.getTime() + 3600_000)
  assert.equal(decideBackdating(future, now, null).ok, false)
  assert.equal(decideBackdating(future, now, { mode: "allow-historical", toleranceSeconds: 600, decisionRef: "#193" }).ok, false)
})

test("allow-historical (decision #193) accepts and logs past values; needs a decision reference", () => {
  const p = { mode: "allow-historical" as const, toleranceSeconds: 600, decisionRef: "action #193" }
  assert.deepEqual(decideBackdating(ago(86400), now, p), { ok: true, stored: "as-supplied", logged: true })
  assert.equal(policyValid(p), true)
  assert.equal(policyValid({ ...p, decisionRef: null }), false)
  assert.equal(decideBackdating(ago(86400), now, { ...p, decisionRef: null }).ok, false)
})

test("migration: policy is data (no rebuild), audited, fail-closed, logs accepted history", () => {
  assert.match(sql, /create table if not exists confirmation_backdating_policy \(/)
  assert.match(sql, /check \(mode = 'no-backdating' or \(decision_ref is not null/)
  assert.match(sql, /if not found then\s+p_mode := 'no-backdating'/)
  assert.match(sql, /insert into confirmation_backdating_log/)
  assert.match(sql, /confirmation_backdating_policy_history_append_only/)
  assert.match(sql, /confirmation_backdating_log_append_only/)
  assert.ok(!/\bdrop table\b|\bdelete from\b|\btruncate\b/i.test(sql), "migration must be additive")
})

// ---- 2. retention --------------------------------------------------------------

test("NMW guard: no NMW evidence purgeable or kept under 6 years", () => {
  assert.deepEqual(nmwGuardViolations(RETENTION_POLICIES), [])
  for (const p of purgeTargets(RETENTION_POLICIES)) assert.equal(p.nmw ?? false, false, p.key)
  assert.equal(nmwGuardViolations([{ ...RETENTION_POLICIES.find((p) => p.key === "payslips")!, keep: { years: 5 } }]).length, 1)
  assert.equal(nmwGuardViolations([{ ...RETENTION_POLICIES.find((p) => p.key === "payslips")!, purgeable: true }]).length, 1)
})

test("live purge needs live=1 AND production AND Martin's recorded approval", () => {
  assert.equal(purgeAllowed({ requestedLive: false, approval: "Martin 1 Jan", vercelEnv: "production" }).live, false)
  assert.equal(purgeAllowed({ requestedLive: true, approval: "Martin 1 Jan", vercelEnv: "preview" }).live, false)
  assert.equal(purgeAllowed({ requestedLive: true, approval: undefined, vercelEnv: "production" }).live, false)
  assert.equal(purgeAllowed({ requestedLive: true, approval: "Martin 1 Jan", vercelEnv: "production" }).live, true)
})

test("dry-run report: would-purge only for non-NMW purgeable; NMW always report-only", () => {
  const counts = RETENTION_POLICIES.map((p) => ({ key: p.key, total: 10, wouldPurge: 4, oldest: null }))
  const r = buildRetentionReport(counts, now)
  assert.equal(r.mode, "dry-run")
  assert.equal(r.purgeEnabled, false)
  for (const i of r.items) {
    if (i.nmw) assert.equal(i.action, "report-only", i.key)
    else if (i.purgeable) assert.equal(i.action, "would-purge", i.key)
  }
  assert.ok(r.items.every((i) => i.action !== "purge"))
})

test("retention job is in the cron register at UK 03:30 and in vercel.json", () => {
  const e = findCronEntry("/api/cron/team", "retention")
  assert.ok(e)
  assert.equal(e!.ukTime, "Daily 03:30")
  const vj = JSON.parse(readFileSync("vercel.json", "utf8"))
  assert.ok(vj.crons.some((c: { path: string }) => c.path === "/api/cron/team?step=retention"))
  const route = readFileSync("app/api/cron/team/route.ts", "utf8")
  assert.match(route, /step === "retention"/)
})

test("retention runner deletes only purge targets and never sends email", () => {
  const src = readFileSync("lib/retention.ts", "utf8")
  assert.ok(!/sendEmail|resend/i.test(src))
  assert.match(src, /purgeTargets\(/)
  assert.match(src, /retention_runs/)
})

// ---- 3. script gates -----------------------------------------------------------

test("HR approval: --apply requires --hr-approval and --approved-by", () => {
  assert.equal(checkApprovalArgs([]).ok, true)
  assert.equal(checkApprovalArgs([]).apply, false)
  assert.equal(checkApprovalArgs(["--apply"]).ok, false)
  assert.equal(checkApprovalArgs(["--apply", "--hr-approval=#193"]).ok, false)
  assert.equal(checkApprovalArgs(["--apply", "--hr-approval=#193", "--approved-by=luke@x.com"]).ok, true)
})

test("spent history-import scripts are retired; any remaining HR writer uses the gate", () => {
  const files = readdirSync("scripts")
  for (const gone of ["populate-martin-23dec-history.mjs", "create-historical-people-23dec.mjs", "stage-10-backfill.ts", "reset-never-logged-in.ts"]) {
    assert.ok(!files.includes(gone), gone)
  }
  for (const f of files.filter((f) => /^(populate|import|backfill)/.test(f))) {
    const src = readFileSync(`scripts/${f}`, "utf8")
    assert.match(src, /requireHrApproval/, f)
    assert.match(src, /auditRecord/, f)
  }
})

test("migration gate: only the exact merged bytes may be applied", () => {
  assert.equal(mergedCheck("select 1;", null).ok, false)
  assert.equal(mergedCheck("select 1;", "select 2;").ok, false)
  assert.equal(mergedCheck("select 1;", "select 1;").ok, true)
  const applier = readFileSync("scripts/apply-migration.mjs", "utf8")
  assert.match(applier, /requireMergedOnMain\(file\)/)
  assert.ok(applier.indexOf("requireMergedOnMain(file)") < applier.indexOf("client.connect()"))
})

test("no committed migration applier bypasses the merged-on-main gate", () => {
  for (const f of readdirSync("scripts").filter((f) => /^apply-/.test(f))) {
    assert.match(readFileSync(`scripts/${f}`, "utf8"), /requireMergedOnMain/, f)
  }
  assert.match(readFileSync("docs/data-integrity.md", "utf8"), /apply-migration\.mjs/)
})
