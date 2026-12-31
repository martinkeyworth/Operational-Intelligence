/**
 * Retention policies and the pure planning logic for the retention job.
 *
 * Default is DRY RUN: the job reports what WOULD be purged and deletes nothing.
 * Live purging needs Martin's separate approval, recorded as the
 * RETENTION_PURGE_APPROVAL environment value on production (see purgeAllowed).
 *
 * NMW guard: payslips, NMW statements and pay confirmations are HMRC evidence.
 * They are never purgeable by this job, and no policy may keep them for less
 * than 6 years (nmwGuardViolations, enforced by tests and at run time).
 */

export const RETENTION_MODE = "dry-run" as const
export const NMW_MIN_YEARS = 6

export type RetentionPolicy = {
  key: string
  label: string
  table: string
  column: string
  keep: { months?: number; years?: number } | "until-expired"
  /** Only purgeable policies can ever have rows deleted (and only in live mode). */
  purgeable: boolean
  /** NMW evidence: never purged, minimum 6 years. */
  nmw?: boolean
  note: string
}

export const RETENTION_POLICIES: RetentionPolicy[] = [
  {
    key: "email-log",
    label: "Email log",
    table: "email_log",
    column: "created_at",
    keep: { months: 13 },
    purgeable: true,
    note: "Delivery evidence older than 13 months.",
  },
  {
    key: "expired-sessions",
    label: "Expired sign-in sessions",
    table: "session",
    column: "expiresAt",
    keep: "until-expired",
    purgeable: true,
    note: "Sessions past their expiry can no longer sign anyone in. Better Auth does not delete them.",
  },
  {
    key: "expired-verifications",
    label: "Expired verification tokens",
    table: "verification",
    column: "expiresAt",
    keep: "until-expired",
    purgeable: true,
    note: "One-time sign-in/verification tokens past expiry.",
  },
  {
    key: "cron-runs",
    label: "Scheduled job runs",
    table: "cron_runs",
    column: "started_at",
    keep: { months: 13 },
    purgeable: true,
    note: "Job run ledger older than 13 months.",
  },
  {
    key: "muse-intake-tokens",
    label: "Muse intake tokens",
    table: "muse_intake_tokens",
    column: "expires_at",
    keep: "until-expired",
    purgeable: false,
    note: "Report only: referenced by muse_intake_idempotency, so rows cannot be deleted on their own.",
  },
  {
    key: "hr-audit",
    label: "HR audit log",
    table: "hr_audit_log",
    column: "created_at",
    keep: { years: 6 },
    purgeable: false,
    note: "Report only: HR records kept 6 years and the log is append-only.",
  },
  {
    key: "nmw-statements",
    label: "NMW weekly statements",
    table: "nmw_weekly_statements",
    column: "generated_at",
    keep: { years: NMW_MIN_YEARS },
    purgeable: false,
    nmw: true,
    note: "HMRC evidence. Never purged by this job.",
  },
  {
    key: "nmw-standing-confirmations",
    label: "NMW standing confirmations",
    table: "standing_confirmations",
    column: "confirmed_at",
    keep: { years: NMW_MIN_YEARS },
    purgeable: false,
    nmw: true,
    note: "HMRC evidence. Never purged by this job.",
  },
  {
    key: "payslips",
    label: "Payslips",
    table: "apprentice_payslips",
    column: "created_at",
    keep: { years: NMW_MIN_YEARS },
    purgeable: false,
    nmw: true,
    note: "HMRC evidence. Never purged by this job.",
  },
  {
    key: "payroll-summary-periods",
    label: "Payroll summary periods (accountant)",
    table: "payroll_summary_periods",
    column: "created_at",
    keep: { years: NMW_MIN_YEARS },
    purgeable: false,
    note: "Payroll-summary-derived historical pay records. Never purged by this job.",
  },
  {
    key: "payroll-summary-batches",
    label: "Payroll summary import batches",
    table: "payroll_summary_batches",
    column: "imported_at",
    keep: { years: NMW_MIN_YEARS },
    purgeable: false,
    note: "Import audit trail for payroll-summary periods. Never purged by this job.",
  },
  {
    key: "payslip-confirmations",
    label: "Payslip confirmations",
    table: "payslip_confirmations",
    column: "confirmed_at",
    keep: { years: NMW_MIN_YEARS },
    purgeable: false,
    nmw: true,
    note: "HMRC evidence. Never purged by this job.",
  },
  {
    key: "pay-week-confirmations",
    label: "Weekly pay confirmations",
    table: "pay_week_confirmations",
    column: "confirmed_at",
    keep: { years: NMW_MIN_YEARS },
    purgeable: false,
    nmw: true,
    note: "HMRC evidence. Never purged by this job.",
  },
  {
    key: "wage-records",
    label: "Apprentice wage records",
    table: "apprentice_wage_records",
    column: "created_at",
    keep: { years: NMW_MIN_YEARS },
    purgeable: false,
    nmw: true,
    note: "HMRC evidence. Never purged by this job.",
  },
  {
    key: "wage-payments",
    label: "Apprentice wage payments",
    table: "apprentice_wage_payments",
    column: "created_at",
    keep: { years: NMW_MIN_YEARS },
    purgeable: false,
    nmw: true,
    note: "HMRC evidence. Never purged by this job.",
  },
]

