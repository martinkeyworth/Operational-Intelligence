"use server"

import { revalidatePath } from "next/cache"
import { eq, sql } from "drizzle-orm"
import {
  APPROVAL_AUDIT_ENTITY,
  FINAL_CONFIRM_FIELD,
  FINAL_WARNING_QUESTION,
  decideStep2,
  encodeApproval,
  finalWarningText,
  newApproval,
} from "@/lib/breach-confirm-shared"
import { requireUser } from "@/lib/access"
import { db } from "@/lib/db"
import { apprenticePayslips, barbers } from "@/lib/db/schema"
import { audit } from "@/lib/hr-audit"
import { londonToday } from "@/lib/dates-shared"
import { BREACH_EXCLUDED_REASON, canPlaceBreach, fmtPence, lateCharge, validateBreachPayment, validatePlaceBreach } from "@/lib/breach-shared"
import { canRecordException, exceptionEligibility, validateExceptionReason, EXCEPTION_LABEL } from "@/lib/confirmation-exception-shared"
import { confirmDueDate } from "@/lib/payslip-confirm-shared"
import { getConfirmStatus } from "@/lib/payslip-confirm"
import { breachExcludedBarberIds, hrWriteBlock, loadBreaches, markNoticeSent, placeBreach, recordBreachPayment, recordPayslipException } from "@/lib/hr-exception-breach"
import { loadEmploymentStatuses } from "@/lib/people/employment-type"
import { BREACH_TYPE_LABEL, ROUTE_LABEL, isBreachType, routeFor, validateContractTerms, validateReference } from "@/lib/breach-routes-shared"
import {
  chargeForNewBreach,
  createRouteForBreach,
  loadRoutes,
  markRouteSubmitted,
  recordContractTerms,
  recordPoliceReference,
  recordTerminationIssued,
} from "@/lib/breach-routes"
import { auditInvoiceOutcome } from "@/lib/termination-invoices"

export type HrActionState = {
  ok: boolean
  error?: string
  message?: string
  pendingApproval?: { token: string; question: string; detail: string }
}

const fail = (error: string): HrActionState => ({ ok: false, error })

async function personName(barberId: number): Promise<string | null> {
  const [row] = await db.select({ name: barbers.name }).from(barbers).where(eq(barbers.id, barberId))
  return row?.name ?? null
}

const approvalSecret = () => process.env.BETTER_AUTH_SECRET ?? ""

async function usedApprovalNonces(nonce: string): Promise<boolean> {
  const res = await db.execute(sql`
    select 1 from hr_audit_log
    where entity = ${APPROVAL_AUDIT_ENTITY} and entity_id = ${nonce} and action in ('final-confirmed', 'cancelled')
    limit 1
  `)
  return ((res as { rows?: unknown[] }).rows ?? []).length > 0
}

/** Gates shared by both steps: HR lead, CEO excluded, writes allowed, route resolvable. */
async function breachGates(user: { isOwner?: boolean; isHrLead?: boolean }, barberId: number, breachType: "fraud" | "non-fraud") {
  if (!canPlaceBreach(user)) return { error: "Only HR leads can place someone in breach." } as const
  if (!Number.isInteger(barberId) || barberId <= 0) return { error: "Choose the person." } as const
  if ((await breachExcludedBarberIds()).has(barberId)) return { error: BREACH_EXCLUDED_REASON } as const
  const blocked = await hrWriteBlock()
  if (blocked) return { error: blocked } as const
  const placedOn = londonToday()
  const employment = (await loadEmploymentStatuses(placedOn, [barberId])).get(barberId)?.kind ?? "unevidenced"
  const route = routeFor(breachType, employment)
  if (!route.ok) return { error: route.error } as const
  return { placedOn, route: route.route } as const
}

/**
 * Step 1 of 2: validate and approve. Writes ONLY an audit row; no breach,
 * notice, route, pack or action is created until step 2 is confirmed.
 */
