"use server"

import { createHash } from "node:crypto"
import { revalidatePath } from "next/cache"
import { and, desc, eq, isNull, lte } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  accessReviewDecisions,
  accessReviews,
  apprenticePayslips,
  apprenticeWeekCloses,
  barbers,
  cadenceAttestations,
  changeRegister,
  customerSignals,
  minimumWageRates,
  payslipIntakeItems,
  ruleChangeProposals,
  siteStandardsPhotos,
  siteStandardsReviews,
  sspRates,
} from "@/lib/db/schema"
import { getAccessUser, getManagedSiteIds } from "@/lib/access"
import type { AccessUser } from "@/lib/access-types"
import { audit } from "@/lib/hr-audit"
import { automationWriteBlock } from "@/lib/automation-schema"
import { approvalBlock, canAttestCadence, canEditCustomerLoop, isCoo, isHr } from "@/lib/ownership-shared"
import { fromHundredths, parseRecord } from "@/lib/payslip-import-shared"
import { validateRejectReason } from "@/lib/intake-shared"
import { closeBlock } from "@/lib/weekly-close-shared"
import { decisionBlock, type RuleValues } from "@/lib/rules-watch-shared"
import { accessApprovalBlock, accessDecisionBlock, attestBlock, publishBlock, reviewCompletion, reviewDueOn } from "@/lib/governance-automation-shared"
import { MAX_PHOTOS_PER_WEEK, MAX_PHOTO_BYTES, canUploadSitePhotos, reviewBlock, sniffImage } from "@/lib/site-photos-shared"
import { parseSignal, parseSignalCsv, transitionBlock, type SignalStatus } from "@/lib/customer-loop-shared"
import { queueIntake } from "@/lib/automation-intake"
import { getAccessReview, getCadence, getSitePhotoWeeks, getWeekFacts, londonToday } from "@/lib/automation"
import { buildChecklist } from "@/lib/weekly-close-shared"

export type ActionResult = { ok: boolean; message: string }

const ok = (message: string): ActionResult => ({ ok: true, message })
const fail = (message: string): ActionResult => ({ ok: false, message })
const actorOf = (u: AccessUser) => ({ id: u.id, name: u.name })
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()

/** Signed-in user, plus the shared write gate (preview + migration). */
async function gate(): Promise<{ user: AccessUser } | { error: string }> {
  const user = await getAccessUser()
  if (!user) return { error: "Please sign in again." }
  const block = await automationWriteBlock()
  if (block) return { error: block }
  return { user }
}

// --- 1. Payslip intake ------------------------------------------------------

export async function uploadIntake(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const user = await getAccessUser()
  if (!user || !isHr(user)) return fail("Only HR can add payslips to the intake queue.")
  const files = fd.getAll("files").filter((f): f is File => typeof f !== "string" && f.size > 0)
  if (!files.length) return fail("Choose at least one PDF.")
  const recordJson = str(fd, "record") || null
  const results: string[] = []
  for (const file of files.slice(0, 50)) {
    const r = await queueIntake({ file, recordJson: files.length === 1 ? recordJson : null, source: "upload", sourceRef: null, actor: actorOf(user) })
    if (!r.ok) return fail(r.error)
    results.push(`${file.name}: ${r.status}${r.errors.length ? ` (${r.errors.length} to fix)` : ""}`)
  }
  revalidatePath("/automation/intake")
  return ok(`Queued ${results.length}: ${results.join("; ")}`)
}