/** Calendar subtraction in UTC; clamps to month end (e.g. 31 Mar - 1 month = 28/29 Feb). */
export function subtractCalendar(now: Date, months: number): Date {
  const y = now.getUTCFullYear()
  const m = now.getUTCMonth() - months
  const target = new Date(Date.UTC(y, m, 1, now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds(), now.getUTCMilliseconds()))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(now.getUTCDate(), lastDay))
  return target
}

export function retentionCutoff(policy: RetentionPolicy, now: Date): Date {
  if (policy.keep === "until-expired") return now
  const months = (policy.keep.months ?? 0) + (policy.keep.years ?? 0) * 12
  return subtractCalendar(now, months)
}

function keepMonths(p: RetentionPolicy): number {
  if (p.keep === "until-expired") return 0
  return (p.keep.months ?? 0) + (p.keep.years ?? 0) * 12
}

/** Every way a policy list could breach the 6-year NMW guard. Empty = safe. */
export function nmwGuardViolations(policies: RetentionPolicy[]): string[] {
  const out: string[] = []
  for (const p of policies) {
    if (!p.nmw) continue
    if (p.purgeable) out.push(`${p.key}: NMW evidence must not be purgeable`)
    if (keepMonths(p) < NMW_MIN_YEARS * 12) out.push(`${p.key}: NMW evidence kept less than ${NMW_MIN_YEARS} years`)
  }
  return out
}

/** Live purging only on production, only with Martin's recorded approval. */
export function purgeAllowed(input: { requestedLive: boolean; approval: string | undefined; vercelEnv: string | undefined }):
  { live: boolean; reason: string } {
  if (!input.requestedLive) return { live: false, reason: "Dry run (default)" }
  if (input.vercelEnv !== "production") return { live: false, reason: "Live purge only runs on production" }
  if (!input.approval || input.approval.trim().length < 3) {
    return { live: false, reason: "Live purge not approved (RETENTION_PURGE_APPROVAL not set)" }
  }
  return { live: true, reason: `Approved: ${input.approval.trim()}` }
}

export type RetentionCount = { key: string; total: number; wouldPurge: number; oldest: string | null }

export type RetentionReportItem = {
  key: string
  label: string
  table: string
  rule: string
  cutoff: string
  total: number
  wouldPurge: number
  wouldKeep: number
  oldest: string | null
  purgeable: boolean
  nmw: boolean
  /** What the job does with this policy in the current mode. */
  action: "would-purge" | "purge" | "nothing-due" | "report-only"
  note: string
}

export function describeKeep(p: RetentionPolicy): string {
  if (p.keep === "until-expired") return "Until expiry"
  if (p.keep.years) return `${p.keep.years} years`
  return `${p.keep.months} months`
}

/** The policies whose rows the job may delete in live mode. Never NMW. */
export function purgeTargets(policies: RetentionPolicy[]): RetentionPolicy[] {
  return policies.filter((p) => p.purgeable && !p.nmw)
}

export function buildRetentionReport(counts: RetentionCount[], now: Date, live = false) {
  const violations = nmwGuardViolations(RETENTION_POLICIES)
  const byKey = new Map(counts.map((c) => [c.key, c]))
  const items: RetentionReportItem[] = RETENTION_POLICIES.map((p) => {
    const c = byKey.get(p.key) ?? { key: p.key, total: 0, wouldPurge: 0, oldest: null }
    const canPurge = p.purgeable && !p.nmw && violations.length === 0
    const action: RetentionReportItem["action"] = !canPurge
      ? "report-only"
      : c.wouldPurge === 0
        ? "nothing-due"
        : live
          ? "purge"
          : "would-purge"
    return {
      key: p.key,
      label: p.label,
      table: p.table,
      rule: describeKeep(p),
      cutoff: retentionCutoff(p, now).toISOString(),
      total: c.total,
      wouldPurge: c.wouldPurge,
      wouldKeep: Math.max(0, c.total - c.wouldPurge),
      oldest: c.oldest,
      purgeable: p.purgeable,
      nmw: !!p.nmw,
      action,
      note: p.note,
    }
  })
  return {
    mode: live ? ("live" as const) : RETENTION_MODE,
    purgeEnabled: live,
    nmwGuard: violations.length === 0 ? "ok" : violations,
    generatedAt: now.toISOString(),
    items,
  }
}
