import "server-only"
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, ne, or } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  apprenticeDeclarations,
  apprenticeWagePayments,
  apprenticeWageRecords,
  apprenticeWeeklyHours,
  barberPayRates,
  barbers,
  hrComplianceIssues,
  leaveRequests,
  sicknessAbsences,
  sites,
} from "@/lib/db/schema"
import { londonToday } from "@/lib/pay-rates"
import { ageOn, bandFor, bandLabel, fmtDay, fmtMoney } from "@/lib/pay-shared"
import { addDaysIso, weekEndingFor } from "@/lib/rota-shared"
import { summariseWeek, type HoursDay } from "@/lib/hours-shared"
import { isOwed, reconcileWageLines, wageStatus, zeroSspDays, type WageLine } from "@/lib/wages-shared"
import { holidayFindings } from "@/lib/holiday-compliance"
import { getPayslipConfirmFindings } from "@/lib/payslip-confirm"
import {
  compareDeclarations,
  declarationDueDate,
  type DeclarationAnswers,
} from "@/lib/declarations-shared"
import {
  CASH_CONFIRM_DAYS,
  HOURS_CONFIRM_DAYS,
  ISSUE_KINDS,
  RATE_CHANGE_ALERT_DAYS,
  type ComplianceIssue,
  type IssueKind,
  type IssueSeverity,
  type IssueStatus,
} from "@/lib/compliance-shared"
import { audit, SYSTEM_ACTOR } from "@/lib/hr-audit"
import {
  QUALIFYING_SOURCE_LABEL,
  SELF_CERT_MAX_DAYS,
  SSP_STATUS_LABEL,
  needsFitNote,
  type QualifyingSource,
  type SspDayStatus,
} from "@/lib/ssp-shared"

/**
 * First week the compliance programme tracks. Weeks before it were never
 * recorded in the app, so they aren't flagged as missing.
 */
export const COMPLIANCE_START_WEEK = "2026-10-17"
/** How many completed weeks back the daily check looks. */
const WEEKS_BACK = 8
const LEAVER_WINDOW_DAYS = 56

/** Kinds that clear themselves once the missing thing arrives. */
const SELF_CLEARING: IssueKind[] = [
  "hours-missing",
  "declaration-missing",
  "cash-unconfirmed",
  "missing-data",
  "sickness-unconfirmed",
  "fit-note-missing",
  "payslip-manager-unconfirmed",
  "payslip-individual-unconfirmed",
  "payslip-unable-to-confirm",
]
/** Money kinds clear only when a payment (or recalculation) removes the balance. */
const PAYMENT_CLEARING: IssueKind[] = ["wage-owed", "wage-unpriced"]

export type CompliancePerson = {
  barberId: number
  name: string
  siteName: string
  active: boolean
  userId: string | null
  managerUserId: string | null
  dateOfBirth: string | null
  apprenticeStartDate: string | null
  employedFrom: string | null
  leavingDate: string | null
}

export async function getCompliancePeople(): Promise<CompliancePerson[]> {
  const today = londonToday()
  const rows = await db
    .select({
      barberId: barbers.id,
      name: barbers.name,
      siteName: sites.name,
      active: barbers.active,
      userId: barbers.userId,
      managerUserId: barbers.managerUserId,
      dateOfBirth: barbers.dateOfBirth,
      apprenticeStartDate: barbers.apprenticeStartDate,
      startDate: barbers.startDate,
      leavingDate: barbers.leavingDate,
    })
    .from(barbers)
    .leftJoin(sites, eq(sites.id, barbers.siteId))
    .where(
      and(
        eq(barbers.isApprentice, true),
        or(
          eq(barbers.active, true),
          and(isNotNull(barbers.leavingDate), gte(barbers.leavingDate, addDaysIso(today, -LEAVER_WINDOW_DAYS))),
        ),
      ),
    )
    .orderBy(asc(sites.name), asc(barbers.name))
  return rows.map((r) => {
    const start = r.startDate ?? r.apprenticeStartDate
    return {
      barberId: r.barberId,
      name: r.name,
      siteName: r.siteName ?? "No site",
      active: r.active,
      userId: r.userId,
      managerUserId: r.managerUserId,
      dateOfBirth: r.dateOfBirth ? String(r.dateOfBirth) : null,
      apprenticeStartDate: r.apprenticeStartDate ? String(r.apprenticeStartDate) : null,
      employedFrom: start ? String(start) : null,
      leavingDate: r.leavingDate ? String(r.leavingDate) : null,
    }
  })
}

