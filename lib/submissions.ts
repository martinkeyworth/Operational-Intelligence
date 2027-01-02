import "server-only"
import { db } from "@/lib/db"
import {
  sites,
  barbers,
  user as userTable,
  weeklyTakings,
  siteConfirmations,
  sublettingTakings,
  trainingWeeks,
  leaveRequests,
} from "@/lib/db/schema"
import { and, eq, gte, lte, sql } from "drizzle-orm"
import { fmtWeekLong } from "@/lib/format"
import {
  confirmationDeadlineFor,
  isPastConfirmationDeadline,
  type ConfirmationDeadline,
} from "@/lib/site-closures-shared"
import { CEO_EMAIL } from "@/lib/access-types"
import { siteManagerLabel } from "@/lib/canonical-sites-shared"
import { normalizeSiteName } from "@/lib/brands"
import { isChaseable } from "@/lib/lead-routing-shared"
import { confirmationItemState, flagClearingItem } from "@/lib/confirm-exceptions-shared"
import { loadActiveOverrides, overrideKey } from "@/lib/confirm-exceptions"
import {
  aggregateSubmissions,
  type SubmissionUnitItem,
} from "@/lib/numbers-shared"
import {
  getManualKpiResults,
  getMarketingResultsBySite,
  getMarketingConfirmation,
} from "@/lib/data"
import { loadCloseFeeds } from "@/lib/close-feeds"
import {
  academyThroughputLine,
  marketingSocialLine,
  socialWeekHasSnapshots,
  trainingKpiLine,
  type SocialCountLine,
} from "@/lib/close-feeds-shared"
import { loadSnapshotDates, loadSocialClose } from "@/lib/social/store"

/** Stored social snapshots for the week, as close counts. null when the feed can't be read. */
async function loadSocialCloseLine(
  week: string,
): Promise<{ hasSnapshots: boolean; lines: SocialCountLine[] } | null> {
  try {
    const dates = await loadSnapshotDates()
    if (!socialWeekHasSnapshots(dates, week)) return { hasSnapshots: false, lines: [] }
    const close = await loadSocialClose(week)
    return {
      hasSnapshots: true,
      lines: close.lines.map((l) => ({
        brandLabel: l.brandLabel,
        typeLabel: l.typeLabel,
        actual: l.actual,
        minimum: l.row.weeklyMinimum,
      })),
    }
  } catch (e) {
    console.error("[submissions] social snapshot read failed", e)
    return null
  }
}

// Shift an ISO date string (YYYY-MM-DD) by a number of days, returning ISO.
// Uses UTC to avoid any timezone drift on the date-only value.
function addDays(iso: string, delta: number): string {
  const [y, m, d] = iso.split("-").map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() + delta)
  return dt.toISOString().slice(0, 10)
}

// ---------------------------------------------------------------------------
// Weekly submission tracker — answers "who still hasn't entered their data for
// this week?" across every input the cadence depends on:
//   - Barber takings (per barbershop, all active barbers expected)
//   - Site confirmations (functional-leader weekly sign-off)
//   - Subletting income (sites that sublet)
//   - Training throughput (academy sites)
//   - Manual KPIs (HR + Marketing leads)
// Used by the in-app status board and the 18:00 leadership alert.
// ---------------------------------------------------------------------------

/** Map a board line to the shared unit model used by the header aggregates. */
export function toUnitItem(i: SubmissionItem): SubmissionUnitItem {
  return {
    category: i.category,
    submitted: i.submitted,
    entered: i.entered ?? (i.submitted ? 1 : 0),
    expected: i.expected ?? 1,
    unit: i.unit ?? "items",
  }
}

export type SubmissionCategory =
  | "Takings"
  | "Confirmation"
  | "Subletting"
  | "Training"
  | "KPI"

