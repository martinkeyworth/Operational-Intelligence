// Single source of truth for functional-area leads. Pure and client-safe.
//
// Every surface that names, assigns, emails, chases or asks someone to confirm
// a functional area resolves the lead from here: lib/function-areas.ts
// (accountable owner), lib/area-owners.ts (default action owner), lib/nav.ts
// (leader groups) and the weekly submission chases in lib/weekly-workflow.ts.
//
//   Mario  — RTB, Marketing
//   Cosmin — Capacity, Subletting, Expansion (area key "Strategy")
//   Ravi   — Training
//   Luke   — People (area key "HR")
//
// There is deliberately no Mario fallback. Anything that doesn't resolve to a
// named area goes to the programme owner (Cosmin, COO).

export type Lead = { name: string; title: string; email: string }

export const LEADS = {
  mario: { name: "Mario Karaj", title: "Brand & Operations", email: "mario@lessthanzerobarbers.com" },
  cosmin: { name: "Cosmin Șustăr", title: "COO", email: "cosmin@lessthanzerobarbers.com" },
  ravi: { name: "Ravi Bhachoo", title: "CTO", email: "ravi@lessthanzerobarbers.com" },
  luke: { name: "Luke Dilly", title: "CPO", email: "luke@lessthanzerobarbers.com" },
} as const satisfies Record<string, Lead>

/** Martin's area, worded the same on /functions, People and role guides. */
export const MARTIN_EMAIL = "martin@lessthanzerobarbers.com"
export const MARTIN_AREA_TITLE = "Business Development & Support"

export function leaderAreaTitleFor(email: string | null | undefined): string | null {
  return email?.trim().toLowerCase() === MARTIN_EMAIL ? MARTIN_AREA_TITLE : null
}

/** Canonical function-area key (as in lib/function-areas.ts) → its one lead. */
export const AREA_LEAD: Record<string, Lead> = {
  RTB: LEADS.mario,
  Marketing: LEADS.mario,
  Capacity: LEADS.cosmin,
  Subletting: LEADS.cosmin,
  Strategy: LEADS.cosmin, // Expansion
  Training: LEADS.ravi,
  HR: LEADS.luke, // People
}

/** Fallback when an item or area has no named lead. Never Mario. */
export const PROGRAMME_LEAD: Lead = LEADS.cosmin

export function leadForAreaKey(key: string): Lead | null {
  return AREA_LEAD[key] ?? null
}

/** Area keys a given email leads, in AREA_LEAD order. */
export function areasLedBy(email: string): string[] {
  const e = email.trim().toLowerCase()
  return Object.entries(AREA_LEAD)
    .filter(([, l]) => l.email === e)
    .map(([k]) => k)
}

/** True only for the one real-owner lead of this area (never derived from
 *  stored user.lead_areas or the legacy is_*_lead flags — those are input
 *  rights, not lead status). */
export function isFunctionalLead(email: string | null | undefined, areaKey: string): boolean {
  const lead = AREA_LEAD[areaKey]
  return !!lead && !!email && lead.email === email.trim().toLowerCase()
}

/** Who may sign off an area's weekly confirmation: its functional lead, or an
 *  owner (Martin/Cosmin) as the overall-owner override. Input rights alone
 *  (e.g. a site manager flagged for social input) are not enough. */
export function canConfirmAreaWeek(u: { email: string; isOwner: boolean }, areaKey: string): boolean {
  return u.isOwner || isFunctionalLead(u.email, areaKey)
}

/** Which functional area a weekly submission item belongs to. */
export function areaForSubmission(item: { category: string; label: string }): string | null {
  switch (item.category) {
    case "Takings":
      return "RTB" // barber takings are the RTB input
    case "Confirmation":
      return "Capacity" // weekly site sign-off: headcount/chairs, subletting, RTB review
    case "Subletting":
      return "Subletting"
    case "Training":
      return "Training"
    case "KPI": {
      const l = item.label.trim().toLowerCase()
      if (l.startsWith("hr") || l.startsWith("people")) return "HR"
      if (l.startsWith("training")) return "Training"
      if (l.startsWith("marketing")) return "Marketing"
      return null
    }
    default:
      return null
  }
}

/** Accountable lead email for a submission item (no Mario fallback). */
export function leadEmailForSubmission(item: { category: string; label: string }): string {
  const area = areaForSubmission(item)
  return (area ? leadForAreaKey(area) : null)?.email ?? PROGRAMME_LEAD.email
}

/**
 * An item may be chased only while it is outstanding AND not already
 * confirmed. A site that is confirmed but still missing takings is chased for
 * the takings item, never re-chased for its confirmation.
 */
export function isChaseable(item: { submitted: boolean; confirmed?: boolean }): boolean {
  return !item.submitted && !item.confirmed
}

/**
 * Re-check a queued chase list against the live outstanding set immediately
 * before sending, so anything confirmed after the list was built is dropped.
 * Idempotent: running it again on its own output changes nothing.
 */
export function stillChaseable<T extends { key: string }>(queued: T[], liveChaseableKeys: Set<string>): T[] {
  return queued.filter((i) => liveChaseableKeys.has(i.key))
}