export async function placeInBreachAction(_prev: HrActionState, formData: FormData): Promise<HrActionState> {
  const user = await requireUser()
  if (!canPlaceBreach(user)) return fail("Only HR leads can place someone in breach.")
  const barberId = Number(formData.get("barberId"))
  if (!Number.isInteger(barberId) || barberId <= 0) return fail("Choose the person.")
  if ((await breachExcludedBarberIds()).has(barberId)) return fail(BREACH_EXCLUDED_REASON)
  if (formData.get("confirm") !== "on") return fail("Tick to approve placing this person in breach of contract.")
  const name = await personName(barberId)
  if (!name) return fail("Person not found.")
  const parsed = validatePlaceBreach({
    amount: formData.get("amount"),
    relatesTo: formData.get("relatesTo"),
    periodLabel: formData.get("periodLabel"),
    weekEnding: formData.get("weekEnding"),
    reason: formData.get("reason"),
  })
  if (!parsed.ok) return fail(parsed.error)
  const breachType = formData.get("breachType")
  if (!isBreachType(breachType)) return fail("Choose whether this breach is fraudulent payments or a non-fraud breach.")
  const bankEvidenceRaw = String(formData.get("bankEvidence") ?? "").trim()
  if (bankEvidenceRaw.length > 1000) return fail("Bank evidence references must be 1000 characters or fewer.")
  const bankEvidence = breachType === "fraud" && bankEvidenceRaw ? bankEvidenceRaw : null
  const gates = await breachGates(user, barberId, breachType)
  if ("error" in gates) return fail(gates.error as string)
  if (!approvalSecret()) return fail("Breach confirmation is not configured.")

  const actor = { id: user.id, name: user.name }
  const approval = newApproval({ barberId, personName: name, breachType, value: parsed.value, bankEvidence, approvedBy: actor }, new Date())
  await audit({
    barberId,
    entity: APPROVAL_AUDIT_ENTITY,
    entityId: approval.nonce,
    action: "approved",
    summary: `Step 1 of 2: ${actor.name} approved placing ${name} in breach (${BREACH_TYPE_LABEL[breachType]}), ${fmtPence(parsed.value.amountOwingPence)} owing — ${parsed.value.periodLabel}. Awaiting final warning confirmation; nothing created yet.`,
    detail: { ...parsed.value, breachType, approvedAt: approval.approvedAt, expiresAt: approval.expiresAt },
    actor,
  })
  const warning = finalWarningText(approval)
  return {
    ok: true,
    message: "Step 1 approved. Confirm the final warning to proceed.",
    pendingApproval: { token: encodeApproval(approval, approvalSecret()), question: warning.question, detail: warning.detail },
  }
}

/** Step 2 cancel: records the cancellation; creates no breach, notice, route or action. */
export async function cancelBreachAction(_prev: HrActionState, formData: FormData): Promise<HrActionState> {
  const user = await requireUser()
  if (!canPlaceBreach(user)) return fail("Only HR leads can place someone in breach.")
  const d = decideStep2({ token: formData.get("approval"), decision: "cancel", secret: approvalSecret(), now: new Date(), actorId: user.id, alreadyUsed: () => false })
  if (d.kind === "reject") return fail(d.error)
  if (await usedApprovalNonces(d.approval.nonce)) return fail("This approval has already been used. Start again from step 1.")
  await audit({
    barberId: d.approval.barberId,
    entity: APPROVAL_AUDIT_ENTITY,
    entityId: d.approval.nonce,
    action: "cancelled",
    summary: `Step 2 of 2 cancelled by ${user.name}: ${d.approval.personName} was NOT placed in breach (${BREACH_TYPE_LABEL[d.approval.breachType]}). Nothing created.`,
    detail: { approvedBy: d.approval.approvedBy, approvedAt: d.approval.approvedAt },
    actor: { id: user.id, name: user.name },
  })
  return { ok: true, message: "Cancelled. The breach was not actioned and nothing was created." }
}

