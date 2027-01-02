import "server-only"
import { sql } from "drizzle-orm"
import { rows, type Row } from "@/lib/feeds/schema"
import { loadBrandContext, loadFeedsOverview, type FeedsOverview } from "@/lib/feeds/loader"
import { loadLivePeople, type LivePeople } from "@/lib/people/live"
import { personBucket, type BrandBucket, type SiteBrandIndex } from "@/lib/brands/brand-shared"
import { loadCpdConfirmActions } from "@/lib/cpd-chase"
import { cadenceOutstanding, type CpdConfirmAction } from "@/lib/cpd-chase-summary-shared"
import { isRequiredToConfirm } from "@/lib/numbers-shared"
import { loadCloseFeedRecord } from "@/lib/close-feeds"
import { rowToCloseFeedRecord } from "@/lib/close-feeds-sql"
import { areaInputsRollup, trainingWeeksRollup } from "./close-feed-rollup-shared"
import {
  areaKpiBucket, auditRollup, INPUTS, kpiCodeCounted, movement, previousWeek, statusFor,
  type Commentary, type InputStatus, type Movement, type RollupIssue,
} from "./rollup-shared"

export type ExceptionItem = { kind: "overdue" | "escalated" | "decision"; label: string; owner: string | null; href: string; bucket: BrandBucket; at: string | null }

export type LeadershipRollup = {
  weekEnding: string
  previousWeekEnding: string
  statuses: InputStatus[]
  issues: RollupIssue[]
  exceptions: ExceptionItem[]
  movements: (Movement & { bucket: BrandBucket | "all"; source: string })[]
  commentary: Commentary[]
  feeds: FeedsOverview
  excludedKpiCodes: { code: string; reason: string }[]
  siteNames: Record<number, string>
}

async function safe<T>(label: string, fn: () => Promise<T>, fallback: NoInfer<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    console.error(`[leadership] ${label} failed:`, e instanceof Error ? e.message : e)
    return fallback
  }
}

const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v))
const maxIso = (list: unknown[]): string | null => list.map(iso).filter((x): x is string => !!x).sort().at(-1) ?? null
const num = (v: unknown) => (v == null ? 0 : Number(v))
const tableExists = (t: string) =>
  safe(`exists ${t}`, async () => (await rows(sql`select to_regclass(${`public.${t}`}) is not null as ok`))[0]?.ok === true, false)

