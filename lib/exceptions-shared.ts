// Item 8: daily exception dashboard + nudge throttling. Pure, client-safe, tested.
// Factual counts and ages only: no scores, no RAG.

export type ExceptionKind =
  | "owed-wages"
  | "unconfirmed-payslips"
  | "missing-declarations"
  | "missing-hours"
  | "ssp-zero"
  | "holiday-risk"
  | "overdue-cadence"
  | "overdue-access-review"
  | "site-standards"
  | "customer-stale"
  | "intake-queue"
  | "rule-proposals"
  | "change-approvals"
  | "other-compliance"

export type ExceptionLine = {
  kind: ExceptionKind
  ownerEmail: string
  ownerName: string
  label: string
  since: string | null // ISO date the exception started (for age)
  href: string
}

export type OwnerGroup = {
  ownerEmail: string
  ownerName: string
  total: number
  oldestDays: number | null
  byKind: { kind: ExceptionKind; label: string; count: number; oldestDays: number | null; href: string }[]
}

const days = (since: string | null, today: string) =>
  since ? Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${since.slice(0, 10)}T12:00:00Z`)) / 86400000)) : null

const maxN = (a: number | null, b: number | null) => (a == null ? b : b == null ? a : Math.max(a, b))

export function groupByOwner(lines: ExceptionLine[], today: string): OwnerGroup[] {
  const owners = new Map<string, OwnerGroup>()
  for (const l of lines) {
    const key = l.ownerEmail.toLowerCase()
    const g = owners.get(key) ?? { ownerEmail: key, ownerName: l.ownerName, total: 0, oldestDays: null, byKind: [] }
    const age = days(l.since, today)
    g.total += 1
    g.oldestDays = maxN(g.oldestDays, age)
    const k = g.byKind.find((b) => b.kind === l.kind)
    if (k) {
      k.count += 1
      k.oldestDays = maxN(k.oldestDays, age)
    } else g.byKind.push({ kind: l.kind, label: l.label, count: 1, oldestDays: age, href: l.href })
    owners.set(key, g)
  }
  return [...owners.values()].sort((a, b) => b.total - a.total || a.ownerName.localeCompare(b.ownerName))
}

const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i
export function isValidEmailAddress(v: string | null | undefined): boolean {
  return !!v && EMAIL_RE.test(v.trim())
}

export type DigestGroup = OwnerGroup & { reassignedFrom: string[] }

/**
 * Digest recipients: each owner group keeps its own owner when the address is
 * valid. A group whose owner address is invalid/empty (e.g. the 17 Dec `hr`
 * literal) is merged into the fallback owner's digest, recording where it came
 * from, so no item is dropped and nothing is sent to an invalid `to`.
 */
export function resolveDigestGroups(groups: OwnerGroup[], fallback: { email: string; name: string }): DigestGroup[] {
  const out = new Map<string, DigestGroup>()
  const fb = fallback.email.toLowerCase()
  for (const g of groups) {
    const valid = isValidEmailAddress(g.ownerEmail)
    const key = valid ? g.ownerEmail.toLowerCase() : fb
    const cur =
      out.get(key) ??
      ({ ownerEmail: key, ownerName: valid ? g.ownerName : fallback.name, total: 0, oldestDays: null, byKind: [], reassignedFrom: [] } as DigestGroup)
    if (valid && key === fb && cur.reassignedFrom.length && !out.has(key)) cur.ownerName = g.ownerName
    cur.total += g.total
    cur.oldestDays = maxN(cur.oldestDays, g.oldestDays)
    for (const k of g.byKind) cur.byKind.push({ ...k })
    if (!valid) cur.reassignedFrom.push(g.ownerEmail || "(blank)")
    out.set(key, cur)
  }
  return [...out.values()].sort((a, b) => b.total - a.total || a.ownerName.localeCompare(b.ownerName))
}

export const NUDGE_MIN_GAP_HOURS = 24
export const NUDGE_MAX_PER_WEEK = 3

/**
 * Throttle: at most one nudge per recipient per 24h and three per rolling
 * 7 days, whatever the number of exceptions. Nothing new = no nudge.
 */
export function shouldNudge(sentAt: Date[], now: Date, hasExceptions: boolean): { send: boolean; reason: string } {
  if (!hasExceptions) return { send: false, reason: "No open exceptions" }
  const last = sentAt.reduce<Date | null>((m, d) => (!m || d > m ? d : m), null)
  if (last && now.getTime() - last.getTime() < NUDGE_MIN_GAP_HOURS * 3600000) {
    return { send: false, reason: "Already nudged in the last 24 hours" }
  }
  const week = sentAt.filter((d) => now.getTime() - d.getTime() < 7 * 86400000).length
  if (week >= NUDGE_MAX_PER_WEEK) return { send: false, reason: "Weekly nudge limit reached" }
  return { send: true, reason: "Due" }
}
