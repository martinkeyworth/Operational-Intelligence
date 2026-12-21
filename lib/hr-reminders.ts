import "server-only"
import { and, eq, inArray, isNull, lte } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  apprenticeDeclarations,
  apprenticeWagePayments,
  apprenticeWeeklyHours,
  barbers,
  hrComplianceIssues,
  user,
} from "@/lib/db/schema"
import { londonToday } from "@/lib/pay-rates"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"
import { addDaysIso } from "@/lib/rota-shared"
import { declarationDueDate } from "@/lib/declarations-shared"
import { ESCALATE_AFTER_DAYS, REVIEW_REQUIRED_NOTE, issueLabel } from "@/lib/compliance-shared"
import { getCompliancePeople, runComplianceChecks, type CheckRunResult } from "@/lib/compliance"
import { declarationWeeks, getApprenticeTasks } from "@/lib/hr-tasks"
import { actionButton, appUrl, escapeHtml, getHrChaseEmails, sendToEach } from "@/lib/hr-notify"
import { audit, SYSTEM_ACTOR } from "@/lib/hr-audit"

async function emailsById(ids: (string | null)[]): Promise<Map<string, { email: string; name: string }>> {
  const clean = [...new Set(ids.filter((x): x is string => !!x))]
  if (!clean.length) return new Map()
  const rows = await db
    .select({ id: user.id, email: user.email, name: user.name, suspendedAt: user.suspendedAt })
    .from(user)
    .where(inArray(user.id, clean))
  return new Map(rows.filter((r) => !r.suspendedAt).map((r) => [r.id, { email: r.email, name: r.name }]))
}

function list(items: string[]): string {
  return `<ul style="margin:12px 0;padding-left:18px;color:#111827;">${items.map((i) => `<li style="margin:4px 0;">${i}</li>`).join("")}</ul>`
}

// --- Event notifications ---------------------------------------------------

/** Digital receipt to the apprentice when HR records a cash payment. */
export async function notifyCashPayment(paymentId: number): Promise<void> {
  const [p] = await db.select().from(apprenticeWagePayments).where(eq(apprenticeWagePayments.id, paymentId))
  if (!p) return
  const [b] = await db.select({ name: barbers.name, userId: barbers.userId }).from(barbers).where(eq(barbers.id, p.barberId))
  const to = (await emailsById([b?.userId ?? null])).get(b?.userId ?? "")
  if (!to) return
  const body = `<p>Hi ${escapeHtml(b.name.split(" ")[0])},</p>
<p>This is your receipt for a cash wage payment.</p>
${list([
  `Receipt number: <strong>${escapeHtml(p.receiptNumber ?? "")}</strong>`,
  `Amount: <strong>${fmtMoney(Number(p.amount))}</strong>`,
  `Paid on: ${fmtDay(String(p.paidOn))}`,
  `Handed over by: ${escapeHtml(p.handedOverByName ?? "")}`,
])}
<p>Please confirm in the app that you received exactly this amount. If anything is wrong, tell us there instead.</p>
${actionButton(appUrl("/team/pay"), "Confirm or report a problem")}`
  await sendToEach([to.email], {
    subject: `Cash wage receipt ${p.receiptNumber ?? ""} — ${fmtMoney(Number(p.amount))}`,
    title: "Cash wage receipt",
    bodyHtml: body,
    kind: "hr_cash_receipt",
  })
}

/** HR gets an email straight away when an apprentice disputes a cash payment. */
export async function notifyCashDisputed(paymentId: number): Promise<void> {
  const [p] = await db.select().from(apprenticeWagePayments).where(eq(apprenticeWagePayments.id, paymentId))
  if (!p) return
  const [b] = await db.select({ name: barbers.name }).from(barbers).where(eq(barbers.id, p.barberId))
  await sendToEach(await getHrChaseEmails(), {
    subject: `Cash payment disputed — ${b?.name ?? "apprentice"}`,
    title: "Cash payment disputed",
    bodyHtml: `<p>${escapeHtml(b?.name ?? "An apprentice")} says the cash payment below is wrong.</p>
${list([
  `Receipt: ${escapeHtml(p.receiptNumber ?? "")}`,
  `Amount recorded: ${fmtMoney(Number(p.amount))} on ${fmtDay(String(p.paidOn))}`,
  `Their reason: ${escapeHtml(p.disputeReason ?? "")}`,
])}
<p style="color:#6b7280;font-size:13px;">${REVIEW_REQUIRED_NOTE}</p>
${actionButton(appUrl(`/admin/compliance/${p.barberId}`), "Review in HR Compliance")}`,
    kind: "hr_cash_disputed",
  })
}