export type SubmissionItem = {
  key: string
  category: SubmissionCategory
  label: string
  ownerRole: string
  submitted: boolean
  detail: string
  /** Site this item belongs to (Takings/Confirmation/Subletting/Training).
   *  Null for group-level items such as HR/Marketing KPIs. Used to route the
   *  urgent confirmation prompt to the responsible site manager. */
  siteId: number | null
  /** True when the underlying figures are in but the explicit weekly sign-off
   *  is still pending — i.e. the item just needs a manager to click "Confirm",
   *  not fresh data entry. Lets leadership tell "awaiting sign-off" apart from
   *  "nothing entered" on the submissions board. */
  awaitingConfirmation: boolean
  /** True when the COO confirmed this site week with exceptions and the site
   *  manager has not yet confirmed it. The week counts as submitted (it feeds
   *  the close and board report) but always carries this red flag. */
  exceptionFlag?: boolean
  /** Units entered/expected on this line (e.g. barbers entered). Omitted
   *  lines count as one unit, entered when submitted. */
  entered?: number
  expected?: number
  unit?: string
}

export type SubmissionCategorySummary = {
  category: SubmissionCategory
  total: number
  submitted: number
  /** Sum of the per-line units the page displays (e.g. barbers entered). */
  entered: number
  expected: number
  unit: string
}

export type SubmissionSummary = {
  week: string
  weekLabel: string
  items: SubmissionItem[]
  outstanding: SubmissionItem[]
  total: number
  submittedCount: number
  outstandingCount: number
  /** How many outstanding items are merely awaiting a confirmation click
   *  (figures already in) rather than missing data entirely. */
  awaitingConfirmationCount: number
  pct: number
  complete: boolean
  byCategory: SubmissionCategorySummary[]
  /** Whether every site's confirmation deadline for this week has passed
   *  (closing + 2h on each site's last working day; Cavendish placeholder Sat
   *  18:00). Before then, unsubmitted items are "awaited", not overdue. */
  pastDeadline: boolean
  /** Unsubmitted items whose own site's deadline has passed. */
  overdue: SubmissionItem[]
  overdueCount: number
  /** Sites whose confirmation deadline moved because they were closed. */
  closureWeeks: ConfirmationDeadline[]
  /** Items carrying the COO-override red flag. They are NOT outstanding (they do
   *  not block the close), but the site manager's own confirmation is still due
   *  to clear the flag, so they are listed here until it is recorded. */
  exceptionFlags: SubmissionItem[]
  /** The manager's pending "confirm to clear the flag" prompts for those items. */
  flagClearingItems: { key: string; label: string; detail: string; weekEnding: string; siteId: number }[]
}