export async function approveIntake(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  if (!isHr(g.user)) return fail("Only HR can approve intake items.")
  const id = Number(fd.get("id"))
  const barberId = Number(fd.get("barberId"))
  const [item] = await db.select().from(payslipIntakeItems).where(eq(payslipIntakeItems.id, id))
  if (!item || item.status !== "queued") return fail("This item isn't waiting in the queue.")
  if (!item.pdf) return fail("The file isn't a readable PDF. Reject it and ask for a new copy.")
  const recordJson = str(fd, "record") || (item.extracted ? JSON.stringify(item.extracted) : "")
  if (!recordJson) return fail("Add the payslip figures (JSON record) before approving.")
  let parsed
  try {
    parsed = parseRecord(JSON.parse(recordJson), 0)
  } catch {
    return fail("The record isn't valid JSON.")
  }
  if (!parsed.record) return fail(parsed.errors.join("; "))
  const rec = parsed.record
  const [person] = await db.select({ id: barbers.id, name: barbers.name }).from(barbers).where(eq(barbers.id, barberId))
  if (!person) return fail("Choose the person this payslip belongs to.")

  // Same insert shape as the HR importer (app/admin/payslips/actions.ts), so
  // Stage 8 confirmation tasks appear exactly as for imported payslips.
  const inserted = await db
    .insert(apprenticePayslips)
    .values({
      barberId,
      taxYear: rec.taxYear,
      taxWeek: rec.taxWeek,
      payDate: rec.payDate,
      hoursPaid: fromHundredths(rec.hours),
      basicHours: fromHundredths(rec.basicHours),
      rate: fromHundredths(rec.rate),
      grossPay: fromHundredths(rec.grossPay),
      tax: fromHundredths(rec.incomeTax),
      employeeNi: fromHundredths(rec.nationalInsurance),
      sspPaid: fromHundredths(rec.ssp),
      sspYtd: fromHundredths(rec.sspYtd),
      pension: fromHundredths(rec.pensionEmployee),
      pensionYtd: fromHundredths(rec.pensionEmployeeYtd),
      totalDeductions: fromHundredths(rec.totalDeductions),
      netPay: fromHundredths(rec.netPay),
      payMethod: rec.payMethod,
      sourceFilename: rec.sourceFilename || item.fileName,
      pdf: item.pdf,
      pdfName: item.fileName,
      pdfSize: item.fileSize,
      source: "import",
      createdByUserId: g.user.id,
      createdByName: g.user.name,
    })
    .onConflictDoNothing()
    .returning({ id: apprenticePayslips.id })
  if (!inserted.length) {
    await db.update(payslipIntakeItems).set({ status: "duplicate", duplicateReason: `Already on file for ${rec.taxYear} week ${rec.taxWeek}` }).where(eq(payslipIntakeItems.id, id))
    revalidatePath("/automation/intake")
    return fail(`Already on file for ${rec.taxYear} week ${rec.taxWeek}. Marked duplicate.`)
  }
  await db
    .update(payslipIntakeItems)
    .set({ status: "imported", importedPayslipId: inserted[0].id, detectedBarberId: barberId, reviewedByUserId: g.user.id, reviewedByName: g.user.name, reviewedAt: new Date() })
    .where(eq(payslipIntakeItems.id, id))
  await audit({
    barberId,
    entity: "payslip",
    entityId: inserted[0].id,
    action: "imported-from-intake",
    summary: `Payslip ${rec.taxYear} week ${rec.taxWeek} approved from intake #${id} for ${person.name}`,
    detail: { intakeId: id, source: item.source, warnings: parsed.warnings },
    actor: actorOf(g.user),
  })
  revalidatePath("/automation/intake")
  return ok(`Payslip created for ${person.name}. Confirmation tasks now appear in Stage 8.`)
}

export async function rejectIntake(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  if (!isHr(g.user)) return fail("Only HR can reject intake items.")
  const id = Number(fd.get("id"))
  const reason = validateRejectReason(fd.get("reason"))
  if (!reason.ok) return fail(reason.error)
  const [item] = await db.select({ status: payslipIntakeItems.status, fileName: payslipIntakeItems.fileName }).from(payslipIntakeItems).where(eq(payslipIntakeItems.id, id))
  if (!item || (item.status !== "queued" && item.status !== "duplicate")) return fail("This item can't be rejected.")
  await db
    .update(payslipIntakeItems)
    .set({ status: "rejected", rejectReason: reason.value, reviewedByUserId: g.user.id, reviewedByName: g.user.name, reviewedAt: new Date() })
    .where(eq(payslipIntakeItems.id, id))
  await audit({ barberId: null, entity: "payslip-intake", entityId: id, action: "rejected", summary: `Intake ${item.fileName} rejected: ${reason.value}`, actor: actorOf(g.user) })
  revalidatePath("/automation/intake")
  return ok("Rejected. The file stays on record with the reason.")
}

