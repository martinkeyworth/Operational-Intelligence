import "server-only"
import { and, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  accessReviewDecisions,
  accessReviews,
  apprenticeDeclarations,
  apprenticePayslips,
  apprenticeWageRecords,
  apprenticeWagePayments,
  apprenticeWeekCloses,
  apprenticeWeeklyHours,
  automationNudges,
  barbers,
  cadenceAttestations,
  changeRegister,
  customerSignals,
  governanceMeetings,
  hrComplianceIssues,
  learningPlans,
  leaveRequests,
  minimumWageRates,
  oneToOnes,
  payslipIntakeItems,
  ruleChangeProposals,
  ruleWatchSources,
  siteStandardsChecks,
  siteStandardsPhotos,
  siteStandardsReviews,
  sites,
  sspRates,
  threeSixtyCycles,
  user,
  weeklyReports,
} from "@/lib/db/schema"
import { stage9SchemaReady } from "@/lib/automation-schema"
import { COO_EMAIL } from "@/lib/access-types"
import { areasLedBy } from "@/lib/lead-routing-shared"
import { CUSTOMER_LOOP_OWNER_EMAIL } from "@/lib/ownership-shared"
import { ageDays } from "@/lib/intake-shared"
import { addDays, buildChecklist, type CloseItem, type WeekFacts } from "@/lib/weekly-close-shared"
import { reviewDueOn, reviewPeriod, cadenceState, type AccessSubject, type CadenceItem } from "@/lib/governance-automation-shared"
import type { ExceptionLine } from "@/lib/exceptions-shared"
import { weekState, type WeekState } from "@/lib/site-photos-shared"
import { holidayLine, learningLine, oneToOneLine, threeSixtyLine, type RhythmLine } from "@/lib/people-rhythm-shared"
import { isStale, signalCounts, type SignalFact } from "@/lib/customer-loop-shared"
import type { RuleKind, RuleValues } from "@/lib/rules-watch-shared"

export const HR_GROUP = "hr"
export const HR_LEAD_EMAIL = "luke@lessthanzerobarbers.com"

export function londonToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now)
}

