// Stage 14 weekly leadership roll-up. Pure, client-safe, tested.
// Every collected input is registered once here with its owner, source,
// leadership section, brand rule and drill-down. The loader fills in counts;
// nothing on the leadership view is typed by hand.

import { BUCKETS, emptyTotals, type BrandBucket, type BucketTotals } from "@/lib/brands/brand-shared"
import { previousWeekEnding, weekEndingFor } from "@/lib/dates-shared"

export type SectionId = "commercial" | "operations" | "customer" | "people" | "training" | "governance" | "data"

export const SECTIONS: { id: SectionId; label: string }[] = [
  { id: "commercial", label: "Commercial" },
  { id: "operations", label: "Operations" },
  { id: "customer", label: "Customer loop" },
  { id: "people", label: "People and HR" },
  { id: "training", label: "Training and development" },
  { id: "governance", label: "Governance and RAID" },
  { id: "data", label: "Data feeds and automation" },
]

export type BrandRule = "by-site" | "by-person" | "fixed-hr" | "fixed-training" | "fixed-group" | "by-area"

export type InputId =
  | "area-weekly-inputs"
  | "takings"
  | "site-confirmations"
  | "subletting"
  | "training-weeks"
  | "marketing-confirmation"
  | "customer-loop"
  | "people-gaps"
  | "holidays-sickness"
  | "payslip-confirmations"
  | "profit-splits"
  | "raid"
  | "raid-meeting"
  | "data-feeds"
  | "automation-exceptions"
  | "development"
  | "cpd-summary-confirms"

export type InputDef = {
  id: InputId
  label: string
  owner: { name: string; email: string }
  section: SectionId
  /** Tables the figures are derived from (provenance). */
  sources: string[]
  brandRule: BrandRule
  drillHref: string
  /** What "expected" means, shown next to the count. */
  unit: string
  /** Before Stage 14: did this input reach the board report / leadership view? */
  before: "rolled-up" | "missing" | "duplicated" | "no-provenance"
  beforeNote: string
}

const MARTIN = { name: "Martin", email: "martin@lessthanzerobarbers.com" }
const COSMIN = { name: "Cosmin", email: "cosmin@lessthanzerobarbers.com" }
const MARIO = { name: "Mario", email: "mario@lessthanzerobarbers.com" }
const LUKE = { name: "Luke", email: "luke@lessthanzerobarbers.com" }
const RAVI = { name: "Ravi", email: "ravi@lessthanzerobarbers.com" }
const ROSSCO = { name: "Rossco", email: "heyuprossco@gmail.com" }