function employedInWeek(p: CompliancePerson, weekEnding: string): boolean {
  const weekStart = addDaysIso(weekEnding, -6)
  if (p.employedFrom && p.employedFrom > weekEnding) return false
  if (p.leavingDate && p.leavingDate < weekStart) return false
  return true
}

type Finding = {
  dedupeKey: string
  wageRecordId?: number
  barberId: number
  weekEnding: string | null
  kind: IssueKind
  title: string
  detail: string | null
  dueDate?: string | null
  severity?: IssueSeverity
}

/** Completed weeks the check covers, newest first. */
export function weeksToCheck(today: string): string[] {
  const lastCompleted = addDaysIso(weekEndingFor(today), -7)
  const weeks: string[] = []
  for (let i = 0; i < WEEKS_BACK; i++) {
    const w = addDaysIso(lastCompleted, -7 * i)
    if (w < COMPLIANCE_START_WEEK) break
    weeks.push(w)
  }
  return weeks
}

/** Next date someone moves to a different minimum-wage band, within `days`. */
function nextBandChange(
  p: CompliancePerson,
  today: string,
  days: number,
): { date: string; from: string; to: string } | null {
  const profile = { dateOfBirth: p.dateOfBirth, isApprentice: true, apprenticeStartDate: p.apprenticeStartDate }
  const now = bandFor(profile, today).band
  if (!now) return null
  for (let i = 1; i <= days; i++) {
    const d = addDaysIso(today, i)
    const b = bandFor(profile, d).band
    if (b && b !== now) return { date: d, from: bandLabel(now), to: bandLabel(b) }
  }
  return null
}

