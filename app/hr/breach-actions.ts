"use server"

import { revalidatePath } from "next/cache"
import { eq } from "drizzle-orm"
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

export type HrActionState = { ok: boolean; error?: string; message?: string }

const fail = (error: string): HrActionState => ({ ok: false, error })

async function personName(barberId: number): Promise<string | null> {
  const [row] = await db.select({ name: barbers.name }).from(barbers).where(eq(barbers.id, barberId))
  return row?.name ?? null
}

export async function placeInBreachAction(_prev: HrActionState, formData: FormData): Promise<HrActionState> {
  const user = await requireUser()
  if (!canPlaceBreach(user)) return fail("Only HR leads can place someone in breach.")
  const barberId = Number(formData.get("barberId"))
  if (!Number.isInteger(barberId) || barberId <= 0) return fail("Choose the person.")
  if ((await breachExcludedBarberIds()).has(barberId)) return fail(BREACH_EXCLUDED_REASON)
  if (formData.get("confirm") !== "on") return fail("Tick to confirm you are placing this person in breach of contract.")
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
  const blocked = await hrWriteBlock()
  if (blocked) return fail(blocked)

  const placed = await placeBreach({
    barberId,
    personName: name,
    value: parsed.value,
    placedOn: londonToday(),
    actor: { id: user.id, name: user.name },
  })
  const v = parsed.value
  await audit({
    barberId,
    entity: "breach",
    entityId: placed.id,
    action: "placed",
    summary: `Placed in breach of contract (${placed.noticeRef}): ${fmtPence(v.amountOwingPence)} owing + ${fmtPence(lateCharge(v.amountOwingPence))} charge — ${v.relatesTo === "rtb" ? "RTB" : "pay"}, ${v.periodLabel}. Notice stored, not sent.`,
    detail: { ...v, noticeRef: placed.noticeRef },
    actor: { id: user.id, name: user.name },
  })
  revalidatePath(`/people/${barberId}`)
  revalidatePath("/pay-oversight")
  return { ok: true, message: `Breach ${placed.noticeRef} recorded and notice stored. It has not been emailed.` }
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
