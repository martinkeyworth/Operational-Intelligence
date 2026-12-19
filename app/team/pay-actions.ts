"use server"

import { and, eq, isNull } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { barberPayRates } from "@/lib/db/schema"
import { requireUser } from "@/lib/access"
import { resolveBarberForUser } from "@/lib/team"
import { londonToday } from "@/lib/pay-rates"
import { PAY_TERM_CONFIRM_ERRORS, decidePayTermConfirm } from "@/lib/pay-terms-shared"

type Result = { ok: true } | { ok: false; error: string }

/** The signed-in employee confirms their own pay terms. Only ever their own. */
export async function confirmMyPayTerms(formData: FormData): Promise<Result> {
  const user = await requireUser()
  const barber = await resolveBarberForUser({ id: user.id, name: user.name, email: user.email })
  const rateId = Number(formData.get("rateId"))

  // Only the caller's own rows are loaded, so another person's id can never match.
  const ownRows = barber
    ? (
        await db
          .select({
            id: barberPayRates.id,
            barberId: barberPayRates.barberId,
            effectiveFrom: barberPayRates.effectiveFrom,
            acknowledgedAt: barberPayRates.acknowledgedAt,
          })
          .from(barberPayRates)
          .where(eq(barberPayRates.barberId, barber.id))
      ).map((r) => ({ ...r, effectiveFrom: String(r.effectiveFrom) }))
    : []

  const decision = decidePayTermConfirm(barber?.id ?? null, rateId, ownRows, londonToday())
  if (!decision.ok) return { ok: false, error: PAY_TERM_CONFIRM_ERRORS[decision.reason] }

  await db
    .update(barberPayRates)
    .set({ acknowledgedAt: new Date(), acknowledgedByUserId: user.id })
    .where(
      and(
        eq(barberPayRates.id, decision.rateId),
        eq(barberPayRates.barberId, barber!.id),
        isNull(barberPayRates.acknowledgedAt),
      ),
    )

  revalidatePath("/team")
  revalidatePath("/admin/pay-rates")
  return { ok: true }
}