/** Build the full submission status for a given week. */
export async function getSubmissionStatus(
  week: string,
): Promise<SubmissionSummary> {
  // The week runs Sunday..Saturday; `week` is the Saturday (weekEnding). Derive
  // the Sunday so we can test whether an approved holiday overlaps this week.
  const weekStart = addDays(week, -6)

  const [
    siteRows,
    takingsRows,
    confirmRows,
    subletSiteIds,
    subletWeekRows,
    trainingWeekRows,
    activeBarberRows,
    holidayRows,
  ] = await Promise.all([
    db
      .select()
      .from(sites)
      .then((rows) =>
        rows.map((r) => ({ ...r, name: normalizeSiteName(r.name) })),
      ),
    db
      .select({
        siteId: weeklyTakings.siteId,
        count: sql<number>`count(distinct ${weeklyTakings.barberId})`,
      })
      .from(weeklyTakings)
      .where(eq(weeklyTakings.weekEnding, week))
      .groupBy(weeklyTakings.siteId),
    db
      .select({
        siteId: siteConfirmations.siteId,
        confirmed: siteConfirmations.confirmed,
      })
      .from(siteConfirmations)
      .where(eq(siteConfirmations.weekEnding, week)),
    // Sites that have ever recorded subletting income (so they're expected to).
    db
      .select({ siteId: sublettingTakings.siteId })
      .from(sublettingTakings)
      .groupBy(sublettingTakings.siteId),
    db
      .select({ siteId: sublettingTakings.siteId })
      .from(sublettingTakings)
      .where(eq(sublettingTakings.weekEnding, week)),
    db
      .select({ siteId: trainingWeeks.siteId, confirmed: trainingWeeks.confirmed })
      .from(trainingWeeks)
      .where(eq(trainingWeeks.weekEnding, week)),
    // The live roster: active barbers per site. This is who is actually expected
    // to report takings — NOT the site's chair capacity (sites.headcount). The
    // linked login email is pulled so the CEO (Martin), who is not a submitting
    // barber, can be excluded below.
    db
      .select({
        id: barbers.id,
        siteId: barbers.siteId,
        email: userTable.email,
      })
      .from(barbers)
      .leftJoin(userTable, eq(userTable.id, barbers.userId))
      .where(eq(barbers.active, true)),
    // Approved holidays overlapping this week — those barbers are not expected
    // to submit takings, so they don't count against completeness.
    db
      .select({ barberId: leaveRequests.barberId })
      .from(leaveRequests)
      .where(
        and(
          eq(leaveRequests.kind, "holiday"),
          eq(leaveRequests.status, "Approved"),
          lte(leaveRequests.startDate, week),
          gte(leaveRequests.endDate, weekStart),
        ),
      ),
  ])

  const [activeOverrides, closeFeeds] = await Promise.all([
    loadActiveOverrides({ weekEnding: week }),
    loadCloseFeeds(week),
  ])
  const reportingBySite = new Map(
    takingsRows.map((r) => [r.siteId, Number(r.count)]),
  )
  const confirmedSites = new Set(
    confirmRows.filter((r) => r.confirmed).map((r) => r.siteId),
  )
  const subletExpected = new Set(subletSiteIds.map((r) => r.siteId))
  const subletSubmitted = new Set(subletWeekRows.map((r) => r.siteId))
  const trainingSubmitted = new Set(trainingWeekRows.map((r) => r.siteId))
  const trainingConfirmed = new Set(
    trainingWeekRows.filter((r) => r.confirmed).map((r) => r.siteId),
  )

  // Expected submitters per site = active barbers, minus anyone on approved
  // holiday this week. Chair capacity (sites.headcount) is NOT used here — an
  // empty chair or a departed barber must never keep a week outstanding.
  const onHoliday = new Set(holidayRows.map((r) => r.barberId))
  const activeBySite = new Map<number, number>()
  const holidayBySite = new Map<number, number>()
  for (const b of activeBarberRows) {
    // The CEO (Martin) is not a submitting barber — never expect takings from
    // him, even if he holds a barber record for the leadership holiday logic.
    if (b.email && b.email.toLowerCase() === CEO_EMAIL) continue
    if (onHoliday.has(b.id)) {
      holidayBySite.set(b.siteId, (holidayBySite.get(b.siteId) ?? 0) + 1)
    } else {
      activeBySite.set(b.siteId, (activeBySite.get(b.siteId) ?? 0) + 1)
    }
  }

  const items: SubmissionItem[] = []

  for (const s of siteRows) {
    const isTraining = s.siteType === "training"

    if (isTraining) {
      // Training site -> expect a training_weeks entry AND an explicit
      // confirmation. Entering the figures alone no longer counts as done.
      // A received count of LTZ apprentices on the VLE (0 included) completes the line when the
      // Training Lead hasn't confirmed it by hand.
      const line = academyThroughputLine({
        manualEntered: trainingSubmitted.has(s.id),
        manualConfirmed: trainingConfirmed.has(s.id),
        vleApprentices: closeFeeds.academyVleApprentices,
      })
      items.push({
        key: `training-${s.id}`,
        category: "Training",
        label: `${s.name} — training throughput`,
        ownerRole: "Training Lead",
        siteId: s.id,
        submitted: line.submitted,
        awaitingConfirmation: line.awaitingConfirmation,
        detail: line.detail,
      })
    } else {
      // Barbershop -> expected submitters are the ACTIVE roster minus anyone on
      // approved holiday this week. Chair capacity (sites.headcount) is not the
      // yardstick: 8 chairs with 7 working barbers should complete at 7/7, and
      // a barber on approved leave shouldn't hold the week open.
      const expected = activeBySite.get(s.id) ?? 0
      const holidaying = holidayBySite.get(s.id) ?? 0
      const reporting = reportingBySite.get(s.id) ?? 0
      // Complete when every expected barber has takings in. Expected 0 (no
      // active barbers rostered) means there is nothing to collect -> not
      // outstanding.
      const takingsSubmitted = reporting >= expected
      items.push({
        key: `takings-${s.id}`,
        category: "Takings",
        label: `${s.name} — barber takings`,
        ownerRole: siteManagerLabel(s.managerName),
        siteId: s.id,
        submitted: takingsSubmitted,
        awaitingConfirmation: false,
        entered: Math.min(reporting, expected),
        expected,
        unit: "barbers",
        detail:
          expected === 0
            ? "No active barbers rostered"
            : `${reporting}/${expected} barbers entered${
                holidaying > 0 ? ` · ${holidaying} on holiday` : ""
              }`,
      })

      // A weekly confirmation only counts when the underlying takings are
      // actually in — you cannot validly sign off a week with no figures.
      const confirmed = confirmedSites.has(s.id)
      const confirmationValid = confirmed && takingsSubmitted
      const state = confirmationItemState({
        confirmed,
        takingsSubmitted,
        activeOverride: activeOverrides.get(overrideKey(s.id, week)) ?? null,
        plainDetail: confirmationValid
          ? "Confirmed"
          : confirmed
            ? "Confirmed but takings missing"
            : "Not confirmed",
      })
      items.push({
        key: `confirm-${s.id}`,
        category: "Confirmation",
        label: `${s.name} — weekly confirmation`,
        ownerRole: "Functional Leader",
        siteId: s.id,
        submitted: state.submitted,
        awaitingConfirmation: state.awaitingConfirmation,
        exceptionFlag: state.exceptionFlag || undefined,
        detail: state.detail,
      })
    }

    // Subletting expectation applies to any site that has sublet before.
    if (subletExpected.has(s.id)) {
      items.push({
        key: `sublet-${s.id}`,
        category: "Subletting",
        label: `${s.name} — subletting income`,
        ownerRole: "Operations",
        siteId: s.id,
        submitted: subletSubmitted.has(s.id),
        awaitingConfirmation: false,
        detail: subletSubmitted.has(s.id) ? "Entered" : "Not entered",
      })
    }
  }

  // ---- HR manual KPIs (group-level, entered by the HR lead) ---------------
  {
    const results = await getManualKpiResults("HR", week)
    if (results.length > 0) {
      const enteredCount = results.filter((r) => r.entered).length
      items.push({
        key: `kpi-HR`,
        category: "KPI",
        label: `HR — weekly KPIs`,
        ownerRole: "HR Lead",
        siteId: null,
        submitted: enteredCount === results.length,
        awaitingConfirmation: false,
        detail: `${enteredCount}/${results.length} KPIs entered`,
      })
    }
  }

  // ---- Training manual KPIs (group-level, entered by the Training lead) ----
  // Mirrors the HR item exactly so Training's weekly KPIs (social posts + free
  // haircuts) are tracked — and therefore nudged/chased — the same way HR's are.
  // Without this, the Training lead was never prompted to enter their posts.
  {
    const results = await getManualKpiResults("Training", week)
    if (results.length > 0) {
      const line = trainingKpiLine({
        enteredCount: results.filter((r) => r.entered).length,
        total: results.length,
        learners: closeFeeds.trainingLearners,
      })
      items.push({
        key: `kpi-Training`,
        category: "KPI",
        label: `Training — weekly KPIs`,
        ownerRole: "Training Lead",
        siteId: null,
        submitted: line.submitted,
        awaitingConfirmation: false,
        detail: line.detail,
      })
    }
  }

  // ---- Marketing (per-site social) -----------------------------------------
  // Each barbershop enters its own social posts + reviews; the academy adds
  // its posts + free-haircut count. The week is DONE only when Mario reviews
  // and confirms it (marketing_confirmations), mirroring the training gate.
  {
    const siteMarketing = await getMarketingResultsBySite(week)
    if (siteMarketing.length > 0) {
      const [marketingConfirm, social] = await Promise.all([
        getMarketingConfirmation(week),
        loadSocialCloseLine(week),
      ])
      // A site counts as "entered" once every one of its marketing KPIs has a
      // value in. Stored social snapshots for the week complete the line on
      // their own (counts shown; a shortfall is a figure, not a missing line).
      const sitesEntered = siteMarketing.filter(
        (s) => s.kpis.length > 0 && s.kpis.every((k) => k.entered),
      ).length
      const line = marketingSocialLine({
        confirmed: marketingConfirm.confirmed,
        sitesEntered,
        sitesTotal: siteMarketing.length,
        social,
      })
      items.push({
        key: `kpi-Marketing`,
        category: "KPI",
        label: `Marketing — social & reviews`,
        ownerRole: "Social Media (Mario)",
        siteId: null,
        submitted: line.submitted,
        awaitingConfirmation: line.awaitingConfirmation,
        detail: line.detail,
      })
    }
  }

  // Every chase path reads this list live at send time, so a confirmed item
  // drops out on the very next run (no persisted chase queue exists).
  const outstanding = items.filter(isChaseable)
  const submittedCount = items.length - outstanding.length
  const total = items.length
  const pct = total === 0 ? 100 : Math.round((submittedCount / total) * 100)

  // Submissions are only "overdue" once their site's deadline (closing + 2h
  // on its last working day) has passed. Before then they are still awaited.
  // A site's confirmation deadline moves to its next open day when the site is
  // closed on the deadline day, so a closure never reads as a missed sign-off.
  const deadlineBySite = new Map(
    siteRows.map((s) => [s.id, confirmationDeadlineFor(s.id, week)] as const),
  )
  const closureWeeks = [...deadlineBySite.values()].filter((d) => d.closureWeek)
  const pastDeadline = [...deadlineBySite.values()].every((d) => isPastConfirmationDeadline(d))
  const overdue = outstanding.filter((i) => {
    const d = i.siteId != null ? deadlineBySite.get(i.siteId) : undefined
    return d ? isPastConfirmationDeadline(d) : pastDeadline
  })

  const categories: SubmissionCategory[] = [
    "Takings",
    "Confirmation",
    "Subletting",
    "Training",
    "KPI",
  ]
  const agg = aggregateSubmissions(items.map(toUnitItem))
  const byCategory: SubmissionCategorySummary[] = categories.flatMap((category) => {
    const c = agg.categories.find((x) => x.category === category)
    return c
      ? [
          {
            category,
            total: c.items,
            submitted: c.itemsComplete,
            entered: c.entered,
            expected: c.expected,
            unit: c.unit,
          },
        ]
      : []
  })

  return {
    week,
    weekLabel: fmtWeekLong(week),
    items,
    outstanding,
    total,
    submittedCount,
    outstandingCount: outstanding.length,
    awaitingConfirmationCount: outstanding.filter((i) => i.awaitingConfirmation)
      .length,
    pct,
    complete: outstanding.length === 0,
    byCategory,
    pastDeadline,
    overdue,
    overdueCount: overdue.length,
    closureWeeks,
    exceptionFlags: items.filter((i) => i.exceptionFlag),
    flagClearingItems: items
      .filter((i) => i.exceptionFlag && i.siteId != null)
      .flatMap((i) => {
        const o = activeOverrides.get(overrideKey(i.siteId as number, week))
        const name = siteRows.find((s) => s.id === i.siteId)?.name ?? "site"
        return o ? [flagClearingItem(o, name)] : []
      }),
  }
}

