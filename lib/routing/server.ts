import "server-only"
import { and, asc, eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { barbers, leaveRequests, sites, takingsLineEntries, user as userTable, weeklyTakings } from "@/lib/db/schema"
import { isSiteWeekConfirmed } from "@/lib/daily-takings"
import { todayIso, weekEndingFor } from "@/lib/format"
import { routeBarberTakings } from "@/lib/takings-self-shared"
import { latestAttestationsByPrefix } from "@/lib/confirmation-store"
import { routeTakingsManager, takingsKey, takingsValues } from "@/lib/reattestation-shared"
import { CEO_EMAIL, COO_EMAIL } from "@/lib/access-types"
import { FUNCTION_AREAS, canonicalAreaKey } from "@/lib/function-areas"
import { getActions, getLatestWeek, type ActionRow } from "@/lib/data"
import { getSubmissionStatus, submissionHref } from "@/lib/submissions"
import { getMyPayslipConfirmTasks, getPayslipConfirmFindings } from "@/lib/payslip-confirm"
import { roleConfirmationsFor } from "@/lib/confirmation-store"
import { loadPayTimelines } from "@/lib/pay-oversight"
import { loadCpdConfirmActions, loadCpdDeliveryActions } from "@/lib/cpd-chase"
import type { CpdConfirmAction } from "@/lib/cpd-chase-summary-shared"
import { routePayConfirmSide } from "@/lib/routing/routing-shared"
import { loadNmwReport } from "@/lib/nmw/server"
import { buildNmwHrActions } from "@/lib/nmw/hr-actions-shared"
import { shortfallActions } from "@/lib/social/cadence-shared"
import { lastClosedWeekEnding, loadSocialClose, socialSchemaReady } from "@/lib/social/store"
import { invoiceEscalations } from "@/lib/termination-invoice-shared"
import { loadInvoices, terminationInvoiceSchemaReady } from "@/lib/termination-invoices"
import { ageOf, attachLinks, escalationItems, stampDates, type ActionRaidLink, type AgedItem } from "@/lib/routing/ageing-shared"
import { loadActionRaidLinks, loadPayslipResolutions, loadStructuredSiteManagers } from "@/lib/routing/ageing-store"
import {
  dedupe,
  resolveSiteManagers,
  routeAreaItem,
  routeHoliday,
  routePayslipTask,
  routeRoleConfirmations,
  routeSubmission,
  routeUnablePayslip,
  type Person,
  type RoutedItem,
  type RoutingDirectory,
} from "@/lib/routing/routing-shared"

const accountable = (key: string) =>
  FUNCTION_AREAS.find((a) => a.key === key)?.accountable.email.toLowerCase() ?? null

/** Live people + roles + site managers. Suspended accounts never own anything. */
export async function loadDirectory(): Promise<{ dir: RoutingDirectory; people: Person[]; siteResolution: Record<number, string[]> }> {
  const [users, siteRows, structured] = await Promise.all([
    db.select({ id: userTable.id, email: userTable.email, name: userTable.name, suspendedAt: userTable.suspendedAt }).from(userTable),
    db.select({ id: sites.id, name: sites.name, managerName: sites.managerName }).from(sites),
    loadStructuredSiteManagers().catch(() => ({}) as Record<number, string[]>),
  ])
  const people: Person[] = users
    .filter((u) => !u.suspendedAt)
    .map((u) => ({ userId: u.id, email: u.email.toLowerCase(), name: u.name }))
  const byEmail = (email: string | null) => (email ? people.find((p) => p.email === email.toLowerCase()) ?? null : null)
  const siteManagers: Record<number, Person[]> = {}
  const siteNames: Record<number, string> = {}
  const siteResolution: Record<number, string[]> = {}
  for (const s of siteRows) {
    siteNames[s.id] = s.name
    const r = resolveSiteManagers(structured[s.id], s.managerName, people)
    siteManagers[s.id] = r.people
    siteResolution[s.id] = r.unresolved
  }
  return {
    people,
    siteResolution,
    dir: {
      ceo: byEmail(CEO_EMAIL),
      coo: byEmail(COO_EMAIL),
      hr: byEmail(accountable("HR")),
      training: byEmail(accountable("Training")),
      marketing: byEmail(accountable("Marketing")),
      siteManagers,
      siteNames,
    },
  }
}

// Reference artifacts loaded as "Action" rows are documentation, not work.
const REFERENCE_TITLE = /^(process|form|data capture|resource|policy|template)\s*:/i

function actionArea(a: ActionRow): string {
  const k = canonicalAreaKey(a.functionArea)
  return k
}

export type RoutedLoad = {
  dir: RoutingDirectory
  people: Person[]
  items: RoutedItem[]
  weekLabel: string | null
  /** The week the weekly items belong to (clock basis). */
  weekEnding: string | null
  links: ActionRaidLink[]
  /** Items outstanding 5+ days, with their age. */
  aged: AgedItem[]
  /** Site name tokens that matched nobody (unrouted, not mis-routed). */
  siteResolution: Record<number, string[]>
}

/**
 * Every routed item in the business. My actions, the front-screen badge, the
 * digests and the oversight view all filter THIS list — nothing re-derives
 * ownership locally. Read-only.
 */
export async function loadRoutedItems(opts: { payslipsFor?: string[] } = {}): Promise<RoutedLoad> {
  const { dir, people, siteResolution } = await loadDirectory()
  const items: RoutedItem[] = []

  // Weekly inputs
  let weekLabel: string | null = null
  const week = await getLatestWeek()
  if (week) {
    const status = await getSubmissionStatus(week)
    weekLabel = status.weekLabel
    for (const s of status.outstanding)
      items.push(routeSubmission({ key: s.key, label: s.label, detail: s.detail, href: submissionHref(s, week) }, dir))
    // A COO-overridden week stays outstanding for its own manager (to clear the
    // flag) without blocking the close: routed here, absent from status.outstanding.
    for (const f of status.flagClearingItems)
      items.push(routeSubmission({ key: f.key, label: f.label, detail: f.detail, href: `/my-site/${f.siteId}?week=${f.weekEnding}` }, dir))
  }

  // Holidays (pending approvals)
  const activeIds = new Set(people.map((p) => p.userId))
  const nameOf = new Map(people.map((p) => [p.userId, p.name]))
  const leave = await db
    .select({
      id: leaveRequests.id,
      startDate: leaveRequests.startDate,
      endDate: leaveRequests.endDate,
      days: leaveRequests.days,
      createdAt: leaveRequests.createdAt,
      barberName: barbers.name,
      barberUserId: barbers.userId,
      managerUserId: barbers.managerUserId,
    })
    .from(leaveRequests)
    .innerJoin(barbers, eq(barbers.id, leaveRequests.barberId))
    .where(and(eq(leaveRequests.kind, "holiday"), eq(leaveRequests.status, "Pending")))
    .orderBy(asc(leaveRequests.startDate))
  for (const h of leave)
    items.push({
      createdAt: h.createdAt ? new Date(h.createdAt).toISOString().slice(0, 10) : null,
      ...routeHoliday(
        {
          id: h.id,
          barberName: h.barberName,
          barberUserId: h.barberUserId,
          managerUserId: h.managerUserId,
          managerName: h.managerUserId ? nameOf.get(h.managerUserId) ?? null : null,
          managerActive: h.managerUserId ? activeIds.has(h.managerUserId) : undefined,
          startDate: String(h.startDate),
          endDate: String(h.endDate),
          days: Number(h.days),
        },
        dir,
      ),
    })

  // Payslip confirmations (already period-correct per confirmer). The CEO's own
  // receipts route to the HR/ops oversight queue, never to his personal list.
  const resolutions = await loadPayslipResolutions().catch(() => [])
  const resolved = new Set(resolutions.map((r) => `payslip:${r.payslipId}:${r.side}`))
  const payslipUsers = opts.payslipsFor ?? people.map((p) => p.userId)
  for (const uid of payslipUsers) {
    for (const t of await getMyPayslipConfirmTasks(uid)) {
      const item = routePayslipTask({ ...t, confirmerUserId: uid }, dir)
      if (item.oversightOnly && resolved.has(item.key)) continue
      items.push(item)
    }
  }

  // Payslip sides nobody can confirm (no login / suspended): HR oversight only.
  if (!opts.payslipsFor) {
    const findings = await getPayslipConfirmFindings(todayIso()).catch(() => [])
    for (const f of findings) {
      if (f.kind !== "payslip-unable-to-confirm") continue
      const [, id, side] = f.dedupeKey.split(":")
      const key = `payslip:${id}:${side}`
      if (resolved.has(key)) continue
      items.push(
        routeUnablePayslip({
          payslipId: Number(id),
          side: side as "individual" | "manager",
          title: f.title,
          detail: f.detail,
          createdAt: f.raisedOn,
          dueDate: null,
        }),
      )
    }
  }

  // Dual role: a site manager who is also an active barber at that site gets
  // two separately-keyed confirmations (barber payment + manager site week).
  if (week) {
    const weekEnding = String(week)
    const barberRows = await db
      .select({ userId: barbers.userId, siteId: barbers.siteId })
      .from(barbers)
      .where(eq(barbers.active, true))
    for (const [sid, managers] of Object.entries(dir.siteManagers)) {
      const siteId = Number(sid)
      const dual = managers.filter((m) => barberRows.some((b) => b.userId === m.userId && b.siteId === siteId))
      if (dual.length === 0) continue
      const done = await roleConfirmationsFor(siteId, weekEnding)
      for (const m of dual)
        items.push(
          ...routeRoleConfirmations({
            userId: m.userId,
            personName: m.name,
            siteId,
            siteName: dir.siteNames[siteId] ?? `Site ${siteId}`,
            weekEnding,
            isBarberAtSite: true,
            isSiteManagerOf: true,
            barberConfirmed: done.some((d) => d.userId === m.userId && d.role === "barber" && d.attested),
            managerConfirmed: done.some((d) => d.userId === m.userId && d.role === "site-manager" && d.attested),
          }),
        )
    }
  }

  // Takings manager confirmations: unconfirmed, or stale after a figure changed.
  // A stale attestation never counts as complete, so the item reappears as "Re-confirm".
  if (week) {
    const weekEnding = String(week)
    const takingsRows = await db
      .select({
        barberId: barbers.id,
        barberName: barbers.name,
        barberUserId: barbers.userId,
        managerUserId: barbers.managerUserId,
        siteId: weeklyTakings.siteId,
        cash: weeklyTakings.cash,
        card: weeklyTakings.card,
        cashRent: weeklyTakings.cashRent,
        cardRent: weeklyTakings.cardRent,
        tips: weeklyTakings.tips,
      })
      .from(weeklyTakings)
      .innerJoin(barbers, eq(barbers.id, weeklyTakings.barberId))
      .where(and(eq(weeklyTakings.weekEnding, weekEnding), eq(barbers.active, true)))
    const attested = await latestAttestationsByPrefix("takings:").catch(() => new Map())
    const nameFor = (id: string) => nameOf.get(id) ?? "Unknown"
    for (const t of takingsRows) {
      const item = routeTakingsManager(
        {
          barberId: t.barberId,
          barberName: t.barberName,
          barberUserId: t.barberUserId,
          managerUserId: t.managerUserId && activeIds.has(t.managerUserId) ? t.managerUserId : null,
          siteId: t.siteId,
          weekEnding,
          attestation: attested.get(takingsKey(t.barberId, weekEnding)) ?? null,
          current: takingsValues({ ...t, weekEnding }),
        },
        dir,
        nameFor,
      )
      if (item) items.push(item)
    }
  }

  items.push(...(await loadBarberSelfTakings(week ? String(week) : null, activeIds)))

  // Weekly pay dual confirmation: each missing side to its own confirmer only.
  try {
    for (const t of await loadPayTimelines())
      for (const w of t.weeks)
        for (const a of w.awaiting) {
          if (a.side !== "individual" && a.side !== "manager") continue
          if (w.individual.state === "disputed" && a.side === "individual") continue
          items.push(
            routePayConfirmSide(
              {
                barberId: t.person.barberId,
                name: t.person.name,
                weekEnding: w.weekEnding,
                side: a.side,
                personUserId: t.person.userId,
                managerUserId: w.managerUserId,
                managerName: w.managerName,
                amount: w.paid,
              },
              dir,
            ),
          )
        }
  } catch (e) {
    console.error("[routing] pay confirmation items failed", e)
  }

  // Legacy actions table (RAID v1 rows, if any remain)
  for (const a of await getActions()) {
    if (a.status === "Closed" || REFERENCE_TITLE.test(a.title)) continue
    items.push(
      ...routeAreaItem(
        {
          key: `action:${a.id}`,
          category: "Action",
          title: a.title,
          detail: a.siteName ?? "",
          href: `/governance#action-${a.id}`,
          siteId: null,
          area: actionArea(a),
          ownerUserId: a.ownerUserId,
          ownerName: a.ownerName,
          coOwnerUserIds: a.coOwnerUserIds,
          escalationLevel: a.escalated ? 1 : 0,
          overdue: a.overdue,
        },
        dir,
      ).map((r) => ({ ...r, dueDate: a.dueDate })),
    )
  }

  // CPD delivery: whenever a CPD chase has fired, Ravi (Training) + Luke (HR)
  // own delivering that person's requirement. Never Martin (filtered in the builder).
  if (!opts.payslipsFor) {
    const delivery = await loadCpdDeliveryActions({ training: dir.training, hr: dir.hr }).catch(() => [])
    for (const d of delivery)
      items.push({
        key: d.key,
        category: "Training",
        title: d.title,
        detail: d.detail,
        href: "/learning/plans",
        siteId: null,
        ownerUserIds: d.ownerUserIds,
        ownerLabel: d.ownerLabel,
        rule: "training",
        reason: "CPD chase fired: Ravi (Training) + Luke (HR) own delivery",
        unrouted: false,
        escalated: false,
        overdue: d.dueDate < todayIso(),
        dueDate: d.dueDate,
        createdAt: d.createdAt,
      })

    // CPD chase summary: one confirm action per leader per run, owned by that leader only.
    const confirms = await loadCpdConfirmActions().catch(() => ({ actions: [] as CpdConfirmAction[] }))
    for (const a of confirms.actions) {
      if (a.confirmedAt || !a.ownerUserIds.length) continue
      items.push({
        key: a.key,
        category: "Training",
        title: a.title,
        detail: `${a.chased} ${a.chased === 1 ? "person" : "people"} chased. Review the summary email and confirm it is being actioned.`,
        href: a.href,
        siteId: null,
        ownerUserIds: a.ownerUserIds,
        ownerLabel: a.leader.name,
        rule: "training",
        reason: "CPD chase summary: each leader confirms their own review",
        unrouted: false,
        escalated: false,
        overdue: a.runDate < todayIso(),
        dueDate: a.runDate,
        createdAt: a.runDate,
      })
    }
  }

  // NMW: arrears, uncheckable records and zero-headroom pay → HR lead. Read-only, no email.
  if (!opts.payslipsFor) {
    try {
      const report = await loadNmwReport(todayIso())
      items.push(...buildNmwHrActions(report.people, dir, todayIso()))
    } catch (e) {
      console.error("[routing] NMW items failed", e)
    }
  }

  // Termination invoices unpaid after their due date → Cosmin (COO) only. No email.
  if (!opts.payslipsFor) {
    try {
      if (await terminationInvoiceSchemaReady()) items.push(...invoiceEscalations(await loadInvoices(), dir))
    } catch (e) {
      console.error("[routing] invoice escalations failed", e)
    }
  }

  // Social cadence: each short line at the last weekly close → Marketing lead only. No email.
  if (!opts.payslipsFor) {
    try {
      if (await socialSchemaReady()) {
        const closed = lastClosedWeekEnding(todayIso())
        const close = await loadSocialClose(closed)
        items.push(...shortfallActions(close.lines, closed, dir, todayIso()))
      }
    } catch (e) {
      console.error("[routing] social cadence items failed", e)
    }
  }

  // Stage 13: clock basis, RAID links, and 5/10-day escalation items. Links are
  // empty until scripts/stage-13-my-actions-raid.sql is applied, so no
  // escalation item exists before then (ages still show).
  const weekEnding = week ? String(week) : null
  const today = todayIso()
  const links = await loadActionRaidLinks().catch(() => [])
  const stamped = attachLinks(stampDates(dedupe(items), weekEnding), links)
  const aged: AgedItem[] = []
  for (const item of stamped) {
    const age = ageOf(item, today)
    if (age?.outstanding) aged.push({ item, age })
  }
  const all = dedupe([...stamped, ...escalationItems(aged, links, dir)])
  return { dir, people, items: all, weekLabel, weekEnding, links, aged, siteResolution }
}

/**
 * Each active barber's own "enter my takings" actions (daily + weekly). Routed
 * to the barber only — never to their manager, HR or the CEO.
 */
async function loadBarberSelfTakings(reportWeek: string | null, activeUserIds: Set<string>): Promise<RoutedItem[]> {
  const today = todayIso()
  const currentWeek = weekEndingFor(today)
  const roster = await db
    .select({ id: barbers.id, name: barbers.name, userId: barbers.userId, siteId: barbers.siteId, email: userTable.email })
    .from(barbers)
    .leftJoin(userTable, eq(userTable.id, barbers.userId))
    .where(eq(barbers.active, true))
  if (roster.length === 0) return []

  const [weekRows, todayRows, holidays] = await Promise.all([
    reportWeek
      ? db.select({ barberId: weeklyTakings.barberId }).from(weeklyTakings).where(eq(weeklyTakings.weekEnding, reportWeek))
      : Promise.resolve([] as { barberId: number }[]),
    db.select({ barberId: takingsLineEntries.barberId }).from(takingsLineEntries).where(eq(takingsLineEntries.date, today)),
    db
      .select({ barberId: leaveRequests.barberId, startDate: leaveRequests.startDate, endDate: leaveRequests.endDate })
      .from(leaveRequests)
      .where(and(eq(leaveRequests.kind, "holiday"), eq(leaveRequests.status, "Approved"))),
  ])
  const hasWeek = new Set(weekRows.map((r) => r.barberId))
  const hasToday = new Set(todayRows.map((r) => r.barberId))
  const reportWeekStart = reportWeek ? shiftIso(reportWeek, -6) : null
  const onHolidayOn = (barberId: number, from: string, to: string) =>
    holidays.some((h) => h.barberId === barberId && String(h.startDate) <= to && String(h.endDate) >= from)

  const confirmed = new Map<string, boolean>()
  const isConfirmed = async (siteId: number, weekEnding: string) => {
    const k = `${siteId}|${weekEnding}`
    if (!confirmed.has(k)) confirmed.set(k, await isSiteWeekConfirmed(siteId, weekEnding))
    return confirmed.get(k)!
  }

  const out: RoutedItem[] = []
  for (const b of roster) {
    out.push(
      ...routeBarberTakings({
        barberId: b.id,
        barberName: b.name,
        barberUserId: b.userId,
        siteId: b.siteId,
        isCeo: !!b.email && b.email.toLowerCase() === CEO_EMAIL,
        suspended: !!b.userId && !activeUserIds.has(b.userId),
        reportWeekEnding: reportWeek,
        reportWeekHasEntry: hasWeek.has(b.id),
        reportWeekConfirmed: reportWeek ? await isConfirmed(b.siteId, reportWeek) : false,
        onHolidayReportWeek: reportWeek && reportWeekStart ? onHolidayOn(b.id, reportWeekStart, reportWeek) : false,
        today,
        todayHasEntry: hasToday.has(b.id),
        currentWeekConfirmed: await isConfirmed(b.siteId, currentWeek),
        onHolidayToday: onHolidayOn(b.id, today, today),
      }),
    )
  }
  return out
}

function shiftIso(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
