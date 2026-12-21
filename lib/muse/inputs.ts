import "server-only"
import {
  getActions,
  getBarberWeek,
  getGroupSummary,
  getGroupTrend,
  getLeadershipDefaultWeek,
  getSiteWeek,
  getWeeks,
  getAssignableOwners,
  isLiveAction,
} from "@/lib/data"
import { getPlanProgress } from "@/lib/vision"
import { loadFeedsOverview } from "@/lib/feeds/loader"
import type { DerivedKpi, KpiFreshness } from "@/lib/feeds/kpi-shared"
import { loadRaid } from "@/lib/raid/store"
import { isLive } from "@/lib/raid/raid-shared"
import { FUNCTION_AREAS } from "@/lib/function-areas"
import { buildFactPack, type BridgeSpec, type FactArea, type FactFreshness, type FactInput, type FactPack } from "@/lib/muse/fact-pack-shared"
import type { RaidFocusInput, OpenItem } from "@/lib/muse/loop-shared"
import { loadLoopbackFactInputs } from "@/lib/recruitment/loopback-facts"

export type SourceStatus = { source: string; ok: boolean }

export type MuseInputs = {
  pack: FactPack
  owners: string[]
  openItems: OpenItem[]
  raidFocus: RaidFocusInput[]
  sources: SourceStatus[]
}

const FRESHNESS: Record<KpiFreshness, FactFreshness> = {
  live: "live",
  fresh: "fresh",
  manual: "manual",
  stale: "stale",
  failing: "stale",
  "manual-expired": "stale",
  "awaiting-data": "missing",
  "not-connected": "missing",
  "no-source": "missing",
}

const FEED_AREA: Record<string, FactArea> = {
  customer: "Customer",
  training: "Training",
  people: "People",
  ops: "Operations",
  strategy: "Plan",
}

const LEVEL = { low: 1, medium: 2, high: 3, critical: 4 } as const

async function settle<T>(source: string, p: Promise<T>, sources: SourceStatus[]): Promise<T | null> {
  try {
    const v = await p
    sources.push({ source, ok: true })
    return v
  } catch {
    sources.push({ source, ok: false })
    return null
  }
}

function feedFact(k: DerivedKpi, area: FactArea, keyOverride?: string, labelOverride?: string): FactInput {
  return {
    key: keyOverride ?? `feed.${k.key}`,
    area,
    scope: { kind: "group" },
    label: labelOverride ?? k.label,
    unit: k.format === "pct" ? "pct" : k.format === "rating" ? "rating" : k.format === "decimal" ? "ratio" : "count",
    actual: k.value,
    previous: k.previous,
    better: k.better,
    period: "last 7 days",
    source: k.sourceLabel,
    recordIds: k.refs,
    asOf: k.asOf,
    freshness: FRESHNESS[k.freshness],
    note: k.note,
  }
}