// --- 2. Weekly close --------------------------------------------------------

export async function closeWeek(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  const barberId = Number(fd.get("barberId"))
  const weekEnding = str(fd, "weekEnding")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekEnding)) return fail("Invalid week.")
  const items = buildChecklist(await getWeekFacts(barberId, weekEnding))
  const [existing] = await db
    .select({ id: apprenticeWeekCloses.id })
    .from(apprenticeWeekCloses)
    .where(and(eq(apprenticeWeekCloses.barberId, barberId), eq(apprenticeWeekCloses.weekEnding, weekEnding), isNull(apprenticeWeekCloses.reopenedAt)))
  const overrideReason = str(fd, "overrideReason") || null
  const block = closeBlock({ items, isHr: isHr(g.user), overrideReason, alreadyClosed: !!existing })
  if (block) return fail(block)
  const missing = items.filter((i) => i.state === "missing").map((i) => i.key)
  const [row] = await db
    .insert(apprenticeWeekCloses)
    .values({
      barberId,
      weekEnding,
      status: missing.length ? "closed-override" : "closed",
      checklist: items,
      missing,
      overrideReason: missing.length ? overrideReason : null,
      overrideByUserId: missing.length ? g.user.id : null,
      overrideByName: missing.length ? g.user.name : null,
      closedByUserId: g.user.id,
      closedByName: g.user.name,
    })
    .returning({ id: apprenticeWeekCloses.id })
  await audit({
    barberId,
    entity: "week-close",
    entityId: row.id,
    action: missing.length ? "closed-override" : "closed",
    summary: `Week ending ${weekEnding} closed${missing.length ? ` with override (${missing.join(", ")}): ${overrideReason}` : ""}`,
    detail: { items },
    actor: actorOf(g.user),
  })
  revalidatePath("/automation/week-close")
  return ok(missing.length ? "Closed with override. The reason is on the audit log." : "Week closed.")
}

export async function reopenWeek(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  if (!isHr(g.user)) return fail("Only HR can reopen a week.")
  const id = Number(fd.get("id"))
  const reason = str(fd, "reason")
  if (reason.length < 10) return fail("Give a reason for reopening (at least 10 characters).")
  const [row] = await db.select().from(apprenticeWeekCloses).where(eq(apprenticeWeekCloses.id, id))
  if (!row || row.reopenedAt) return fail("This close isn't active.")
  await db.update(apprenticeWeekCloses).set({ reopenedAt: new Date(), reopenedByName: g.user.name, reopenReason: reason }).where(eq(apprenticeWeekCloses.id, id))
  await audit({ barberId: row.barberId, entity: "week-close", entityId: id, action: "reopened", summary: `Week ending ${row.weekEnding} reopened: ${reason}`, actor: actorOf(g.user) })
  revalidatePath("/automation/week-close")
  return ok("Week reopened.")
}

// --- 4. Rule change proposals ----------------------------------------------

