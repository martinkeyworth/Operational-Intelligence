"use server"

import { and, eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { barbers, barberPayRates } from "@/lib/db/schema"
import { requireOwner } from "@/lib/access"
import { londonToday } from "@/lib/pay-rates"

type Result = { ok: true } | { ok: false; error: string }

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const CORRECTION_WINDOW_MS = 24 * 60 * 60 * 1000

function isRealDate(value: string) {
  if (!ISO_DATE.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

async function activeBarber(id: number) {
  const [row] = await db
    .select({ id: barbers.id })
    .from(barbers)
    .where(and(eq(barbers.id, id), eq(barbers.active, true)))
  return row ?? null
}

/**
 * Owner-only: add an hourly rate from a start date. Rates are never overwritten
 * — each change is a new row, so weeks already worked keep their rate.
 */
export async function addPayRate(formData: FormData): Promise<Result> {
  const owner = await requireOwner()

  const barberId = Number(formData.get("barberId"))
  const rateStr = String(formData.get("hourlyRate") ?? "").trim().replace(/^£/, "")
  const effectiveFrom = String(formData.get("effectiveFrom") ?? "").trim()
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 200)

  if (!Number.isInteger(barberId) || barberId <= 0)
    return { ok: false, error: "Unknown person." }
  if (!(await activeBarber(barberId))) return { ok: false, error: "Unknown person." }

  if (!/^\d{1,3}(\.\d{1,2})?$/.test(rateStr))
    return { ok: false, error: "Enter the rate in pounds, e.g. 7.55." }
  const rate = Number(rateStr)
  if (rate <= 0 || rate > 100)
    return { ok: false, error: "The rate must be between £0.01 and £100 an hour." }

  if (!isRealDate(effectiveFrom))
    return { ok: false, error: "Choose the date the rate starts." }

  const [clash] = await db
    .select({ id: barberPayRates.id })
    .from(barberPayRates)
    .where(
      and(
        eq(barberPayRates.barberId, barberId),
        eq(barberPayRates.effectiveFrom, effectiveFrom),
      ),
    )
  if (clash)
    return {
      ok: false,
      error: "A rate already starts on that date. Remove it first or pick another date.",
    }

  await db.insert(barberPayRates).values({
    barberId,
    hourlyRate: rate.toFixed(2),
    effectiveFrom,
    reason: reason || null,
    setByUserId: owner.id,
    setByName: owner.name,
  })

  revalidatePath("/admin/pay-rates")
  return { ok: true }
}

/**
 * Owner-only: remove a rate. Allowed for rates that haven't started yet, or
 * within 24 hours of being entered (to fix a typo). Older rates that have taken
 * effect stay as history; correct them by adding a new rate.
 */
export async function removePayRate(formData: FormData): Promise<Result> {
  await requireOwner()

  const id = Number(formData.get("id"))
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "Unknown rate." }

  const [row] = await db.select().from(barberPayRates).where(eq(barberPayRates.id, id))
  if (!row) return { ok: false, error: "Unknown rate." }

  const notStarted = String(row.effectiveFrom) > londonToday()
  const justEntered = Date.now() - row.createdAt.getTime() < CORRECTION_WINDOW_MS
  if (!notStarted && !justEntered)
    return {
      ok: false,
      error: "This rate is already in use. Add a new rate to change it instead.",
    }

  await db.delete(barberPayRates).where(eq(barberPayRates.id, id))
  revalidatePath("/admin/pay-rates")
  return { ok: true }
}

/** Owner-only: set date of birth and apprenticeship start (blank clears). */
export async function setPayDates(formData: FormData): Promise<Result> {
  await requireOwner()

  const barberId = Number(formData.get("barberId"))
  if (!Number.isInteger(barberId) || barberId <= 0 || !(await activeBarber(barberId)))
    return { ok: false, error: "Unknown person." }

  const dob = String(formData.get("dateOfBirth") ?? "").trim()
  const start = String(formData.get("apprenticeStartDate") ?? "").trim()
  const today = londonToday()

  if (dob) {
    if (!isRealDate(dob)) return { ok: false, error: "Enter a valid date of birth." }
    const age = Number(today.slice(0, 4)) - Number(dob.slice(0, 4))
    if (dob >= today || age < 13 || age > 100)
      return { ok: false, error: "That date of birth doesn't look right." }
  }
  if (start && !isRealDate(start))
    return { ok: false, error: "Enter a valid apprenticeship start date." }

  await db
    .update(barbers)
    .set({ dateOfBirth: dob || null, apprenticeStartDate: start || null })
    .where(eq(barbers.id, barberId))

  revalidatePath("/admin/pay-rates")
  return { ok: true }
}
