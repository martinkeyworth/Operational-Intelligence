// Client-safe RAID enforcement rules (no DB imports) so the UI, the daily cron
// and the tests all apply exactly the same ladder.

export const LEAD_ESCALATE_AFTER_DAYS = 7
export const CEO_ESCALATE_AFTER_DAYS = 14

export type EscalationLevel = 0 | 1 | 2

export type EnforcementGap = "no-owner" | "no-due-date"

const GENERIC_OWNERS = new Set([
  "",
  "unassigned",
  "functional leader",
  "functional lead",
  "tbc",
  "tbd",
  "owner",
  "leadership",
  "team",
])

export function isGenericOwner(owner: string | null | undefined): boolean {
  return GENERIC_OWNERS.has((owner ?? "").trim().toLowerCase())
}

export function isOpenStatus(status: string): boolean {
  return status === "Open" || status === "In Progress"
}

/** Whole days past the due date, measured against a YYYY-MM-DD "today". */
export function daysOverdue(dueDate: string | null, todayIso: string): number {
  if (!dueDate) return 0
  const due = Date.UTC(+dueDate.slice(0, 4), +dueDate.slice(5, 7) - 1, +dueDate.slice(8, 10))
  const today = Date.UTC(+todayIso.slice(0, 4), +todayIso.slice(5, 7) - 1, +todayIso.slice(8, 10))
  return Math.max(0, Math.floor((today - due) / 86400000))
}

export function escalationLevelFor(dueDate: string | null, todayIso: string): EscalationLevel {
  const d = daysOverdue(dueDate, todayIso)
  if (d > CEO_ESCALATE_AFTER_DAYS) return 2
  if (d > LEAD_ESCALATE_AFTER_DAYS) return 1
  return 0
}

export function gapsFor(item: {
  ownerUserId: string | null
  owner: string | null
  dueDate: string | null
}): EnforcementGap[] {
  const gaps: EnforcementGap[] = []
  if (!item.ownerUserId && isGenericOwner(item.owner)) gaps.push("no-owner")
  if (!item.dueDate) gaps.push("no-due-date")
  return gaps
}

export const LEVEL_LABEL: Record<EscalationLevel, string> = {
  0: "Not escalated",
  1: "Escalated to functional lead",
  2: "Escalated to CEO",
}

/**
 * Who should be told about an item at a given level. Level 0 with gaps goes to
 * the owner (or the lead when there's no owner). Level 1 goes to the lead, or
 * straight to the CEO when the owner IS the lead. Level 2 always reaches the CEO.
 */
export function recipientsFor(args: {
  level: EscalationLevel
  hasGaps: boolean
  ownerEmail: string | null
  leadEmail: string
  ceoEmail: string
}): string[] {
  const owner = args.ownerEmail?.toLowerCase() ?? null
  const lead = args.leadEmail.toLowerCase()
  const ceo = args.ceoEmail.toLowerCase()
  const out = new Set<string>()
  if (args.level === 0) {
    if (args.hasGaps) out.add(owner ?? lead)
  } else if (args.level === 1) {
    if (owner) out.add(owner)
    out.add(owner === lead ? ceo : lead)
  } else {
    if (owner) out.add(owner)
    out.add(lead)
    out.add(ceo)
  }
  return [...out]
}

/** Next review: explicit date, else the due date if still ahead, else +7 days. */
export function nextReviewFor(
  stored: string | null,
  dueDate: string | null,
  todayIso: string,
): string {
  if (stored && stored >= todayIso) return stored
  if (dueDate && dueDate >= todayIso) return dueDate
  const t = new Date(`${todayIso}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() + 7)
  return t.toISOString().slice(0, 10)
}

/** Normalised title used to flag likely duplicates for a human merge review. */
export function duplicateKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(the|a|an|about|for|of|to|in|on|re)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}