async function collectFindings(today: string): Promise<{ findings: Finding[]; checkedKeys: Set<string> }> {
  const people = await getCompliancePeople()
  const weeks = weeksToCheck(today)
  const ids = people.map((p) => p.barberId)
  const findings: Finding[] = []
  if (!ids.length) return { findings, checkedKeys: new Set() }

  const weekFilter = weeks.length ? inArray(apprenticeWeeklyHours.weekEnding, weeks) : undefined
  const [hours, wages, declarations, rates] = await Promise.all([
    weeks.length
      ? db
          .select()
          .from(apprenticeWeeklyHours)
          .where(and(inArray(apprenticeWeeklyHours.barberId, ids), weekFilter))
      : Promise.resolve([]),
    db.select().from(apprenticeWageRecords).where(inArray(apprenticeWageRecords.barberId, ids)),
    weeks.length
      ? db
          .select()
          .from(apprenticeDeclarations)
          .where(
            and(
              inArray(apprenticeDeclarations.barberId, ids),
              inArray(apprenticeDeclarations.weekEnding, weeks),
            ),
          )
      : Promise.resolve([]),
    db.select().from(barberPayRates).where(inArray(barberPayRates.barberId, ids)),
  ])
  const wageIds = wages.map((w) => w.id)
  const payments = wageIds.length
    ? await db.select().from(apprenticeWagePayments).where(inArray(apprenticeWagePayments.wageRecordId, wageIds))
    : []

  for (const p of people) {
    // --- Per person: missing pay details + upcoming band changes ----------
    const myRates = rates.filter((r) => r.barberId === p.barberId && String(r.effectiveFrom) <= today)
    const missing: string[] = []
    if (!p.dateOfBirth) missing.push("date of birth")
    if (!p.apprenticeStartDate) missing.push("apprenticeship start date")
    if (!myRates.length) missing.push("hourly rate")
    else if (!myRates.some((r) => r.contractedHours != null)) missing.push("contracted hours")
    if (p.active && missing.length)
      findings.push({
        dedupeKey: `missing-data:${p.barberId}`,
        barberId: p.barberId,
        weekEnding: null,
        kind: "missing-data",
        title: `Missing ${missing.join(", ")}`,
        detail: "Add these on the Hourly Pay screen so pay and minimum wage can be checked.",
      })

    if (p.active) {
      const change = nextBandChange(p, today, RATE_CHANGE_ALERT_DAYS[0])
      if (change) {
        const daysAway = Math.round((Date.parse(change.date) - Date.parse(today)) / 86_400_000)
        const window = RATE_CHANGE_ALERT_DAYS.filter((d) => daysAway <= d).at(-1)
        if (window)
          findings.push({
            dedupeKey: `rate-change:${p.barberId}:${change.date}:${window}`,
            barberId: p.barberId,
            weekEnding: null,
            kind: "rate-change-due",
            title: `Moves from ${change.from} to ${change.to} minimum wage on ${fmtDay(change.date)}`,
            detail: `${daysAway} days away. Check their hourly rate from ${fmtDay(change.date)} meets the new band and add a new rate on the Hourly Pay screen if not.`,
            dueDate: change.date,
          })
      }
    }

    // --- Per week ---------------------------------------------------------
    for (const w of weeks) {
      if (!employedInWeek(p, w)) continue
      const h = hours.find((r) => r.barberId === p.barberId && String(r.weekEnding) === w)
      if (h?.status !== "confirmed") {
        if (today > addDaysIso(w, HOURS_CONFIRM_DAYS))
          findings.push({
            dedupeKey: `hours-missing:${p.barberId}:${w}`,
            barberId: p.barberId,
            weekEnding: w,
            kind: "hours-missing",
            title: `Hours for week ending ${fmtDay(w)} not confirmed`,
            detail: "The manager needs to confirm the week's hours on the Apprentice hours page.",
          })
      } else {
        const days = h.days as HoursDay[]
        const under18 = p.dateOfBirth ? ageOn(p.dateOfBirth, w) < 18 : false
        const summary = summariseWeek(days, { contractedHours: null, under18 })
        const breakWarnings = summary.warnings.filter((x) => x.includes("break"))
        if (breakWarnings.length)
          findings.push({
            dedupeKey: `missed-break:${p.barberId}:${w}`,
            barberId: p.barberId,
            weekEnding: w,
            kind: "missed-break",
            title: `Break shorter than required on ${breakWarnings.length} day${breakWarnings.length === 1 ? "" : "s"}`,
            detail: breakWarnings.join(" "),
          })
        const youngWarnings = summary.warnings.filter((x) => x.includes("under 18"))
        if (youngWarnings.length)
          findings.push({
            dedupeKey: `young-worker:${p.barberId}:${w}`,
            barberId: p.barberId,
            weekEnding: w,
            kind: "young-worker-hours",
            title: "Under-18 working-time limit exceeded",
            detail: youngWarnings.join(" "),
          })
      }

      // Declarations, once the Sunday deadline has passed.
      const due = declarationDueDate(w)
      const mine = declarations.filter((d) => d.barberId === p.barberId && String(d.weekEnding) === w)
      const mgr = mine.find((d) => d.role === "manager")
      const app = mine.find((d) => d.role === "apprentice")
      if (today > due) {
        for (const [role, row] of [
          ["manager", mgr],
          ["apprentice", app],
        ] as const) {
          if (!row)
            findings.push({
              dedupeKey: `declaration-missing:${p.barberId}:${w}:${role}`,
              barberId: p.barberId,
              weekEnding: w,
              kind: "declaration-missing",
              title: `${role === "manager" ? "Manager" : "Apprentice"} declaration missing for week ending ${fmtDay(w)}`,
              detail: `It was due by 23:59 on ${fmtDay(due)}.`,
            })
        }
      }
      if (mgr || app) {
        const cmp = compareDeclarations(
          (mgr?.answers as DeclarationAnswers) ?? null,
          (app?.answers as DeclarationAnswers) ?? null,
        )
        if (cmp.mismatches.length)
          findings.push({
            dedupeKey: `declaration-mismatch:${p.barberId}:${w}`,
            barberId: p.barberId,
            weekEnding: w,
            kind: "declaration-mismatch",
            title: `Manager and apprentice gave different answers (${cmp.mismatches.length})`,
            detail: cmp.mismatches.join(" · "),
          })
        if (cmp.concerns.length)
          findings.push({
            dedupeKey: `declaration-concern:${p.barberId}:${w}`,
            barberId: p.barberId,
            weekEnding: w,
            kind: "declaration-concern",
            title: "Declaration answers need review",
            detail: cmp.concerns.map((c) => `${c.question} (${c.by.join(" & ")})`).join(" · "),
          })
      }
    }

    // --- Wages (all weeks, since money owed doesn't expire) --------------
    // No start-week filter: the Wages ledger lists every owed week, so the
    // compliance check must see exactly the same set (one issue per week).
    for (const r of wages.filter((x) => x.barberId === p.barberId)) {
      const w = String(r.weekEnding)
      const mine = payments.filter((x) => x.wageRecordId === r.id)
      const grossPay = r.grossPay == null ? null : Number(r.grossPay)
      const paidTotal = mine.reduce((s, x) => s + Number(x.amount), 0)
      const balance = grossPay == null ? null : Math.round((grossPay - paidTotal) * 100) / 100
      const dueDate = String(r.dueDate)
      const status = wageStatus({ grossPay, paidTotal, balance, dueDate, today })
      if (status === "unpriced")
        findings.push({
          dedupeKey: `wage-unpriced:${p.barberId}:${w}`,
          barberId: p.barberId,
          weekEnding: w,
          kind: "wage-unpriced",
          wageRecordId: r.id,
          title: `Wage for week ending ${fmtDay(w)} can't be calculated`,
          detail: r.issues.join(" "),
        })
      if (r.belowMinimum)
        findings.push({
          dedupeKey: `below-minimum:${p.barberId}:${w}`,
          barberId: p.barberId,
          weekEnding: w,
          kind: "below-minimum",
          title: `Hourly rate below minimum wage, week ending ${fmtDay(w)}`,
          detail: "One or more paid days were priced below the minimum wage for their band. Correct the rate and pay any arrears.",
        })
      const wageLines = (r.lines as WageLine[]) ?? []
      for (const z of zeroSspDays(wageLines))
        findings.push({
          dedupeKey: `ssp-zero:${p.barberId}:${z.date}`,
          barberId: p.barberId,
          weekEnding: w,
          kind: "ssp-zero",
          wageRecordId: r.id,
          title: `${p.name} sick on ${fmtDay(z.date)}, a working day, but paid £0 SSP`,
          detail: `Reason: ${SSP_STATUS_LABEL[z.status as SspDayStatus] ?? z.status}. Working day because: ${
            QUALIFYING_SOURCE_LABEL[(z.source ?? "none") as QualifyingSource] ?? z.source
          }. Check the SSP rate, earnings history and absence, then recalculate the week.`,
        })
      const mismatch = reconcileWageLines(grossPay, wageLines)
      if (mismatch)
        findings.push({
          dedupeKey: `pay-lines-mismatch:${p.barberId}:${w}`,
          barberId: p.barberId,
          weekEnding: w,
          kind: "pay-lines-mismatch",
          wageRecordId: r.id,
          title: `Pay lines don't add up for week ending ${fmtDay(w)}`,
          detail: `${mismatch} The payment default would be wrong. Recalculate the week.`,
        })
      if (isOwed(status) && status !== "unpriced")
        findings.push({
          dedupeKey: `wage-owed:${p.barberId}:${w}`,
          barberId: p.barberId,
          weekEnding: w,
          kind: "wage-owed",
          wageRecordId: r.id,
          severity: status === "overdue" ? "high" : "medium",
          title: `${fmtMoney(balance ?? 0)} owed for week ending ${fmtDay(w)}`,
          detail: `${status === "overdue" ? "Overdue — was due" : "Due"} ${fmtDay(dueDate)}. Closes automatically when payment is recorded.`,
          dueDate,
        })
      const latePaid = mine.some((x) => String(x.paidOn) > dueDate)
      if (latePaid && w >= COMPLIANCE_START_WEEK)
        findings.push({
          dedupeKey: `late-payment:${p.barberId}:${w}`,
          barberId: p.barberId,
          weekEnding: w,
          kind: "late-payment",
          title: `Wage for week ending ${fmtDay(w)} was paid after it was due`,
          detail: `Due ${fmtDay(dueDate)}.`,
          dueDate,
        })
      for (const pay of mine.filter((x) => x.method === "cash")) {
        if (pay.disputedAt)
          findings.push({
            dedupeKey: `cash-disputed:${pay.id}`,
            barberId: p.barberId,
            weekEnding: w,
            kind: "cash-disputed",
            title: `Cash payment of ${fmtMoney(Number(pay.amount))} disputed`,
            detail: pay.disputeReason,
          })
        else if (!pay.receivedAt && Date.now() - pay.createdAt.getTime() > CASH_CONFIRM_DAYS * 86_400_000)
          findings.push({
            dedupeKey: `cash-unconfirmed:${pay.id}`,
            barberId: p.barberId,
            weekEnding: w,
            kind: "cash-unconfirmed",
            title: `Cash payment of ${fmtMoney(Number(pay.amount))} not confirmed as received`,
            detail: `Paid ${fmtDay(String(pay.paidOn))}${pay.receiptNumber ? `, receipt ${pay.receiptNumber}` : ""}.`,
          })
      }
    }
  }

  // --- Sickness: every absence confirmed by a manager, fit note when over 7 days
  const sickness = await db
    .select({
      id: leaveRequests.id,
      barberId: leaveRequests.barberId,
      start: leaveRequests.startDate,
      end: leaveRequests.endDate,
      evidence: sicknessAbsences.evidence,
      confirmedAt: sicknessAbsences.confirmedAt,
    })
    .from(leaveRequests)
    .leftJoin(sicknessAbsences, eq(sicknessAbsences.leaveRequestId, leaveRequests.id))
    .where(
      and(
        inArray(leaveRequests.barberId, ids),
        eq(leaveRequests.kind, "sickness"),
        inArray(leaveRequests.status, ["Recorded", "Approved"]),
        gte(leaveRequests.endDate, addDaysIso(COMPLIANCE_START_WEEK, -6)),
      ),
    )
  for (const s of sickness) {
    const start = String(s.start)
    const end = String(s.end)
    const range = start === end ? fmtDay(start) : `${fmtDay(start)} to ${fmtDay(end)}`
    if (!s.confirmedAt && addDaysIso(start, 2) <= today)
      findings.push({
        dedupeKey: `sickness-unconfirmed:${s.id}`,
        barberId: s.barberId,
        weekEnding: weekEndingFor(start),
        kind: "sickness-unconfirmed",
        title: `Sickness ${range} not confirmed by a manager`,
        detail: "These days are unpaid until the manager confirms the absence on Sickness & SSP.",
        dueDate: addDaysIso(start, 2),
      })
    if (needsFitNote(start, end, s.evidence ?? "none") && addDaysIso(start, SELF_CERT_MAX_DAYS + 3) <= today)
      findings.push({
        dedupeKey: `fit-note-missing:${s.id}`,
        barberId: s.barberId,
        weekEnding: weekEndingFor(start),
        kind: "fit-note-missing",
        title: `Fit note needed for sickness ${range}`,
        detail: `Absences over ${SELF_CERT_MAX_DAYS} days need a fit note recorded.`,
      })
  }

  findings.push(
    ...(await holidayFindings(
      today,
      wages.map((r) => ({ barberId: r.barberId, weekEnding: String(r.weekEnding), lines: (r.lines as WageLine[]) ?? [] })),
    )),
  )

  for (const f of await getPayslipConfirmFindings(today)) {
    findings.push({ ...f, weekEnding: null })
  }

  // Keys the check could have produced this run, so self-clearing issues
  // outside these people/weeks are left alone.
  const checkedKeys = new Set(findings.map((f) => f.dedupeKey))
  return { findings, checkedKeys }
}

