import "server-only"
import { db } from "@/lib/db"
import {
  sites,
  barbers,
  weeklyTakings,
  siteConfirmations,
  actions,
  sublettingTakings,
} from "@/lib/db/schema"
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm"
import {
  type Rag,
  rollUpRag,
  ragFromAttainment,
  fmtGBP,
  fmtWeek,
  fmtWeekLong,
  currentWeekEnding,
  isPastSubmissionDeadline,
} from "@/lib/format"
import { ragForSublet, SUBLET_WEEKLY_TARGET } from "@/lib/subletting-config"
import { VISION } from "@/lib/vision"
import { normalizeSiteName } from "@/lib/brands"
import { isPastAllSiteDeadlines, isPastSiteDeadline } from "@/lib/site-closures-shared"
import { perBarberWeeklyRevenue, tierForBrand, RTB_PER_BARBER_WEEKLY } from "@/lib/plan"
import {
  ragForUtilisation,
  ragForRtb,
  ragForTraining,
} from "@/lib/capacity-config"
import {
  trainingRevenue as calcTrainingRevenue,
  trainingRevenueTarget,
} from "@/lib/training-config"
import { effectiveBarberPct } from "@/lib/split-config"
import { countOpenRaid, raidKind } from "@/lib/raid-entry-shared"
import { loadRoleTimelines, FULL_STATUS, type RoleTimeline } from "@/lib/apprentice-target"
import { effectiveWeeklyTarget, rtbHeadcount, weekTargetStatus, type WeekTargetStatus } from "@/lib/apprentice-target-shared"
import { rtbPerBarberFor, siteRtbExpected } from "@/lib/rtb-target-shared"
import { getSiteHeadcount, getSiteHeadcounts } from "@/lib/site-headcount"
import { headcountFor } from "@/lib/site-headcount-shared"
import {
  trainingWeeks,
  user as userTable,
  kpis,
  kpiValues,
  marketingConfirmations,
} from "@/lib/db/schema"
import { FUNCTION_AREAS, canonicalAreaKey, ACTIONS_SCORED_AREAS } from "@/lib/function-areas"
import {
  confirmationTally,
  countActions,
  daysOverdueOf,
  isOpenAction,
  isOverdueAction,
  takingsOnly,
  combinedIncome,
  type ReportWeekFigures,
} from "@/lib/numbers-shared"
import { londonToday } from "@/lib/dates-shared"
import {
  kpisForArea,
  marketingKpisForSite,
  isMarketingSite,
  effectiveKpiDef,
  scoreKpi,
  rollUpWeighted,
  AREA_WEIGHTS,
  type WeightedRag,
  type KpiDef,
} from "@/lib/kpi-config"

export type { Rag }
export {
  rollUpRag,
  ragFromAttainment,
  fmtGBP,
  fmtWeek,
  fmtWeekLong,
  currentWeekEnding,
  isPastSubmissionDeadline,
}

// ---------------------------------------------------------------------------
// Weeks
// ---------------------------------------------------------------------------

export async function getWeeks(): Promise<string[]> {
  const rows = await db
    .select({ week: weeklyTakings.weekEnding })
    .from(weeklyTakings)
    .groupBy(weeklyTakings.weekEnding)
    .orderBy(desc(weeklyTakings.weekEnding))
  return rows.map((r) => String(r.week))
}

export async function getLatestWeek(): Promise<string | null> {
  const weeks = await getWeeks()
  return weeks[0] ?? null
}

/**
 * THE single source of truth for "which week is the business currently working
 * on". This is the real calendar reporting week — the week ending on the
 * upcoming/most-recent Saturday relative to today (London time) — via
 * `currentWeekEnding()`. Figures are recorded by week-ending date, so "this
 * week" is always driven by the actual date, NOT by whichever week happens to
 * hold the newest row (seeded/future weeks must never hijack the current week).
 *
 * Every surface that asks "what is this week?" — the dashboard, site views, the
 * data-entry page, a barber's Team Area, submission tracking, the weekly cron
 * emails — resolves the week through this helper (or `getDefaultWeek`, which
 * delegates here) so the whole app stays on one definition.
 */
export async function getCurrentOperatingWeek(): Promise<string> {
  return currentWeekEnding()
}

/**
 * The week pages should open on by default. Alias of the canonical operating
 * week so existing callers keep working.
 */
export async function getDefaultWeek(): Promise<string> {
  return getCurrentOperatingWeek()
}

/**
 * The week the LEADERSHIP Group Overview should open on by default.
 *
 * During the week (before every site's confirmation deadline) the current
 * operating week is still being collected, so leadership land on the most
 * recent COMPLETED week (newest week with data strictly before the current
 * week) rather than an empty, in-progress one.
 *
 * ONCE every site's deadline for the current week has passed, this week's
 * figures are in, so leadership should land on THIS week — e.g. at 8pm on a
 * Saturday you see this week, not last week. We still fall back to the most
 * recent completed week if, past the deadline, the current week somehow has no
 * data at all.
 *
 * IMPORTANT: this only affects the leadership landing default. Data-entry, the
 * Team Area, submission tracking etc. must stay on getCurrentOperatingWeek()/
 * getDefaultWeek() — do NOT reroute those through here.
 */
async function allSiteIds(): Promise<number[]> {
  const rows = await db.select({ id: sites.id }).from(sites)
  return rows.map((r) => r.id)
}

export async function getLeadershipDefaultWeek(): Promise<string> {
  const current = await getCurrentOperatingWeek()
  const weeks = await getWeeks() // newest first, only weeks with data
  const currentHasData = weeks.includes(current)

  // Once every site's confirmation deadline has passed the current week is
  // complete — show it.
  if (isPastAllSiteDeadlines(await allSiteIds(), current) && currentHasData) {
    return current
  }

  const previous = weeks.find((w) => w < current)
  return previous ?? (await getDefaultWeek())
}

/**
 * All weeks to offer in the week selector: every week that has data, plus the
 * current reporting week (so you can always open the in-progress week even
 * before anyone has submitted), newest first. Future weeks are never offered —
 * "this week" is the latest selectable week.
 */
export async function getSelectableWeeks(): Promise<string[]> {
  const weeks = await getWeeks()
  const current = currentWeekEnding()
  const set = new Set<string>(weeks)
  set.add(current)
  return Array.from(set)
    .filter((w) => w <= current)
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
}

function prevWeekOf(weeks: string[], week: string): string | null {
  const i = weeks.indexOf(week)
  return i >= 0 && i + 1 < weeks.length ? weeks[i + 1] : null
}

// ---------------------------------------------------------------------------
// Group summary for a given week
// ---------------------------------------------------------------------------

export type GroupSummary = {
  week: string
  prevWeek: string | null
  groupRag: Rag
  weekRevenue: number
  prevWeekRevenue: number
  weekTarget: number
  attainmentPct: number
  wowPct: number
  activeBarbers: number
  reportingBarbers: number
  // Group chair staffing: total headcount (staffed chairs) vs total capacity.
  totalHeadcount: number
  totalCapacity: number
  capacityRag: Rag
  siteCount: number
  /** Confirmed barbershops (numerator of the shared confirmation tally). */
  confirmedSites: number
  /** Sites required to confirm this week (barbershops). */
  confirmRequiredSites: number
  /** Takings + subletting + training, labelled explicitly where shown. */
  combinedIncome: number
  avgPerBarber: number
  openActions: number
  overdueActions: number
  escalatedActions: number
  ragCounts: Record<Rag, number>
  // Group takings breakdown (chair + sublet + training).
  revenue: GroupRevenueBreakdown
}

// Group weekly takings = chair takings (all sites) + subletting income +
// training income (private learners x £92). Targets are combined the same way.
export type GroupRevenueBreakdown = {
  week: string
  chairRevenue: number
  subletRevenue: number
  trainingRevenue: number
  total: number
  chairTarget: number
  subletTarget: number
  trainingTarget: number
  totalTarget: number
}

function statusFor(timelines: Map<number, RoleTimeline>, barberId: number, week: string): WeekTargetStatus {
  const t = timelines.get(barberId)
  return t ? weekTargetStatus(week, t.events, t.liveIsApprentice) : FULL_STATUS
}

/**
 * The single source for a site's weekly RTB target (site page, Governance RTB
 * action and dashboard all use this): apprentice-aware RTB headcount of the
 * site's active barbers × the site's £ per barber (lib/rtb-target-shared.ts).
 */
export async function getSiteRtbTarget(
  siteId: number,
  week: string,
  timelines?: Map<number, RoleTimeline>,
): Promise<{ rtbHeadcount: number; perBarber: number; expected: number }> {
  const tl = timelines ?? (await loadRoleTimelines())
  const [site] = await db.select({ rtbPerBarber: sites.rtbPerBarber }).from(sites).where(eq(sites.id, siteId))
  const team = await db
    .select({ id: barbers.id })
    .from(barbers)
    .where(and(eq(barbers.siteId, siteId), eq(barbers.active, true)))
  const headcount = rtbHeadcount(team.map((r) => statusFor(tl, r.id, week)))
  return {
    rtbHeadcount: headcount,
    perBarber: rtbPerBarberFor(site?.rtbPerBarber),
    expected: siteRtbExpected(headcount, site?.rtbPerBarber),
  }
}

/** Active barbers' chair target for a week. Apprentice days carry no target. */
async function chairTargetTotal(week: string, timelines?: Map<number, RoleTimeline>): Promise<number> {
  const tl = timelines ?? (await loadRoleTimelines())
  const rows = await db
    .select({ id: barbers.id, target: barbers.targetWeekly })
    .from(barbers)
    .where(eq(barbers.active, true))
  return rows.reduce((a, r) => a + effectiveWeeklyTarget(Number(r.target), statusFor(tl, r.id, week)), 0)
}

