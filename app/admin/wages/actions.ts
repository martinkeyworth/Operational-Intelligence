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

type Result = { ok: true } | { ok: false; error: string }

const MONEY = /^\d{1,5}(\.\d{1,2})?$/

function str(fd: FormData, key: string): string {
  const v = fd.get(key)
  return typeof v === "string" ? v.trim() : ""
}

function refresh() {
  revalidatePath("/admin/wages")
  revalidatePath("/team/hours")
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

  await db.insert(apprenticeWagePayments).values({
    wageRecordId: record.id,
    barberId: record.barberId,
    amount: amount.toFixed(2),
    paidOn,
    method,
    bankReference: bankReference || null,
    note: note || null,
    recordedByUserId: hr.id,
    recordedByName: hr.name,
  })
  refresh()
  return { ok: true }
}

/** HR: remove a payment recorded in error, only within 24 hours of recording it. */
export async function removeWagePayment(formData: FormData): Promise<Result> {
  await requirePayAdmin()
  const id = Number(str(formData, "paymentId"))
  const [row] = Number.isInteger(id)
    ? await db.select().from(apprenticeWagePayments).where(eq(apprenticeWagePayments.id, id))
    : []
  if (!row) return { ok: false, error: "Unknown payment." }
  if (Date.now() - row.createdAt.getTime() > PAYMENT_CORRECTION_WINDOW_MS)
    return { ok: false, error: "Payments can only be removed within 24 hours of being recorded." }
  await db.delete(apprenticeWagePayments).where(eq(apprenticeWagePayments.id, id))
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
  refresh()
  return { ok: true }
}