/**
 * Step 2 of 2: the final warning. The only path that creates the breach,
 * its notice, and the police-pack or termination route.
 */
export async function confirmBreachAction(_prev: HrActionState, formData: FormData): Promise<HrActionState> {
  const user = await requireUser()
  if (!canPlaceBreach(user)) return fail("Only HR leads can place someone in breach.")
  const d = decideStep2({ token: formData.get("approval"), decision: formData.get(FINAL_CONFIRM_FIELD), secret: approvalSecret(), now: new Date(), actorId: user.id, alreadyUsed: () => false })
  if (d.kind === "reject") return fail(d.error)
  if (d.kind === "cancel") return cancelBreachAction(_prev, formData)
  const a = d.approval
  if (await usedApprovalNonces(a.nonce)) return fail("This approval has already been used. Start again from step 1.")
  const gates = await breachGates(user, a.barberId, a.breachType)
  if ("error" in gates) return fail(gates.error as string)

  const actor = { id: user.id, name: user.name }
  await audit({
    barberId: a.barberId,
    entity: APPROVAL_AUDIT_ENTITY,
    entityId: a.nonce,
    action: "final-confirmed",
    summary: `Step 2 of 2: ${actor.name} confirmed "${FINAL_WARNING_QUESTION}" for ${a.personName} (${BREACH_TYPE_LABEL[a.breachType]}). Step 1 approved by ${a.approvedBy.name} at ${a.approvedAt}.`,
    detail: { approvedBy: a.approvedBy, approvedAt: a.approvedAt, confirmedAt: new Date().toISOString() },
    actor,
  })

  const barberId = a.barberId
  const breachType = a.breachType
  const bankEvidence = a.bankEvidence
  const name = a.personName
  const placedOn = gates.placedOn
  const route = { route: gates.route }
  const v = a.value
  const charge = await chargeForNewBreach(barberId, v.amountOwingPence, v.weekEnding, placedOn)
  const placed = await placeBreach({ barberId, personName: name, value: v, breachType, charge, placedOn, actor })
  await audit({
    barberId,
    entity: "breach",
    entityId: placed.id,
    action: "placed",
    summary: `Placed in breach of contract (${placed.noticeRef}, ${BREACH_TYPE_LABEL[breachType]}): ${fmtPence(v.amountOwingPence)} owing + ${fmtPence(charge.pence)} charge (${charge.label}) — ${v.relatesTo === "rtb" ? "RTB" : "pay"}, ${v.periodLabel}. Approved by ${a.approvedBy.name}, final warning confirmed by ${actor.name}. Notice stored, not sent.`,
    detail: { ...v, noticeRef: placed.noticeRef, breachType, charge, bankEvidence, approvalNonce: a.nonce, approvedBy: a.approvedBy, confirmedBy: actor },
    actor,
  })

  const generated = await createRouteForBreach({ breachId: placed.id, barberId, breachType, bankEvidence, actor }).catch((e: unknown) => ({
    ok: false as const,
    error: e instanceof Error ? e.message : "Route generation failed",
  }))
  if (generated.ok)
    await audit({
      barberId,
      entity: "breach-route",
      entityId: generated.routeId,
      action: "generated",
      summary: `${ROUTE_LABEL[generated.route]} generated for ${placed.noticeRef}; actions ${generated.actionIds.map((a) => `#${a}`).join(", ")} owned by Luke + Cosmin. Nothing submitted or sent.`,
      detail: { breachId: placed.id, route: generated.route, actionIds: generated.actionIds },
      actor,
    })
  revalidatePath(`/people/${barberId}`)
  revalidatePath("/pay-oversight")
  revalidatePath("/governance")
  revalidatePath("/my-work")
  if (!generated.ok)
    return { ok: true, message: `Breach ${placed.noticeRef} recorded. The ${ROUTE_LABEL[route.route].toLowerCase()} could not be generated yet (${generated.error}) — use "Generate route" on the breach.` }
  return {
    ok: true,
    message: `Breach ${placed.noticeRef} recorded. ${ROUTE_LABEL[generated.route]} generated with ${generated.actionIds.length} owned action(s). Nothing has been emailed, sent or submitted.`,
  }
}