export async function getGroupRevenueBreakdown(
  week: string,
): Promise<GroupRevenueBreakdown> {
  const [chair] = await db
    .select({ total: sql<number>`coalesce(sum(${weeklyTakings.total}), 0)` })
    .from(weeklyTakings)
    .where(eq(weeklyTakings.weekEnding, week))

  const [sublet] = await db
    .select({
      amount: sql<number>`coalesce(sum(${sublettingTakings.amount}), 0)`,
      target: sql<number>`coalesce(sum(${sublettingTakings.target}), 0)`,
      rows: sql<number>`count(*)`,
    })
    .from(sublettingTakings)
    .where(eq(sublettingTakings.weekEnding, week))

  // Training revenue: actual = reported private learners x £92; target =
  // each academy site's learner capacity x £92.
  const trainRows = await db
    .select()
    .from(trainingWeeks)
    .where(eq(trainingWeeks.weekEnding, week))
  const trainingActual = trainRows.reduce(
    (a, r) => a + calcTrainingRevenue(Number(r.privateLearners)),
    0,
  )
  const academySites = await db
    .select({ cap: sites.learnerCapacity })
    .from(sites)
    .where(eq(sites.siteType, "training"))
  const trainingTarget = academySites.reduce(
    (a, s) => a + trainingRevenueTarget(Number(s.cap ?? 0)),
    0,
  )

  const chairRevenue = Number(chair?.total ?? 0)
  // Subletting is declared periodically (not every week). When the selected
  // week has no entry, carry forward the most recently declared week so the
  // dashboard reflects the latest known position rather than collapsing to £0
  // (which previously read as 100% / green against a £0 target).
  let subletRevenue = Number(sublet?.amount ?? 0)
  let subletRows = Number(sublet?.rows ?? 0)
  if (subletRows === 0) {
    const [carry] = await db
      .select({
        amount: sql<number>`coalesce(sum(${sublettingTakings.amount}), 0)`,
        week: sublettingTakings.weekEnding,
      })
      .from(sublettingTakings)
      .where(sql`${sublettingTakings.weekEnding} <= ${week}`)
      .groupBy(sublettingTakings.weekEnding)
      .orderBy(desc(sublettingTakings.weekEnding))
      .limit(1)
    if (carry) {
      subletRevenue = Number(carry.amount ?? 0)
      subletRows = 1
    }
  }
  // Target is always the fixed weekly policy target (£950) whenever subletting
  // is tracked at all — never a £0 target derived from missing rows.
  const subletTarget = subletRows > 0 ? SUBLET_WEEKLY_TARGET : 0
  const chairTarget = await chairTargetTotal(week)

  return {
    week,
    chairRevenue,
    subletRevenue,
    trainingRevenue: trainingActual,
    total: chairRevenue + subletRevenue + trainingActual,
    chairTarget,
    subletTarget,
    trainingTarget,
    totalTarget: chairTarget + subletTarget + trainingTarget,
  }
}

export async function getGroupSummary(week: string): Promise<GroupSummary> {
  const weeks = await getWeeks()
  const prevWeek = prevWeekOf(weeks, week)

  const siteRows = await getSiteWeek(week)
  const revenue = await getGroupRevenueBreakdown(week)
  // Takings = barbers' chair takings only (subletting and training excluded),
  // so home agrees with the site cards. Combined income is a separate field.
  const weekRevenue = takingsOnly(revenue)
  const weekTarget = revenue.chairTarget
  const prevRevenue = prevWeek
    ? await getGroupRevenueBreakdown(prevWeek)
    : null
  const prevWeekRevenue = prevRevenue ? takingsOnly(prevRevenue) : 0
  const reportingBarbers = siteRows.reduce((a, s) => a + s.reportingBarbers, 0)

  // Group chair staffing: sum of staffed chairs (headcount) vs total chair
  // capacity across all barbershop sites. RAG: green at/above capacity, amber
  // within 10% under, red anything lower.
  const shopRows = siteRows.filter((s) => s.siteType === "barbershop")
  const totalHeadcount = shopRows.reduce((a, s) => a + s.activeBarbers, 0)
  const totalCapacity = shopRows.reduce((a, s) => a + s.chairCapacity, 0)
  const capacityRag = ragForUtilisation(totalHeadcount, totalCapacity)

  const [barberCount] = await db
    .select({ c: sql<number>`count(*)` })
    .from(barbers)
    .where(eq(barbers.active, true))

  const actionCounts = countActions(await getActions(), londonToday())
  const confirmTally = confirmationTally(siteRows)
  const confirmedSites = confirmTally.confirmed

  const ragCounts: Record<Rag, number> = { green: 0, amber: 0, red: 0 }
  for (const s of siteRows) ragCounts[s.rag]++

  const attainmentPct = weekTarget > 0 ? (weekRevenue / weekTarget) * 100 : 0
  const wowPct =
    prevWeekRevenue > 0
      ? ((weekRevenue - prevWeekRevenue) / prevWeekRevenue) * 100
      : 0

  return {
    week,
    prevWeek,
    groupRag: rollUpRag(siteRows.map((s) => s.rag)),
    weekRevenue,
    prevWeekRevenue,
    weekTarget,
    attainmentPct,
    wowPct,
    activeBarbers: Number(barberCount?.c ?? 0),
    reportingBarbers,
    totalHeadcount,
    totalCapacity,
    capacityRag,
    siteCount: siteRows.length,
    confirmedSites,
    confirmRequiredSites: confirmTally.required,
    combinedIncome: combinedIncome(revenue),
    avgPerBarber: reportingBarbers > 0 ? weekRevenue / reportingBarbers : 0,
    openActions: actionCounts.open,
    overdueActions: actionCounts.overdue,
    escalatedActions: actionCounts.escalated,
    ragCounts,
    revenue,
  }
}

// ---------------------------------------------------------------------------
// Site-level weekly performance
// ---------------------------------------------------------------------------

/**
 * The report week's own figures (A5). Every scorecard metric on the board
 * report is computed from these, per week; nothing is static.
 */
export async function getReportWeekFigures(
  week: string,
): Promise<ReportWeekFigures> {
  const [siteRows, revenue, hrResults, marketing] = await Promise.all([
    getSiteWeek(week),
    getGroupRevenueBreakdown(week),
    getManualKpiResults("HR", week),
    getMarketingResultsBySite(week),
  ])
  const shopRows = siteRows.filter((s) => s.siteType === "barbershop")
  const marketingCells = marketing.flatMap((s) => s.kpis)
  return {
    week,
    takings: takingsOnly(revenue),
    rtbReturned: siteRows.reduce((a, s) => a + s.rtbActual, 0),
    rtbExpected: siteRows.reduce((a, s) => a + s.rtbExpected, 0),
    subletRevenue: revenue.subletRevenue,
    subletTarget: revenue.subletTarget,
    trainingRevenue: revenue.trainingRevenue,
    trainingTarget: revenue.trainingTarget,
    headcount: shopRows.reduce((a, s) => a + s.activeBarbers, 0),
    chairs: shopRows.reduce((a, s) => a + s.chairCapacity, 0),
    hrKpisEntered: hrResults.filter((k) => k.entered).length,
    hrKpisTotal: hrResults.length,
    marketingKpisEntered: marketingCells.filter((k) => k.entered).length,
    marketingKpisTotal: marketingCells.length,
    confirmation: confirmationTally(siteRows),
  }
}

export type SiteWeekRow = {
  id: number
  name: string
  location: string
  brand: string
  region: string | null
  managerName: string | null
  headcount: number
  weekTarget: number
  weekRevenue: number
  attainmentPct: number
  rag: Rag
  reportingBarbers: number
  totalBarbers: number
  confirmed: boolean
  confirmedBy: string | null
  // Capacity KPIs (folded into rag).
  siteType: string
  chairCapacity: number
  activeBarbers: number
  utilisationRag: Rag
  rtbExpected: number
  rtbActual: number
  rtbRag: Rag
  trainingRag: Rag
}