/** The Saturday that ends the week containing `iso` (weeks run Sun–Sat). */
export function weekEndingOf(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`)
  return addDays(iso, 6 - d.getUTCDay())
}

/** The most recent completed week (last Saturday on or before today). */
export function lastWeekEnding(today: string): string {
  const d = new Date(`${today}T12:00:00Z`)
  const back = (d.getUTCDay() + 1) % 7
  return addDays(today, -back)
}

const iso = (v: Date | string | null | undefined) =>
  v == null ? null : v instanceof Date ? v.toISOString() : String(v)

// --- 1. Intake queue --------------------------------------------------------

export type IntakeRow = {
  id: number
  source: string
  sourceRef: string | null
  receivedAt: string
  fileName: string
  fileSize: number
  extracted: unknown
  detectedBarberId: number | null
  detectedName: string | null
  taxYear: string | null
  taxWeek: number | null
  status: string
  validationErrors: string[]
  duplicateReason: string | null
  reviewedByName: string | null
  reviewedAt: string | null
  rejectReason: string | null
  importedPayslipId: number | null
  ageDays: number
}

export async function getIntakeQueue(): Promise<IntakeRow[]> {
  if (!(await stage9SchemaReady())) return []
  const today = londonToday()
  const rows = await db
    .select({
      id: payslipIntakeItems.id,
      source: payslipIntakeItems.source,
      sourceRef: payslipIntakeItems.sourceRef,
      receivedAt: payslipIntakeItems.receivedAt,
      fileName: payslipIntakeItems.fileName,
      fileSize: payslipIntakeItems.fileSize,
      extracted: payslipIntakeItems.extracted,
      detectedBarberId: payslipIntakeItems.detectedBarberId,
      detectedName: payslipIntakeItems.detectedName,
      taxYear: payslipIntakeItems.taxYear,
      taxWeek: payslipIntakeItems.taxWeek,
      status: payslipIntakeItems.status,
      validationErrors: payslipIntakeItems.validationErrors,
      duplicateReason: payslipIntakeItems.duplicateReason,
      reviewedByName: payslipIntakeItems.reviewedByName,
      reviewedAt: payslipIntakeItems.reviewedAt,
      rejectReason: payslipIntakeItems.rejectReason,
      importedPayslipId: payslipIntakeItems.importedPayslipId,
    })
    .from(payslipIntakeItems)
    .orderBy(desc(payslipIntakeItems.receivedAt))
    .limit(300)
  return rows.map((r) => ({
    ...r,
    receivedAt: r.receivedAt.toISOString(),
    reviewedAt: iso(r.reviewedAt),
    validationErrors: Array.isArray(r.validationErrors) ? (r.validationErrors as string[]) : [],
    ageDays: ageDays(r.receivedAt.toISOString(), today),
  }))
}

/** Unconfirmed Stage 8 payslip sides, for the chase view (read-only, existing view). */
export async function getUnconfirmedPayslipAges(): Promise<{ payslipId: number; barberId: number; side: string; uploadedAt: string }[]> {
  try {
    const res = await db.execute(sql`
      select payslip_id, barber_id, side, uploaded_at
      from apprentice_payslip_confirmation_status
      where confirmed_at is null`)
    const rows = ((res as unknown as { rows?: Record<string, unknown>[] }).rows ?? []) as Record<string, unknown>[]
    return rows.map((r) => ({
      payslipId: Number(r.payslip_id),
      barberId: Number(r.barber_id),
      side: String(r.side),
      uploadedAt: iso(r.uploaded_at as Date) ?? "",
    }))
  } catch {
    return []
  }
}

// --- 2. Weekly apprentice close --------------------------------------------

export type WeekCloseRow = {
  barberId: number
  name: string
  siteName: string | null
  items: CloseItem[]
  close: { id: number; status: string; closedByName: string; closedAt: string; overrideReason: string | null } | null
}

export async function getApprentices(): Promise<{ id: number; name: string; siteId: number; siteName: string | null; managerUserId: string | null; userId: string | null }[]> {
  return db
    .select({
      id: barbers.id,
      name: barbers.name,
      siteId: barbers.siteId,
      siteName: sites.name,
      managerUserId: barbers.managerUserId,
      userId: barbers.userId,
    })
    .from(barbers)
    .leftJoin(sites, eq(sites.id, barbers.siteId))
    .where(and(eq(barbers.isApprentice, true), eq(barbers.active, true)))
    .orderBy(barbers.name)
}

export async function getWeekFacts(barberId: number, weekEnding: string): Promise<WeekFacts> {
  const weekStart = addDays(weekEnding, -6)
  const [hours] = await db
    .select({ status: apprenticeWeeklyHours.status })
    .from(apprenticeWeeklyHours)
    .where(and(eq(apprenticeWeeklyHours.barberId, barberId), eq(apprenticeWeeklyHours.weekEnding, weekEnding)))
  const leave = await db
    .select({ id: leaveRequests.id, kind: leaveRequests.kind, status: leaveRequests.status })
    .from(leaveRequests)
    .where(and(eq(leaveRequests.barberId, barberId), lte(leaveRequests.startDate, weekEnding), gte(leaveRequests.endDate, weekStart)))
  const sickIds = leave.filter((l) => l.kind.toLowerCase() === "sickness").map((l) => l.id)
  let sicknessUnconfirmed = 0
  if (sickIds.length) {
    const res = await db.execute(sql`
      select count(*)::int as n from leave_requests lr
      left join sickness_absences sa on sa.leave_request_id = lr.id
      where lr.id in (${sql.join(sickIds.map((i) => sql`${i}`), sql`, `)}) and sa.confirmed_at is null`)
    const row = ((res as unknown as { rows?: Record<string, unknown>[] }).rows ?? [])[0]
    sicknessUnconfirmed = Number(row?.n ?? 0)
  }
  const holidayPending = leave.filter((l) => l.kind.toLowerCase() === "holiday" && l.status === "Pending").length
  const [wage] = await db
    .select({ id: apprenticeWageRecords.id, grossPay: apprenticeWageRecords.grossPay })
    .from(apprenticeWageRecords)
    .where(and(eq(apprenticeWageRecords.barberId, barberId), eq(apprenticeWageRecords.weekEnding, weekEnding)))
  const payments = wage
    ? await db
        .select({
          amount: apprenticeWagePayments.amount,
          method: apprenticeWagePayments.method,
          receivedAt: apprenticeWagePayments.receivedAt,
          disputedAt: apprenticeWagePayments.disputedAt,
        })
        .from(apprenticeWagePayments)
        .where(eq(apprenticeWagePayments.wageRecordId, wage.id))
    : []
  const cash = payments.filter((p) => p.method === "cash")
  const decls = await db
    .select({ role: apprenticeDeclarations.role })
    .from(apprenticeDeclarations)
    .where(and(eq(apprenticeDeclarations.barberId, barberId), eq(apprenticeDeclarations.weekEnding, weekEnding)))
  return {
    weekEnding,
    hoursStatus: hours ? (hours.status === "confirmed" ? "confirmed" : "draft") : null,
    sicknessDays: sickIds.length,
    sicknessUnconfirmed,
    holidayPending,
    wageCalculated: !!wage,
    grossPay: wage ? Number(wage.grossPay) : null,
    paid: payments.reduce((s, p) => s + Number(p.amount), 0),
    cashPayments: cash.length,
    cashUnreceived: cash.filter((p) => !p.receivedAt).length,
    disputed: payments.filter((p) => p.disputedAt).length,
    managerDeclared: decls.some((d) => d.role === "manager"),
    apprenticeDeclared: decls.some((d) => d.role === "apprentice"),
  }
}

export async function getWeekCloseBoard(weekEnding: string): Promise<{ ready: boolean; rows: WeekCloseRow[] }> {
  const ready = await stage9SchemaReady()
  const people = await getApprentices()
  const closes = ready && people.length
    ? await db
        .select()
        .from(apprenticeWeekCloses)
        .where(and(eq(apprenticeWeekCloses.weekEnding, weekEnding), inArray(apprenticeWeekCloses.barberId, people.map((p) => p.id)), isNull(apprenticeWeekCloses.reopenedAt)))
    : []
  const rows: WeekCloseRow[] = []
  for (const p of people) {
    const items = buildChecklist(await getWeekFacts(p.id, weekEnding))
    const c = closes.find((x) => x.barberId === p.id)
    rows.push({
      barberId: p.id,
      name: p.name,
      siteName: p.siteName,
      items,
      close: c ? { id: c.id, status: c.status, closedByName: c.closedByName, closedAt: c.closedAt.toISOString(), overrideReason: c.overrideReason } : null,
    })
  }
  return { ready, rows }
}

// --- 3. Evidence pack -----------------------------------------------------

export async function getEvidencePeople(): Promise<{ id: number; name: string; isApprentice: boolean; active: boolean }[]> {
  return db
    .select({ id: barbers.id, name: barbers.name, isApprentice: barbers.isApprentice, active: barbers.active })
    .from(barbers)
    .orderBy(barbers.name)
}

export async function getRecentExports(): Promise<{ id: number; barberId: number; periodFrom: string; periodTo: string; exportedByName: string; exportedAt: string; counts: unknown }[]> {
  if (!(await stage9SchemaReady())) return []
  const res = await db.execute(sql`select id, barber_id, period_from, period_to, exported_by_name, exported_at, counts from hr_evidence_exports order by exported_at desc limit 50`)
  return (((res as unknown as { rows?: Record<string, unknown>[] }).rows ?? []) as Record<string, unknown>[]).map((r) => ({
    id: Number(r.id),
    barberId: Number(r.barber_id),
    periodFrom: String(r.period_from).slice(0, 10),
    periodTo: String(r.period_to).slice(0, 10),
    exportedByName: String(r.exported_by_name),
    exportedAt: iso(r.exported_at as Date) ?? "",
    counts: r.counts,
  }))
}

// --- 4. Rules watch ---------------------------------------------------------

export async function currentRuleValues(kind: RuleKind, today: string): Promise<RuleValues | null> {
  if (kind === "nmw") {
    const rows = await db
      .select({ band: minimumWageRates.band, rate: minimumWageRates.hourlyRate, from: minimumWageRates.effectiveFrom })
      .from(minimumWageRates)
      .where(lte(minimumWageRates.effectiveFrom, today))
      .orderBy(desc(minimumWageRates.effectiveFrom), desc(minimumWageRates.id))
    const v: RuleValues = {}
    for (const r of rows) if (v[r.band] == null) v[r.band] = Number(r.rate)
    return Object.keys(v).length ? v : null
  }
  if (kind === "ssp") {
    const [r] = await db
      .select({ weeklyRate: sspRates.weeklyRate, awePercent: sspRates.awePercent })
      .from(sspRates)
      .where(lte(sspRates.effectiveFrom, today))
      .orderBy(desc(sspRates.effectiveFrom))
      .limit(1)
    return r ? { weeklyRate: Number(r.weeklyRate), awePercent: Number(r.awePercent) } : null
  }
  if (kind === "holiday") return { weeks: 5.6, capDays: 28 }
  return null
}

export async function getRulesWatch() {
  if (!(await stage9SchemaReady())) return { ready: false as const, sources: [], proposals: [] }
  const sources = await db.select().from(ruleWatchSources).orderBy(ruleWatchSources.key)
  const proposals = await db.select().from(ruleChangeProposals).orderBy(desc(ruleChangeProposals.detectedAt)).limit(100)
  return { ready: true as const, sources, proposals }
}

// --- 5. Access review -------------------------------------------------------

export async function getAccessSubjects(): Promise<AccessSubject[]> {
  const users = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      canViewDashboard: user.canViewDashboard,
      isHrLead: user.isHrLead,
      isTrainingLead: user.isTrainingLead,
      isSocialMedia: user.isSocialMedia,
      leadAreas: user.leadAreas,
      suspendedAt: user.suspendedAt,
      updatedAt: user.updatedAt,
    })
    .from(user)
  const lastSeen = await db.execute(sql`select user_id, max(updated_at) as seen from session group by user_id`).catch(() => null)
  const seen = new Map<string, string>()
  for (const r of ((lastSeen as unknown as { rows?: Record<string, unknown>[] })?.rows ?? []) as Record<string, unknown>[]) {
    seen.set(String(r.user_id), iso(r.seen as Date) ?? "")
  }
  const people = await db
    .select({
      id: barbers.id,
      name: barbers.name,
      userId: barbers.userId,
      active: barbers.active,
      role: barbers.role,
      siteName: sites.name,
      managerUserId: barbers.managerUserId,
    })
    .from(barbers)
    .leftJoin(sites, eq(sites.id, barbers.siteId))
  const nameById = new Map(users.map((u) => [u.id, u.name]))
  const subjects: AccessSubject[] = users.map((u) => {
    const b = people.find((p) => p.userId === u.id)
    const roles = [
      u.canViewDashboard ? "Dashboard" : null,
      areasLedBy(u.email).length ? `Functional lead: ${areasLedBy(u.email).join(", ")}` : null,
      u.isHrLead ? "HR team access" : null,
      u.isTrainingLead ? "Training input" : null,
      u.isSocialMedia ? "Social input" : null,
      u.leadAreas ? `Input areas: ${u.leadAreas}` : null,
      b?.role ?? null,
    ].filter(Boolean) as string[]
    return {
      key: `user:${u.id}`,
      userId: u.id,
      name: u.name,
      email: u.email,
      roles,
      site: b?.siteName ?? null,
      manager: b?.managerUserId ? nameById.get(b.managerUserId) ?? null : null,
      lastActive: seen.get(u.id) ?? null,
      state: u.suspendedAt ? "suspended" : b && !b.active ? "inactive" : "active",
    }
  })
  for (const p of people.filter((x) => !x.userId)) {
    subjects.push({
      key: `barber:${p.id}`,
      userId: null,
      name: p.name,
      email: null,
      roles: [p.role ?? "Barber"],
      site: p.siteName,
      manager: p.managerUserId ? nameById.get(p.managerUserId) ?? null : null,
      lastActive: null,
      state: "no-login",
    })
  }
  return subjects.sort((a, b) => a.name.localeCompare(b.name))
}

export async function getAccessReview(today: string) {
  const period = reviewPeriod(today)
  const subjects = await getAccessSubjects()
  if (!(await stage9SchemaReady())) return { ready: false as const, period, dueOn: reviewDueOn(period), review: null, subjects, decisions: [] }
  const [review] = await db.select().from(accessReviews).where(eq(accessReviews.period, period))
  const decisions = review
    ? await db.select().from(accessReviewDecisions).where(eq(accessReviewDecisions.reviewId, review.id))
    : []
  return { ready: true as const, period, dueOn: reviewDueOn(period), review: review ?? null, subjects, decisions }
}

// --- 6. Cadence proof -------------------------------------------------------

/**
 * Four completed weeks of cadence, built from records that already exist: the
 * weekly board report, each site's weekly standards check, and governance
 * meetings. Due = the Monday after week ending.
 */
export async function getCadence(today: string): Promise<{ periodStart: string; periodEnd: string; items: CadenceItem[] }> {
  const periodEnd = lastWeekEnding(today)
  const weeks = [0, 1, 2, 3].map((i) => addDays(periodEnd, -7 * i))
  const periodStart = addDays(weeks[3], -6)
  const reports = await db
    .select({ weekEnding: weeklyReports.weekEnding, sentAt: weeklyReports.reportSentAt })
    .from(weeklyReports)
    .where(inArray(weeklyReports.weekEnding, weeks))
  const siteRows = await db.select({ id: sites.id, name: sites.name, siteType: sites.siteType }).from(sites).orderBy(sites.name)
  const checks = await db
    .select({ siteId: siteStandardsChecks.siteId, weekEnding: siteStandardsChecks.weekEnding, submittedAt: siteStandardsChecks.submittedAt })
    .from(siteStandardsChecks)
    .where(inArray(siteStandardsChecks.weekEnding, weeks))
  const meetings = await db
    .select({ id: governanceMeetings.id, forum: governanceMeetings.forum, heldOn: governanceMeetings.heldOn, completed: governanceMeetings.completed })
    .from(governanceMeetings)
    .where(and(gte(governanceMeetings.heldOn, periodStart), lte(governanceMeetings.heldOn, periodEnd)))
  const items: CadenceItem[] = []
  for (const w of weeks) {
    const due = addDays(w, 2)
    const r = reports.find((x) => x.weekEnding === w)
    const done = r?.sentAt ? londonToday(r.sentAt) : null
    items.push({ key: `report:${w}`, title: `Board report w/e ${w}`, owner: "Cosmin (COO)", dueOn: due, completedOn: done, evidence: done ? `Sent ${done}` : null, state: cadenceState(due, done, today) })
    for (const s of siteRows) {
      const c = checks.find((x) => x.siteId === s.id && x.weekEnding === w)
      const cdone = c?.submittedAt ? londonToday(c.submittedAt) : null
      items.push({ key: `site:${s.id}:${w}`, title: `${s.name} standards check w/e ${w}`, owner: "Site manager", dueOn: due, completedOn: cdone, evidence: cdone ? `Submitted ${cdone}` : null, state: cadenceState(due, cdone, today) })
    }
  }
  for (const m of meetings) {
    const held = String(m.heldOn).slice(0, 10)
    items.push({ key: `meeting:${m.id}`, title: `${m.forum} meeting`, owner: "Chair", dueOn: held, completedOn: m.completed ? held : null, evidence: m.completed ? "Minutes recorded" : null, state: cadenceState(held, m.completed ? held : null, today) })
  }
  return { periodStart, periodEnd, items }
}

export async function getAttestations() {
  if (!(await stage9SchemaReady())) return []
  return db.select().from(cadenceAttestations).orderBy(desc(cadenceAttestations.attestedAt)).limit(24)
}

// --- 7. Change control ------------------------------------------------------

export async function getChanges() {
  if (!(await stage9SchemaReady())) return { ready: false as const, rows: [] }
  const rows = await db.select().from(changeRegister).orderBy(desc(changeRegister.createdAt)).limit(200)
  return { ready: true as const, rows }
}

// --- 9. Site standards photos ----------------------------------------------

export type SitePhotoWeek = {
  siteId: number
  siteName: string
  weekEnding: string
  checkSubmittedAt: string | null
  failedCount: number | null
  photos: { id: number; fileName: string; mime: string; fileSize: number; uploadedByName: string; uploadedAt: string }[]
  review: { status: "accepted" | "rejected"; reason: string | null; reviewedByName: string; reviewedAt: string } | null
  state: WeekState
}

export async function getSitePhotoWeeks(siteIds: number[] | "all", weekEnding: string, today: string): Promise<{ ready: boolean; rows: SitePhotoWeek[] }> {
  const ready = await stage9SchemaReady()
  const siteRows = await db.select({ id: sites.id, name: sites.name }).from(sites).orderBy(sites.name)
  const chosen = siteRows.filter((s) => siteIds === "all" || siteIds.includes(s.id))
  if (!chosen.length) return { ready, rows: [] }
  const ids = chosen.map((s) => s.id)
  const checks = await db
    .select({ siteId: siteStandardsChecks.siteId, submittedAt: siteStandardsChecks.submittedAt, failedCount: siteStandardsChecks.failedCount })
    .from(siteStandardsChecks)
    .where(and(eq(siteStandardsChecks.weekEnding, weekEnding), inArray(siteStandardsChecks.siteId, ids)))
  const photos = ready
    ? await db
        .select({
          id: siteStandardsPhotos.id,
          siteId: siteStandardsPhotos.siteId,
          fileName: siteStandardsPhotos.fileName,
          mime: siteStandardsPhotos.mime,
          fileSize: siteStandardsPhotos.fileSize,
          uploadedByName: siteStandardsPhotos.uploadedByName,
          uploadedAt: siteStandardsPhotos.uploadedAt,
        })
        .from(siteStandardsPhotos)
        .where(and(eq(siteStandardsPhotos.weekEnding, weekEnding), inArray(siteStandardsPhotos.siteId, ids), isNull(siteStandardsPhotos.deletedAt)))
    : []
  const reviews = ready
    ? await db
        .select()
        .from(siteStandardsReviews)
        .where(and(eq(siteStandardsReviews.weekEnding, weekEnding), inArray(siteStandardsReviews.siteId, ids), isNull(siteStandardsReviews.supersededAt)))
    : []
  return {
    ready,
    rows: chosen.map((s) => {
      const c = checks.find((x) => x.siteId === s.id)
      const p = photos.filter((x) => x.siteId === s.id)
      const r = reviews.find((x) => x.siteId === s.id)
      const review = r ? { status: r.status as "accepted" | "rejected", reason: r.reason, reviewedByName: r.reviewedByName, reviewedAt: r.reviewedAt.toISOString() } : null
      const checkSubmittedAt = c?.submittedAt ? c.submittedAt.toISOString() : null
      return {
        siteId: s.id,
        siteName: s.name,
        weekEnding,
        checkSubmittedAt,
        failedCount: c?.failedCount ?? null,
        photos: p.map((x) => ({ ...x, uploadedAt: x.uploadedAt.toISOString() })),
        review,
        state: weekState({ weekEnding, checkSubmittedAt, photoCount: p.length, review, today }),
      }
    }),
  }
}

// --- 10. People rhythm ------------------------------------------------------

export type PeopleRhythmRow = { barberId: number; name: string; siteName: string | null; manager: string | null; lines: RhythmLine[] }

export async function getPeopleRhythm(today: string): Promise<PeopleRhythmRow[]> {
  const people = await db
    .select({ id: barbers.id, name: barbers.name, siteName: sites.name, managerUserId: barbers.managerUserId, allowance: barbers.holidayAllowance })
    .from(barbers)
    .leftJoin(sites, eq(sites.id, barbers.siteId))
    .where(eq(barbers.active, true))
    .orderBy(barbers.name)
  const users = await db.select({ id: user.id, name: user.name }).from(user)
  const nameById = new Map(users.map((u) => [u.id, u.name]))
  const otos = await db
    .select({ barberId: oneToOnes.barberId, status: oneToOnes.status, scheduledFor: oneToOnes.scheduledFor, completedAt: oneToOnes.completedAt })
    .from(oneToOnes)
  const cycles = await db
    .select({ barberId: threeSixtyCycles.barberId, status: threeSixtyCycles.status, dueOn: threeSixtyCycles.dueOn, completedAt: threeSixtyCycles.completedAt, openedOn: threeSixtyCycles.openedOn })
    .from(threeSixtyCycles)
    .orderBy(desc(threeSixtyCycles.openedOn))
  const plans = await db.select({ barberId: learningPlans.barberId, lastReviewedAt: learningPlans.lastReviewedAt }).from(learningPlans)
  const year = Number(today.slice(0, 4))
  const used = await db
    .select({ barberId: leaveRequests.barberId, days: sql<number>`coalesce(sum(${leaveRequests.days}),0)::float` })
    .from(leaveRequests)
    .where(and(eq(leaveRequests.leaveYear, year), sql`lower(${leaveRequests.kind}) = 'holiday'`, sql`${leaveRequests.status} not in ('Declined','Cancelled')`))
    .groupBy(leaveRequests.barberId)
  return people.map((p) => {
    const mine = otos.filter((o) => o.barberId === p.id)
    const lastCompleted = mine.filter((o) => o.completedAt).map((o) => o.completedAt!.toISOString()).sort().pop() ?? null
    const nextScheduled = mine.filter((o) => o.status === "Scheduled").map((o) => o.scheduledFor.toISOString()).sort()[0] ?? null
    const cycle = cycles.find((c) => c.barberId === p.id)
    const plan = plans.find((x) => x.barberId === p.id)
    const u = used.find((x) => x.barberId === p.id)
    return {
      barberId: p.id,
      name: p.name,
      siteName: p.siteName,
      manager: p.managerUserId ? nameById.get(p.managerUserId) ?? null : null,
      lines: [
        oneToOneLine(lastCompleted, nextScheduled, today),
        threeSixtyLine(cycle ? { status: cycle.status, dueOn: cycle.dueOn ? String(cycle.dueOn).slice(0, 10) : null, completedAt: iso(cycle.completedAt) } : null, today),
        learningLine(iso(plan?.lastReviewedAt), today),
        holidayLine({ allowance: Number(p.allowance ?? 0), used: Number(u?.days ?? 0), today }),
      ],
    }
  })
}

// --- 11. Customer loop ------------------------------------------------------

export async function getCustomerSignals(today: string) {
  const siteRows = await db.select({ id: sites.id, name: sites.name }).from(sites).orderBy(sites.name)
  if (!(await stage9SchemaReady())) return { ready: false as const, rows: [], counts: signalCounts([], today), sites: siteRows }
  const rows = await db.select().from(customerSignals).orderBy(desc(customerSignals.receivedOn), desc(customerSignals.id)).limit(500)
  const facts: SignalFact[] = rows.map((r) => ({ source: r.source as SignalFact["source"], kind: r.kind as SignalFact["kind"], status: r.status as SignalFact["status"], receivedOn: String(r.receivedOn) }))
  return { ready: true as const, rows, counts: signalCounts(facts, today), sites: siteRows }
}

// --- 8. Daily exceptions (factual counts and ages only) ---------------------

export async function getExceptionLines(today: string): Promise<ExceptionLine[]> {
  const lines: ExceptionLine[] = []
  const hr = (kind: ExceptionLine["kind"], label: string, since: string | null, href: string) =>
    // Stage 12: HR exceptions are owned by the HR lead only. HR_GROUP ("hr")
    // was not a deliverable address and implied Martin/Cosmin were assignees.
    lines.push({ kind, ownerEmail: HR_LEAD_EMAIL, ownerName: "Luke Dilly (HR)", label, since, href })

  const issues = await db
    .select({ kind: hrComplianceIssues.kind, createdAt: hrComplianceIssues.createdAt })
    .from(hrComplianceIssues)
    .where(sql`${hrComplianceIssues.status} <> 'resolved'`)
  for (const i of issues) {
    const since = i.createdAt.toISOString()
    if (i.kind.startsWith("wage") || i.kind.includes("owed")) hr("owed-wages", "Owed wages", since, "/admin/wages")
    else if (i.kind.startsWith("payslip")) hr("unconfirmed-payslips", "Unconfirmed payslips", since, "/admin/payslips")
    else if (i.kind.includes("declaration")) hr("missing-declarations", "Missing declarations", since, "/admin/compliance")
    else if (i.kind.includes("hours")) hr("missing-hours", "Missing hours", since, "/team/hours")
    else if (i.kind.includes("ssp") || i.kind.includes("sickness")) hr("ssp-zero", "Sickness / SSP", since, "/team/sickness")
    else if (i.kind.startsWith("holiday")) hr("holiday-risk", "Holiday", since, "/admin/holiday")
    else hr("other-compliance", "Other compliance issues", since, "/admin/compliance")
  }

  const cadence = await getCadence(today)
  for (const c of cadence.items.filter((x) => x.state === "missed")) {
    lines.push({ kind: "overdue-cadence", ownerEmail: COO_EMAIL, ownerName: "Cosmin (COO)", label: "Missed cadence items", since: c.dueOn, href: "/automation/cadence" })
  }

  if (await stage9SchemaReady()) {
    const queued = await db.select({ receivedAt: payslipIntakeItems.receivedAt }).from(payslipIntakeItems).where(eq(payslipIntakeItems.status, "queued"))
    for (const q of queued) hr("intake-queue", "Payslips waiting in intake", q.receivedAt.toISOString(), "/automation/intake")
    const props = await db.select({ detectedAt: ruleChangeProposals.detectedAt }).from(ruleChangeProposals).where(eq(ruleChangeProposals.status, "proposed"))
    for (const p of props) hr("rule-proposals", "GOV.UK rule changes to decide", p.detectedAt.toISOString(), "/automation/rules")
    const changes = await db.select({ createdAt: changeRegister.createdAt }).from(changeRegister).where(inArray(changeRegister.status, ["draft", "submitted"]))
    for (const c of changes) hr("change-approvals", "Changes awaiting approval", c.createdAt.toISOString(), "/automation/changes")
    const period = reviewPeriod(today)
    const [rev] = await db.select({ status: accessReviews.status }).from(accessReviews).where(eq(accessReviews.period, period))
    if (today > reviewDueOn(period) && rev?.status !== "completed") hr("overdue-access-review", "Access review overdue", reviewDueOn(period), "/automation/access-review")
    const signals = await db
      .select({ receivedOn: customerSignals.receivedOn })
      .from(customerSignals)
      .where(eq(customerSignals.status, "open"))
    for (const s of signals.filter((x) => isStale(String(x.receivedOn), today))) {
      lines.push({ kind: "customer-stale", ownerEmail: CUSTOMER_LOOP_OWNER_EMAIL, ownerName: "Mario (customer loop)", label: "Customer items open 3+ days", since: String(s.receivedOn), href: "/automation/customers" })
    }
    const week = lastWeekEnding(today)
    const photoWeeks = await getSitePhotoWeeks("all", week, today)
    for (const w of photoWeeks.rows.filter((x) => x.state === "late")) {
      lines.push({ kind: "site-standards", ownerEmail: COO_EMAIL, ownerName: "Cosmin (COO)", label: "Site standards evidence late", since: addDays(week, 2), href: "/automation/site-photos" })
    }
  }
  return lines
}

export async function getRecentNudges() {
  if (!(await stage9SchemaReady())) return []
  return db.select().from(automationNudges).orderBy(desc(automationNudges.sentAt)).limit(30)
}

export async function getPayslipFileIndex() {
  return db
    .select({ id: apprenticePayslips.id, barberId: apprenticePayslips.barberId, taxYear: apprenticePayslips.taxYear, taxWeek: apprenticePayslips.taxWeek, fileName: apprenticePayslips.sourceFilename })
    .from(apprenticePayslips)
    .where(isNull(apprenticePayslips.deletedAt))
}
