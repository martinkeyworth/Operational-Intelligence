import "server-only"
import { and, eq, inArray, isNull } from "drizzle-orm"
import { db } from "@/lib/db"
import { apprenticeDeclarations, apprenticeWagePayments, barberPayRates } from "@/lib/db/schema"
import { londonToday } from "@/lib/pay-rates"
import { getPendingRotaCount } from "@/lib/rota"
import { addDaysIso, weekEndingFor } from "@/lib/rota-shared"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"
import { declarationDueDate } from "@/lib/declarations-shared"
import { COMPLIANCE_START_WEEK } from "@/lib/compliance"
import { PAY_TERMS_HREF, pendingPayTermIds } from "@/lib/pay-terms-shared"

export type HrTask = { key: string; label: string; detail?: string; href: string; overdue?: boolean }

/** Weeks an apprentice/manager still owes a declaration for (last 4 completed weeks). */
export function declarationWeeks(today: string): string[] {
  const last = addDaysIso(weekEndingFor(today), -7)
  return [0, 1, 2, 3].map((i) => addDaysIso(last, -7 * i)).filter((w) => w >= COMPLIANCE_START_WEEK)
}

/** Everything an apprentice needs to do in the app right now. */
export async function getApprenticeTasks(barberId: number): Promise<HrTask[]> {
  const today = londonToday()
  const weeks = declarationWeeks(today)
  const [rota, declared, terms, cash] = await Promise.all([
    getPendingRotaCount(barberId),
    weeks.length
      ? db
          .select({ weekEnding: apprenticeDeclarations.weekEnding })
          .from(apprenticeDeclarations)
          .where(
            and(
              eq(apprenticeDeclarations.barberId, barberId),
              eq(apprenticeDeclarations.role, "apprentice"),
              inArray(apprenticeDeclarations.weekEnding, weeks),
            ),
          )
      : Promise.resolve([]),
    db
      .select({
        id: barberPayRates.id,
        effectiveFrom: barberPayRates.effectiveFrom,
        acknowledgedAt: barberPayRates.acknowledgedAt,
      })
      .from(barberPayRates)
      .where(eq(barberPayRates.barberId, barberId)),
    db
      .select()
      .from(apprenticeWagePayments)
      .where(
        and(
          eq(apprenticeWagePayments.barberId, barberId),
          eq(apprenticeWagePayments.method, "cash"),
          isNull(apprenticeWagePayments.receivedAt),
          isNull(apprenticeWagePayments.disputedAt),
        ),
      ),
  ])

  const tasks: HrTask[] = []
  const done = new Set(declared.map((d) => String(d.weekEnding)))
  for (const w of weeks) {
    if (done.has(w)) continue
    const due = declarationDueDate(w)
    tasks.push({
      key: `declaration:${w}`,
      label: `Weekly declaration — week ending ${fmtDay(w)}`,
      detail: `Due by 23:59 on ${fmtDay(due)}`,
      href: `/team/declarations?week=${w}`,
      overdue: today > due,
    })
  }
  for (const c of cash)
    tasks.push({
      key: `cash:${c.id}`,
      label: `Confirm you received ${fmtMoney(Number(c.amount))} cash`,
      detail: `Paid ${fmtDay(String(c.paidOn))}${c.receiptNumber ? ` · receipt ${c.receiptNumber}` : ""}`,
      href: "/team/pay",
    })
  // Same rule as the Your pay card: only current/next unconfirmed terms count.
  const pendingTerms = pendingPayTermIds(
    terms.map((t) => ({ id: t.id, effectiveFrom: String(t.effectiveFrom), acknowledgedAt: t.acknowledgedAt })),
    today,
  )
  if (pendingTerms.length)
    tasks.push({ key: "pay-terms", label: "Confirm your pay rate and hours", href: PAY_TERMS_HREF })
  if (rota > 0)
    tasks.push({
      key: "rota",
      label: `Acknowledge ${rota} rota change${rota === 1 ? "" : "s"}`,
      href: "/people/rota",
    })
  return tasks
}