async function breachForPerson(barberId: number, breachId: number) {
  return (await loadBreaches([barberId])).get(barberId)?.breaches.find((b) => b.id === breachId) ?? null
}

async function routeGate(formData: FormData) {
  const user = await requireUser()
  if (!canPlaceBreach(user)) return { error: "Only HR leads can update a breach route." } as const
  const barberId = Number(formData.get("barberId"))
  const routeId = Number(formData.get("routeId"))
  if (!Number.isInteger(barberId) || !Number.isInteger(routeId)) return { error: "Choose the breach route." } as const
  const blocked = await hrWriteBlock()
  if (blocked) return { error: blocked } as const
  const route = (await loadRoutes(barberId)).values()
  if (![...route].some((r) => r.id === routeId)) return { error: "That route does not belong to this person." } as const
  return { user, barberId, routeId, actor: { id: user.id, name: user.name } } as const
}

export async function generateRouteAction(_prev: HrActionState, formData: FormData): Promise<HrActionState> {
  const user = await requireUser()
  if (!canPlaceBreach(user)) return fail("Only HR leads can generate a breach route.")
  const barberId = Number(formData.get("barberId"))
  const breachId = Number(formData.get("breachId"))
  const blocked = await hrWriteBlock()
  if (blocked) return fail(blocked)
  const b = await breachForPerson(barberId, breachId)
  if (!b) return fail("That breach does not belong to this person.")
  if (!b.breachType) return fail("This breach was placed before breach types existed, so no route can be generated for it.")
  const actor = { id: user.id, name: user.name }
  const res = await createRouteForBreach({ breachId, barberId, breachType: b.breachType, bankEvidence: null, actor })
  if (!res.ok) return fail(res.error)
  await audit({ barberId, entity: "breach-route", entityId: res.routeId, action: "generated", summary: `${ROUTE_LABEL[res.route]} generated for ${b.noticeRef} (retry).`, detail: { breachId, actionIds: res.actionIds }, actor })
  revalidatePath(`/people/${barberId}`)
  return { ok: true, message: `${ROUTE_LABEL[res.route]} generated.` }
}

export async function markRouteSubmittedAction(_prev: HrActionState, formData: FormData): Promise<HrActionState> {
  const g = await routeGate(formData)
  if ("error" in g) return fail(g.error ?? "Not allowed.")
  if (formData.get("confirm") !== "on") return fail("Tick to confirm you have submitted the report yourself.")
  const res = await markRouteSubmitted(g.routeId, g.actor)
  if (!res.ok) return fail(res.error)
  await audit({ barberId: g.barberId, entity: "breach-route", entityId: g.routeId, action: "submitted", summary: `${g.actor.name} recorded that they submitted the police / Action Fraud report themselves.`, actor: g.actor })
  revalidatePath(`/people/${g.barberId}`)
  return { ok: true, message: "Recorded as submitted. Now record the reference number when you have it." }
}

export async function recordPoliceReferenceAction(_prev: HrActionState, formData: FormData): Promise<HrActionState> {
  const g = await routeGate(formData)
  if ("error" in g) return fail(g.error ?? "Not allowed.")
  const ref = validateReference(formData.get("reference"))
  if (!ref.ok) return fail(ref.error)
  const res = await recordPoliceReference(g.routeId, ref.value, g.actor)
  if (!res.ok) return fail(res.error)
  await audit({ barberId: g.barberId, entity: "breach-route", entityId: g.routeId, action: "reference-recorded", summary: `Police / Action Fraud reference ${ref.value} recorded on breach and action.`, detail: { reference: ref.value, breachId: res.breachId }, actor: g.actor })
  // breaches rows are immutable (DB guard), so the reference is written to the breach record as its own audit entry.
  await audit({ barberId: g.barberId, entity: "breach", entityId: res.breachId, action: "police-reference-recorded", summary: `Crime / Action Fraud reference ${ref.value} recorded against this breach.`, detail: { reference: ref.value, routeId: g.routeId }, actor: g.actor })
  revalidatePath(`/people/${g.barberId}`)
  revalidatePath("/governance")
  return { ok: true, message: `Reference ${ref.value} recorded on the breach and the action. Action closed.` }
}