export const INPUTS: InputDef[] = [
  {
    id: "area-weekly-inputs", label: "Weekly area inputs (HR, Marketing, Training)", owner: COSMIN, section: "operations",
    sources: ["kpis", "kpi_values", "close_feed_values"], brandRule: "by-area", drillHref: "/functions", unit: "KPI values for the week",
    before: "duplicated", beforeNote: "Area % fed the board report, but Google rating was counted twice (Operations mkt_rating per brand and Marketing mkt_google_rating per site) and values carried no as-of or completeness.",
  },
  {
    id: "takings", label: "Daily and weekly takings", owner: COSMIN, section: "commercial",
    sources: ["weekly_takings", "daily_takings", "takings_line_entries"], brandRule: "by-site", drillHref: "/data-entry", unit: "barbers with takings for the week",
    before: "no-provenance", beforeNote: "Totals reached the board report through the scorecard, with no per-barber completeness or as-of.",
  },
  {
    id: "site-confirmations", label: "Site confirmations", owner: COSMIN, section: "operations",
    sources: ["site_confirmations"], brandRule: "by-site", drillHref: "/approvals", unit: "sites confirmed",
    before: "missing", beforeNote: "Gated collection, but never shown on the board report.",
  },
  {
    id: "subletting", label: "Cavendish subletting", owner: ROSSCO, section: "commercial",
    sources: ["subletting_takings"], brandRule: "by-site", drillHref: "/data-entry", unit: "subletting weeks confirmed",
    before: "missing", beforeNote: "Gated collection, but the amount and confirmation never reached the board report.",
  },
  {
    id: "training-weeks", label: "Training week (Academy learners)", owner: RAVI, section: "training",
    sources: ["training_weeks", "close_feed_values"], brandRule: "by-site", drillHref: "/data-entry", unit: "training weeks confirmed",
    before: "missing", beforeNote: "Gated collection only.",
  },
  {
    id: "marketing-confirmation", label: "Marketing sign-off", owner: MARIO, section: "customer",
    sources: ["marketing_confirmations"], brandRule: "fixed-group", drillHref: "/functions/Marketing", unit: "weekly sign-off",
    before: "missing", beforeNote: "Gated collection only.",
  },
  {
    id: "customer-loop", label: "Customer loop signals", owner: MARIO, section: "customer",
    sources: ["customer_signals", "feed_records"], brandRule: "by-site", drillHref: "/automation/customers", unit: "open signals",
    before: "missing", beforeNote: "Visible on /automation only; not in any leadership view.",
  },
  {
    id: "people-gaps", label: "People record gaps and lifecycle", owner: LUKE, section: "people",
    sources: ["barbers", "person_attribute_history", "person_lifecycle_events"], brandRule: "by-person", drillHref: "/people-system", unit: "people without record gaps",
    before: "missing", beforeNote: "Visible on /people-system only.",
  },
  {
    id: "holidays-sickness", label: "Holidays and sickness", owner: LUKE, section: "people",
    sources: ["leave_requests", "sickness_absences"], brandRule: "by-person", drillHref: "/admin/holiday", unit: "decisions and sickness confirmations made",
    before: "missing", beforeNote: "Not in the board report.",
  },
  {
    id: "payslip-confirmations", label: "Payslip confirmations", owner: LUKE, section: "people",
    sources: ["apprentice_payslips", "payslip_confirmations"], brandRule: "by-person", drillHref: "/payslips", unit: "payslip sides confirmed",
    before: "missing", beforeNote: "Not in the board report.",
  },
  {
    id: "profit-splits", label: "Profit splits", owner: LUKE, section: "people",
    sources: ["barbers.barber_pct"], brandRule: "by-person", drillHref: "/admin/splits", unit: "active barbers with a split set",
    before: "missing", beforeNote: "Not in the board report.",
  },
  {
    id: "raid", label: "RAID register (overdue, escalated, decisions)", owner: COSMIN, section: "governance",
    sources: ["raid_items", "raid_decisions", "action_raid_links"], brandRule: "by-site", drillHref: "/raid", unit: "open items on time",
    before: "missing", beforeNote: "RAID was rebuilt in Stage 11 and never reached the board report.",
  },
  {
    id: "raid-meeting", label: "Weekly RAID meeting loop", owner: COSMIN, section: "governance",
    sources: ["raid_meetings", "raid_proposals"], brandRule: "fixed-group", drillHref: "/raid/meetings", unit: "meeting held this week",
    before: "missing", beforeNote: "Not in the board report.",
  },
  {
    id: "data-feeds", label: "Data feeds health", owner: COSMIN, section: "data",
    sources: ["feed_records", "feed_runs", "feed_queue"], brandRule: "fixed-group", drillHref: "/feeds/sources", unit: "external feeds fresh",
    before: "missing", beforeNote: "Visible on /feeds only.",
  },
  {
    id: "automation-exceptions", label: "Automation and compliance exceptions", owner: COSMIN, section: "data",
    sources: ["hr_compliance_issues"], brandRule: "by-person", drillHref: "/admin/compliance", unit: "open exceptions not escalated",
    before: "missing", beforeNote: "Emailed as a digest, never in the board report.",
  },
  {
    id: "development", label: "1-2-1s, learning plans and 360s", owner: RAVI, section: "training",
    sources: ["one_to_ones", "learning_plan_items", "three_sixty_cycles"], brandRule: "by-person", drillHref: "/learning/plans", unit: "development items on time",
    before: "missing", beforeNote: "Visible on Learning only.",
  },
  {
    id: "cpd-summary-confirms", label: "CPD chase summary confirmations (training leaders)", owner: RAVI, section: "training",
    sources: ["email_log", "hr_audit_log"], brandRule: "fixed-training", drillHref: "/learning/cpd-chase-summaries", unit: "leader confirmations",
    before: "missing", beforeNote: "New 21 Dec 2026: replaces per-email Cc copies.",
  },
]

