/**
 * No-backdating on confirmation tables (Stage 3). The database enforces this in
 * scripts/stage-3-data-integrity.sql; this module mirrors the rule so it is
 * testable, and lists the guarded columns (a test checks the SQL matches).
 *
 * The rule is data: confirmation_backdating_policy holds one row per column.
 * Decision action #193 (Cosmin + Luke) can switch a column to
 * 'allow-historical' with a decision reference — no code change or rebuild.
 */

export type BackdatingGuard = { table: string; column: string; kind: "tz" | "naive"; covers: string }

export const BACKDATING_GUARDS: BackdatingGuard[] = [
  { table: "pay_week_confirmations", column: "confirmed_at", kind: "tz", covers: "Weekly pay confirmations (individual + manager)" },
  { table: "payslip_confirmations", column: "confirmed_at", kind: "naive", covers: "Payslip confirmations" },
  { table: "site_confirmations", column: "confirmed_at", kind: "naive", covers: "Site weekly confirmations (incl. Cavendish)" },
  { table: "subletting_takings", column: "confirmed_at", kind: "tz", covers: "Cavendish subletting confirmations" },
  { table: "marketing_confirmations", column: "confirmed_at", kind: "naive", covers: "Marketing weekly sign-off" },
  { table: "training_weeks", column: "confirmed_at", kind: "naive", covers: "Training weekly confirmations" },
  { table: "role_confirmations", column: "confirmed_at", kind: "tz", covers: "Dual-role confirmations" },
  { table: "confirmation_attestations", column: "attested_at", kind: "tz", covers: "Attestations (site, takings, holiday, payslip)" },
  { table: "cadence_attestations", column: "attested_at", kind: "naive", covers: "Cadence attestations" },
  { table: "learning_plans", column: "last_reviewed_at", kind: "naive", covers: "CPD plan reviews" },
  { table: "hr_audit_log", column: "created_at", kind: "naive", covers: "Audit-log confirmations (CPD summaries, external requests)" },
]

/** Already protected by their own fixed NMW guard (scripts/hmrc-nmw-compliance.sql). */
export const NMW_FIXED_GUARDS = ["standing_confirmations.confirmed_at"]

export type BackdatingMode = "no-backdating" | "allow-historical"
export type BackdatingPolicy = { mode: BackdatingMode; toleranceSeconds: number; decisionRef: string | null }

export const DEFAULT_POLICY: BackdatingPolicy = { mode: "no-backdating", toleranceSeconds: 600, decisionRef: null }

export type BackdatingDecision =
  | { ok: true; stored: "server-now" | "as-supplied"; logged: boolean }
  | { ok: false; reason: "future-dated" | "backdated" }

/** Mirror of enforce_no_backdating(). A missing policy behaves as DEFAULT_POLICY. */
export function decideBackdating(supplied: Date, serverNow: Date, policy: BackdatingPolicy | null): BackdatingDecision {
  const p = policy ?? DEFAULT_POLICY
  const tol = p.toleranceSeconds * 1000
  const diff = supplied.getTime() - serverNow.getTime()
  if (diff > tol) return { ok: false, reason: "future-dated" }
  if (diff < -tol) {
    if (p.mode === "allow-historical" && p.decisionRef) return { ok: true, stored: "as-supplied", logged: true }
    return { ok: false, reason: "backdated" }
  }
  return { ok: true, stored: "server-now", logged: false }
}

/** A policy row is valid only if allow-historical carries a decision reference. */
export function policyValid(p: BackdatingPolicy): boolean {
  if (p.toleranceSeconds < 0 || p.toleranceSeconds > 3600) return false
  return p.mode === "no-backdating" || !!p.decisionRef?.trim()
}
