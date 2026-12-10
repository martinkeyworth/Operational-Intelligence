"use server"

import { and, eq, isNull } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { barberPayRates } from "@/lib/db/schema"
import { requireUser } from "@/lib/access"
import { resolveBarberForUser } from "@/lib/team"

type Result = { ok: true } | { ok: false; error: string }

/** The signed-in employee confirms their own pay terms. Only ever their own. */
export async function confirmMyPayTerms(formData: FormData): Promise<Result> {
  const user = await requireUser()
  const barber = await resolveBarberForUser({ id: user.id, name: user.name, email: user.email })
  if (!barber) return { ok: false, error: "We couldn't find your staff record." }

  const rateId = Number(formData.get("rateId"))
  if (!Number.isInteger(rateId) || rateId <= 0) return { ok: false, error: "Unknown pay terms." }

  const [row] = await db
    .select({ id: barberPayRates.id })
    .from(barberPayRates)
    .where(and(eq(barberPayRates.id, rateId), eq(barberPayRates.barberId, barber.id)))
  if (!row) return { ok: false, error: "Unknown pay terms." }

  await db
    .update(barberPayRates)
    .set({ acknowledgedAt: new Date(), acknowledgedByUserId: user.id })
    .where(and(eq(barberPayRates.id, rateId), isNull(barberPayRates.acknowledgedAt)))

  revalidatePath("/team")
  revalidatePath("/admin/pay-rates")
  return { ok: true }
}