export type CheckRunResult = { raised: number; cleared: number; open: number }

/** Run every automated check and record new issues. Safe to run repeatedly. */
export async function runComplianceChecks(): Promise<CheckRunResult> {
  const today = londonToday()
  const { findings, checkedKeys } = await collectFindings(today)

  let raised = 0
  for (const f of findings) {
    const severity = f.severity ?? ISSUE_KINDS[f.kind].severity
    const [row] = await db
      .insert(hrComplianceIssues)
      .values({
        dedupeKey: f.dedupeKey,
        barberId: f.barberId,
        weekEnding: f.weekEnding,
        kind: f.kind,
        severity,
        title: f.title,
        detail: f.detail,
        dueDate: f.dueDate ?? null,
        wageRecordId: f.wageRecordId ?? null,
      })
      .onConflictDoNothing({ target: hrComplianceIssues.dedupeKey })
      .returning({ id: hrComplianceIssues.id })
    if (row) {
      raised++
      await audit({
        barberId: f.barberId,
        entity: "compliance_issue",
        entityId: row.id,
        action: "raised",
        summary: f.title,
        actor: SYSTEM_ACTOR,
      })
    }
  }

  // Clear self-clearing issues whose cause is gone.
  const openSelfClearing = await db
    .select()
    .from(hrComplianceIssues)
    .where(and(eq(hrComplianceIssues.status, "open"), inArray(hrComplianceIssues.kind, SELF_CLEARING)))
  let cleared = 0
  for (const issue of openSelfClearing) {
    if (checkedKeys.has(issue.dedupeKey)) continue
    await db
      .update(hrComplianceIssues)
      .set({
        status: "resolved",
        resolutionNote: "Cleared automatically — the missing item has since been provided.",
        resolvedByName: "System",
        resolvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(hrComplianceIssues.id, issue.id))
    cleared++
    await audit({
      barberId: issue.barberId,
      entity: "compliance_issue",
      entityId: issue.id,
      action: "auto-cleared",
      summary: issue.title,
      actor: SYSTEM_ACTOR,
    })
  }

  // Money issues close only when the balance is gone (payment recorded).
  const openMoney = await db
    .select()
    .from(hrComplianceIssues)
    .where(and(eq(hrComplianceIssues.status, "open"), inArray(hrComplianceIssues.kind, PAYMENT_CLEARING)))
  for (const issue of openMoney) {
    if (checkedKeys.has(issue.dedupeKey)) continue
    await db
      .update(hrComplianceIssues)
      .set({
        status: "resolved",
        resolutionNote: "Closed automatically — payment recorded and the week's balance is now £0.00.",
        resolvedByName: "System (payment)",
        resolvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(hrComplianceIssues.id, issue.id))
    cleared++
    await audit({
      barberId: issue.barberId,
      entity: "compliance_issue",
      entityId: issue.id,
      action: "auto-resolved-by-payment",
      summary: issue.title,
      actor: SYSTEM_ACTOR,
    })
  }

  const open = await db
    .select({ id: hrComplianceIssues.id })
    .from(hrComplianceIssues)
    .where(eq(hrComplianceIssues.status, "open"))
  return { raised, cleared, open: open.length }
}

export type ReconciliationRow = {
  barberId: number
  name: string
  weekEnding: string
  balance: number | null
  status: string
  issueId: number | null
}
export type WageReconciliation = {
  owedWeeks: number
  openOwedIssues: number
  /** Owed in Wages but no open compliance issue. */
  missingIssue: ReconciliationRow[]
  /** Open money issue but Wages says nothing is owed. */
  orphanIssues: { id: number; barberId: number; weekEnding: string | null; title: string }[]
  reconciled: boolean
}

/**
 * Cross-check: every owed week in the Wages ledger has exactly one open
 * compliance issue, and no open money issue exists for a settled week.
 * Shown on both the Wages and Compliance screens.
 */
export async function getWageReconciliation(): Promise<WageReconciliation> {
  const { getOutstandingWages } = await import("@/lib/wages")
  const [owed, openIssues] = await Promise.all([
    getOutstandingWages(),
    db
      .select()
      .from(hrComplianceIssues)
      .where(and(eq(hrComplianceIssues.status, "open"), inArray(hrComplianceIssues.kind, PAYMENT_CLEARING))),
  ])
  const keyFor = (v: { status: string; barberId: number; weekEnding: string }) =>
    `${v.status === "unpriced" ? "wage-unpriced" : "wage-owed"}:${v.barberId}:${v.weekEnding}`
  const issueByKey = new Map(openIssues.map((i) => [i.dedupeKey, i]))
  const owedKeys = new Set(owed.map(keyFor))
  const missingIssue = owed
    .filter((v) => !issueByKey.has(keyFor(v)))
    .map((v) => ({
      barberId: v.barberId,
      name: v.name,
      weekEnding: v.weekEnding,
      balance: v.balance,
      status: v.status,
      issueId: null,
    }))
  const orphanIssues = openIssues
    .filter((i) => !owedKeys.has(i.dedupeKey))
    .map((i) => ({ id: i.id, barberId: i.barberId, weekEnding: i.weekEnding ? String(i.weekEnding) : null, title: i.title }))
  return {
    owedWeeks: owed.length,
    openOwedIssues: openIssues.length,
    missingIssue,
    orphanIssues,
    reconciled: missingIssue.length === 0 && orphanIssues.length === 0,
  }
}

function toIssue(
  r: typeof hrComplianceIssues.$inferSelect,
  names: Map<number, { name: string; siteName: string }>,
): ComplianceIssue {
  const who = names.get(r.barberId)
  return {
    id: r.id,
    barberId: r.barberId,
    barberName: who?.name ?? `#${r.barberId}`,
    siteName: who?.siteName ?? "",
    weekEnding: r.weekEnding ? String(r.weekEnding) : null,
    kind: r.kind,
    severity: (["high", "medium", "low"].includes(r.severity) ? r.severity : "medium") as IssueSeverity,
    title: r.title,
    detail: r.detail,
    dueDate: r.dueDate ? String(r.dueDate) : null,
    status: (["open", "resolved", "dismissed"].includes(r.status) ? r.status : "open") as IssueStatus,
    resolutionNote: r.resolutionNote,
    resolvedByName: r.resolvedByName,
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    closureRequestedByName: r.closureRequestedByName,
    closureRequestedAt: r.closureRequestedAt?.toISOString() ?? null,
    closureReason: r.closureReason,
    closureOutcome: r.closureOutcome,
  }
}

async function nameMap(): Promise<Map<number, { name: string; siteName: string }>> {
  const rows = await db
    .select({ id: barbers.id, name: barbers.name, siteName: sites.name })
    .from(barbers)
    .leftJoin(sites, eq(sites.id, barbers.siteId))
  return new Map(rows.map((r) => [r.id, { name: r.name, siteName: r.siteName ?? "" }]))
}

const SEVERITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 }

export async function getIssues(opts: {
  status?: IssueStatus | "all"
  barberId?: number
  weekEnding?: string
}): Promise<ComplianceIssue[]> {
  const conds = []
  if (opts.status && opts.status !== "all") conds.push(eq(hrComplianceIssues.status, opts.status))
  if (opts.barberId) conds.push(eq(hrComplianceIssues.barberId, opts.barberId))
  if (opts.weekEnding) conds.push(eq(hrComplianceIssues.weekEnding, opts.weekEnding))
  const [rows, names] = await Promise.all([
    db
      .select()
      .from(hrComplianceIssues)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(hrComplianceIssues.createdAt))
      .limit(500),
    nameMap(),
  ])
  return rows
    .map((r) => toIssue(r, names))
    .sort((a, b) =>
      a.status === b.status ? SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] : a.status === "open" ? -1 : 1,
    )
}