/** HR is told when someone changes their own personal details. */
export async function notifyDetailsChanged(barberId: number, fields: string[]): Promise<void> {
  const [b] = await db.select({ name: barbers.name }).from(barbers).where(eq(barbers.id, barberId))
  await sendToEach(await getHrChaseEmails(), {
    subject: `${b?.name ?? "A team member"} updated their personal details`,
    title: "Personal details changed",
    bodyHtml: `<p>${escapeHtml(b?.name ?? "A team member")} changed: <strong>${fields.map(escapeHtml).join(", ")}</strong>.</p>
<p>The new details aren't included in this email. Open their record to see them and the change history.</p>
${actionButton(appUrl(`/admin/compliance/${barberId}`), "View their record")}`,
    kind: "hr_details_changed",
  })
}

/** HR is told straight away when both declarations are in and they disagree or raise a concern. */
export async function notifyDeclarationFlags(barberId: number, weekEnding: string, lines: string[]): Promise<void> {
  if (!lines.length) return
  const [b] = await db.select({ name: barbers.name }).from(barbers).where(eq(barbers.id, barberId))
  await sendToEach(await getHrChaseEmails(), {
    subject: `Declaration needs review — ${b?.name ?? "apprentice"}, w/e ${fmtDay(weekEnding)}`,
    title: "Weekly declaration needs review",
    bodyHtml: `<p>The weekly declarations for ${escapeHtml(b?.name ?? "an apprentice")} (week ending ${fmtDay(weekEnding)}) need a look:</p>
${list(lines.map(escapeHtml))}
<p style="color:#6b7280;font-size:13px;">${REVIEW_REQUIRED_NOTE}</p>
${actionButton(appUrl(`/admin/compliance/${barberId}`), "Review in HR Compliance")}`,
    kind: "hr_declaration_flag",
    weekEnding,
  })
}

// --- Daily 09:00 run --------------------------------------------------------

export type DailyHrResult = CheckRunResult & {
  apprenticeEmails: number
  managerEmails: number
  hrDigest: number
  escalated: number
}

/**
 * The 09:00 UK daily run: refresh the compliance issues, then remind
 * apprentices of their tasks, managers of unconfirmed hours and missing
 * declarations, and send HR one digest (escalating anything left too long).
 */