export async function getSiteWeek(week: string): Promise<SiteWeekRow[]> {
  // Before a site's own confirmation deadline (closing + 2h on its last working
  // day), a site with no takings yet is "awaited", not failing — amber, not red.
  const pastDeadlineFor = (siteId: number) => isPastSiteDeadline(siteId, week)
  // Training/academy sites always sort last (after the barbershops).
  const siteRows = await db
    .select()
    .from(sites)
    .orderBy(
      sql`case when ${sites.siteType} = 'training' then 1 else 0 end`,
      sites.name,
    )

  // Per-site target and RTB headcount honour the apprentice rule: an apprentice
  // week adds headcount (they occupy the roster) but no target and no RTB.
  const timelines = await loadRoleTimelines()
  const activeRows = await db
    .select({ id: barbers.id, siteId: barbers.siteId, target: barbers.targetWeekly })
    .from(barbers)
    .where(eq(barbers.active, true))
  const targetAgg = [...new Set(activeRows.map((r) => r.siteId))].map((siteId) => {
    const team = activeRows.filter((r) => r.siteId === siteId)
    const statuses = team.map((r) => statusFor(timelines, r.id, week))
    return {
      siteId,
      target: team.reduce((a, r, i) => a + effectiveWeeklyTarget(Number(r.target), statuses[i]), 0),
      total: team.length,
      rtbHeadcount: rtbHeadcount(statuses),
    }
  })

  const revAgg = await db
    .select({
      siteId: weeklyTakings.siteId,
      revenue: sql<number>`coalesce(sum(${weeklyTakings.total}), 0)`,
      rent: sql<number>`coalesce(sum(${weeklyTakings.cashRent} + ${weeklyTakings.cardRent}), 0)`,
      reporting: sql<number>`count(distinct ${weeklyTakings.barberId})`,
    })
    .from(weeklyTakings)
    .where(eq(weeklyTakings.weekEnding, week))
    .groupBy(weeklyTakings.siteId)

  const confirmRows = await db
    .select()
    .from(siteConfirmations)
    .where(eq(siteConfirmations.weekEnding, week))

  const trainingRows = await db
    .select()
    .from(trainingWeeks)
    .where(eq(trainingWeeks.weekEnding, week))

  const headcounts = await getSiteHeadcounts()

  return siteRows.map((s) => {
    const headcount = headcountFor(headcounts, s.id)
    const t = targetAgg.find((r) => r.siteId === s.id)
    const rev = revAgg.find((r) => r.siteId === s.id)
    const conf = confirmRows.find((c) => c.siteId === s.id)
    const weekTarget = Number(t?.target ?? 0)
    const weekRevenue = Number(rev?.revenue ?? 0)
    const attainmentPct = weekTarget > 0 ? (weekRevenue / weekTarget) * 100 : 0
    const activeBarbers = Number(t?.total ?? 0)
    const siteType = s.siteType ?? "barbershop"

    // Capacity / RTB (barbershops).
    const chairCapacity = s.chairCapacity ?? 0
    // Staffed chairs use the greater of this week's roster and the calculated
    // headcount, capped at chair capacity so a site never reports >100%.
    const staffedChairs = Math.min(
      Math.max(activeBarbers, headcount),
      chairCapacity,
    )
    const utilisationRag = ragForUtilisation(staffedChairs, chairCapacity)
    const rtbActual = Number(rev?.rent ?? 0)
    const rtbExpected = siteRtbExpected(Number(t?.rtbHeadcount ?? 0), s.rtbPerBarber)
    const rtbReported = Number(rev?.reporting ?? 0) > 0
    // Not reported: red only once the site's deadline has passed,
    // otherwise amber (still awaited).
    const rtbRag = rtbReported
      ? ragForRtb(rtbActual, rtbExpected)
      : pastDeadlineFor(s.id)
        ? "red"
        : "amber"

    // Training throughput (academy sites).
    const tw = trainingRows.find((r) => r.siteId === s.id)
    const trainingRag =
      siteType === "training"
        ? tw
          ? ragForTraining(
              Number(tw.privateLearners),
              s.learnerCapacity ?? 0,
              Number(tw.apprentices),
              s.apprenticeCapacity ?? 0,
            )
          : "red"
        : "green"

    // Overall site RAG = worst of revenue attainment + capacity KPIs.
    const revenueRag: Rag =
      siteType === "training"
        ? "green"
        : weekRevenue === 0
          ? "red"
          : ragFromAttainment(attainmentPct)
    const componentRags: Rag[] =
      siteType === "training"
        ? [trainingRag]
        : [revenueRag, utilisationRag, rtbRag]

    return {
      id: s.id,
      name: normalizeSiteName(s.name),
      location: s.location,
      brand: s.brand,
      region: s.region,
      managerName: s.managerName,
      headcount,
      weekTarget,
      weekRevenue,
      attainmentPct,
      rag: rollUpRag(componentRags),
      reportingBarbers: Number(rev?.reporting ?? 0),
      totalBarbers: activeBarbers,
      confirmed: conf?.confirmed ?? false,
      confirmedBy: conf?.confirmedBy ?? null,
      siteType,
      chairCapacity,
      activeBarbers: staffedChairs,
      utilisationRag,
      rtbExpected,
      rtbActual,
      rtbRag,
      trainingRag,
    }
  })
}

export async function getSite(id: number) {
  const [s] = await db.select().from(sites).where(eq(sites.id, id))
  if (!s) return null
  return { ...s, name: normalizeSiteName(s.name), headcount: await getSiteHeadcount(id) }
}

// ---------------------------------------------------------------------------
// Group revenue trend (per week)
// ---------------------------------------------------------------------------

export type TrendPoint = {
  week: string
  label: string
  revenue: number
  target: number
  /** True when this week's Saturday submission deadline has NOT yet passed —
   *  i.e. it's still being reported. Charts should render it as provisional
   *  (dotted) rather than a completed data point that appears to collapse. */
  inProgress: boolean
}

export async function getGroupTrend(): Promise<TrendPoint[]> {
  // Chair takings per week.
  const chairRows = await db
    .select({
      week: weeklyTakings.weekEnding,
      revenue: sql<number>`coalesce(sum(${weeklyTakings.total}), 0)`,
    })
    .from(weeklyTakings)
    .groupBy(weeklyTakings.weekEnding)
    .orderBy(asc(weeklyTakings.weekEnding))

  // Subletting income per week.
  const subletRows = await db
    .select({
      week: sublettingTakings.weekEnding,
      amount: sql<number>`coalesce(sum(${sublettingTakings.amount}), 0)`,
    })
    .from(sublettingTakings)
    .groupBy(sublettingTakings.weekEnding)

  // Training income per week (private learners x £92).
  const trainRows = await db
    .select({
      week: trainingWeeks.weekEnding,
      learners: sql<number>`coalesce(sum(${trainingWeeks.privateLearners}), 0)`,
    })
    .from(trainingWeeks)
    .groupBy(trainingWeeks.weekEnding)

  const subletByWeek = new Map(
    subletRows.map((r) => [String(r.week), Number(r.amount)]),
  )
  const trainByWeek = new Map(
    trainRows.map((r) => [String(r.week), calcTrainingRevenue(Number(r.learners))]),
  )

  // Combined weekly target: chair targets + sublet targets + training target.
  // Chair target is per week (apprentice weeks carry none).
  const timelines = await loadRoleTimelines()
  const chairTargetByWeek = new Map<string, number>()
  for (const r of chairRows) {
    const wk = String(r.week)
    chairTargetByWeek.set(wk, await chairTargetTotal(wk, timelines))
  }
  const [subletTargetRow] = await db
    .select({
      t: sql<number>`coalesce(sum(${sublettingTakings.target}), 0)`,
      weeks: sql<number>`count(distinct ${sublettingTakings.weekEnding})`,
    })
    .from(sublettingTakings)
  const subletTargetWeekly =
    Number(subletTargetRow?.weeks ?? 0) > 0
      ? Number(subletTargetRow?.t ?? 0) / Number(subletTargetRow?.weeks)
      : 0
  const academySites = await db
    .select({ cap: sites.learnerCapacity })
    .from(sites)
    .where(eq(sites.siteType, "training"))
  const trainingTargetWeekly = academySites.reduce(
    (a, s) => a + trainingRevenueTarget(Number(s.cap ?? 0)),
    0,
  )
  const siteIdsForDeadline = await allSiteIds()
  return chairRows.map((r) => {
    const wk = String(r.week)
    const weekTarget = (chairTargetByWeek.get(wk) ?? 0) + subletTargetWeekly + trainingTargetWeekly
    const total =
      Number(r.revenue) + (subletByWeek.get(wk) ?? 0) + (trainByWeek.get(wk) ?? 0)
    return {
      week: wk,
      label: fmtWeek(wk),
      revenue: Math.round(total),
      target: Math.round(weekTarget),
      inProgress: !isPastAllSiteDeadlines(siteIdsForDeadline, wk),
    }
  })
}

// ---------------------------------------------------------------------------
// Barber leaderboard for a week (group-wide)
// ---------------------------------------------------------------------------

export type BarberWeekRow = {
  id: number
  name: string
  role: string
  siteName: string
  targetWeekly: number
  revenue: number
  prevRevenue: number
  attainmentPct: number
  rag: Rag
  cash: number
  card: number
  manager: string
  comments: string | null
  reported: boolean
  /** Not yet reported, but the site's deadline has NOT passed — still
   *  awaited rather than outstanding. UIs should show this as neutral, not red. */
  pending: boolean
  /** Apprentice for the whole week: no target, no RTB, takings are actuals only. */
  noTarget: boolean
}