export const inputById = (id: string) => INPUTS.find((i) => i.id === id)

// ---- completeness -----------------------------------------------------------

export type Completeness = "complete" | "partial" | "missing" | "stale" | "not-connected" | "none-expected"

export const COMPLETENESS_LABEL: Record<Completeness, string> = {
  complete: "Complete",
  partial: "Partly entered",
  missing: "Missing",
  stale: "Stale",
  "not-connected": "Not connected",
  "none-expected": "Nothing expected",
}

export function completenessOf(f: { expected: number; entered: number; stale?: boolean; connected?: boolean }): Completeness {
  if (f.connected === false) return "not-connected"
  if (f.expected <= 0) return "none-expected"
  if (f.stale) return "stale"
  if (f.entered <= 0) return "missing"
  if (f.entered < f.expected) return "partial"
  return "complete"
}

export const needsAttention = (c: Completeness) => c === "missing" || c === "partial" || c === "stale" || c === "not-connected"

export type InputStatus = {
  id: InputId
  expected: number
  entered: number
  completeness: Completeness
  /** Latest underlying record time, or null when nothing exists. */
  asOf: string | null
  note: string
  byBucket: Partial<Record<BrandBucket, { expected: number; entered: number }>>
  /** Up to 50 references to underlying records for drill-down (e.g. "barber:12", "raid:4"). */
  refs: string[]
}

export function statusFor(
  id: InputId,
  parts: { bucket: BrandBucket; expected: number; entered: number }[],
  opts: { asOf: string | null; note?: string; stale?: boolean; connected?: boolean; refs?: string[] },
): InputStatus {
  const byBucket: InputStatus["byBucket"] = {}
  let expected = 0
  let entered = 0
  for (const p of parts) {
    const cur = byBucket[p.bucket] ?? { expected: 0, entered: 0 }
    cur.expected += p.expected
    cur.entered += p.entered
    byBucket[p.bucket] = cur
    expected += p.expected
    entered += p.entered
  }
  return {
    id, expected, entered, asOf: opts.asOf, note: opts.note ?? "", byBucket, refs: (opts.refs ?? []).slice(0, 50),
    completeness: completenessOf({ expected, entered, stale: opts.stale, connected: opts.connected }),
  }
}

/** Filter a status to one brand bucket; the input itself still appears once. */
export function statusForBrand(s: InputStatus, brand: BrandBucket | "all"): InputStatus {
  if (brand === "all") return s
  const b = s.byBucket[brand] ?? { expected: 0, entered: 0 }
  return { ...s, expected: b.expected, entered: b.entered, completeness: completenessOf({ expected: b.expected, entered: b.entered, stale: s.completeness === "stale", connected: s.completeness !== "not-connected" }), byBucket: { [brand]: b } }
}

export function bucketTotals(s: InputStatus, field: "expected" | "entered"): BucketTotals {
  const t = emptyTotals()
  for (const b of BUCKETS) t[b] = s.byBucket[b]?.[field] ?? 0
  return t
}

// ---- roll-up audit ----------------------------------------------------------

export type RollupIssue = { input: string; problem: "missing" | "duplicated" | "no-provenance" | "no-section" | "unreconciled" }

/** Each registered input appears exactly once, in a known section, with owner, sources and drill-down; brand parts add up. */
export function auditRollup(defs: readonly InputDef[], statuses: readonly InputStatus[]): RollupIssue[] {
  const issues: RollupIssue[] = []
  const sectionIds = new Set(SECTIONS.map((s) => s.id))
  for (const d of defs) {
    const n = statuses.filter((s) => s.id === d.id).length
    if (n === 0) issues.push({ input: d.id, problem: "missing" })
    if (n > 1) issues.push({ input: d.id, problem: "duplicated" })
    if (!sectionIds.has(d.section)) issues.push({ input: d.id, problem: "no-section" })
    if (!d.owner.email || d.sources.length === 0 || !d.drillHref.startsWith("/")) issues.push({ input: d.id, problem: "no-provenance" })
  }
  for (const s of statuses) {
    if (!defs.some((d) => d.id === s.id)) issues.push({ input: s.id, problem: "no-section" })
    const sumE = Object.values(s.byBucket).reduce((a, b) => a + (b?.expected ?? 0), 0)
    const sumN = Object.values(s.byBucket).reduce((a, b) => a + (b?.entered ?? 0), 0)
    if (sumE !== s.expected || sumN !== s.entered) issues.push({ input: s.id, problem: "unreconciled" })
    if (s.entered > 0 && !s.asOf) issues.push({ input: s.id, problem: "no-provenance" })
  }
  return issues
}