/**
 * The in-app URL that resolves a single submission item, so a board row taps
 * straight through to the exact page + week. Mirrors the email deep-links in
 * lib/weekly-workflow.ts, but returns a relative path for client navigation.
 */
export function submissionHref(item: SubmissionItem, week: string): string {
  const w = `week=${encodeURIComponent(week)}`
  switch (item.category) {
    case "Takings":
      return `/data-entry?${w}${item.siteId != null ? `#site-${item.siteId}` : ""}`
    case "Confirmation":
    case "Subletting":
      return item.siteId != null ? `/my-site/${item.siteId}?${w}` : `/data-entry?${w}`
    case "Training":
      return `/functions/Training/input?${w}`
    case "KPI":
      // HR and Training are entered on their own input pages; Marketing is
      // entered per-site by managers, so the board routes to the Marketing
      // review page where Mario sees every site's figures and signs off.
      return item.label.toLowerCase().startsWith("hr")
        ? `/functions/HR/input?${w}`
        : item.label.toLowerCase().startsWith("training")
          ? `/functions/Training/input?${w}`
          : `/functions/Marketing?${w}`
    default:
      return `/data-entry?${w}`
  }
}

export type SiteManagerContact = {
  siteId: number
  siteName: string
  managerName: string | null
  /** Resolved login emails for whoever runs this site (may be more than one,
   *  e.g. a co-managed site). Empty when no manager account can be resolved. */
  emails: string[]
}