export async function decideRule(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  const id = Number(fd.get("id"))
  const decision = str(fd, "decision") === "approve" ? "approve" : "reject"
  const note = str(fd, "note")
  const effectiveFrom = str(fd, "effectiveFrom") || null
  const [p] = await db.select().from(ruleChangeProposals).where(eq(ruleChangeProposals.id, id))
  if (!p) return fail("Proposal not found.")
  const block = decisionBlock({ status: p.status, isHr: isHr(g.user), decision, note, effectiveFrom })
  if (block) return fail(block)

  let appliedRef: string | null = null
  if (decision === "approve") {
    const values = (p.newValues ?? {}) as RuleValues
    if (p.ruleKind === "nmw") {
      const ids: number[] = []
      for (const [band, rate] of Object.entries(values)) {
        const r = await db
          .insert(minimumWageRates)
          .values({ band, hourlyRate: String(rate), effectiveFrom: effectiveFrom!, reason: `GOV.UK change approved (proposal #${id})`, setByUserId: g.user.id, setByName: g.user.name })
          .returning({ id: minimumWageRates.id })
        ids.push(r[0].id)
      }
      appliedRef = `minimum_wage_rates ${ids.join(",")}`
    } else if (p.ruleKind === "ssp") {
      const [latest] = await db.select().from(sspRates).where(lte(sspRates.effectiveFrom, effectiveFrom!)).orderBy(desc(sspRates.effectiveFrom)).limit(1)
      if (!latest) return fail("No SSP rate on file to base the new one on. Add it on /admin first.")
      const { id: _id, createdAt: _c, ...base } = latest
      void _id
      void _c
      const r = await db
        .insert(sspRates)
        .values({
          ...base,
          effectiveFrom: effectiveFrom!,
          weeklyRate: values.weeklyRate != null ? String(values.weeklyRate) : base.weeklyRate,
          awePercent: values.awePercent != null ? Math.round(Number(values.awePercent)) : base.awePercent,
          note: `GOV.UK change approved (proposal #${id})`,
          createdByName: g.user.name,
        })
        .onConflictDoNothing()
        .returning({ id: sspRates.id })
      if (!r.length) return fail(`An SSP rate already exists from ${effectiveFrom}.`)
      appliedRef = `ssp_rates ${r[0].id}`
    } else {
      appliedRef = "recorded only (no app calculation uses this rule)"
    }
  }
  await db
    .update(ruleChangeProposals)
    .set({ status: decision === "approve" ? "approved" : "rejected", decidedByUserId: g.user.id, decidedByName: g.user.name, decidedAt: new Date(), decisionNote: note || null, effectiveFrom, appliedRef })
    .where(eq(ruleChangeProposals.id, id))
  await audit({
    barberId: null,
    entity: "rule-change",
    entityId: id,
    action: decision === "approve" ? "approved" : "rejected",
    summary: `${p.ruleKind.toUpperCase()} change ${decision === "approve" ? `approved from ${effectiveFrom} (${appliedRef})` : `rejected: ${note}`}`,
    detail: { oldValues: p.oldValues, newValues: p.newValues, source: p.sourceUrl },
    actor: actorOf(g.user),
  })
  revalidatePath("/automation/rules")
  return ok(decision === "approve" ? `Approved and applied: ${appliedRef}.` : "Rejected.")
}

// --- 5. Access review -------------------------------------------------------

export async function startAccessReview(_: ActionResult | null): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  if (!isHr(g.user)) return fail("Only HR can start the access review.")
  const today = londonToday()
  const { period } = await getAccessReview(today)
  const r = await db.insert(accessReviews).values({ period, dueOn: reviewDueOn(period), status: "open" }).onConflictDoNothing().returning({ id: accessReviews.id })
  if (!r.length) return fail("This month's review already exists.")
  await audit({ barberId: null, entity: "access-review", entityId: r[0].id, action: "started", summary: `Access review ${period} started`, actor: actorOf(g.user) })
  revalidatePath("/automation/access-review")
  return ok(`Review ${period} started.`)
}

