"use server"

import { and, eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { barbers, barberPayRates, minimumWageRates } from "@/lib/db/schema"
import { requirePayAdmin } from "@/lib/access"
import { londonToday } from "@/lib/pay-rates"
import { isMinWageBand } from "@/lib/pay-shared"
import { recheckMinimumWage } from "@/lib/wages"

type Result = { ok: true } | { ok: false; error: string }

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const MONEY = /^\d{1,3}(\.\d{1,2})?$/
const HOURS = /^\d{1,2}(\.\d{1,2})?$/
const CORRECTION_WINDOW_MS = 24 * 60 * 60 * 1000

function isRealDate(value: string) {
  if (!ISO_DATE.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

function parseRate(raw: FormDataEntryValue | null): number | string {
  const value = String(raw ?? "").trim().replace(/^£/, "")
  if (!MONEY.test(value)) return "Enter the rate in pounds, e.g. 12.21."
  const rate = Number(value)
  if (rate <= 0 || rate > 100) return "The rate must be between £0.01 and £100 an hour."
  return rate
}

function canStillRemove(row: { effectiveFrom: string | Date; createdAt: Date }) {
  return (
    String(row.effectiveFrom) > londonToday() ||
    Date.now() - row.createdAt.getTime() < CORRECTION_WINDOW_MS
  )
}

async function activeBarber(id: number) {
  const [row] = await db
    .select({ id: barbers.id })
    .from(barbers)
    .where(and(eq(barbers.id, id), eq(barbers.active, true)))
  return row ?? null
}

/**
 * HR: add an hourly rate and contracted weekly hours from a start date. Never
 * overwrites — each change is a new row, so weeks already worked keep their terms.
 */
export async function addPayRate(formData: FormData): Promise<Result> {
  const hr = await requirePayAdmin()

  const barberId = Number(formData.get("barberId"))
  if (!Number.isInteger(barberId) || barberId <= 0 || !(await activeBarber(barberId)))
    return { ok: false, error: "Unknown person." }

  const rate = parseRate(formData.get("hourlyRate"))
  if (typeof rate === "string") return { ok: false, error: rate }

  const hoursStr = String(formData.get("contractedHours") ?? "").trim()
  if (!HOURS.test(hoursStr))
    return { ok: false, error: "Enter contracted hours per week, e.g. 37.5." }
  const hours = Number(hoursStr)
  if (hours <= 0 || hours > 60)
    return { ok: false, error: "Contracted hours must be between 0.25 and 60 a week." }

  const effectiveFrom = String(formData.get("effectiveFrom") ?? "").trim()
  if (!isRealDate(effectiveFrom)) return { ok: false, error: "Choose the date the terms start." }
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 200)

  const [clash] = await db
    .select({ id: barberPayRates.id })
    .from(barberPayRates)
    .where(and(eq(barberPayRates.barberId, barberId), eq(barberPayRates.effectiveFrom, effectiveFrom)))
  if (clash)
    return { ok: false, error: "Terms already start on that date. Remove them first or pick another date." }

  await db.insert(barberPayRates).values({
    barberId,
    hourlyRate: rate.toFixed(2),
    contractedHours: String(hours),
    effectiveFrom,
    reason: reason || null,
    setByUserId: hr.id,
    setByName: hr.name,
  })

  revalidatePath("/admin/pay-rates")
  revalidatePath("/team")
  return { ok: true }
}

/**
 * HR: remove pay terms that haven't started yet, or were entered in the last
 * 24 hours (typo fix) — unless the employee has already confirmed them.
 */
export async function removePayRate(formData: FormData): Promise<Result> {
  await requirePayAdmin()

  const id = Number(formData.get("id"))
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "Unknown rate." }

  const [row] = await db.select().from(barberPayRates).where(eq(barberPayRates.id, id))
  if (!row) return { ok: false, error: "Unknown rate." }
  if (row.acknowledgedAt)
    return { ok: false, error: "The employee has confirmed these terms. Add new terms to change them." }
  if (!canStillRemove(row))
    return { ok: false, error: "These terms are already in use. Add new terms to change them." }

  await db.delete(barberPayRates).where(eq(barberPayRates.id, id))
  revalidatePath("/admin/pay-rates")
  revalidatePath("/team")
  return { ok: true }
}

/** HR: set date of birth and apprenticeship start (blank clears). */
export async function setPayDates(formData: FormData): Promise<Result> {
  await requirePayAdmin()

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
  const leaving = String(formData.get("leavingDate") ?? "").trim()
  if (leaving && !isRealDate(leaving)) return { ok: false, error: "Enter a valid leaving date." }
  if (leaving && start && leaving < start)
    return { ok: false, error: "The leaving date can't be before the start date." }

  await db
    .update(barbers)
    .set({ dateOfBirth: dob || null, apprenticeStartDate: start || null, leavingDate: leaving || null })
    .where(eq(barbers.id, barberId))

  await recheckMinimumWage(barberId)
  revalidatePath("/admin/pay-rates")
  revalidatePath("/team/hours")
  revalidatePath("/admin/wages")
  return { ok: true }
}

/** HR: add a minimum hourly wage for a band from a start date. */
export async function addMinimumWage(formData: FormData): Promise<Result> {
  const hr = await requirePayAdmin()

  const band = String(formData.get("band") ?? "")
  if (!isMinWageBand(band)) return { ok: false, error: "Unknown band." }

  const rate = parseRate(formData.get("hourlyRate"))
  if (typeof rate === "string") return { ok: false, error: rate }

  const effectiveFrom = String(formData.get("effectiveFrom") ?? "").trim()
  if (!isRealDate(effectiveFrom)) return { ok: false, error: "Choose the date the rate starts." }
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 200)

  const [clash] = await db
    .select({ id: minimumWageRates.id })
    .from(minimumWageRates)
    .where(and(eq(minimumWageRates.band, band), eq(minimumWageRates.effectiveFrom, effectiveFrom)))
  if (clash)
    return { ok: false, error: "A rate already starts on that date for this band." }

  await db.insert(minimumWageRates).values({
    band,
    hourlyRate: rate.toFixed(2),
    effectiveFrom,
    reason: reason || null,
    setByUserId: hr.id,
    setByName: hr.name,
  })

  await recheckMinimumWage()
  revalidatePath("/admin/pay-rates")
  revalidatePath("/team/hours")
  revalidatePath("/admin/wages")
  return { ok: true }
}

/** HR: remove a minimum wage that hasn't started yet or was entered in the last 24 hours. */
export async function removeMinimumWage(formData: FormData): Promise<Result> {
  await requirePayAdmin()

  const id = Number(formData.get("id"))
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "Unknown rate." }

  const [row] = await db.select().from(minimumWageRates).where(eq(minimumWageRates.id, id))
  if (!row) return { ok: false, error: "Unknown rate." }
  if (!canStillRemove(row))
    return { ok: false, error: "This rate is already in use. Add a new rate to change it." }

  await db.delete(minimumWageRates).where(eq(minimumWageRates.id, id))
  await recheckMinimumWage()
  revalidatePath("/admin/pay-rates")
  revalidatePath("/team/hours")
  revalidatePath("/admin/wages")
  return { ok: true }
}