export async function runDailyHr(): Promise<DailyHrResult> {
  const checks = await runComplianceChecks()
  const today = londonToday()
  const people = (await getCompliancePeople()).filter((p) => p.active)
  const users = await emailsById(people.flatMap((p) => [p.userId, p.managerUserId]))

  // Apprentices: their own to-do list.
  let apprenticeEmails = 0
  for (const p of people) {
    const to = p.userId ? users.get(p.userId) : undefined
    if (!to) continue
    const tasks = await getApprenticeTasks(p.barberId)
    if (!tasks.length) continue
    apprenticeEmails += await sendToEach([to.email], {
      subject: `You have ${tasks.length} thing${tasks.length === 1 ? "" : "s"} to do in the LTZ app`,
      title: "Your to-do list",
      bodyHtml: `<p>Hi ${escapeHtml(p.name.split(" ")[0])}, please sort these out:</p>
${list(tasks.map((t) => `${escapeHtml(t.label)}${t.detail ? ` <span style="color:#6b7280;">— ${escapeHtml(t.detail)}</span>` : ""}${t.overdue ? ' <strong style="color:#b91c1c;">Overdue</strong>' : ""}`))}
${actionButton(appUrl("/team"), "Open my Team Area")}`,
      kind: "hr_apprentice_tasks",
    })
  }

  // Managers: hours to confirm + their declarations, grouped per manager.
  const weeks = declarationWeeks(today)
  const ids = people.map((p) => p.barberId)
  const [hours, decls] = await Promise.all([
    weeks.length && ids.length
      ? db
          .select({ barberId: apprenticeWeeklyHours.barberId, weekEnding: apprenticeWeeklyHours.weekEnding, status: apprenticeWeeklyHours.status })
          .from(apprenticeWeeklyHours)
          .where(and(inArray(apprenticeWeeklyHours.barberId, ids), inArray(apprenticeWeeklyHours.weekEnding, weeks)))
      : Promise.resolve([]),
    weeks.length && ids.length
      ? db
          .select({ barberId: apprenticeDeclarations.barberId, weekEnding: apprenticeDeclarations.weekEnding })
          .from(apprenticeDeclarations)
          .where(
            and(
              eq(apprenticeDeclarations.role, "manager"),
              inArray(apprenticeDeclarations.barberId, ids),
              inArray(apprenticeDeclarations.weekEnding, weeks),
            ),
          )
      : Promise.resolve([]),
  ])
  const byManager = new Map<string, string[]>()
  // Hours feed pay, so unconfirmed weeks go to HR rather than the line manager.
  const hoursForHr: string[] = []
  for (const p of people) {
    for (const w of weeks) {
      if (p.employedFrom && p.employedFrom > w) continue
      const h = hours.find((x) => x.barberId === p.barberId && String(x.weekEnding) === w)
      if (h?.status !== "confirmed")
        hoursForHr.push(`Confirm ${escapeHtml(p.name)}'s hours for week ending ${fmtDay(w)}`)
    }
  }
  for (const p of people) {
    if (!p.managerUserId) continue
    const items: string[] = []
    for (const w of weeks) {
      if (p.employedFrom && p.employedFrom > w) continue
      if (!decls.some((d) => d.barberId === p.barberId && String(d.weekEnding) === w)) {
        const due = declarationDueDate(w)
        items.push(
          `Weekly declaration for ${escapeHtml(p.name)}, week ending ${fmtDay(w)}${today > due ? ' <strong style="color:#b91c1c;">Overdue</strong>' : ` (due 23:59 ${fmtDay(due)})`}`,
        )
      }
    }
    if (items.length) byManager.set(p.managerUserId, [...(byManager.get(p.managerUserId) ?? []), ...items])
  }
  let managerEmails = 0
  for (const [managerId, items] of byManager) {
    const to = users.get(managerId)
    if (!to) continue
    managerEmails += await sendToEach([to.email], {
      subject: `Apprentice admin: ${items.length} item${items.length === 1 ? "" : "s"} waiting`,
      title: "Apprentice declarations",
      bodyHtml: `<p>Hi ${escapeHtml(to.name.split(" ")[0])}, these are waiting for you:</p>${list(items)}
${actionButton(appUrl("/team/declarations"), "Open declarations")}`,
      kind: "hr_manager_tasks",
    })
  }
  if (hoursForHr.length) {
    managerEmails += await sendToEach(await getHrChaseEmails(), {
      subject: `Apprentice hours: ${hoursForHr.length} week${hoursForHr.length === 1 ? "" : "s"} to confirm`,
      title: "Apprentice hours to confirm",
      bodyHtml: `<p>These weekly hours sheets haven&apos;t been confirmed yet:</p>${list(hoursForHr.slice(0, 40))}
${actionButton(appUrl("/team/hours"), "Open apprentice hours")}`,
      kind: "hr_hours_tasks",
    })
  }

  // HR digest + escalation of high-severity issues left open too long.
  const open = await db.select().from(hrComplianceIssues).where(eq(hrComplianceIssues.status, "open"))
  const cutoff = new Date(Date.now() - ESCALATE_AFTER_DAYS * 86_400_000)
  const toEscalate = open.filter((i) => i.severity === "high" && !i.escalatedAt && i.createdAt < cutoff)
  if (toEscalate.length) {
    await db
      .update(hrComplianceIssues)
      .set({ escalatedAt: new Date() })
      .where(inArray(hrComplianceIssues.id, toEscalate.map((i) => i.id)))
    for (const i of toEscalate)
      await audit({
        barberId: i.barberId,
        entity: "compliance_issue",
        entityId: i.id,
        action: "escalated",
        summary: `Escalated after ${ESCALATE_AFTER_DAYS} days open: ${i.title}`,
        actor: SYSTEM_ACTOR,
      })
  }
  let hrDigest = 0
  if (open.length) {
    const names = new Map(people.map((p) => [p.barberId, p.name]))
    const newSince = new Date(Date.now() - 86_400_000)
    const rows = open
      .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "high" ? -1 : b.severity === "high" ? 1 : 0))
      .slice(0, 40)
      .map(
        (i) =>
          `<strong>${escapeHtml(names.get(i.barberId) ?? `#${i.barberId}`)}</strong> — ${escapeHtml(i.title)} <span style="color:#6b7280;">(${escapeHtml(issueLabel(i.kind))}, ${i.severity}${i.createdAt > newSince ? ", new" : ""}${toEscalate.some((e) => e.id === i.id) ? ", ESCALATED" : ""})</span>`,
      )
    hrDigest = await sendToEach(await getHrChaseEmails(), {
      subject: `HR compliance: ${open.length} open issue${open.length === 1 ? "" : "s"}${toEscalate.length ? `, ${toEscalate.length} escalated` : ""}`,
      title: "HR compliance — daily summary",
      bodyHtml: `<p>${checks.raised} new today, ${checks.cleared} cleared automatically, ${open.length} still open.</p>
${list(rows)}${open.length > 40 ? `<p>…and ${open.length - 40} more.</p>` : ""}
<p style="color:#6b7280;font-size:13px;">${REVIEW_REQUIRED_NOTE}</p>
${actionButton(appUrl("/admin/compliance"), "Open HR Compliance")}`,
      kind: "hr_daily_digest",
    })
  }

  return { ...checks, apprenticeEmails, managerEmails, hrDigest, escalated: toEscalate.length }
}

/** Cash not confirmed for a while — used by the HR page to show the count. */
export async function countUnconfirmedCash(): Promise<number> {
  const rows = await db
    .select({ id: apprenticeWagePayments.id })
    .from(apprenticeWagePayments)
    .where(
      and(
        eq(apprenticeWagePayments.method, "cash"),
        isNull(apprenticeWagePayments.receivedAt),
        isNull(apprenticeWagePayments.disputedAt),
        lte(apprenticeWagePayments.paidOn, addDaysIso(londonToday(), -1)),
      ),
    )
  return rows.length
}