export async function decideAccess(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  const data = await getAccessReview(londonToday())
  if (!data.ready || !data.review) return fail("Start this month's review first.")
  const subject = data.subjects.find((s) => s.key === str(fd, "subjectKey"))
  if (!subject) return fail("Person not found.")
  const decision = str(fd, "decision")
  const note = str(fd, "note")
  const block = accessDecisionBlock({ reviewer: { id: g.user.id, isHr: isHr(g.user) }, subject, decision, note, reviewStatus: data.review.status })
  if (block) return fail(block)
  const existing = data.decisions.find((d) => d.subjectKey === subject.key)
  if (existing?.approvedAt) return fail("This decision is already approved.")
  if (existing) {
    await db.update(accessReviewDecisions).set({ decision, note: note || null, snapshot: subject, decidedByUserId: g.user.id, decidedByName: g.user.name, decidedAt: new Date() }).where(eq(accessReviewDecisions.id, existing.id))
  } else {
    await db.insert(accessReviewDecisions).values({ reviewId: data.review.id, subjectKey: subject.key, snapshot: subject, decision, note: note || null, decidedByUserId: g.user.id, decidedByName: g.user.name })
  }
  await audit({ barberId: null, entity: "access-review", entityId: data.review.id, action: `decision-${decision}`, summary: `${subject.name}: ${decision}${note ? ` (${note})` : ""}`, actor: actorOf(g.user) })
  revalidatePath("/automation/access-review")
  return ok(`${subject.name}: ${decision} recorded.`)
}

export async function approveAccess(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  const id = Number(fd.get("id"))
  const changeMadeNote = str(fd, "changeMadeNote")
  const [d] = await db.select().from(accessReviewDecisions).where(eq(accessReviewDecisions.id, id))
  if (!d) return fail("Decision not found.")
  const subjectUserId = (d.snapshot as { userId?: string | null } | null)?.userId ?? null
  const block = accessApprovalBlock({ approver: { id: g.user.id, isHr: isHr(g.user) }, decidedBy: d.decidedByUserId, decision: d.decision, subjectUserId, alreadyApproved: !!d.approvedAt })
  if (block) return fail(block)
  await db.update(accessReviewDecisions).set({ approvedByUserId: g.user.id, approvedByName: g.user.name, approvedAt: new Date(), changeMadeNote: changeMadeNote || null }).where(eq(accessReviewDecisions.id, id))
  await audit({ barberId: null, entity: "access-review", entityId: d.reviewId, action: "change-approved", summary: `Access ${d.decision} for ${d.subjectKey} approved${changeMadeNote ? `: ${changeMadeNote}` : ""}`, actor: actorOf(g.user) })
  revalidatePath("/automation/access-review")
  return ok("Approved. Make the change on People & access if not done yet.")
}

export async function completeAccessReview(_: ActionResult | null): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  if (!isHr(g.user)) return fail("Only HR can complete the review.")
  const data = await getAccessReview(londonToday())
  if (!data.ready || !data.review) return fail("Start this month's review first.")
  if (data.review.status === "completed") return fail("Already completed.")
  const c = reviewCompletion(data.subjects, data.decisions.map((d) => ({ subjectKey: d.subjectKey, decision: d.decision, approvedAt: d.approvedAt ? d.approvedAt.toISOString() : null })))
  if (!c.complete) return fail(`Not complete: ${c.decided}/${c.total} decided, ${c.awaitingApproval} awaiting second approval.`)
  await db.update(accessReviews).set({ status: "completed", completedAt: new Date(), completedByName: g.user.name }).where(eq(accessReviews.id, data.review.id))
  await audit({ barberId: null, entity: "access-review", entityId: data.review.id, action: "completed", summary: `Access review ${data.period} completed (${c.total} people)`, actor: actorOf(g.user) })
  revalidatePath("/automation/access-review")
  return ok("Review completed.")
}

// --- 6. Cadence attestation -------------------------------------------------

export async function attestCadence(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  const today = londonToday()
  const cadence = await getCadence(today)
  const note = str(fd, "note")
  const [existing] = await db
    .select({ id: cadenceAttestations.id })
    .from(cadenceAttestations)
    .where(and(eq(cadenceAttestations.periodStart, cadence.periodStart), eq(cadenceAttestations.periodEnd, cadence.periodEnd)))
  const block = attestBlock({ isCoo: canAttestCadence(g.user), alreadyAttested: !!existing, items: cadence.items, note })
  if (block) return fail(block)
  const [row] = await db
    .insert(cadenceAttestations)
    .values({ periodStart: cadence.periodStart, periodEnd: cadence.periodEnd, snapshot: cadence.items, note: note || null, attestedByUserId: g.user.id, attestedByName: g.user.name })
    .returning({ id: cadenceAttestations.id })
  await audit({ barberId: null, entity: "cadence", entityId: row.id, action: "attested", summary: `Cadence ${cadence.periodStart} to ${cadence.periodEnd} attested`, actor: actorOf(g.user) })
  revalidatePath("/automation/cadence")
  return ok("Attested. The snapshot of every item is stored with your name.")
}

