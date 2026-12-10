import { redirect } from "next/navigation"
import { desc, eq } from "drizzle-orm"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { CashReceiptItem, type CashReceipt } from "@/components/cash-receipt-item"
import { db } from "@/lib/db"
import { apprenticeWagePayments, apprenticeWageRecords } from "@/lib/db/schema"
import { resolveBarberForUser } from "@/lib/team"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"

export const dynamic = "force-dynamic"

export default async function MyPayPage() {
  const user = await requireUser()
  const barber = await resolveBarberForUser({ id: user.id, name: user.name, email: user.email })
  if (!barber) redirect("/team")

  const rows = await db
    .select({ p: apprenticeWagePayments, weekEnding: apprenticeWageRecords.weekEnding })
    .from(apprenticeWagePayments)
    .innerJoin(apprenticeWageRecords, eq(apprenticeWageRecords.id, apprenticeWagePayments.wageRecordId))
    .where(eq(apprenticeWagePayments.barberId, barber.id))
    .orderBy(desc(apprenticeWagePayments.paidOn))
    .limit(60)

  const cash: CashReceipt[] = rows
    .filter((r) => r.p.method === "cash")
    .map((r) => ({
      id: r.p.id,
      amount: Number(r.p.amount),
      paidOn: String(r.p.paidOn),
      weekEnding: String(r.weekEnding),
      receiptNumber: r.p.receiptNumber,
      handedOverByName: r.p.handedOverByName,
      receivedAt: r.p.receivedAt?.toISOString() ?? null,
      disputedAt: r.p.disputedAt?.toISOString() ?? null,
      disputeReason: r.p.disputeReason,
    }))
  const bank = rows.filter((r) => r.p.method === "bank")

  return (
    <AppShell user={user}>
      <PageHeader
        meta="My pay"
        title="Wage payments"
        subtitle="Every payment made to you. Confirm cash as soon as you get it so your records are right."
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <Card className="flex flex-col gap-4 p-5">
          <h2 className="text-base font-semibold text-foreground">Cash payments</h2>
          {cash.length ? (
            <ul className="flex flex-col gap-3">
              {cash.map((c) => (
                <CashReceiptItem key={c.id} receipt={c} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No cash payments recorded.</p>
          )}
        </Card>

        <Card className="flex flex-col gap-4 p-5">
          <h2 className="text-base font-semibold text-foreground">Bank transfers</h2>
          {bank.length ? (
            <ul className="flex flex-col divide-y divide-border">
              {bank.map((r) => (
                <li key={r.p.id} className="flex items-center justify-between gap-3 py-3">
                  <span className="text-sm leading-relaxed text-foreground">
                    {fmtDay(String(r.p.paidOn))}
                    <span className="block text-xs text-muted-foreground">
                      Week ending {fmtDay(String(r.weekEnding))}
                    </span>
                  </span>
                  <span className="text-sm font-semibold text-foreground">{fmtMoney(Number(r.p.amount))}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No bank transfers recorded.</p>
          )}
        </Card>
      </div>
    </AppShell>
  )
}
