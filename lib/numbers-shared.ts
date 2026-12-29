/**
 * One set of numbers. Every surface that shows open/overdue actions, weekly
 * takings, site confirmations, submission aggregates or the board-report
 * scorecard derives them from the pure functions in this file, so the figures
 * agree by construction. Pure (no DB, no server-only) so it is unit-tested.
 */

// ---------------------------------------------------------------------------
// A1. Actions: open / overdue
// ---------------------------------------------------------------------------

/** Statuses that mean an action is finished. */
export const CLOSED_ACTION_STATUSES = ["Closed", "Completed", "Done"] as const

/** AI-drafted proposals are not actions yet (they await owner acceptance). */
const NOT_YET_ACTIONS = ["Proposed"]

export function isClosedAction(status: string): boolean {
  return (CLOSED_ACTION_STATUSES as readonly string[]).includes(status)
}

/** Open = not completed/closed (and not an unaccepted proposal). */
export function isOpenAction(status: string): boolean {
  return !isClosedAction(status) && !NOT_YET_ACTIONS.includes(status)
}

/** Overdue = open and due date strictly before today (UK date, YYYY-MM-DD). */
export function isOverdueAction(
  a: { status: string; dueDate: string | null },
  todayUk: string,
): boolean {
  if (!isOpenAction(a.status) || !a.dueDate) return false
  return a.dueDate.slice(0, 10) < todayUk
}

/** Whole days past due (0 when not overdue). */
export function daysOverdueOf(
  a: { status: string; dueDate: string | null },
  todayUk: string,
): number {
  if (!isOverdueAction(a, todayUk)) return 0
  const due = Date.parse(`${a.dueDate!.slice(0, 10)}T00:00:00Z`)
  const today = Date.parse(`${todayUk}T00:00:00Z`)
  return Math.max(0, Math.round((today - due) / 86_400_000))
}

export type ActionCounts = {
  open: number
  overdue: number
  /** Open actions flagged escalated (escalated flag set on the action). */
  escalated: number
  closed: number
}

export function countActions(
  rows: { status: string; dueDate: string | null; escalated?: boolean | null }[],
  todayUk: string,
): ActionCounts {
  let open = 0
  let overdue = 0
  let escalated = 0
  let closed = 0
  for (const r of rows) {
    if (isClosedAction(r.status)) closed++
    if (!isOpenAction(r.status)) continue
    open++
    if (isOverdueAction(r, todayUk)) overdue++
    if (r.escalated) escalated++
  }
  return { open, overdue, escalated, closed }
}

export const ESCALATED_BASIS = "Open actions flagged as escalated"

// ---------------------------------------------------------------------------
// A2. Takings (subletting and training income excluded)
// ---------------------------------------------------------------------------

export type IncomeBreakdown = {
  chairRevenue: number
  subletRevenue: number
  trainingRevenue: number
}

/** Takings = barbers' chair takings only. Never includes subletting. */
export function takingsOnly(b: IncomeBreakdown): number {
  return b.chairRevenue
}

/** Takings summed from site cards (barbershops only), for cross-checks. */
export function takingsFromSites(
  sites: { siteType: string; weekRevenue: number }[],
): number {
  return sites
    .filter((s) => s.siteType !== "training")
    .reduce((a, s) => a + s.weekRevenue, 0)
}

export const COMBINED_INCOME_LABEL = "Takings + subletting + training"

export function combinedIncome(b: IncomeBreakdown): number {
  return b.chairRevenue + b.subletRevenue + b.trainingRevenue
}

// ---------------------------------------------------------------------------
// A3. Confirmation denominator
// ---------------------------------------------------------------------------

/**
 * Sites required to confirm a week = barbershops. Training sites confirm their
 * training figures separately (Training category), never the weekly takings
 * sign-off, so they are not in this denominator.
 */
export function isRequiredToConfirm(site: { siteType: string | null }): boolean {
  return (site.siteType ?? "barbershop") !== "training"
}

export const CONFIRMATION_BASIS = "barbershops required to confirm"

export type ConfirmationTally = {
  confirmed: number
  required: number
  basis: string
  label: string
}

export function confirmationTally(
  sites: { siteType: string | null; confirmed: boolean }[],
): ConfirmationTally {
  const required = sites.filter(isRequiredToConfirm)
  const confirmed = required.filter((s) => s.confirmed).length
  return {
    confirmed,
    required: required.length,
    basis: CONFIRMATION_BASIS,
    label: `${confirmed}/${required.length} ${CONFIRMATION_BASIS}`,
  }
}