function addDays(isoDate: string, n: number) {
  const d = new Date(`${isoDate}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Group rows into brand parts: each row contributes expected/entered to exactly one bucket. */
function parts<T>(list: readonly T[], bucketOf: (t: T) => BrandBucket, entered: (t: T) => boolean) {
  const m = new Map<BrandBucket, { bucket: BrandBucket; expected: number; entered: number }>()
  for (const t of list) {
    const b = bucketOf(t)
    const cur = m.get(b) ?? { bucket: b, expected: 0, entered: 0 }
    cur.expected += 1
    if (entered(t)) cur.entered += 1
    m.set(b, cur)
  }
  return [...m.values()]
}

export async function loadLeadershipRollup(weekEnding: string, nowMs = Date.now()): Promise<LeadershipRollup> {
  const prevWeek = previousWeek(weekEnding)
  const weekStart = addDays(weekEnding, -6)
  const todayISO = new Date(nowMs).toISOString().slice(0, 10)
  const [brand, feeds] = await Promise.all([loadBrandContext(), loadFeedsOverview(nowMs)])
  const sites: SiteBrandIndex = brand.sites
  const siteB = (id: unknown): BrandBucket => (id == null ? "group" : sites.byId.get(Number(id)) ?? "unmapped")
  const siteNames = Object.fromEntries(brand.siteList.map((s) => [s.id, s.name]))

  const barberRows = await safe("barbers", () => rows(sql`select id, name, site_id, active, barber_pct from barbers`), [])
  const barberSite = new Map<number, number | null>(barberRows.map((b) => [Number(b.id), b.site_id == null ? null : Number(b.site_id)]))
  const personB = (barberId: unknown): BrandBucket =>
    barberId == null ? "group" : personBucket({ id: Number(barberId), siteId: barberSite.get(Number(barberId)) ?? null }, sites, brand.mappings)
  const active = barberRows.filter((b) => b.active === true)
  const statuses: InputStatus[] = []
  const exceptions: ExceptionItem[] = []
  const movements: LeadershipRollup["movements"] = []
  const connectedFeeds = new Set(feeds.feeds.filter((f) => f.via === "adapter" || f.via === "watcher").map((f) => f.feed.id))

  // 1. Weekly area inputs: expected = (kpi, site) pairs entered in any of the previous 4 weeks.
  const kv = await safe(
    "kpi_values",
    () => rows(sql`select k.code, k.function_area, v.site_id, v.period, v.created_at from kpi_values v join kpis k on k.id = v.kpi_id
      where v.period >= ${addDays(weekEnding, -28)} and v.period <= ${weekEnding}`),
    [],
  )
  const excluded = new Map<string, string>()
  const counted = kv.filter((r) => {
    const c = kpiCodeCounted(String(r.code), connectedFeeds)
    if (!c.counted) excluded.set(String(r.code), c.reason!)
    return c.counted
  })
  const pairKey = (r: Row) => `${r.code}|${r.site_id ?? "-"}`
  const thisWeek = new Set(counted.filter((r) => String(r.period).slice(0, 10) === weekEnding).map(pairKey))
  const expectedPairs = new Map<string, Row>()
  for (const r of counted) expectedPairs.set(pairKey(r), r)
  const closeFeed = await safe("close_feed_values", () => loadCloseFeedRecord(weekEnding), rowToCloseFeedRecord(undefined))
  const area = areaInputsRollup({
    pairs: [...expectedPairs.values()].map((r) => ({
      bucket: areaKpiBucket(String(r.function_area), r.site_id == null ? null : siteB(r.site_id)),
      entered: thisWeek.has(pairKey(r)),
    })),
    feeds: closeFeed.values,
  })
  statuses.push(
    statusFor("area-weekly-inputs", area.parts, {
      asOf: maxIso([
        ...counted.filter((r) => String(r.period).slice(0, 10) === weekEnding).map((r) => r.created_at),
        area.usedFeed ? closeFeed.receivedAt.trainingLearners : null,
      ]),
      note: area.note,
      refs: [...thisWeek].map((k) => `kpi:${k}`),
    }),
  )

  // 2. Takings: active barbers at barbershops with weekly or daily takings in the week.
  const wt = await safe("weekly_takings", () => rows(sql`select barber_id, site_id, total, week_ending, created_at from weekly_takings where week_ending in (${weekEnding}, ${prevWeek})`), [])
  const dt = await safe("daily_takings", () => rows(sql`select barber_id, created_at from daily_takings where date >= ${weekStart} and date <= ${weekEnding}`), [])
  const shopBarbers = active.filter((b) => brand.siteList.find((s) => s.id === Number(b.site_id))?.siteType === "barbershop")
  const tookIds = new Set([...wt.filter((r) => String(r.week_ending).slice(0, 10) === weekEnding), ...dt].map((r) => Number(r.barber_id)))
  statuses.push(
    statusFor("takings", parts(shopBarbers, (b) => siteB(b.site_id), (b) => tookIds.has(Number(b.id))), {
      asOf: maxIso([...wt, ...dt].map((r) => r.created_at)), refs: [...tookIds].map((id) => `barber:${id}`),
    }),
  )
  for (const bucket of ["ltz", "faf"] as const) {
    const sum = (w: string) => wt.filter((r) => String(r.week_ending).slice(0, 10) === w && siteB(r.site_id) === bucket).reduce((s, r) => s + num(r.total), 0)
    movements_push(bucket, `takings.${bucket}`, `Takings (${bucket === "ltz" ? "LTZ" : "F.AF"})`, sum(weekEnding), sum(prevWeek), "weekly_takings")
  }

  // 3. Site confirmations.
  const sc = await safe("site_confirmations", () => rows(sql`select site_id, confirmed, created_at from site_confirmations where week_ending = ${weekEnding}`), [])
  const confirmedSites = new Set(sc.filter((r) => r.confirmed !== false).map((r) => Number(r.site_id)))
  // Same basis as every other confirmation tally: barbershops only (the
  // Academy confirms, but is not required to), so the board never reads 3/4
  // where the overview reads 2/3 for the same week.
  const requiredSites = brand.siteList.filter(isRequiredToConfirm)
  statuses.push(statusFor("site-confirmations", parts(requiredSites, (s) => siteB(s.id), (s) => confirmedSites.has(s.id)), { asOf: maxIso(sc.map((r) => r.created_at)), refs: [...confirmedSites].map((id) => `site:${id}`) }))

  // 4. Cavendish subletting (every F.AF site).
  const sub = await safe("subletting_takings", () => rows(sql`select site_id, confirmed_at, created_at from subletting_takings where week_ending = ${weekEnding}`), [])
  const fafSites = brand.siteList.filter((s) => siteB(s.id) === "faf")
  const subDone = new Set(sub.filter((r) => r.confirmed_at != null).map((r) => Number(r.site_id)))
  statuses.push(statusFor("subletting", parts(fafSites, () => "faf", (s) => subDone.has(s.id)), { asOf: maxIso(sub.map((r) => r.confirmed_at ?? r.created_at)) }))

  // 5. Training weeks (training sites).
  const tw = await safe("training_weeks", () => rows(sql`select site_id, confirmed_at, created_at from training_weeks where week_ending = ${weekEnding}`), [])
  const trainSites = brand.siteList.filter((s) => s.siteType === "training")
  const twDone = new Set(tw.filter((r) => r.confirmed_at != null).map((r) => Number(r.site_id)))
  const twEntered = new Set(tw.map((r) => Number(r.site_id)))
  const academy = trainingWeeksRollup({
    sites: trainSites.map((s) => ({ id: s.id, bucket: siteB(s.id), manualEntered: twEntered.has(s.id), manualConfirmed: twDone.has(s.id) })),
    feeds: closeFeed.values,
  })
  statuses.push(statusFor("training-weeks", academy.parts, {
    asOf: maxIso([...tw.map((r) => r.confirmed_at ?? r.created_at), academy.usedFeed ? closeFeed.receivedAt.academyVleApprentices : null]),
    note: academy.note,
  }))

  // 6. Marketing sign-off (group-level: Mario signs off all brands at once).
  const mc = await safe("marketing_confirmations", () => rows(sql`select confirmed_at, created_at from marketing_confirmations where week_ending = ${weekEnding}`), [])
  statuses.push(statusFor("marketing-confirmation", [{ bucket: "group", expected: 1, entered: mc.some((r) => r.confirmed_at != null) ? 1 : 0 }], { asOf: maxIso(mc.map((r) => r.confirmed_at ?? r.created_at)) }))

  // 7. Customer loop: open signals by site brand; entered = actioned.
  const csReady = await tableExists("customer_signals")
  const cs = csReady ? await safe("customer_signals", () => rows(sql`select id, site_id, actioned_at, created_at from customer_signals where closed_at is null`), []) : []
  statuses.push(
    statusFor("customer-loop", parts(cs, (r) => (r.site_id == null ? "unmapped" : siteB(r.site_id)), (r) => r.actioned_at != null), {
      asOf: maxIso(cs.map((r) => r.created_at)), connected: csReady, refs: cs.map((r) => `signal:${r.id}`),
      note: cs.some((r) => r.site_id == null) ? "Signals without a site wait in the unmapped queue." : "",
    }),
  )

  // 8. People gaps (active people with no open record gap).
  const people = await safe<LivePeople | null>("people", () => loadLivePeople(), null)
  const gapIds = new Set((people?.gaps ?? []).map((g) => g.personId))
  statuses.push(
    statusFor("people-gaps", parts(active, (b) => personB(b.id), (b) => !gapIds.has(`B-${b.id}`)), {
      asOf: people ? new Date(nowMs).toISOString() : null, connected: people !== null, note: `${people?.gaps.length ?? 0} open gaps.`,
    }),
  )

  // 9. Holidays (pending + decided this week) and sickness (unconfirmed + confirmed this week).
  const lr = await safe("leave_requests", () => rows(sql`select id, barber_id, status, decided_at, created_at from leave_requests
    where status = 'Pending' or (decided_at >= ${weekStart} and decided_at < ${addDays(weekEnding, 1)})`), [])
  const sa = await safe("sickness_absences", () => rows(sql`select id, barber_id, confirmed_at, created_at from sickness_absences
    where confirmed_at is null or (confirmed_at >= ${weekStart} and confirmed_at < ${addDays(weekEnding, 1)})`), [])
  const hs: (Row & { done: boolean; ref: string })[] = [...lr.map((r) => ({ ...r, done: r.status !== "Pending", ref: `leave:${r.id}` })), ...sa.map((r) => ({ ...r, done: r.confirmed_at != null, ref: `sickness:${r.id}` }))]
  statuses.push(statusFor("holidays-sickness", parts(hs, (r) => personB(r.barber_id), (r) => r.done), { asOf: maxIso(hs.map((r) => r.decided_at ?? r.confirmed_at ?? r.created_at)), refs: hs.filter((r) => !r.done).map((r) => r.ref) }))

  // 10. Payslip confirmations: two sides per live payslip.
  const ps = await safe("apprentice_payslips", () => rows(sql`select p.id, p.barber_id, p.created_at from apprentice_payslips p
    where not exists (select 1 from apprentice_payslips n where n.supersedes_id = p.id)`), [])
  const pc = await safe("payslip_confirmations", () => rows(sql`select payslip_id, side, confirmed_at as created_at from payslip_confirmations where withdrawn_at is null`), [])
  const sides = new Set(pc.map((r) => `${r.payslip_id}|${r.side}`))
  const sideRows: (Row & { side: string })[] = ps.flatMap((p) => ["individual", "manager"].map((side) => ({ ...p, side })))
  statuses.push(statusFor("payslip-confirmations", parts(sideRows, (r) => personB(r.barber_id), (r) => sides.has(`${r.id}|${r.side}`)), { asOf: maxIso(pc.map((r) => r.created_at)) }))

  // 11. Profit splits.
  statuses.push(statusFor("profit-splits", parts(active, (b) => personB(b.id), (b) => b.barber_pct != null), { asOf: null, note: "Split percentages carry no as-of; history is in hr_audit_log." }))
  const last = statuses.at(-1)!
  if (last.entered > 0) last.asOf = await safe("split audit", async () => iso((await rows(sql`select max(created_at) m from hr_audit_log where action ilike '%split%'`))[0]?.m), null) ?? new Date(nowMs).toISOString()

  // 12. RAID register.
  const raidReady = await tableExists("raid_items")
  const raid = raidReady ? await safe("raid_items", () => rows(sql`select id, title, state, due_date, site_id, owner_email, updated_at from raid_items`), []) : []
  const liveRaid = raid.filter((r) => !["closed", "merged", "rejected"].includes(String(r.state)))
  const overdue = (r: Row) => r.due_date != null && String(r.due_date).slice(0, 10) < todayISO
  statuses.push(statusFor("raid", parts(liveRaid, (r) => siteB(r.site_id), (r) => !overdue(r)), { asOf: maxIso(raid.map((r) => r.updated_at)), connected: raidReady, refs: liveRaid.map((r) => `raid:${r.id}`) }))
  for (const r of liveRaid.filter(overdue)) exceptions.push({ kind: "overdue", label: String(r.title), owner: r.owner_email == null ? null : String(r.owner_email), href: `/raid/${r.id}`, bucket: siteB(r.site_id), at: iso(r.due_date) })
  for (const r of liveRaid.filter((x) => String(x.state) === "escalated")) exceptions.push({ kind: "escalated", label: String(r.title), owner: r.owner_email == null ? null : String(r.owner_email), href: `/raid/${r.id}`, bucket: siteB(r.site_id), at: iso(r.updated_at) })
  const decisions = (await tableExists("raid_decisions"))
    ? await safe("raid_decisions", () => rows(sql`select id, item_id as raid_item_id, decision as summary, decided_on as decided_at from raid_decisions where decided_on >= ${weekStart} and decided_on < ${addDays(weekEnding, 1)}`), [])
    : []
  for (const d of decisions) exceptions.push({ kind: "decision", label: String(d.summary ?? `Decision ${d.id}`), owner: null, href: d.raid_item_id ? `/raid/${d.raid_item_id}` : "/raid", bucket: "group", at: iso(d.decided_at) })

  // 13. Weekly RAID meeting held.
  const mtgReady = await tableExists("raid_meetings")
  const mtg = mtgReady ? await safe("raid_meetings", () => rows(sql`select id, held_at, meeting_date from raid_meetings where meeting_date >= ${weekStart} and meeting_date <= ${weekEnding}`), []) : []
  statuses.push(statusFor("raid-meeting", [{ bucket: "group", expected: 1, entered: mtg.some((m) => m.held_at != null) ? 1 : 0 }], { asOf: maxIso(mtg.map((m) => m.held_at)), connected: mtgReady, refs: mtg.map((m) => `meeting:${m.id}`) }))

  // 14. Data feeds: external feeds that are fresh (each source is group-level infrastructure).
  const ext = feeds.feeds.filter((f) => f.feed.kind === "external" && f.feed.status !== "not-viable")
  statuses.push(
    statusFor("data-feeds", [{ bucket: "group", expected: ext.length, entered: ext.filter((f) => f.health === "fresh").length }], {
      asOf: maxIso(ext.map((f) => f.facts.lastAsOf)), connected: feeds.ready && connectedFeeds.size > 0,
      note: `${connectedFeeds.size} of ${ext.length} external feeds connected; ${feeds.unmappedRecords} records unmapped.`,
    }),
  )

  // 15. Automation / compliance exceptions.
  const hci = await safe("hr_compliance_issues", () => rows(sql`select id, barber_id, kind, escalated_at, created_at from hr_compliance_issues where status = 'open'`), [])
  statuses.push(statusFor("automation-exceptions", parts(hci, (r) => personB(r.barber_id), (r) => r.escalated_at == null), { asOf: maxIso(hci.map((r) => r.created_at)), refs: hci.map((r) => `issue:${r.id}`) }))
  for (const r of hci.filter((x) => x.escalated_at != null)) exceptions.push({ kind: "escalated", label: `Compliance: ${r.kind}`, owner: null, href: `/admin/compliance/${r.barber_id}`, bucket: personB(r.barber_id), at: iso(r.escalated_at) })

  // 16. Development: scheduled 1-2-1s, open learning items, open 360s; entered = not overdue.
  const oo = await safe("one_to_ones", () => rows(sql`select id, barber_id, scheduled_for as due from one_to_ones where status = 'Scheduled'`), [])
  const lpi = await safe("learning_plan_items", () => rows(sql`select i.id, p.barber_id, i.target_date as due from learning_plan_items i join learning_plans p on p.id = i.plan_id where i.status <> 'Completed'`), [])
  const ts = await safe("three_sixty_cycles", () => rows(sql`select id, barber_id, due_on as due from three_sixty_cycles where status <> 'Closed'`), [])
  const dev: (Row & { ref: string })[] = [...oo.map((r) => ({ ...r, ref: `1-2-1:${r.id}` })), ...lpi.map((r) => ({ ...r, ref: `plan-item:${r.id}` })), ...ts.map((r) => ({ ...r, ref: `360:${r.id}` }))]
  const late = (r: Row) => r.due != null && String(iso(r.due)).slice(0, 10) < todayISO
  statuses.push(statusFor("development", parts(dev, (r) => personB(r.barber_id), (r) => !late(r)), { asOf: new Date(nowMs).toISOString(), refs: dev.filter(late).map((r) => r.ref) }))

  // 17. CPD chase summary confirm actions: unconfirmed = outstanding until the leader confirms.
  const cpdConfirms = await safe("cpd_summary_confirms", async () => (await loadCpdConfirmActions()).actions, [] as CpdConfirmAction[])
  const cpdOpen = cadenceOutstanding(cpdConfirms)
  statuses.push(
    statusFor("cpd-summary-confirms", cpdConfirms.length ? [{ bucket: "training", expected: cpdConfirms.length, entered: cpdConfirms.length - cpdOpen.length }] : [], {
      asOf: new Date(nowMs).toISOString(),
      note: cpdOpen.length ? `${cpdOpen.length} outstanding: ${cpdOpen.map((a) => `${a.leader.name} (${a.runDate})`).join(", ")}` : "",
      refs: cpdOpen.map((a) => a.key),
    }),
  )

  // KPI movement from derived feed/internal KPIs (prior week = previous value on the KPI).
  for (const k of feeds.kpis) if (k.value !== null && k.previous !== null) movements.push({ ...movement(k.key, k.label, k.value, k.previous), bucket: "all", source: k.sourceLabel })

  const rep = (await safe("weekly_reports", () => rows(sql`select cosmin_narrative, cosmin_narrative_at, martin_response, martin_response_at from weekly_reports where week_ending = ${weekEnding}`), []))[0]
  const commentary: Commentary[] = []
  if (rep?.cosmin_narrative) commentary.push({ kind: "commentary", author: "Cosmin (COO)", label: "COO narrative", text: String(rep.cosmin_narrative), at: iso(rep.cosmin_narrative_at) })
  if (rep?.martin_response) commentary.push({ kind: "commentary", author: "Martin (CEO)", label: "CEO response", text: String(rep.martin_response), at: iso(rep.martin_response_at) })

  return {
    weekEnding, previousWeekEnding: prevWeek, statuses, issues: auditRollup(INPUTS, statuses), exceptions, movements, commentary, feeds,
    excludedKpiCodes: [...excluded].map(([code, reason]) => ({ code, reason })), siteNames,
  }

  function movements_push(bucket: BrandBucket, key: string, label: string, cur: number, prev: number, source: string) {
    movements.push({ ...movement(key, label, cur, prev), bucket, source })
  }
}