export async function getBarberWeek(
  week: string,
  siteId?: number,
): Promise<BarberWeekRow[]> {
  const weeks = await getWeeks()
  const prevWeek = prevWeekOf(weeks, week)
  // Before the barber's site deadline, a missing submission is "pending", not
  // "outstanding" — so we don't flag it red.
  const pastDeadlineFor = (siteId: number) => isPastSiteDeadline(siteId, week)

  const barberRows = await db
    .select()
    .from(barbers)
    .where(
      siteId
        ? and(eq(barbers.active, true), eq(barbers.siteId, siteId))
        : eq(barbers.active, true),
    )

  const siteRows = await db.select().from(sites)

  const takingRows = await db
    .select()
    .from(weeklyTakings)
    .where(eq(weeklyTakings.weekEnding, week))

  const prevRows = prevWeek
    ? await db
        .select()
        .from(weeklyTakings)
        .where(eq(weeklyTakings.weekEnding, prevWeek))
    : []

  // Per-barber weekly gross target comes from the plan's brand tier (Mid £50k /
  // Youth £40k / Elite £60k per year, +10%/yr), resolved from the barber's site
  // brand and the current plan year. RTB is the 50% house share. A barber's own
  // stored target overrides it only if it is higher.
  const planYear = new Date(week).getFullYear()
  const timelines = await loadRoleTimelines()

  return barberRows
    .map((b) => {
      const t = takingRows.find((r) => r.barberId === b.id)
      const p = prevRows.find((r) => r.barberId === b.id)
      const revenue = t ? Number(t.total) : 0
      const barberSite = siteRows.find((s) => s.id === b.siteId)
      const visionGrossTarget = perBarberWeeklyRevenue(
        tierForBrand(barberSite?.brand),
        planYear,
      )
      const status = statusFor(timelines, b.id, week)
      const noTarget = status.kind === "apprentice"
      const target = effectiveWeeklyTarget(Math.max(visionGrossTarget, Number(b.targetWeekly)), status)
      const attainmentPct = target > 0 ? (revenue / target) * 100 : 0
      return {
        id: b.id,
        name: b.name,
        role: b.role,
        siteName:
          normalizeSiteName(siteRows.find((s) => s.id === b.siteId)?.name) ??
          "—",
        targetWeekly: target,
        revenue,
        prevRevenue: p ? Number(p.total) : 0,
        attainmentPct,
        // Reported → score it. Not reported and past the site's deadline
        // → red (outstanding). Not reported but still before the deadline →
        // amber/neutral "pending", not a red failure.
        // Apprentices are never scored against a target (and never chased red).
        rag: noTarget ? (t ? "green" : "amber") : t ? ragFromAttainment(attainmentPct) : pastDeadlineFor(b.siteId) ? "red" : "amber",
        cash: t ? Number(t.cash) : 0,
        card: t ? Number(t.card) : 0,
        manager: t?.manager ?? "",
        comments: t?.comments ?? null,
        reported: !!t,
        pending: !t && !pastDeadlineFor(b.siteId),
        noTarget,
      }
    })
    .sort((a, b) => b.revenue - a.revenue)
}

