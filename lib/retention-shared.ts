/**
 * Retention policies, REPORT ONLY. There is deliberately no purge function in
 * this codebase: a future purge must be a separate, explicitly approved change.
 */

export const RETENTION_MODE = "dry-run" as const

export type RetentionPolicy = {
  key: string
  label: string
  table: string
  column: string
  keep: { months?: number; years?: number } | "until-expired"
  note: string
}

export const RETENTION_POLICIES: RetentionPolicy[] = [
  {
    key: "email-log",
    label: "Email log",
    table: "email_log",
    column: "created_at",
    keep: { months: 13 },
    note: "Delivery evidence older than 13 months.",
  },
  {
    key: "expired-sessions",
    label: "Expired sign-in sessions",
    table: "session",
    column: "expiresAt",
    keep: "until-expired",
    note: "Sessions past their expiry can no longer sign anyone in.",
  },
  {
    key: "hr-audit",
    label: "HR audit log",
    table: "hr_audit_log",
    column: "created_at",
    keep: { years: 6 },
    note: "HR records kept 6 years. The table is append-only, so any purge would also need its guard changed.",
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
  note: string
}

export function describeKeep(p: RetentionPolicy): string {
  if (p.keep === "until-expired") return "Until expiry"
  if (p.keep.years) return `${p.keep.years} years`
  return `${p.keep.months} months`
}

export function buildRetentionReport(counts: RetentionCount[], now: Date) {
  const byKey = new Map(counts.map((c) => [c.key, c]))
  const items: RetentionReportItem[] = RETENTION_POLICIES.map((p) => {
    const c = byKey.get(p.key) ?? { key: p.key, total: 0, wouldPurge: 0, oldest: null }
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
      note: p.note,
    }
  })
  return { mode: RETENTION_MODE, purgeEnabled: false as const, generatedAt: now.toISOString(), items }
}