/** Read-only: every call below is an existing SELECT-only loader. */
export async function loadMuseInputs(nowMs = Date.now()): Promise<MuseInputs> {
  const sources: SourceStatus[] = []
  const week = await getLeadershipDefaultWeek()
  const weeks = (await settle("weeks", getWeeks(), sources)) ?? []
  const prior = weeks.filter((w) => w < week).sort().slice(-4)

  const [summary, trend, sites, barbers, plan, feeds, actions, raid, owners] = await Promise.all([
    settle("group takings", getGroupSummary(week), sources),
    settle("group trend", getGroupTrend(), sources),
    settle("shop takings", getSiteWeek(week), sources),
    settle("barber takings", getBarberWeek(week), sources),
    settle("plan progress", getPlanProgress(new Date(week + "T00:00:00Z")), sources),
    settle("data feeds", loadFeedsOverview(nowMs), sources),
    settle("action register", getActions(), sources),
    settle("RAID register", loadRaid(nowMs), sources),
    settle("owners", getAssignableOwners(), sources),
  ])
  const priorSites = await Promise.all(prior.map((w) => settle(`shop takings ${w}`, getSiteWeek(w), sources)))

  const inputs: FactInput[] = []
  const period = `w/e ${week}`
  const trendBefore = (trend ?? []).filter((t) => t.week < week && !t.inProgress).slice(-4)

  // --- Group revenue + bridge ------------------------------------------------
  const rev = summary?.revenue
  inputs.push({
    key: "group.revenue",
    area: "Revenue",
    scope: { kind: "group" },
    label: "Group takings",
    unit: "GBP",
    actual: summary && summary.reportingBarbers > 0 ? summary.weekRevenue : null,
    target: summary?.weekTarget ?? null,
    previous: summary?.prevWeek ? summary.prevWeekRevenue : null,
    trailing: trendBefore.map((t) => t.revenue),
    period,
    source: "Weekly takings",
    recordIds: [`weekly_takings:week:${week}`],
    sampleSize: summary?.reportingBarbers ?? null,
    note: summary ? `${summary.reportingBarbers} of ${summary.activeBarbers} barbers reported` : null,
  })
  const revParts = [
    ["group.revenue.chair", "Chair takings", rev?.chairRevenue, rev?.chairTarget],
    ["group.revenue.sublet", "Subletting income", rev?.subletRevenue, rev?.subletTarget],
    ["group.revenue.training", "Training income", rev?.trainingRevenue, rev?.trainingTarget],
    ["group.revenue.total", "Group revenue (all streams)", rev?.total, rev?.totalTarget],
  ] as const
  for (const [key, label, actual, target] of revParts)
    inputs.push({ key, area: "Revenue", scope: { kind: "group" }, label, unit: "GBP", actual: actual ?? null, target: target ?? null, period, source: "Weekly takings, subletting and training", recordIds: [`revenue:${key}:${week}`] })

  // --- Capacity --------------------------------------------------------------
  if (summary) {
    inputs.push({
      key: "group.capacity.utilisation",
      area: "Capacity",
      scope: { kind: "group" },
      label: "Chairs staffed",
      unit: "pct",
      actual: summary.totalCapacity > 0 ? (summary.totalHeadcount / summary.totalCapacity) * 100 : null,
      target: 100,
      period,
      source: "Barber roster vs chair capacity",
      recordIds: ["barbers:active", "sites:chair_capacity"],
      sampleSize: summary.totalCapacity,
      note: `${summary.totalHeadcount} staffed of ${summary.totalCapacity} chairs`,
    })
    inputs.push({ key: "group.capacity.vacant", area: "Capacity", scope: { kind: "group" }, label: "Vacant chairs", unit: "count", actual: Math.max(0, summary.totalCapacity - summary.totalHeadcount), target: 0, better: "down", period, source: "Barber roster vs chair capacity", recordIds: ["barbers:active", "sites:chair_capacity"] })
    inputs.push({ key: "group.reporting", area: "Operations", scope: { kind: "group" }, label: "Barbers reported takings", unit: "count", actual: summary.reportingBarbers, target: summary.activeBarbers, period, source: "Weekly takings", recordIds: [`weekly_takings:week:${week}`] })
    inputs.push({ key: "group.confirmed_sites", area: "Operations", scope: { kind: "group" }, label: "Shops confirmed by their leader", unit: "count", actual: summary.confirmedSites, target: summary.siteCount, period, source: "Site week confirmations", recordIds: [`site_confirmations:${week}`] })
  }

  // --- Shops -----------------------------------------------------------------
  for (const s of sites ?? []) {
    const hist = priorSites.map((ps) => ps?.find((p) => p.id === s.id)?.weekRevenue ?? null)
    inputs.push({
      key: `shop.${s.id}.revenue`,
      area: "Revenue",
      scope: { kind: "shop", id: String(s.id), name: s.name },
      label: `${s.name} takings`,
      unit: "GBP",
      actual: s.reportingBarbers > 0 ? s.weekRevenue : null,
      target: s.weekTarget,
      previous: hist.at(-1) ?? null,
      trailing: hist,
      period,
      source: "Weekly takings",
      recordIds: [`weekly_takings:site:${s.id}:${week}`],
      sampleSize: s.reportingBarbers,
      note: `${s.reportingBarbers} of ${s.totalBarbers} barbers reported`,
    })
    inputs.push({
      key: `shop.${s.id}.rtb`,
      area: "Revenue",
      scope: { kind: "shop", id: String(s.id), name: s.name },
      label: `${s.name} Ready-To-Bank`,
      unit: "GBP",
      actual: s.reportingBarbers > 0 ? s.rtbActual : null,
      target: s.rtbExpected,
      period,
      source: "Weekly takings (cash_rent + card_rent)",
      recordIds: [`weekly_takings:site:${s.id}:${week}`],
    })
    if (s.chairCapacity > 0)
      inputs.push({ key: `shop.${s.id}.utilisation`, area: "Capacity", scope: { kind: "shop", id: String(s.id), name: s.name }, label: `${s.name} chairs staffed`, unit: "pct", actual: (s.activeBarbers / s.chairCapacity) * 100, target: 100, period, source: "Barber roster vs chair capacity", recordIds: [`sites:${s.id}`], sampleSize: s.chairCapacity })
  }

  // --- Barbers ---------------------------------------------------------------
  for (const b of barbers ?? []) {
    if (b.pending) continue
    inputs.push({
      key: `barber.${b.id}.revenue`,
      area: "Revenue",
      scope: { kind: "barber", id: String(b.id), name: b.name },
      label: `${b.name} takings`,
      unit: "GBP",
      actual: b.reported ? b.revenue : null,
      target: b.targetWeekly,
      previous: b.prevRevenue || null,
      period,
      source: "Weekly takings",
      recordIds: [`weekly_takings:barber:${b.id}:${week}`],
    })
  }

  // --- Plan ------------------------------------------------------------------
  if (plan) {
    inputs.push({ key: "plan.chair.annualised", area: "Plan", scope: { kind: "group" }, label: `Chair turnover annualised (${plan.year})`, unit: "GBP", actual: plan.chairAnnualised, target: plan.chairMilestone, period: plan.quarterLabel, source: "LTZ 2025–2030 plan vs takings run-rate", recordIds: [`plan:${plan.year}`] })
    inputs.push({ key: "plan.shops", area: "Plan", scope: { kind: "group" }, label: "Shops open", unit: "count", actual: plan.shopsOpen, target: plan.shopsPlanned, period: plan.quarterLabel, source: "Plan opening schedule", recordIds: [`plan:${plan.year}`] })
    inputs.push({ key: "plan.headcount", area: "Plan", scope: { kind: "group" }, label: "Barber headcount", unit: "count", actual: plan.headcountActual, target: plan.headcountPlanned, period: plan.quarterLabel, source: "Plan headcount (4 per shop)", recordIds: [`plan:${plan.year}`] })
  }

  // --- Feeds (people, training, customer, ops) -------------------------------
  const kpi = new Map((feeds?.kpis ?? []).map((k) => [k.key, k]))
  for (const k of feeds?.kpis ?? []) inputs.push(feedFact(k, FEED_AREA[k.area] ?? "Operations"))

  // --- Social → booking funnel (only real, linked sources) -------------------
  const funnel: [string, string, string | null][] = [
    ["social.posts", "Instagram posts (7 days)", "ig.posts_7d"],
    ["social.reach", "Instagram reach (1 day)", "ig.reach_1d"],
    ["social.engagement", "Instagram engagement (7 days)", "ig.engagement_7d"],
    ["social.profile_actions", "Profile actions from social", null],
    ["social.booking_clicks", "Booking clicks from social", null],
    ["social.bookings", "Bookings attributed to social", null],
    ["social.revenue", "Revenue attributed to social", null],
  ]
  for (const [key, label, feedKey] of funnel) {
    const k = feedKey ? kpi.get(feedKey) : undefined
    inputs.push(
      k
        ? feedFact(k, "Marketing", key, label)
        : { key, area: "Marketing", scope: { kind: "group" }, label, unit: key === "social.revenue" ? "GBP" : "count", actual: null, period: "last 7 days", source: "No connected source", freshness: "missing", note: "No feed links this stage to a social source." },
    )
  }

  // --- Action + RAID ageing --------------------------------------------------
  const live = (actions ?? []).filter((a) => isLiveAction(a.status))
  inputs.push({ key: "actions.open", area: "Operations", scope: { kind: "group" }, label: "Open actions", unit: "count", actual: actions ? live.length : null, period: "now", source: "Action register", recordIds: live.map((a) => `actions:${a.id}`) })
  inputs.push({ key: "actions.overdue", area: "Operations", scope: { kind: "group" }, label: "Overdue actions", unit: "count", actual: actions ? live.filter((a) => a.overdue).length : null, target: 0, better: "down", period: "now", source: "Action register", recordIds: live.filter((a) => a.overdue).map((a) => `actions:${a.id}`) })

  const realRaid = raid && raid.mode === "live" ? raid.items.filter(isLive) : null
  const todayISO = new Date(nowMs).toISOString().slice(0, 10)
  const ageOf = (iso: string) => Math.max(0, Math.round((nowMs - Date.parse(iso)) / 86_400_000))
  inputs.push({ key: "raid.open", area: "Operations", scope: { kind: "group" }, label: "Open RAID items", unit: "count", actual: realRaid ? realRaid.length : null, period: "now", source: raid?.mode === "synthetic" ? "RAID register (preview fixtures excluded)" : "RAID register", recordIds: (realRaid ?? []).map((i) => `raid:${i.ref}`) })
  inputs.push({ key: "raid.overdue_review", area: "Operations", scope: { kind: "group" }, label: "RAID items past review date", unit: "count", actual: realRaid ? realRaid.filter((i) => i.reviewDate < todayISO).length : null, target: 0, better: "down", period: "now", source: "RAID register", recordIds: (realRaid ?? []).filter((i) => i.reviewDate < todayISO).map((i) => `raid:${i.ref}`) })

  const bridges: BridgeSpec[] = [
    {
      id: "B1",
      label: "Revenue bridge",
      stepKeys: [
        { label: "Chair takings", key: "group.revenue.chair" },
        { label: "Subletting", key: "group.revenue.sublet" },
        { label: "Training", key: "group.revenue.training" },
      ],
      totalKey: "group.revenue.total",
    },
  ]

  const loopback = await settle("pipeline + utilisation", loadLoopbackFactInputs(todayISO), sources)
  if (loopback) inputs.push(...loopback)

  const pack = buildFactPack(inputs, { weekEnding: week, generatedAt: new Date(nowMs).toISOString(), bridges })

  const ownerNames = new Set<string>()
  for (const o of owners ?? []) if (o.name) ownerNames.add(o.name)
  for (const a of FUNCTION_AREAS) {
    ownerNames.add(a.accountable.name)
    ownerNames.add(a.accountable.title)
  }

  return {
    pack,
    owners: [...ownerNames].sort(),
    openItems: [
      ...live.map((a) => ({ ref: `actions:${a.id}`, title: a.title })),
      ...(realRaid ?? []).map((i) => ({ ref: `raid:${i.ref}`, title: i.title })),
    ],
    raidFocus: (realRaid ?? []).map((i) => ({
      ref: i.ref,
      title: i.title,
      exposure: LEVEL[i.impact] + LEVEL[i.severity],
      ageDays: ageOf(i.createdAt),
      dependents: (realRaid ?? []).filter((o) => o.type === "D" && o.links.project && o.links.project === i.links.project && o.ref !== i.ref).length,
      live: true,
    })),
    sources,
  }
}