/** A barber's full weekly history. */
export async function getBarberHistory(barberId: number) {
  const rows = await db
    .select()
    .from(weeklyTakings)
    .where(eq(weeklyTakings.barberId, barberId))
    .orderBy(asc(weeklyTakings.weekEnding))
  return rows.map((r) => ({
    week: String(r.weekEnding),
    label: fmtWeek(String(r.weekEnding)),
    total: Number(r.total),
    cash: Number(r.cash),
    card: Number(r.card),
    comments: r.comments,
  }))
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export type ActionRow = {
  id: number
  title: string
  description: string | null
  functionArea: string
  siteName: string | null
  owner: string
  ownerUserId: string | null
  ownerName: string | null
  // Always-safe owner display (never a raw user id); "Unassigned" if none.
  ownerLabel: string
  // RAID classification: "Risk" | "Issue" | "Action".
  entryType: string
  priority: string
  status: string
  rag: Rag
  // True when `rag` is a manual pin; false when auto-calculated.
  ragOverridden: boolean
  dueDate: string | null
  escalated: boolean
  // True when the auto-escalation engine raised it (vs a manual escalation).
  autoEscalated: boolean
  // Human-readable reason the item was escalated, if any.
  escalationReason: string | null
  isRisk: boolean
  // Derived: open (not Closed) with a due date in the past.
  overdue: boolean
  // Whole days past the due date (0 if not overdue / no due date).
  daysOverdue: number
  coOwnerUserIds: string[]
  coOwnerNames: string[]
  externalReference: string | null
  checklist: { label: string; done: boolean; doneBy?: string | null; doneAt?: string | null }[]
  sourceNote: string | null
}

/**
 * Resolve a free-text owner into a friendly label. Better Auth user ids are
 * long opaque tokens; if the owner text is actually one of those (a legacy
 * value), resolve it to the user's name. Returns null if the value is empty.
 */
function friendlyOwner(
  owner: string | null,
  users: { id: string; name: string | null }[],
): string | null {
  const text = (owner ?? "").trim()
  if (!text) return null
  // A Better Auth id is a ~16+ char token with no spaces — never a real label.
  const looksLikeId = !text.includes(" ") && /^[A-Za-z0-9]{16,}$/.test(text)
  if (looksLikeId) {
    return users.find((u) => u.id === text)?.name ?? null
  }
  return text
}

/**
 * Whether a RAID entry is "live" — i.e. an active, accepted item that should
 * count toward area RAG, open counts and the operational agenda. Excludes
 * Closed items and AI-drafted "Proposed" items (which await owner acceptance).
 */
export function isLiveAction(status: string): boolean {
  return status !== "Closed" && status !== "Proposed"
}

/** Days an open action is past its due date (0 if none/closed/future). */
export function computeOverdue(
  dueDate: string | null,
  status: string,
  now: Date = new Date(),
): { overdue: boolean; daysOverdue: number } {
  // Shared definition (lib/numbers-shared.ts): open and due before today (UK).
  const today = londonToday(now)
  const row = { status, dueDate }
  return {
    overdue: isOverdueAction(row, today),
    daysOverdue: daysOverdueOf(row, today),
  }
}

// Function areas that represent the 5x5 expansion plan. Any open item tagged to
// one of these is automatically RED until it is closed — the 5x5 plan is the
// board's top priority, so an unfinished 5x5 item can never read green/amber.
const FIVE_BY_FIVE_AREAS = new Set(["Strategy", "Expansion", "Expansion Strategy"])

/** Whole days since a date (0 if missing/future). */
function daysSince(date: Date | string | null, now: Date = new Date()): number {
  if (!date) return 0
  const d = typeof date === "string" ? new Date(date) : date
  if (Number.isNaN(d.getTime())) return 0
  const diff = now.getTime() - d.getTime()
  return diff <= 0 ? 0 : Math.floor(diff / 86_400_000)
}

/**
 * Compute the effective RAG for an action from its age, priority, KPI flag and
 * the 5x5 (Strategy) rule. Returns the worst applicable colour. A manual
 * `ragOverride` short-circuits everything so leadership can pin a colour.
 *
 * Rules (worst wins), for open (non-Closed) items only:
 *  - Manual override → that colour.
 *  - Closed → green.
 *  - 5x5 / Strategy area → red (top priority, red until done).
 *  - Overdue: High priority red immediately; Medium red after 3 days (amber
 *    before); Low red after 7 days (amber before).
 *  - Age since raised with no resolution: High → amber 7d / red 21d;
 *    Medium → amber 21d / red 45d; Low → amber 45d / red 90d.
 *  - Otherwise green.
 */
export function computeAutoRag(opts: {
  status: string
  priority: string
  functionArea: string
  dueDate: string | null
  createdAt: Date | string | null
  ragOverride?: string | null
  now?: Date
}): Rag {
  const now = opts.now ?? new Date()

  // Manual pin always wins.
  if (opts.ragOverride && ["red", "amber", "green"].includes(opts.ragOverride)) {
    return opts.ragOverride as Rag
  }
  if (opts.status === "Closed") return "green"

  const priority = opts.priority || "Medium"
  let worst: Rag = "green"
  const escalate = (r: Rag) => {
    const rank: Record<Rag, number> = { green: 2, amber: 1, red: 0 }
    if (rank[r] < rank[worst]) worst = r
  }

  // 5x5 expansion plan — red until closed.
  if (FIVE_BY_FIVE_AREAS.has(canonicalAreaKey(opts.functionArea))) {
    escalate("red")
  }

  // Overdue escalation, weighted by priority.
  const { overdue, daysOverdue } = computeOverdue(opts.dueDate, opts.status, now)
  if (overdue) {
    if (priority === "High") escalate("red")
    else if (priority === "Medium") escalate(daysOverdue >= 3 ? "red" : "amber")
    else escalate(daysOverdue >= 7 ? "red" : "amber")
  }

  // Age since raised (the action lingering open), weighted by priority.
  const age = daysSince(opts.createdAt, now)
  const ageThresholds: Record<string, { amber: number; red: number }> = {
    High: { amber: 7, red: 21 },
    Medium: { amber: 21, red: 45 },
    Low: { amber: 45, red: 90 },
  }
  const t = ageThresholds[priority] ?? ageThresholds.Medium
  if (age >= t.red) escalate("red")
  else if (age >= t.amber) escalate("amber")

  return worst
}

export async function getActions(): Promise<ActionRow[]> {
  const siteRows = await db.select().from(sites)
  const userRows = await db
    .select({ id: userTable.id, name: userTable.name })
    .from(userTable)
  const rows = await db.select().from(actions).orderBy(desc(actions.escalated))

  const ragRank: Record<Rag, number> = { red: 0, amber: 1, green: 2 }
  return rows
    .map((a) => {
      const dueDate = a.dueDate ? String(a.dueDate) : null
      const { overdue, daysOverdue } = computeOverdue(dueDate, a.status)
      const ragOverride = a.ragOverride ?? null
      const effectiveRag = computeAutoRag({
        status: a.status,
        priority: a.priority,
        functionArea: a.functionArea,
        dueDate,
        createdAt: a.createdAt,
        ragOverride,
      })
      const ownerName = a.ownerUserId
        ? (userRows.find((u) => u.id === a.ownerUserId)?.name ?? null)
        : null
      return {
        id: a.id,
        title: a.title,
        description: a.description,
        functionArea: a.functionArea,
        siteName: a.siteId
          ? (normalizeSiteName(siteRows.find((s) => s.id === a.siteId)?.name) ??
            null)
          : null,
        owner: a.owner,
        ownerUserId: a.ownerUserId ?? null,
        ownerName,
        // Always-safe display label: never leaks a raw user id. Resolves the
        // assigned user's name first, then a friendly free-text owner (role or
        // name), and as a last resort resolves an id accidentally stored in the
        // owner text back to a name. Falls back to "Unassigned".
        ownerLabel:
          ownerName ??
          friendlyOwner(a.owner, userRows) ??
          "Unassigned",
        entryType: a.entryType ?? "Action",
        priority: a.priority,
        status: a.status,
        rag: effectiveRag,
        // Whether the colour is a manual pin (true) or auto-calculated (false).
        ragOverridden: ragOverride != null,
        dueDate,
        escalated: a.escalated,
        autoEscalated: a.autoEscalated,
        escalationReason: a.escalationReason ?? null,
        isRisk: a.isRisk,
        overdue,
        daysOverdue,
        coOwnerUserIds: a.coOwnerUserIds ?? [],
        coOwnerNames: (a.coOwnerUserIds ?? []).map(
          (id) => userRows.find((u) => u.id === id)?.name ?? "Unknown user",
        ),
        externalReference: a.externalReference ?? null,
        checklist: Array.isArray(a.checklist) ? a.checklist : [],
        sourceNote: a.sourceNote ?? null,
      }
    })
    .sort((a, b) => {
      if (a.status === "Closed" && b.status !== "Closed") return 1
      if (b.status === "Closed" && a.status !== "Closed") return -1
      // Overdue items float to the top, most-overdue first.
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1
      if (a.overdue && b.overdue) return b.daysOverdue - a.daysOverdue
      return ragRank[a.rag] - ragRank[b.rag]
    })
}

// ---------------------------------------------------------------------------
// Functional area reporting
// ---------------------------------------------------------------------------

export type FunctionAreaSummary = {
  key: string
  label: string
  description: string
  ownerRole: string
  accountable: { name: string; title: string; email: string }
  icon: string
  rag: Rag
  total: number
  open: number
  red: number
  amber: number
  escalated: number
  overdue: number
  risks: number
  // Open RAID counts by entry type, for the area cards.
  assumptions: number
  issues: number
  dependencies: number
  /** Every open RAID item of any of the four types. */
  raidOpen: number
  actionItems: number
  // The single worst open action title, for an at-a-glance headline.
  topIssue: string | null
  }

/** Roll up the action register into the canonical functional areas. */
export async function getFunctionAreaSummaries(): Promise<FunctionAreaSummary[]> {
  const all = await getActions()
  const ragRank: Record<Rag, number> = { red: 0, amber: 1, green: 2 }

  return FUNCTION_AREAS.map((area) => {
    const items = all.filter(
      (a) => canonicalAreaKey(a.functionArea) === area.key,
    )
    const open = items.filter((a) => isOpenAction(a.status))
    const red = open.filter((a) => a.rag === "red")
    const amber = open.filter((a) => a.rag === "amber")
    const escalated = open.filter((a) => a.escalated)
    const overdue = open.filter((a) => a.overdue)
    const raid = countOpenRaid(open)
    const actionItems = open.filter((a) => raidKind(a) === null)

    // Worst-status roll-up across open items; no open items = green.
    const rag: Rag =
      red.length > 0 ? "red" : amber.length > 0 ? "amber" : "green"

    const topIssue =
      [...open].sort((a, b) => ragRank[a.rag] - ragRank[b.rag])[0]?.title ??
      null

    return {
      key: area.key,
      label: area.label,
      description: area.description,
      ownerRole: area.ownerRole,
      accountable: area.accountable,
      icon: area.icon,
      rag,
      total: items.length,
      open: open.length,
      red: red.length,
      amber: amber.length,
      escalated: escalated.length,
      overdue: overdue.length,
      risks: raid.Risk,
      assumptions: raid.Assumption,
      issues: raid.Issue,
      dependencies: raid.Dependency,
      raidOpen: raid.total,
      actionItems: actionItems.length,
      topIssue,
    }
  })
}

/** All actions belonging to a single functional area (for the detail page). */
export async function getFunctionAreaActions(
  areaKey: string,
): Promise<ActionRow[]> {
  const all = await getActions()
  return all.filter((a) => canonicalAreaKey(a.functionArea) === areaKey)
}

// ---------------------------------------------------------------------------
// Weekly KPI framework — every functional area is scored against its KPIs and
// rolled up (weighted) to a per-area RAG, then to a single overall business
// RAG using the "weighted score band" industry logic.
// ---------------------------------------------------------------------------

export type KpiResult = {
  code: string
  name: string
  unit: string
  value: number | null
  green: number
  amber: number
  direction: "higher_better" | "lower_better"
  weight: number
  rag: Rag
  help: string
  entered: boolean
  // Named accountable owner for this KPI (falls back to the role label).
  owner: string
  // Strict two-band (green/red) scoring — used by the social-post cadence KPIs.
  noAmber?: boolean
  // Platform label for social-post/rating KPIs (Instagram, Google, …).
  platform?: string
}

export type AreaScore = {
  key: string
  label: string
  icon: string
  ownerRole: string
  weight: number
  rag: Rag
  pct: number
  source: "operational" | "manual"
  detail: string
  kpis: KpiResult[]
  // Present only for per-site areas (Marketing & Social): the KPI grid split
  // out by site so the UI can show which site is dragging the area.
  sites?: SiteMarketingResults[]
}

export type BusinessScorecard = {
  week: string
  overallRag: Rag
  overallPct: number
  areas: AreaScore[]
}

/** Map KPI code -> kpis.id for joining manual weekly values. */
async function kpiIdByCode(): Promise<Map<string, number>> {
  const rows = await db.select({ id: kpis.id, code: kpis.code }).from(kpis)
  return new Map(rows.map((r) => [r.code, r.id]))
}

/** Manually-entered KPI results (HR, Marketing) for a given week. */
export async function getManualKpiResults(
  areaKey: string,
  week: string,
): Promise<KpiResult[]> {
  const defs = kpisForArea(areaKey)
  if (defs.length === 0) return []

  const idMap = await kpiIdByCode()
  const ids = defs.map((d) => idMap.get(d.code)).filter(Boolean) as number[]

  const rows =
    ids.length > 0
      ? await db
          .select()
          .from(kpiValues)
          .where(
            and(
              eq(kpiValues.period, week),
              inArray(kpiValues.kpiId, ids),
            ),
          )
      : []

  // Training's free-haircut target scales with that week's learner count
  // (3 per learner = apprentice + private), summed across academy sites.
  let learners = 0
  if (areaKey === "Training") {
    const trainRows = await db
      .select({
        priv: trainingWeeks.privateLearners,
        app: trainingWeeks.apprentices,
      })
      .from(trainingWeeks)
      .where(eq(trainingWeeks.weekEnding, week))
    learners = trainRows.reduce((a, r) => a + r.priv + r.app, 0)
  }

  return defs.map((def) => {
    const scored = effectiveKpiDef(def, areaKey === "Training" ? learners : undefined)
    const id = idMap.get(def.code)
    const row = rows.find((r) => r.kpiId === id)
    return toKpiResult(scored, row ? { value: String(row.value) } : undefined)
  })
}

export type SiteMarketingResults = {
  siteId: number
  siteName: string
  brand: string | null
  siteType: string | null
  kpis: KpiResult[]
}

/** Map a KPI def + stored row into a scored KpiResult. */
function toKpiResult(def: KpiDef, row: { value: string } | undefined): KpiResult {
  const entered = !!row
  const value = entered ? Number(row!.value) : null
  const rag: Rag = entered ? scoreKpi(def, value!) : "red"
  return {
    code: def.code,
    name: def.name,
    unit: def.unit,
    value,
    green: def.green,
    amber: def.amber,
    direction: def.direction,
    weight: def.weight,
    rag,
    help: def.help,
    entered,
    owner: def.owner?.trim() || def.ownerRole,
    noAmber: def.noAmber,
    platform: def.platform,
  }
}

/**
 * Per-SITE Marketing/social KPI results for a week. Each participating site
 * (barbershops + the Training Academy) reports its own platform posts and
 * ratings (or, for the academy, posts + free haircuts). Any KPI not entered for
 * a site is scored red, so Marketing can only read green when every site hits
 * every measure. The free-haircut target scales to that week's learner count.
 */
export async function getMarketingResultsBySite(
  week: string,
): Promise<SiteMarketingResults[]> {
  const siteRows = await getSiteWeek(week)
  const sites = siteRows.filter((s) => isMarketingSite(s))
  if (sites.length === 0) return []

  const idMap = await kpiIdByCode()
  const marketingIds = Array.from(idMap.entries())
    .filter(([code]) => code.startsWith("mkt_"))
    .map(([, id]) => id)

  const rows =
    marketingIds.length > 0
      ? await db
          .select()
          .from(kpiValues)
          .where(
            and(eq(kpiValues.period, week), inArray(kpiValues.kpiId, marketingIds)),
          )
      : []

  return sites.map((s) => {
    const defs = marketingKpisForSite(s)
    const kpis = defs.map((def) => {
      const id = idMap.get(def.code)
      const row = rows.find((r) => r.kpiId === id && r.siteId === s.id)
      return toKpiResult(def, row)
    })
    return {
      siteId: s.id,
      siteName: normalizeSiteName(s.name),
      brand: s.brand,
      siteType: s.siteType,
      kpis,
    }
  })
}

/**
 * Build the full business scorecard for a week: a RAG + score for every
 * functional area (operational areas derived from live data, HR/Marketing from
 * weekly KPI entry) and the weighted overall business RAG.
 */
export async function getBusinessScorecard(
  week: string,
): Promise<BusinessScorecard> {
  const siteRows = await getSiteWeek(week)
  const revenue = await getGroupRevenueBreakdown(week)
  const shops = siteRows.filter((s) => s.siteType !== "training")
  const academies = siteRows.filter((s) => s.siteType === "training")

  // ---- Operational areas (derived) --------------------------------------
  // Group capacity = total headcount across all shops / total chair capacity.
  // RAG: green at/above capacity, amber within 10% under, red below.
  const groupHeadcount = shops.reduce((a, s) => a + s.activeBarbers, 0)
  const groupChairs = shops.reduce((a, s) => a + s.chairCapacity, 0)
  const capacityRag = ragForUtilisation(groupHeadcount, groupChairs)
  const rtbRag = rollUpRag(shops.map((s) => s.rtbRag))
  const subletRag = ragForSublet(revenue.subletRevenue, revenue.subletTarget)
  const trainingRag = rollUpRag(academies.map((s) => s.trainingRag))

  const capPct = groupChairs > 0 ? Math.round((groupHeadcount / groupChairs) * 100) : 0
  const rtbPct = ragPct(rtbRag)
  const subletPct =
    revenue.subletTarget > 0
      ? Math.round((revenue.subletRevenue / revenue.subletTarget) * 100)
      : ragPct(subletRag)
  const trainingPct = ragPct(trainingRag)

  const opAreas: AreaScore[] = [
    {
      key: "Capacity",
      label: "Capacity & Utilisation",
      icon: "Armchair",
      ownerRole: "Operations",
      weight: AREA_WEIGHTS.Capacity,
      rag: capacityRag,
      pct: capPct,
      source: "operational",
      detail: `${groupHeadcount} headcount across ${groupChairs} chairs (${capPct}%)`,
      kpis: [],
    },
    {
      key: "RTB",
      label: "Revenue To Business",
      icon: "Banknote",
      ownerRole: "Finance",
      weight: AREA_WEIGHTS.RTB,
      rag: rtbRag,
      pct: rtbPct,
      source: "operational",
      detail: `${fmtGBP(shops.reduce((a, s) => a + s.rtbActual, 0))} rent vs ${fmtGBP(shops.reduce((a, s) => a + s.rtbExpected, 0))} expected`,
      kpis: [],
    },
    {
      key: "Subletting",
      label: "Subletting",
      icon: "Building2",
      ownerRole: "Operations",
      weight: AREA_WEIGHTS.Subletting,
      rag: subletRag,
      pct: subletPct,
      source: "operational",
      detail: `${fmtGBP(revenue.subletRevenue)} vs ${fmtGBP(revenue.subletTarget)} target`,
      kpis: [],
    },
    {
      key: "Training",
      label: "Training & Academy",
      icon: "GraduationCap",
      ownerRole: "Training Lead",
      weight: AREA_WEIGHTS.Training,
      rag: trainingRag,
      pct: trainingPct,
      source: "operational",
      detail: `${fmtGBP(revenue.trainingRevenue)} training income`,
      kpis: [],
    },
  ]

  // ---- Manual KPI areas (HR, Marketing) ---------------------------------
  const manualAreas: AreaScore[] = []
  for (const areaKey of ["HR", "Marketing"]) {
    const areaCfg = FUNCTION_AREAS.find((a) => a.key === areaKey)

    if (areaKey === "Marketing") {
      // Per-site area: score every site × KPI cell. Un-entered cells are
      // already red, so Marketing can only read green when every site hits
      // every measure. The roll-up spans all cells across all sites.
      const marketingSites = await getMarketingResultsBySite(week)
      const allCells = marketingSites.flatMap((s) => s.kpis)
      const enteredCells = allCells.filter((k) => k.entered)
      const roll = rollUpWeighted(
        allCells.map((k) => ({ item: k.rag, weight: k.weight }) as WeightedRag),
      )
      const sitesReporting = marketingSites.filter((s) =>
        s.kpis.some((k) => k.entered),
      ).length
      manualAreas.push({
        key: areaKey,
        label: areaCfg?.label ?? areaKey,
        icon: areaCfg?.icon ?? "Activity",
        ownerRole: areaCfg?.ownerRole ?? "",
        weight: AREA_WEIGHTS[areaKey] ?? 1,
        rag: enteredCells.length === 0 ? "red" : roll.rag,
        pct: enteredCells.length === 0 ? 0 : roll.pct,
        source: "manual",
        detail: `${sitesReporting}/${marketingSites.length} sites · ${enteredCells.length}/${allCells.length} KPIs reported`,
        kpis: allCells,
        sites: marketingSites,
      })
      continue
    }

    const kpiResults = await getManualKpiResults(areaKey, week)
    // Roll up ALL catalogued KPIs (not just entered ones): a KPI with no entry
    // is already scored red, so the area cannot read green unless every
    // required KPI has actually been entered AND met.
    const roll = rollUpWeighted(
      kpiResults.map((k) => ({ item: k.rag, weight: k.weight }) as WeightedRag),
    )
    const entered = kpiResults.filter((k) => k.entered)
    const allEntered =
      kpiResults.length > 0 && entered.length === kpiResults.length
    manualAreas.push({
      key: areaKey,
      label: areaCfg?.label ?? areaKey,
      icon: areaCfg?.icon ?? "Activity",
      ownerRole: areaCfg?.ownerRole ?? "",
      weight: AREA_WEIGHTS[areaKey] ?? 1,
      // If no data entered yet this week, the area is red (not reported).
      rag: entered.length === 0 ? "red" : roll.rag,
      pct: entered.length === 0 ? 0 : roll.pct,
      source: "manual",
      detail: allEntered
        ? `${entered.length}/${kpiResults.length} KPIs reported`
        : `${entered.length}/${kpiResults.length} KPIs reported — awaiting input`,
      kpis: kpiResults,
    })
  }

  const areas = [...opAreas, ...manualAreas]

  // ---- Actions-scored areas (Strategy) ----------------------------------
  // Areas with no operational feed and no weekly KPI catalogue are scored
  // straight from their open action register: any open red = red, else any
  // open amber = amber, else green. Keeps director-level work (Expansion
  // Strategy) interlocked into the overall business RAG.
  const allActions = await getActions()
  for (const areaKey of ACTIONS_SCORED_AREAS) {
    const areaCfg = FUNCTION_AREAS.find((a) => a.key === areaKey)
    const items = allActions.filter(
      (a) => canonicalAreaKey(a.functionArea) === areaKey,
    )
    const open = items.filter((a) => isLiveAction(a.status))
    const red = open.filter((a) => a.rag === "red").length
    const amber = open.filter((a) => a.rag === "amber").length
    const areaRag: Rag = red > 0 ? "red" : amber > 0 ? "amber" : "green"
    const closed = items.length - open.length
    areas.push({
      key: areaKey,
      label: areaCfg?.label ?? areaKey,
      icon: areaCfg?.icon ?? "Activity",
      ownerRole: areaCfg?.ownerRole ?? "",
      weight: AREA_WEIGHTS[areaKey] ?? 1,
      rag: areaRag,
      pct: ragPct(areaRag),
      source: "manual",
      detail:
        items.length === 0
          ? "No strategic items logged"
          : `${closed}/${items.length} milestones complete · ${open.length} open`,
      kpis: [],
    })
  }

  // ---- Overall business RAG (weighted score band) -----------------------
  const overall = rollUpWeighted(
    areas.map((a) => ({ item: a.rag, weight: a.weight }) as WeightedRag),
  )

  return {
    week,
    overallRag: overall.rag,
    overallPct: overall.pct,
    areas,
  }
}

/** Approximate a percentage from a RAG band, for areas scored qualitatively. */
function ragPct(rag: Rag): number {
  return rag === "green" ? 100 : rag === "amber" ? 70 : 35
}

/** Company users who can be assigned as a risk/action owner. */
export type AssignableOwner = { id: string; name: string; email: string }
export async function getAssignableOwners(): Promise<AssignableOwner[]> {
  const rows = await db
    .select({
      id: userTable.id,
      name: userTable.name,
      email: userTable.email,
      canViewDashboard: userTable.canViewDashboard,
    })
    .from(userTable)
    .orderBy(userTable.name)
  return rows
    .filter((u) => u.canViewDashboard)
    .map((u) => ({ id: u.id, name: u.name, email: u.email }))
}

// ---------------------------------------------------------------------------
// Operational meeting register (Cosmin) — every action being undertaken
// ---------------------------------------------------------------------------

export type RiskOwnerGroup = {
  ownerName: string
  ownerUserId: string | null
  risks: ActionRow[]
}

export type RiskRegister = {
  total: number
  open: number
  unassigned: number
  riskCount: number
  groups: RiskOwnerGroup[]
}

/**
 * Every live action (anything not closed) grouped by its assigned owner — the
 * working agenda for Cosmin's weekly operational meeting. Each item is editable
 * (owner, RAG, status, risk flag) and writes back to the shared action
 * register. Unassigned actions are grouped last.
 */
export async function getRiskRegister(): Promise<RiskRegister> {
  const all = await getActions()
  const live = all.filter((a) => isLiveAction(a.status))
  const open = live.filter((r) => r.status === "Open").length
  const unassigned = live.filter((r) => !r.ownerUserId).length
  const riskCount = live.filter((r) => r.isRisk).length

  const byOwner = new Map<string, RiskOwnerGroup>()
  for (const r of live) {
    const key = r.ownerUserId ?? "__unassigned__"
    const name = r.ownerUserId ? r.ownerLabel : "Unassigned"
    if (!byOwner.has(key)) {
      byOwner.set(key, {
        ownerName: name,
        ownerUserId: r.ownerUserId,
        risks: [],
      })
    }
    byOwner.get(key)!.risks.push(r)
  }

  const groups = [...byOwner.values()].sort((a, b) => {
    if (!a.ownerUserId) return 1
    if (!b.ownerUserId) return -1
    return a.ownerName.localeCompare(b.ownerName)
  })

  return { total: live.length, open, unassigned, riskCount, groups }
}

// ---------------------------------------------------------------------------
// Data entry helpers
// ---------------------------------------------------------------------------

export type DataEntryBarber = {
  id: number
  name: string
  role: string
  targetWeekly: number
  // The barber's current base site, confirmed weekly on submission.
  siteId: number
  cash: number
  card: number
  cashRent: number
  cardRent: number
  manager: string
  transferCompleted: boolean
  comments: string | null
  reported: boolean
  /** Target/RTB status for this week (apprentice = none, partial = promoted mid-week). */
  targetStatus: WeekTargetStatus
}

export type SiteOption = { id: number; name: string }

export type DataEntrySite = {
  id: number
  name: string
  location: string
  barbers: DataEntryBarber[]
}

/** All active barbers grouped by site, pre-filled with the given week's takings.
 *  When `onlyBarberId` is provided, the result is scoped to just that barber —
 *  used so a logged-in barber only ever sees their own entry card. */
export async function getDataEntrySites(
  week: string,
  onlyBarberId?: number,
): Promise<DataEntrySite[]> {
  const siteRows = await db.select().from(sites).orderBy(sites.name)
  // Percentage-arrangement people (e.g. sublet holders not flagged active) are
  // captured exactly like barbers: the % is applied to their confirmed takings.
  const { percentageCaptureBarberIds } = await import("@/lib/contracts/arrangements")
  const pctIds = await percentageCaptureBarberIds(week).catch(() => [] as number[])
  const inScope = pctIds.length ? or(eq(barbers.active, true), inArray(barbers.id, pctIds)) : eq(barbers.active, true)
  const barberRows = await db
    .select()
    .from(barbers)
    .where(onlyBarberId ? and(inScope, eq(barbers.id, onlyBarberId)) : inScope)
    .orderBy(asc(barbers.name))
  const takingRows = await db
    .select()
    .from(weeklyTakings)
    .where(eq(weeklyTakings.weekEnding, week))

  // When scoped to a single barber, only surface the site(s) that barber
  // actually belongs to — never the names/structure of other sites.
  const scopedSiteRows = onlyBarberId
    ? siteRows.filter((s) => barberRows.some((b) => b.siteId === s.id))
    : siteRows
  const timelines = await loadRoleTimelines()

  return scopedSiteRows.map((s) => ({
    id: s.id,
    name: normalizeSiteName(s.name),
    location: s.location,
    barbers: barberRows
      .filter((b) => b.siteId === s.id)
      .map((b) => {
        const t = takingRows.find((r) => r.barberId === b.id)
        const targetStatus = statusFor(timelines, b.id, week)
        return {
          id: b.id,
          name: b.name,
          role: b.role,
          targetWeekly: effectiveWeeklyTarget(Number(b.targetWeekly), targetStatus),
          targetStatus,
          siteId: b.siteId,
          cash: t ? Number(t.cash) : 0,
          card: t ? Number(t.card) : 0,
          cashRent: t ? Number(t.cashRent) : 0,
          cardRent: t ? Number(t.cardRent) : 0,
          manager: t?.manager ?? "",
          transferCompleted: t?.transferCompleted ?? true,
          comments: t?.comments ?? null,
          reported: !!t,
        }
      }),
  }))
}

/** All sites as lightweight options for the weekly location confirmation. */
export async function getSiteOptions(): Promise<SiteOption[]> {
  const rows = await db
    .select({ id: sites.id, name: sites.name })
    .from(sites)
    .orderBy(sites.name)
  return rows.map((r) => ({ ...r, name: normalizeSiteName(r.name) }))
}

/**
 * Weeks offered in the data-entry picker. Barbers record figures for the week
 * that has just ended, so we only ever offer the current reporting week and
 * recent PAST weeks — never future Saturdays. Offering future weeks is what
 * previously let this-week figures leak onto w/e 20 Jun / 27 Jun.
 */
export async function getEntryWeeks(): Promise<string[]> {
  const existing = await getWeeks()
  const current = currentWeekEnding()
  const set = new Set(existing)

  // Always include the current reporting week so it can be submitted even
  // before any takings exist for it.
  set.add(current)

  // Never offer a week later than the current reporting week.
  const weeks = Array.from(set).filter((w) => w <= current)

  return weeks.sort((a, b) => (a < b ? 1 : -1))
}

// ---------------------------------------------------------------------------
// Subletting KPI (chair/room rent income per site)
// ---------------------------------------------------------------------------

export type SubletWeek = {
  siteId: number
  siteName: string
  week: string
  amount: number
  target: number
  attainmentPct: number
  rag: Rag
  recordedBy: string | null
  notes: string | null
  reported: boolean
}

/** The subletting figure for a single site + week (defaults if none yet). */
export async function getSubletForSiteWeek(
  siteId: number,
  week: string,
): Promise<SubletWeek | null> {
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId))
  if (!site) return null

  const [row] = await db
    .select()
    .from(sublettingTakings)
    .where(
      and(
        eq(sublettingTakings.siteId, siteId),
        eq(sublettingTakings.weekEnding, week),
      ),
    )

  const target = row ? Number(row.target) : SUBLET_WEEKLY_TARGET
  const amount = row ? Number(row.amount) : 0
  return {
    siteId,
    siteName: normalizeSiteName(site.name),
    week,
    amount,
    target,
    attainmentPct: target > 0 ? (amount / target) * 100 : 0,
    rag: row ? ragForSublet(amount, target) : "red",
    recordedBy: row?.recordedBy ?? null,
    notes: row?.notes ?? null,
    reported: !!row,
  }
}