// ---------------------------------------------------------------------------
// A4. Submissions header aggregates (from the per-site lines shown)
// ---------------------------------------------------------------------------

export type SubmissionUnitItem = {
  category: string
  submitted: boolean
  /** Units entered on this line (e.g. barbers entered, KPIs entered). */
  entered: number
  /** Units expected on this line. */
  expected: number
  unit: string
}

export type CategoryAggregate = {
  category: string
  itemsComplete: number
  items: number
  entered: number
  expected: number
  unit: string
}

export function aggregateSubmissions(items: SubmissionUnitItem[]): {
  categories: CategoryAggregate[]
  entered: number
  expected: number
  itemsComplete: number
  items: number
} {
  const order: string[] = []
  const map = new Map<string, CategoryAggregate>()
  for (const i of items) {
    if (!map.has(i.category)) {
      order.push(i.category)
      map.set(i.category, {
        category: i.category,
        itemsComplete: 0,
        items: 0,
        entered: 0,
        expected: 0,
        unit: i.unit,
      })
    }
    const c = map.get(i.category)!
    c.items++
    if (i.submitted) c.itemsComplete++
    c.entered += Math.min(i.entered, i.expected)
    c.expected += i.expected
    if (c.unit !== i.unit) c.unit = "entries"
  }
  const categories = order.map((k) => map.get(k)!)
  return {
    categories,
    entered: categories.reduce((a, c) => a + c.entered, 0),
    expected: categories.reduce((a, c) => a + c.expected, 0),
    itemsComplete: categories.reduce((a, c) => a + c.itemsComplete, 0),
    items: categories.reduce((a, c) => a + c.items, 0),
  }
}

// ---------------------------------------------------------------------------
// A5. Board report scorecard (computed from the report week's own data)
// ---------------------------------------------------------------------------

export type ReportWeekFigures = {
  week: string
  takings: number
  rtbReturned: number
  rtbExpected: number
  subletRevenue: number
  subletTarget: number
  trainingRevenue: number
  trainingTarget: number
  headcount: number
  chairs: number
  hrKpisEntered: number
  hrKpisTotal: number
  marketingKpisEntered: number
  marketingKpisTotal: number
  confirmation: { confirmed: number; required: number }
}

export type ReportMetric = {
  key: string
  label: string
  /** Percentage computed from this week's data; null when not computable. */
  pct: number | null
  detail: string
}

function pctOf(n: number, d: number): number | null {
  return d > 0 ? Math.round((n / d) * 1000) / 10 : null
}

const gbp = (n: number) =>
  `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/**
 * Metrics are only included when their percentage can be computed from the
 * week's figures (a real denominator > 0). No banded or static values.
 */
export function reportScorecard(f: ReportWeekFigures): ReportMetric[] {
  const candidates: ReportMetric[] = [
    {
      key: "RTB",
      label: "RTB returned vs expected",
      pct: pctOf(f.rtbReturned, f.rtbExpected),
      detail: `${gbp(f.rtbReturned)} of ${gbp(f.rtbExpected)}`,
    },
    {
      key: "Confirmation",
      label: "Weekly confirmations",
      pct: pctOf(f.confirmation.confirmed, f.confirmation.required),
      detail: `${f.confirmation.confirmed}/${f.confirmation.required} ${CONFIRMATION_BASIS}`,
    },
    {
      key: "Capacity",
      label: "Chairs staffed",
      pct: pctOf(f.headcount, f.chairs),
      detail: `${f.headcount} of ${f.chairs} chairs`,
    },
    {
      key: "Subletting",
      label: "Subletting vs target",
      pct: pctOf(f.subletRevenue, f.subletTarget),
      detail: `${gbp(f.subletRevenue)} of ${gbp(f.subletTarget)}`,
    },
    {
      key: "Training",
      label: "Training income vs target",
      pct: pctOf(f.trainingRevenue, f.trainingTarget),
      detail: `${gbp(f.trainingRevenue)} of ${gbp(f.trainingTarget)}`,
    },
    {
      key: "HR",
      label: "People KPIs entered",
      pct: pctOf(f.hrKpisEntered, f.hrKpisTotal),
      detail: `${f.hrKpisEntered}/${f.hrKpisTotal} KPIs entered`,
    },
    {
      key: "Marketing",
      label: "Marketing KPIs entered",
      pct: pctOf(f.marketingKpisEntered, f.marketingKpisTotal),
      detail: `${f.marketingKpisEntered}/${f.marketingKpisTotal} KPIs entered`,
    },
  ]
  return candidates.filter((m) => m.pct !== null)
}
