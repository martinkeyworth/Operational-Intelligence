"use server"

import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { apprenticeWagePayments, apprenticeWageRecords, apprenticeWeeklyHours } from "@/lib/db/schema"
import { requirePayAdmin } from "@/lib/access"
import { londonToday } from "@/lib/pay-rates"
import { calculateWageRecord } from "@/lib/wages"
import { isIsoDate } from "@/lib/rota-shared"
import { PAYMENT_CORRECTION_WINDOW_MS } from "@/lib/wages-shared"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"
import { audit } from "@/lib/hr-audit"
import { notifyCashPayment } from "@/lib/hr-reminders"

type Result = { ok: true } | { ok: false; error: string }

const MONEY = /^\d{1,5}(\.\d{1,2})?$/

function str(fd: FormData, key: string): string {
  const v = fd.get(key)
  return typeof v === "string" ? v.trim() : ""
}

function refresh() {
  revalidatePath("/admin/wages")
  revalidatePath("/team/hours")
  revalidatePath("/admin/compliance")
}

/**
 * Keep Compliance in step with the Wages ledger the moment money moves: a
 * payment that clears a week closes its "Wage owed" issue; removing one
 * re-raises it. Never blocks the payment itself.
 */
async function syncCompliance() {
  try {
    const { runComplianceChecks } = await import("@/lib/compliance")
    await runComplianceChecks()
  } catch (e) {
    console.error("[wages] compliance sync failed", e)
  }
}

/** HR: record a bank or cash payment against a week's wage. Part payments allowed. */
export async function recordWagePayment(formData: FormData): Promise<Result> {
  const hr = await requirePayAdmin()

  const wageRecordId = Number(str(formData, "wageRecordId"))
  const [record] = Number.isInteger(wageRecordId)
    ? await db.select().from(apprenticeWageRecords).where(eq(apprenticeWageRecords.id, wageRecordId))
    : []
  if (!record) return { ok: false, error: "Unknown wage record." }
  if (record.grossPay == null)
    return { ok: false, error: "This wage can't be calculated yet — fix the issues shown first." }

  const amountRaw = str(formData, "amount").replace(/^£/, "")
  if (!MONEY.test(amountRaw)) return { ok: false, error: "Enter the amount in pounds, e.g. 412.50." }
  const amount = Number(amountRaw)
  if (amount <= 0) return { ok: false, error: "The amount must be more than £0." }

  const paidOn = str(formData, "paidOn")
  if (!isIsoDate(paidOn)) return { ok: false, error: "Choose the date it was paid." }
  if (paidOn > londonToday()) return { ok: false, error: "The payment date can't be in the future." }

  const method = str(formData, "method")
  if (method !== "bank" && method !== "cash") return { ok: false, error: "Choose bank transfer or cash." }

  const bankReference = str(formData, "bankReference")
  if (method === "bank" && bankReference.length < 2)
    return { ok: false, error: "Add the bank transfer reference." }
  if (bankReference.length > 80) return { ok: false, error: "Keep the reference under 80 characters." }

  const note = str(formData, "note")
  if (note.length > 300) return { ok: false, error: "Keep the note under 300 characters." }

  const safeWalletRef = str(formData, "safeWalletRef")
  const handedOverByName = str(formData, "handedOverByName")
  if (method === "cash") {
    if (safeWalletRef.length < 1) return { ok: false, error: "Say which safe wallet the cash came from." }
    if (handedOverByName.length < 2) return { ok: false, error: "Say who handed the cash over." }
  }
  if (safeWalletRef.length > 60 || handedOverByName.length > 80)
    return { ok: false, error: "Keep the wallet and handover names short." }

  const [payment] = await db
    .insert(apprenticeWagePayments)
    .values({
      wageRecordId: record.id,
      barberId: record.barberId,
      amount: amount.toFixed(2),
      paidOn,
      method,
      bankReference: bankReference || null,
      note: note || null,
      recordedByUserId: hr.id,
      recordedByName: hr.name,
      safeWalletRef: method === "cash" ? safeWalletRef : null,
      handedOverByName: method === "cash" ? handedOverByName : null,
    })
    .returning({ id: apprenticeWagePayments.id })

  let receiptNumber: string | null = null
  if (method === "cash") {
    receiptNumber = `LTZ-${paidOn.replace(/-/g, "")}-${String(payment.id).padStart(5, "0")}`
    await db
      .update(apprenticeWagePayments)
      .set({ receiptNumber })
      .where(eq(apprenticeWagePayments.id, payment.id))
  }

  await audit({
    barberId: record.barberId,
    entity: "wage_payment",
    entityId: payment.id,
    action: "recorded",
    summary: `${method === "cash" ? "Cash" : "Bank"} payment of ${fmtMoney(amount)} recorded for week ending ${fmtDay(String(record.weekEnding))}${receiptNumber ? ` (receipt ${receiptNumber})` : ""}`,
    detail: { amount, paidOn, method, bankReference: bankReference || null, safeWalletRef: safeWalletRef || null, handedOverByName: handedOverByName || null },
    actor: { id: hr.id, name: hr.name },
  })

  if (method === "cash") {
    try {
      await notifyCashPayment(payment.id)
    } catch (e) {
      console.error("[wages] cash receipt email failed", e)
    }
  }
  await syncCompliance()
  refresh()
  return { ok: true }
}

/** HR: remove a payment recorded in error, only within 24 hours of recording it. */
export async function removeWagePayment(formData: FormData): Promise<Result> {
  const hr = await requirePayAdmin()
  const id = Number(str(formData, "paymentId"))
  const [row] = Number.isInteger(id)
    ? await db.select().from(apprenticeWagePayments).where(eq(apprenticeWagePayments.id, id))
    : []
  if (!row) return { ok: false, error: "Unknown payment." }
  if (Date.now() - row.createdAt.getTime() > PAYMENT_CORRECTION_WINDOW_MS)
    return { ok: false, error: "Payments can only be removed within 24 hours of being recorded." }
  if (row.receivedAt)
    return { ok: false, error: "The apprentice has confirmed receiving this cash, so it can't be removed." }
  await db.delete(apprenticeWagePayments).where(eq(apprenticeWagePayments.id, id))
  await audit({
    barberId: row.barberId,
    entity: "wage_payment",
    entityId: row.id,
    action: "removed",
    summary: `Payment of ${fmtMoney(Number(row.amount))} (${row.method}) removed as recorded in error`,
    detail: { amount: row.amount, paidOn: row.paidOn, method: row.method, receiptNumber: row.receiptNumber },
    actor: { id: hr.id, name: hr.name },
  })
  await syncCompliance()
  refresh()
  return { ok: true }
}

/** HR: re-price a week after fixing a missing rate or date of birth. */
export async function recalculateWage(formData: FormData): Promise<Result> {
  await requirePayAdmin()
  const id = Number(str(formData, "wageRecordId"))
  const [record] = Number.isInteger(id)
    ? await db.select().from(apprenticeWageRecords).where(eq(apprenticeWageRecords.id, id))
    : []
  if (!record) return { ok: false, error: "Unknown wage record." }
  const [hours] = await db
    .select({ status: apprenticeWeeklyHours.status })
    .from(apprenticeWeeklyHours)
    .where(eq(apprenticeWeeklyHours.id, record.hoursId))
  if (hours?.status !== "confirmed")
    return { ok: false, error: "The hours for this week have been reopened. Confirm them first." }
  await calculateWageRecord(record.hoursId)
  await syncCompliance()
  refresh()
  return { ok: true }
}