// ---- duplicate sources --------------------------------------------------------

/**
 * KPI codes that measure the same thing as another source. The superseded
 * code is shown for history but excluded from roll-up numbers, so the figure
 * is counted once.
 */
export const SUPERSEDED_KPI_CODES: Record<string, { by: string; reason: string }> = {
  mkt_rating: { by: "mkt_google_rating", reason: "Operations Google rating per brand duplicates Marketing Google rating per site (last entered July 2026)." },
}

/** Typed weekly social-post counts give way to the feed once that feed is connected (feed never overridden by manual). */
export const SOCIAL_CODE_TO_FEED: Record<string, string> = {
  mkt_posts_instagram: "instagram",
  mkt_posts_facebook: "facebook",
  mkt_posts_google: "google-business",
  mkt_posts_tiktok: "tiktok",
  hr_posts_instagram: "instagram",
  hr_posts_facebook: "facebook",
  hr_posts_google: "google-business",
  hr_posts_linkedin: "linkedin",
  hr_posts_tiktok: "tiktok",
  trn_posts_instagram: "instagram",
  trn_posts_facebook: "facebook",
  trn_posts_google: "google-business",
  trn_posts_linkedin: "linkedin",
  trn_posts_tiktok: "tiktok",
}

export function kpiCodeCounted(code: string, connectedFeeds: ReadonlySet<string>): { counted: boolean; reason: string | null } {
  const sup = SUPERSEDED_KPI_CODES[code]
  if (sup) return { counted: false, reason: sup.reason }
  const feed = SOCIAL_CODE_TO_FEED[code]
  if (feed && connectedFeeds.has(feed)) return { counted: false, reason: `Superseded by the connected ${feed} feed.` }
  return { counted: true, reason: null }
}

/** HR-area and Training-area KPI values belong to the HR and Training brands; Marketing values follow their site. */
export function areaKpiBucket(area: string, siteBucket: BrandBucket | null): BrandBucket {
  if (area === "HR") return "hr"
  if (area === "Training") return "training"
  return siteBucket ?? "group"
}

// ---- exceptions first --------------------------------------------------------

export type OwnerExceptions = { owner: InputDef["owner"]; inputs: { def: InputDef; status: InputStatus }[] }

export function exceptionsByOwner(statuses: readonly InputStatus[]): OwnerExceptions[] {
  const byOwner = new Map<string, OwnerExceptions>()
  for (const s of statuses) {
    const def = inputById(s.id)
    if (!def || !needsAttention(s.completeness)) continue
    const cur = byOwner.get(def.owner.email) ?? { owner: def.owner, inputs: [] }
    cur.inputs.push({ def, status: s })
    byOwner.set(def.owner.email, cur)
  }
  return [...byOwner.values()].sort((a, b) => b.inputs.length - a.inputs.length || a.owner.name.localeCompare(b.owner.name))
}

export type Movement = { key: string; label: string; current: number | null; previous: number | null; delta: number | null; direction: "up" | "down" | "flat" | "unknown" }

export function movement(key: string, label: string, current: number | null, previous: number | null): Movement {
  if (current === null || previous === null) return { key, label, current, previous, delta: null, direction: "unknown" }
  const delta = current - previous
  return { key, label, current, previous, delta, direction: Math.abs(delta) < 1e-9 ? "flat" : delta > 0 ? "up" : "down" }
}

/** Commentary is never a figure: it is carried separately with its author. */
export type Commentary = { kind: "commentary"; author: string; label: string; text: string; at: string | null }

const weekEndingOf = weekEndingFor
export { weekEndingFor as weekEndingOf, previousWeekEnding as previousWeek }

export function parseWeek(v: string | string[] | undefined, todayISO: string): string {
  const s = Array.isArray(v) ? v[0] : v
  if (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s))) return weekEndingOf(s)
  return weekEndingOf(todayISO)
}