export type WeekComplianceRow = {
  person: CompliancePerson
  hoursStatus: "confirmed" | "draft" | "none"
  wageStatus: string | null
  balance: number | null
  managerDeclared: boolean
  apprenticeDeclared: boolean
  openIssues: number
  highIssues: number
}

export type WeekCompliance = {
  weekEnding: string
  rows: WeekComplianceRow[]
  /** % of apprentices that week with no open high or medium issues. */
  compliantPct: number | null
}

export async function getWeekCompliance(weekEnding: string): Promise<WeekCompliance> {
  const today = londonToday()
  const people = (await getCompliancePeople()).filter((p) => employedInWeek(p, weekEnding))
  const ids = people.map((p) => p.barberId)
  if (!ids.length) return { weekEnding, rows: [], compliantPct: null }

  const [hours, wages, declarations, issues] = await Promise.all([
    db
      .select({ barberId: apprenticeWeeklyHours.barberId, status: apprenticeWeeklyHours.status })
      .from(apprenticeWeeklyHours)
      .where(and(eq(apprenticeWeeklyHours.weekEnding, weekEnding), inArray(apprenticeWeeklyHours.barberId, ids))),
    db
      .select()
      .from(apprenticeWageRecords)
      .where(and(eq(apprenticeWageRecords.weekEnding, weekEnding), inArray(apprenticeWageRecords.barberId, ids))),
    db
      .select({ barberId: apprenticeDeclarations.barberId, role: apprenticeDeclarations.role })
      .from(apprenticeDeclarations)
      .where(and(eq(apprenticeDeclarations.weekEnding, weekEnding), inArray(apprenticeDeclarations.barberId, ids))),
    db
      .select({
        barberId: hrComplianceIssues.barberId,
        severity: hrComplianceIssues.severity,
        weekEnding: hrComplianceIssues.weekEnding,
      })
      .from(hrComplianceIssues)
      .where(
        and(
          eq(hrComplianceIssues.status, "open"),
          inArray(hrComplianceIssues.barberId, ids),
          or(eq(hrComplianceIssues.weekEnding, weekEnding), isNull(hrComplianceIssues.weekEnding)),
        ),
      ),
  ])
  const wageIds = wages.map((w) => w.id)
  const payments = wageIds.length
    ? await db
        .select({ wageRecordId: apprenticeWagePayments.wageRecordId, amount: apprenticeWagePayments.amount })
        .from(apprenticeWagePayments)
        .where(inArray(apprenticeWagePayments.wageRecordId, wageIds))
    : []

  const rows: WeekComplianceRow[] = people.map((p) => {
    const h = hours.find((x) => x.barberId === p.barberId)
    const w = wages.find((x) => x.barberId === p.barberId)
    let ws: string | null = null
    let balance: number | null = null
    if (w) {
      const grossPay = w.grossPay == null ? null : Number(w.grossPay)
      const paidTotal = payments.filter((x) => x.wageRecordId === w.id).reduce((s, x) => s + Number(x.amount), 0)
      balance = grossPay == null ? null : Math.round((grossPay - paidTotal) * 100) / 100
      ws = wageStatus({ grossPay, paidTotal, balance, dueDate: String(w.dueDate), today })
    }
    const mine = issues.filter((x) => x.barberId === p.barberId && x.severity !== "low")
    return {
      person: p,
      hoursStatus: h ? (h.status === "confirmed" ? "confirmed" : "draft") : "none",
      wageStatus: ws,
      balance,
      managerDeclared: declarations.some((d) => d.barberId === p.barberId && d.role === "manager"),
      apprenticeDeclared: declarations.some((d) => d.barberId === p.barberId && d.role === "apprentice"),
      openIssues: mine.length,
      highIssues: mine.filter((x) => x.severity === "high").length,
    }
  })
  const compliant = rows.filter((r) => r.openIssues === 0).length
  return { weekEnding, rows, compliantPct: Math.round((compliant / rows.length) * 100) }
}

/** Headline figure for the dashboard: latest completed week's compliance %. */
export async function getLatestCompliancePct(): Promise<{ weekEnding: string; pct: number | null; open: number }> {
  const today = londonToday()
  const weekEnding = addDaysIso(weekEndingFor(today), -7)
  const [week, open] = await Promise.all([
    getWeekCompliance(weekEnding),
    db
      .select({ id: hrComplianceIssues.id })
      .from(hrComplianceIssues)
      .where(and(eq(hrComplianceIssues.status, "open"), ne(hrComplianceIssues.severity, "low"))),
  ])
  return { weekEnding, pct: week.compliantPct, open: open.length }
}
