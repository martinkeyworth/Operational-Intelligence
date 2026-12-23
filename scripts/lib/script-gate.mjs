// Gates for scripts that write to the production database.
//
// 1) requireHrApproval — any script that creates or changes HR/people/pay
//    history must be given --hr-approval=<reference> and --approved-by=<email>,
//    the approver must be an HR user (owner or is_hr_lead) in the database, and
//    auditRecord() must be called for every record created or changed.
// 2) requireMergedOnMain — a migration file may only be applied when the exact
//    same bytes are on origin/main (i.e. its PR is merged). See docs/data-integrity.md.

import crypto from "node:crypto"
import fs from "node:fs"
import { execFileSync } from "node:child_process"

export const HR_OWNER_EMAILS = ["martin@lessthanzerobarbers.com", "cosmin@lessthanzerobarbers.com"]

export function parseFlag(argv, name) {
  const pre = `--${name}=`
  const hit = argv.find((a) => a.startsWith(pre))
  return hit ? hit.slice(pre.length).trim() : null
}

/** Pure validation of the approval arguments. */
export function checkApprovalArgs(argv) {
  const apply = argv.includes("--apply")
  const ref = parseFlag(argv, "hr-approval")
  const approvedBy = parseFlag(argv, "approved-by")?.toLowerCase() ?? null
  if (!apply) return { ok: true, apply: false, ref, approvedBy }
  if (!ref || ref.length < 3) return { ok: false, error: "--apply needs --hr-approval=<reference> (e.g. action #191 or a dated HR instruction)" }
  if (!approvedBy || !approvedBy.includes("@")) return { ok: false, error: "--apply needs --approved-by=<HR approver email>" }
  return { ok: true, apply: true, ref, approvedBy }
}

/** Exits the process unless an HR approver is named and verified (for --apply). */
export async function requireHrApproval(client, argv, scriptName) {
  const r = checkApprovalArgs(argv)
  if (!r.ok) {
    console.error(`[${scriptName}] REFUSED: ${r.error}`)
    process.exit(2)
  }
  if (!r.apply) return { apply: false, ref: null, approvedBy: null, scriptName }
  const { rows } = await client.query(`select email, coalesce(is_hr_lead, false) as hr from "user" where lower(email) = $1`, [r.approvedBy])
  const isHr = rows.length > 0 && (rows[0].hr || HR_OWNER_EMAILS.includes(r.approvedBy))
  if (!isHr) {
    console.error(`[${scriptName}] REFUSED: ${r.approvedBy} is not an HR user`)
    process.exit(2)
  }
  return { apply: true, ref: r.ref, approvedBy: r.approvedBy, scriptName }
}

/** One hr_audit_log row per record created or changed. Call inside the write transaction. */
export async function auditRecord(client, approval, { barberId = null, entity, entityId, action, summary, detail = {} }) {
  if (!approval?.apply) throw new Error("auditRecord called without an applied HR approval")
  await client.query(
    `insert into hr_audit_log (barber_id, entity, entity_id, action, actor_user_id, actor_name, summary, detail)
     values ($1, $2, $3, $4, null, $5, $6, $7::jsonb)`,
    [
      barberId,
      entity,
      String(entityId),
      action,
      `script:${approval.scriptName}`,
      summary,
      JSON.stringify({ ...detail, hrApproval: approval.ref, approvedBy: approval.approvedBy, script: approval.scriptName }),
    ],
  )
}

export function sha256(text) {
  return crypto.createHash("sha256").update(text).digest("hex")
}

/** Pure comparison used by requireMergedOnMain (exported for tests). */
export function mergedCheck(localText, mainText) {
  if (mainText == null) return { ok: false, error: "file is not on origin/main — merge its PR first" }
  if (sha256(localText) !== sha256(mainText)) return { ok: false, error: "local file differs from origin/main — apply the merged version only" }
  return { ok: true, checksum: sha256(localText) }
}

export function requireMergedOnMain(relPath) {
  execFileSync("git", ["fetch", "--quiet", "origin", "main"], { stdio: "inherit" })
  let mainText = null
  try {
    mainText = execFileSync("git", ["show", `origin/main:${relPath}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
  } catch {
    mainText = null
  }
  const r = mergedCheck(fs.readFileSync(relPath, "utf8"), mainText)
  if (!r.ok) {
    console.error(`[migration-gate] REFUSED ${relPath}: ${r.error}`)
    process.exit(2)
  }
  return r.checksum
}