// --- 7. Change control ------------------------------------------------------

export async function createChange(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  if (!(isHr(g.user) || isCoo(g.user))) return fail("Only HR or the COO can raise changes.")
  const title = str(fd, "title")
  const description = str(fd, "description")
  if (title.length < 5 || description.length < 10) return fail("Give a title (5+) and description (10+ characters).")
  const hasMigration = str(fd, "hasMigration") === "yes"
  const [row] = await db
    .insert(changeRegister)
    .values({
      title: title.slice(0, 200),
      description: description.slice(0, 4000),
      category: str(fd, "category") || "app",
      requestedByUserId: g.user.id,
      requestedByName: g.user.name,
      prRef: str(fd, "prRef") || null,
      deployRef: str(fd, "deployRef") || null,
      hasMigration,
      migrationRef: hasMigration ? str(fd, "migrationRef") || null : null,
      risk: str(fd, "risk") || "low",
      rollbackNote: str(fd, "rollbackNote") || null,
      status: "submitted",
    })
    .returning({ id: changeRegister.id })
  await audit({ barberId: null, entity: "change", entityId: row.id, action: "submitted", summary: `Change "${title}" submitted`, actor: actorOf(g.user) })
  revalidatePath("/automation/changes")
  return ok("Change submitted for HR approval.")
}

export async function approveChange(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  const id = Number(fd.get("id"))
  const decision = str(fd, "decision")
  const note = str(fd, "note")
  const [c] = await db.select().from(changeRegister).where(eq(changeRegister.id, id))
  if (!c || c.status !== "submitted") return fail("This change isn't awaiting approval.")
  const block = approvalBlock(g.user, c.requestedByUserId)
  if (block) return fail(block)
  if (decision === "reject") {
    if (note.length < 5) return fail("Give a reason for rejecting.")
    await db.update(changeRegister).set({ status: "rejected", rejectedReason: note }).where(eq(changeRegister.id, id))
  } else {
    await db.update(changeRegister).set({ status: "approved", approvedByUserId: g.user.id, approvedByName: g.user.name, approvedAt: new Date(), approvalNote: note || null }).where(eq(changeRegister.id, id))
  }
  await audit({ barberId: null, entity: "change", entityId: id, action: decision === "reject" ? "rejected" : "approved", summary: `Change "${c.title}" ${decision === "reject" ? `rejected: ${note}` : "approved"}`, actor: actorOf(g.user) })
  revalidatePath("/automation/changes")
  return ok(decision === "reject" ? "Rejected." : "Approved.")
}

export async function updateChangeRefs(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  if (!(isHr(g.user) || isCoo(g.user))) return fail("Only HR or the COO can edit changes.")
  const id = Number(fd.get("id"))
  const [c] = await db.select({ status: changeRegister.status }).from(changeRegister).where(eq(changeRegister.id, id))
  if (!c || c.status === "published" || c.status === "rejected") return fail("This change can't be edited.")
  const hasMigration = str(fd, "hasMigration") === "yes"
  await db
    .update(changeRegister)
    .set({ deployRef: str(fd, "deployRef") || null, prRef: str(fd, "prRef") || null, hasMigration, migrationRef: hasMigration ? str(fd, "migrationRef") || null : null, rollbackNote: str(fd, "rollbackNote") || null })
    .where(eq(changeRegister.id, id))
  revalidatePath("/automation/changes")
  return ok("Saved.")
}