export async function recordTerminationIssuedAction(_prev: HrActionState, formData: FormData): Promise<HrActionState> {
  const g = await routeGate(formData)
  if ("error" in g) return fail(g.error ?? "Not allowed.")
  const today = londonToday()
  const noticeDate = String(formData.get("noticeDate") ?? "")
  const terminationRaw = String(formData.get("terminationDate") ?? "")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(noticeDate) || noticeDate > today) return fail("Enter the date HR issued it (today or earlier).")
  const terminationDate = terminationRaw ? terminationRaw : null
  if (terminationDate && !/^\d{4}-\d{2}-\d{2}$/.test(terminationDate)) return fail("Enter a valid termination date.")
  if (formData.get("confirm") !== "on") return fail("Tick to confirm HR issued this themselves.")
  const res = await recordTerminationIssued(g.routeId, { noticeDate, terminationDate }, g.actor)
  if (!res.ok) return fail(res.error)
  await audit({ barberId: g.barberId, entity: "breach-route", entityId: g.routeId, action: "issued", summary: `Termination recorded as issued by HR on ${noticeDate}${res.terminationDate ? `; termination date ${res.terminationDate}` : ""}.`, detail: { noticeDate, terminationDate: res.terminationDate, breachId: res.breachId }, actor: g.actor })
  const invoiceNote = await auditInvoiceOutcome(g.barberId, g.routeId, res.breachId, res.invoice, g.actor)
  revalidatePath(`/people/${g.barberId}`)
  revalidatePath("/governance")
  revalidatePath("/admin/invoice-settings")
  return { ok: true, message: `Recorded as issued by HR. Final documents stored on the person.${invoiceNote}` }
}

export async function recordContractTermsAction(_prev: HrActionState, formData: FormData): Promise<HrActionState> {
  const user = await requireUser()
  if (!canPlaceBreach(user)) return fail("Only HR leads can record contract terms.")
  const barberId = Number(formData.get("barberId"))
  if (!Number.isInteger(barberId) || barberId <= 0) return fail("Choose the person.")
  if ((await breachExcludedBarberIds()).has(barberId)) return fail(BREACH_EXCLUDED_REASON)
  const parsed = validateContractTerms(Object.fromEntries(formData.entries()), londonToday())
  if (!parsed.ok) return fail(parsed.error)
  const blocked = await hrWriteBlock()
  if (blocked) return fail(blocked)
  const actor = { id: user.id, name: user.name }
  const rec = await recordContractTerms({ barberId, value: parsed.value, actor })
  await audit({ barberId, entity: "contract-terms", entityId: rec.id, action: "recorded", summary: `Contract terms recorded from ${parsed.value.effectiveFrom} (${parsed.value.sourceNote})`, detail: parsed.value, actor })
  revalidatePath(`/people/${barberId}`)
  return { ok: true, message: "Contract terms recorded. New breaches and termination drafts will use them." }
}