/** A site's full subletting history, oldest first. */
export async function getSubletHistory(siteId: number) {
  const rows = await db
    .select()
    .from(sublettingTakings)
    .where(eq(sublettingTakings.siteId, siteId))
    .orderBy(asc(sublettingTakings.weekEnding))
  return rows.map((r) => {
    const amount = Number(r.amount)
    const target = Number(r.target)
    return {
      week: String(r.weekEnding),
      label: fmtWeek(String(r.weekEnding)),
      amount,
      target,
      rag: ragForSublet(amount, target),
    }
  })
}

// ---------------------------------------------------------------------------
// Capacity / utilisation + Revenue-To-Business (£500 per barber) KPIs
// ---------------------------------------------------------------------------

export type CapacityKpis = {
  siteId: number
  siteType: string
  // Chair utilisation
  activeBarbers: number
  rtbBarbers: number
  chairCapacity: number
  utilisationPct: number
  utilisationRag: Rag
  vacantChairs: number
  // Revenue To Business (barbers x ��500)
  rtbPerBarber: number
  rtbExpected: number
  rtbActual: number
  rtbAttainmentPct: number
  rtbRag: Rag
  rtbReported: boolean
  // Training (academy sites)
  learnerCapacity: number
  apprenticeCapacity: number
  privateLearners: number
  apprentices: number
  trainingRag: Rag
  trainingReported: boolean
}