export async function publishChange(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  const id = Number(fd.get("id"))
  const [c] = await db.select().from(changeRegister).where(eq(changeRegister.id, id))
  if (!c) return fail("Change not found.")
  const block = publishBlock(c, { isHr: isHr(g.user) })
  if (block) return fail(block)
  await db.update(changeRegister).set({ status: "published", publishedByName: g.user.name, publishedAt: new Date() }).where(eq(changeRegister.id, id))
  await audit({ barberId: null, entity: "change", entityId: id, action: "published", summary: `Change "${c.title}" published (${c.deployRef})`, detail: { migrationRef: c.migrationRef, rollbackNote: c.rollbackNote }, actor: actorOf(g.user) })
  revalidatePath("/automation/changes")
  return ok("Marked published.")
}

// --- 9. Site standards photos ----------------------------------------------

export async function uploadSitePhotos(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  const siteId = Number(fd.get("siteId"))
  const weekEnding = str(fd, "weekEnding")
  const managedSiteIds = await getManagedSiteIds(g.user)
  if (!canUploadSitePhotos({ isHr: isHr(g.user), isCoo: isCoo(g.user), managedSiteIds }, siteId)) return fail("You can only add photos for a site you manage.")
  const files = fd.getAll("photos").filter((f): f is File => typeof f !== "string" && f.size > 0)
  if (!files.length) return fail("Choose at least one photo.")
  const week = await getSitePhotoWeeks([siteId], weekEnding, londonToday())
  const current = week.rows[0]
  if (!current) return fail("Site not found.")
  if (current.review?.status === "accepted") return fail("This week is already accepted.")
  if (current.photos.length + files.length > MAX_PHOTOS_PER_WEEK) return fail(`Up to ${MAX_PHOTOS_PER_WEEK} photos per week.`)
  for (const f of files) {
    if (f.size > MAX_PHOTO_BYTES) return fail(`${f.name} is over 5MB.`)
    const bytes = Buffer.from(await f.arrayBuffer())
    const mime = sniffImage(bytes)
    if (!mime) return fail(`${f.name} isn't a JPEG, PNG, WebP or HEIC image.`)
    await db.insert(siteStandardsPhotos).values({
      siteId,
      weekEnding,
      itemKey: str(fd, "itemKey") || null,
      fileName: f.name.slice(0, 200),
      mime,
      fileSize: bytes.length,
      fileHash: createHash("sha256").update(bytes).digest("hex"),
      data: bytes,
      uploadedByUserId: g.user.id,
      uploadedByName: g.user.name,
    })
  }
  if (current.review?.status === "rejected") {
    await db.update(siteStandardsReviews).set({ supersededAt: new Date() }).where(and(eq(siteStandardsReviews.siteId, siteId), eq(siteStandardsReviews.weekEnding, weekEnding), isNull(siteStandardsReviews.supersededAt)))
  }
  await audit({ barberId: null, entity: "site-standards", entityId: `${siteId}:${weekEnding}`, action: "photos-uploaded", summary: `${files.length} photo(s) for ${current.siteName} w/e ${weekEnding}`, actor: actorOf(g.user) })
  revalidatePath("/automation/site-photos")
  return ok(`${files.length} photo(s) added.`)
}

export async function deleteSitePhoto(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  const id = Number(fd.get("id"))
  const [p] = await db.select({ siteId: siteStandardsPhotos.siteId, weekEnding: siteStandardsPhotos.weekEnding, by: siteStandardsPhotos.uploadedByUserId }).from(siteStandardsPhotos).where(eq(siteStandardsPhotos.id, id))
  if (!p) return fail("Photo not found.")
  if (p.by !== g.user.id && !isHr(g.user)) return fail("Only the uploader or HR can remove a photo.")
  const week = await getSitePhotoWeeks([p.siteId], p.weekEnding, londonToday())
  if (week.rows[0]?.review) return fail("Reviewed photos are kept as evidence.")
  await db.update(siteStandardsPhotos).set({ deletedAt: new Date() }).where(eq(siteStandardsPhotos.id, id))
  revalidatePath("/automation/site-photos")
  return ok("Photo removed.")
}