export async function recordBreachPaymentAction(_prev: HrActionState, formData: FormData): Promise<HrActionState> {
  const user = await requireUser()
  if (!canPlaceBreach(user)) return fail("Only HR leads can record breach payments.")
  const barberId = Number(formData.get("barberId"))
  const breachId = Number(formData.get("breachId"))
  if (!Number.isInteger(barberId) || !Number.isInteger(breachId)) return fail("Choose the breach.")
  const parsed = validateBreachPayment(
    { amount: formData.get("amount"), paidOn: formData.get("paidOn"), note: formData.get("note") },
    londonToday(),
  )
  if (!parsed.ok) return fail(parsed.error)
  const blocked = await hrWriteBlock()
  if (blocked) return fail(blocked)
  const existing = (await loadBreaches([barberId])).get(barberId)
  if (!existing?.breaches.some((b) => b.id === breachId)) return fail("That breach does not belong to this person.")

  const paid = await recordBreachPayment({ barberId, breachId, ...parsed.value, actor: { id: user.id, name: user.name } })
  await audit({
    barberId,
    entity: "breach",
    entityId: breachId,
    action: "payment",
    summary: `Breach payment recorded: ${fmtPence(parsed.value.amountPence)} paid ${parsed.value.paidOn}`,
    detail: { paymentId: paid.id, ...parsed.value },
    actor: { id: user.id, name: user.name },
  })
  revalidatePath(`/people/${barberId}`)
  revalidatePath("/pay-oversight")
  return { ok: true, message: "Payment recorded." }
}

export async function markNoticeSentAction(_prev: HrActionState, formData: FormData): Promise<HrActionState> {
  const user = await requireUser()
  if (!canPlaceBreach(user)) return fail("Only HR leads can update a breach notice.")
  const barberId = Number(formData.get("barberId"))
  const breachId = Number(formData.get("breachId"))
  const blocked = await hrWriteBlock()
  if (blocked) return fail(blocked)
  const existing = (await loadBreaches([barberId])).get(barberId)
  if (!existing?.breaches.some((b) => b.id === breachId)) return fail("That breach does not belong to this person.")
  await markNoticeSent({ breachId, actorId: user.id })
  await audit({
    barberId,
    entity: "breach",
    entityId: breachId,
    action: "notice-sent",
    summary: "HR recorded that they sent the breach notice themselves",
    actor: { id: user.id, name: user.name },
  })
  revalidatePath(`/people/${barberId}`)
  return { ok: true, message: "Recorded as sent by HR." }
}

export async function recordPayslipExceptionAction(_prev: HrActionState, formData: FormData): Promise<HrActionState> {
  const user = await requireUser()
  if (!canRecordException(user)) return fail("Only HR leads can record a confirmation exception.")
  const payslipId = Number(formData.get("payslipId"))
  if (!Number.isInteger(payslipId) || payslipId <= 0) return fail("Payslip not found.")
  const reason = validateExceptionReason(formData.get("reason"))
  if (!reason.ok) return fail(reason.error)
  const [slip] = await db
    .select({ id: apprenticePayslips.id, barberId: apprenticePayslips.barberId, payDate: apprenticePayslips.payDate, createdAt: apprenticePayslips.createdAt })
    .from(apprenticePayslips)
    .where(eq(apprenticePayslips.id, payslipId))
  if (!slip) return fail("Payslip not found.")
  const status = await getConfirmStatus({ id: slip.id, barberId: slip.barberId })
  if (!status) return fail("Payslip confirmation is not set up yet.")
  const uploadedOn = londonToday(new Date(slip.createdAt))
  const eligible = exceptionEligibility({
    individualState: status.individual.state,
    dueDate: confirmDueDate(String(slip.payDate), uploadedOn),
    today: londonToday(),
    kind: "payslip",
  })
  if (!eligible.ok) return fail(eligible.reason)
  const blocked = await hrWriteBlock()
  if (blocked) return fail(blocked)

  const rec = await recordPayslipException({ barberId: slip.barberId, payslipId, reason: reason.reason, actor: { id: user.id, name: user.name } })
  await audit({
    barberId: slip.barberId,
    entity: "confirmation-exception",
    entityId: rec.id,
    action: "recorded",
    summary: `${EXCEPTION_LABEL} (payslip ${payslipId}): ${reason.reason}`,
    detail: { payslipId, reason: reason.reason },
    actor: { id: user.id, name: user.name },
  })
  revalidatePath(`/payslips/${payslipId}`)
  revalidatePath(`/hr-report/${slip.barberId}`)
  return { ok: true, message: "Exception recorded. The individual has NOT confirmed this payslip." }
}