/**
 * Capacity-based KPIs for a single site + week:
 *  - chair utilisation (active barbers vs capacity)
 *  - Revenue-To-Business (sum of rent returned vs barbers x £500)
 *  - training throughput (learners/apprentices vs weekly capacity)
 */
export async function getCapacityKpis(
  siteId: number,
  week: string,
): Promise<CapacityKpis | null> {
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId))
  if (!site) return null

  const [barberAgg] = await db
    .select({ c: sql<number>`count(*)` })
    .from(barbers)
    .where(and(eq(barbers.siteId, siteId), eq(barbers.active, true)))
  const activeBarbers = Number(barberAgg?.c ?? 0)

  const chairCapacity = site.chairCapacity ?? 0
  // Sites such as F.AF confirm a headcount rather than entering per-barber
  // records, so use the greater of barber rows and confirmed headcount as the
  // number of staffed barbers. Chair utilisation is then capped at the chair
  // capacity — a shop can't be more than 100% utilised even if it carries more
  // barbers than chairs (e.g. LTZ Soresby with 10 barbers across 8 chairs).
  const staffedBarbers = Math.max(activeBarbers, await getSiteHeadcount(siteId))
  const staffedChairs = Math.min(staffedBarbers, chairCapacity || staffedBarbers)
  const utilisationPct =
    chairCapacity > 0 ? (staffedChairs / chairCapacity) * 100 : 0

  // RTB actual = rent returned to the business this week (cash + card rent).
  const [rentAgg] = await db
    .select({
      rent: sql<number>`coalesce(sum(${weeklyTakings.cashRent} + ${weeklyTakings.cardRent}), 0)`,
      reporting: sql<number>`count(distinct ${weeklyTakings.barberId})`,
    })
    .from(weeklyTakings)
    .where(
      and(
        eq(weeklyTakings.siteId, siteId),
        eq(weeklyTakings.weekEnding, week),
      ),
    )
  const rtbActual = Number(rentAgg?.rent ?? 0)
  const rtbReported = Number(rentAgg?.reporting ?? 0) > 0
  // Expected RTB comes from the single shared source so the site page agrees
  // with the dashboard and the Governance RTB action.
  const { rtbHeadcount: rtbBarbers, perBarber: rtbPerBarber, expected: rtbExpected } =
    await getSiteRtbTarget(siteId, week)

  // Training throughput for the week (academy sites only).
  const [tw] = await db
    .select()
    .from(trainingWeeks)
    .where(
      and(
        eq(trainingWeeks.siteId, siteId),
        eq(trainingWeeks.weekEnding, week),
      ),
    )
  const privateLearners = tw ? Number(tw.privateLearners) : 0
  const apprentices = tw ? Number(tw.apprentices) : 0

  // Before the site's own deadline (closing + 2h on its last working day), a
  // site that hasn't reported yet is "awaited" (amber), not a red failure.
  const pastDeadline = isPastSiteDeadline(siteId, week)

  return {
    siteId,
    siteType: site.siteType ?? "barbershop",
    activeBarbers: staffedChairs,
    rtbBarbers,
    chairCapacity,
    utilisationPct,
    utilisationRag: ragForUtilisation(staffedChairs, chairCapacity),
    vacantChairs: Math.max(0, chairCapacity - staffedChairs),
    rtbPerBarber,
    rtbExpected,
    rtbActual,
    rtbAttainmentPct: rtbExpected > 0 ? (rtbActual / rtbExpected) * 100 : 0,
    rtbRag: rtbReported
      ? ragForRtb(rtbActual, rtbExpected)
      : pastDeadline
        ? "red"
        : "amber",
    rtbReported,
    learnerCapacity: site.learnerCapacity ?? 0,
    apprenticeCapacity: site.apprenticeCapacity ?? 0,
    privateLearners,
    apprentices,
    trainingRag: tw
      ? ragForTraining(
          privateLearners,
          site.learnerCapacity ?? 0,
          apprentices,
          site.apprenticeCapacity ?? 0,
        )
      : pastDeadline
        ? "red"
        : "amber",
    trainingReported: !!tw,
  }
}