/**
 * Resolve the responsible manager email(s) for each site, used to route the
 * urgent confirmation prompt. A site's manager is any active barber whose role
 * contains "manager" OR whose name appears in sites.manager_name (which can be
 * a "Cosmin / Mario" style pairing), linked to a Better Auth login for the
 * email. Sites with no resolvable manager return an empty email list so the
 * caller can fall back to the owners.
 */
export async function getSiteManagerContacts(): Promise<
  Map<number, SiteManagerContact>
> {
  const [siteRows, managerRows] = await Promise.all([
    db.select({ id: sites.id, name: sites.name, managerName: sites.managerName }).from(sites),
    db
      .select({
        siteId: barbers.siteId,
        barberName: barbers.name,
        role: barbers.role,
        email: userTable.email,
      })
      .from(barbers)
      .innerJoin(userTable, eq(userTable.id, barbers.userId))
      .where(eq(barbers.active, true)),
  ])

  const result = new Map<number, SiteManagerContact>()
  for (const s of siteRows) {
    const declaredNames = (s.managerName ?? "")
      .split(/[\/,&]|\band\b/i)
      .map((n) => n.trim().toLowerCase())
      .filter(Boolean)

    const siteBarbers = managerRows.filter((m) => m.siteId === s.id)

    // Prefer the people actually NAMED as this site's manager (handles
    // "Cosmin / Mario" pairings). This avoids sweeping in area leads who merely
    // carry a "manager" role while based at the same site (e.g. Training/HR
    // leads sitting at LTZ Soresby).
    const named = siteBarbers.filter((m) =>
      declaredNames.some((n) => m.barberName.toLowerCase().includes(n)),
    )
    // If nobody on this site's roster matches the declared name, search ALL
    // active barbers by name. This handles a manager who runs one site but is
    // rostered at another (e.g. Ravi manages the Training Academy but is on the
    // LTZ Soresby roster).
    const namedAnywhere =
      named.length > 0
        ? named
        : declaredNames.length > 0
          ? managerRows.filter((m) =>
              declaredNames.some((n) => m.barberName.toLowerCase().includes(n)),
            )
          : []
    // Fall back to role-based matching only when nobody is named (e.g. a site
    // whose manager_name isn't a person's name, so we use the "Manager" role).
    const matched =
      namedAnywhere.length > 0
        ? namedAnywhere
        : siteBarbers.filter((m) =>
            (m.role ?? "").toLowerCase().includes("manager"),
          )

    result.set(s.id, {
      siteId: s.id,
      siteName: normalizeSiteName(s.name),
      managerName: s.managerName,
      emails: [...new Set(matched.map((m) => m.email.toLowerCase()))],
    })
  }
  return result
}