export async function reviewSiteWeek(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  const siteId = Number(fd.get("siteId"))
  const weekEnding = str(fd, "weekEnding")
  const status = str(fd, "status")
  const reason = str(fd, "reason")
  const managedSiteIds = await getManagedSiteIds(g.user)
  const week = await getSitePhotoWeeks([siteId], weekEnding, londonToday())
  const row = week.rows[0]
  if (!row) return fail("Site not found.")
  const block = reviewBlock({ reviewer: { isHr: isHr(g.user), isCoo: isCoo(g.user), managedSiteIds }, siteId, status, reason, state: row.state })
  if (block) return fail(block)
  await db.insert(siteStandardsReviews).values({ siteId, weekEnding, status, reason: reason || null, reviewedByUserId: g.user.id, reviewedByName: g.user.name })
  await audit({ barberId: null, entity: "site-standards", entityId: `${siteId}:${weekEnding}`, action: status, summary: `${row.siteName} w/e ${weekEnding} ${status}${reason ? `: ${reason}` : ""}`, actor: actorOf(g.user) })
  revalidatePath("/automation/site-photos")
  return ok(status === "accepted" ? "Accepted." : "Rejected. The site manager can add new photos.")
}

// --- 11. Customer loop ------------------------------------------------------

export async function addSignal(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  if (!canEditCustomerLoop(g.user)) return fail("Only Mario or HR can log customer items.")
  const parsed = parseSignal(Object.fromEntries([...fd.entries()].map(([k, v]) => [k, String(v)])), londonToday())
  if (!parsed.ok) return fail(parsed.error)
  await db.insert(customerSignals).values({ ...parsed.value, status: "open", enteredByName: g.user.name, entryMethod: "manual" })
  revalidatePath("/automation/customers")
  return ok("Logged.")
}

export async function importSignals(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  if (!canEditCustomerLoop(g.user)) return fail("Only Mario or HR can import customer items.")
  const file = fd.get("csv")
  if (!file || typeof file === "string" || file.size === 0) return fail("Choose a CSV file.")
  if (file.size > 1024 * 1024) return fail("CSV is over 1MB.")
  const { rows, errors } = parseSignalCsv(await file.text(), londonToday())
  if (errors.length) return fail(`Fix these rows first: ${errors.slice(0, 5).join("; ")}`)
  if (!rows.length) return fail("No rows found.")
  await db.insert(customerSignals).values(rows.map((r) => ({ ...r, status: "open", enteredByName: g.user.name, entryMethod: "csv" })))
  await audit({ barberId: null, entity: "customer-loop", action: "csv-import", summary: `${rows.length} customer items imported from ${file.name}`, actor: actorOf(g.user) })
  revalidatePath("/automation/customers")
  return ok(`${rows.length} items imported.`)
}

export async function moveSignal(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const g = await gate()
  if ("error" in g) return fail(g.error)
  if (!canEditCustomerLoop(g.user)) return fail("Only Mario or HR can update customer items.")
  const id = Number(fd.get("id"))
  const to = str(fd, "to")
  const response = str(fd, "response")
  const [s] = await db.select({ status: customerSignals.status, response: customerSignals.response }).from(customerSignals).where(eq(customerSignals.id, id))
  if (!s) return fail("Item not found.")
  const block = transitionBlock(s.status as SignalStatus, to, response || s.response || "")
  if (block) return fail(block)
  const now = new Date()
  await db
    .update(customerSignals)
    .set({
      status: to,
      response: response || s.response,
      ...(to === "actioned" ? { actionedAt: now, actionedByName: g.user.name } : {}),
      ...(to === "closed" ? { closedAt: now, closedByName: g.user.name } : {}),
    })
    .where(eq(customerSignals.id, id))
  revalidatePath("/automation/customers")
  return ok(`Marked ${to}.`)
}
