// Failed-email count for the daily owner digest (lib/daily-exceptions.ts).
// Period: the rolling 24 hours before the digest run, matching its daily
// 09:00 cadence. Counts by email kind only — no recipients or subjects.

export const FAILED_EMAIL_WINDOW_HOURS = 24

export type FailedEmailSummary = { total: number; byKind: { kind: string; count: number }[] }

export function summariseFailedEmails(rows: { kind: string; count: number }[]): FailedEmailSummary {
  const m = new Map<string, number>()
  for (const r of rows) {
    const n = Number(r.count) || 0
    if (n > 0) m.set(r.kind, (m.get(r.kind) ?? 0) + n)
  }
  const byKind = [...m.entries()].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind))
  return { total: byKind.reduce((s, k) => s + k.count, 0), byKind }
}

export function failedEmailLine(s: FailedEmailSummary): string {
  const head = `Failed emails in the last ${FAILED_EMAIL_WINDOW_HOURS} hours: ${s.total}`
  return s.byKind.length ? `${head} (${s.byKind.map((k) => `${k.kind} ${k.count}`).join(", ")})` : head
}