/** Training-academy sites with their KPIs for the given week (for the Weekly
 *  Input page so training can be entered alongside takings). */
export async function getTrainingSitesForWeek(
  week: string,
): Promise<
  {
    id: number
    name: string
    kpis: CapacityKpis
    entered: boolean
    confirmed: boolean
    confirmedBy: string | null
  }[]
> {
  const rows = await db
    .select({ id: sites.id, name: sites.name })
    .from(sites)
    .where(eq(sites.siteType, "training"))
    .orderBy(sites.name)

  const out: {
    id: number
    name: string
    kpis: CapacityKpis
    entered: boolean
    confirmed: boolean
    confirmedBy: string | null
  }[] = []
  for (const r of rows) {
    const kpis = await getCapacityKpis(r.id, week)
    if (!kpis) continue
    const [tw] = await db
      .select({
        confirmed: trainingWeeks.confirmed,
        confirmedBy: trainingWeeks.confirmedBy,
      })
      .from(trainingWeeks)
      .where(
        and(eq(trainingWeeks.siteId, r.id), eq(trainingWeeks.weekEnding, week)),
      )
    out.push({
      id: r.id,
      name: normalizeSiteName(r.name),
      kpis,
      entered: Boolean(tw),
      confirmed: Boolean(tw?.confirmed),
      confirmedBy: tw?.confirmedBy ?? null,
    })
  }
  return out
}

// Whether a single training site has entered + confirmed the given week.
/** Total academy learners (private + apprentices) for a week — drives the
 *  dynamic free-haircut target (3 per learner). */
export async function getTrainingLearnerCount(week: string): Promise<number> {
  const rows = await db
    .select({
      priv: trainingWeeks.privateLearners,
      app: trainingWeeks.apprentices,
    })
    .from(trainingWeeks)
    .where(eq(trainingWeeks.weekEnding, week))
  return rows.reduce((a, r) => a + r.priv + r.app, 0)
}

/** Mario's weekly marketing/social sign-off status for a week. */
export async function getMarketingConfirmation(
  week: string,
): Promise<{ confirmed: boolean; confirmedBy: string | null; confirmedAt: Date | null }> {
  const [row] = await db
    .select({
      confirmed: marketingConfirmations.confirmed,
      confirmedByName: marketingConfirmations.confirmedByName,
      confirmedAt: marketingConfirmations.confirmedAt,
    })
    .from(marketingConfirmations)
    .where(eq(marketingConfirmations.weekEnding, week))
  return {
    confirmed: Boolean(row?.confirmed),
    confirmedBy: row?.confirmedByName ?? null,
    confirmedAt: row?.confirmedAt ?? null,
  }
}

export async function getTrainingConfirmation(
  siteId: number,
  week: string,
): Promise<{
  entered: boolean
  confirmed: boolean
  confirmedBy: string | null
  learners: number
}> {
  const [tw] = await db
    .select({
      confirmed: trainingWeeks.confirmed,
      confirmedBy: trainingWeeks.confirmedBy,
      privateLearners: trainingWeeks.privateLearners,
      apprentices: trainingWeeks.apprentices,
    })
    .from(trainingWeeks)
    .where(
      and(eq(trainingWeeks.siteId, siteId), eq(trainingWeeks.weekEnding, week)),
    )
  return {
    entered: Boolean(tw),
    confirmed: Boolean(tw?.confirmed),
    confirmedBy: tw?.confirmedBy ?? null,
    learners: tw ? tw.privateLearners + tw.apprentices : 0,
  }
}

// ---------------------------------------------------------------------------
// Profit-split (barber vs business %) — secure owner-only area
// ---------------------------------------------------------------------------

export type BarberSplitRow = {
  id: number
  name: string
  role: string
  siteId: number
  siteName: string
  barberPct: number | null
  effectiveBarberPct: number
  businessPct: number
  splitSetBy: string | null
  splitSetAt: string | null
  hasData: boolean
  weekTakings: number
  reviewedThisWeek: boolean
  // RTB card cap (£) + discrepancy thresholds. cap always has a value (default
  // 200); thresholds are null when using the system default.
  cardRtbCap: number
  swingThresholdPct: number | null
  expectedWorkingDays: number | null
}

/**
 * All active barbers with their profit-split %, joined to the given week's
 * takings. `hasData` is true once a barber has loaded takings (so the split
 * can be set); `reviewedThisWeek` is true when the split was confirmed during
 * the current reporting week.
 */
export async function getBarberSplits(week: string): Promise<BarberSplitRow[]> {
  const siteRows = await db.select().from(sites)
  const barberRows = await db
    .select()
    .from(barbers)
    .where(eq(barbers.active, true))
    .orderBy(asc(barbers.name))
  const takingRows = await db
    .select()
    .from(weeklyTakings)
    .where(eq(weeklyTakings.weekEnding, week))

  // Any week of takings means the barber has loaded data at least once.
  const everReported = await db
    .select({ barberId: weeklyTakings.barberId })
    .from(weeklyTakings)
    .groupBy(weeklyTakings.barberId)
  const reportedSet = new Set(everReported.map((r) => r.barberId))

  return barberRows.map((b) => {
    const pct = b.barberPct == null ? null : Number(b.barberPct)
    const eff = effectiveBarberPct(pct)
    const t = takingRows.find((r) => r.barberId === b.id)
    const setAt = b.splitSetAt ? new Date(b.splitSetAt) : null
    return {
      id: b.id,
      name: b.name,
      role: b.role,
      siteId: b.siteId,
      siteName:
        normalizeSiteName(siteRows.find((s) => s.id === b.siteId)?.name) ?? "—",
      barberPct: pct,
      effectiveBarberPct: eff,
      businessPct: 100 - eff,
      splitSetBy: b.splitSetBy ?? null,
      splitSetAt: setAt ? setAt.toISOString() : null,
      hasData: reportedSet.has(b.id),
      weekTakings: t ? Number(t.total) : 0,
      reviewedThisWeek: setAt
        ? setAt >= new Date(`${week}T00:00:00`)
        : false,
      cardRtbCap: b.cardRtbCap == null ? 160 : Number(b.cardRtbCap),
      swingThresholdPct:
        b.swingThresholdPct == null ? null : Number(b.swingThresholdPct),
      expectedWorkingDays:
        b.expectedWorkingDays == null ? null : Number(b.expectedWorkingDays),
    }
  })
}

export type AdminBarber = {
  id: number
  name: string
  role: string
  hasData: boolean
  siteId: number
}

export type AdminSiteOption = { id: number; name: string }

export type BarberSiteGroup = {
  siteId: number
  siteName: string
  siteType: string
  barbers: AdminBarber[]
}

/**
 * All active barbers grouped by site, for the Barbers admin tab. `hasData`
 * flags whether the barber has ever loaded takings (so an accidental removal of
 * someone with history is clearly signposted).
 */
export async function getActiveBarbersBySite(): Promise<BarberSiteGroup[]> {
  const siteRows = await db.select().from(sites).orderBy(asc(sites.name))
  const barberRows = await db
    .select()
    .from(barbers)
    .where(eq(barbers.active, true))
    .orderBy(asc(barbers.name))
  const everReported = await db
    .select({ barberId: weeklyTakings.barberId })
    .from(weeklyTakings)
    .groupBy(weeklyTakings.barberId)
  const reportedSet = new Set(everReported.map((r) => r.barberId))

  return siteRows.map((s) => ({
    siteId: s.id,
    siteName: normalizeSiteName(s.name),
    siteType: s.siteType,
    barbers: barberRows
      .filter((b) => b.siteId === s.id)
      .map((b) => ({
        id: b.id,
        name: b.name,
        role: b.role,
        hasData: reportedSet.has(b.id),
        siteId: b.siteId,
      })),
  }))
}
