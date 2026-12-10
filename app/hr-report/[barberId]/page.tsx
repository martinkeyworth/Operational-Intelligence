import Link from "next/link"
import { notFound } from "next/navigation"
import { asc, eq, inArray } from "drizzle-orm"
import { requirePayAdmin } from "@/lib/access"
import { db } from "@/lib/db"
import { apprenticeWagePayments, apprenticeWageRecords, apprenticeWeeklyHours } from "@/lib/db/schema"
import { getCompliancePeople, getIssues } from "@/lib/compliance"
import { REVIEW_REQUIRED_NOTE } from "@/lib/compliance-shared"
import { audit, getAuditTrail, HR_RETENTION_YEARS } from "@/lib/hr-audit"
import { londonToday } from "@/lib/pay-rates"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"
import { PrintButton } from "@/components/print-button"

export const dynamic = "force-dynamic"
export const metadata = { title: "Apprentice pay record", robots: { index: false } }

const hrs = (m: number | null) => (m == null ? "—" : (m / 60).toFixed(2))

export default async function HrReportPage({ params }: { params: Promise<{ barberId: string }> }) {
  const hr = await requirePayAdmin()
  const barberId = Number((await params).barberId)
  if (!Number.isInteger(barberId) || barberId <= 0) notFound()
  const person = (await getCompliancePeople()).find((p) => p.barberId === barberId)
  if (!person) notFound()

  const [hours, wages, issues, trail] = await Promise.all([
    db.select().from(apprenticeWeeklyHours).where(eq(apprenticeWeeklyHours.barberId, barberId)).orderBy(asc(apprenticeWeeklyHours.weekEnding)),
    db.select().from(apprenticeWageRecords).where(eq(apprenticeWageRecords.barberId, barberId)).orderBy(asc(apprenticeWageRecords.weekEnding)),
    getIssues({ status: "all", barberId }),
    getAuditTrail(barberId, 500),
  ])
  const payments = wages.length
    ? await db.select().from(apprenticeWagePayments).where(inArray(apprenticeWagePayments.wageRecordId, wages.map((w) => w.id)))
    : []
  await audit({ barberId, entity: "export", action: "report", summary: "Opened printable pay record", actor: { id: hr.id, name: hr.name } })

  const paidFor = (wageId: number) =>
    payments.filter((p) => p.wageRecordId === wageId).reduce((s, p) => s + Number(p.amount), 0)

  const th = "border-b border-border py-1.5 pr-3 text-left text-xs font-medium text-muted-foreground"
  const td = "border-b border-border py-1.5 pr-3 text-sm text-foreground"

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-8 bg-background px-5 py-8 print:max-w-none print:px-0 print:py-0">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/admin/compliance/${barberId}`} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          Back to HR Compliance
        </Link>
        <PrintButton />
      </div>

      <header className="flex flex-col gap-1">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Less Than Zero Barbers · Apprentice pay record</p>
        <h1 className="text-2xl font-semibold text-foreground text-balance">{person.name}</h1>
        <p className="text-sm text-muted-foreground">
          {person.siteName} · Born {person.dateOfBirth ? fmtDay(person.dateOfBirth) : "not recorded"} · Apprenticeship from{" "}
          {person.apprenticeStartDate ? fmtDay(person.apprenticeStartDate) : "not recorded"}
          {person.leavingDate ? ` · Left ${fmtDay(person.leavingDate)}` : ""}
        </p>
        <p className="text-xs text-muted-foreground">
          Produced {fmtDay(londonToday())} by {hr.name}. Keep for {HR_RETENTION_YEARS} years.
        </p>
      </header>

      <p className="rounded-md border border-border px-4 py-3 text-sm leading-relaxed text-foreground">{REVIEW_REQUIRED_NOTE}</p>

      <section className="flex flex-col gap-2 break-inside-avoid">
        <h2 className="text-base font-semibold text-foreground">Weekly hours</h2>
        <table className="w-full">
          <thead>
            <tr>
              {["Week ending", "Status", "Worked", "Holiday", "Paid", "Contracted", "Overtime", "Confirmed by"].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {hours.map((h) => (
              <tr key={h.id}>
                <td className={td}>{fmtDay(String(h.weekEnding))}</td>
                <td className={td}>{h.status}</td>
                <td className={td}>{hrs(h.workedMins)}</td>
                <td className={td}>{hrs(h.holidayMins)}</td>
                <td className={td}>{hrs(h.paidMins)}</td>
                <td className={td}>{hrs(h.contractedMins)}</td>
                <td className={td}>{hrs(h.overtimeMins)}</td>
                <td className={td}>{h.confirmedByName ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!hours.length && <p className="text-sm text-muted-foreground">No hours recorded.</p>}
      </section>

      <section className="flex flex-col gap-2 break-inside-avoid">
        <h2 className="text-base font-semibold text-foreground">Wages and payments</h2>
        <table className="w-full">
          <thead>
            <tr>
              {["Week ending", "Paid hours", "Gross", "Paid", "Owed", "Due", "Minimum wage"].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {wages.map((w) => {
              const gross = w.grossPay == null ? null : Number(w.grossPay)
              const paid = paidFor(w.id)
              return (
                <tr key={w.id}>
                  <td className={td}>{fmtDay(String(w.weekEnding))}</td>
                  <td className={td}>{hrs(w.paidMins)}</td>
                  <td className={td}>{gross == null ? "Not priced" : fmtMoney(gross)}</td>
                  <td className={td}>{fmtMoney(paid)}</td>
                  <td className={td}>{gross == null ? "—" : fmtMoney(Math.max(0, gross - paid))}</td>
                  <td className={td}>{fmtDay(String(w.dueDate))}</td>
                  <td className={td}>{w.belowMinimum ? "Below — check" : "OK"}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {payments.length > 0 && (
          <ul className="flex flex-col gap-1 pt-2">
            {payments.map((p) => (
              <li key={p.id} className="text-sm leading-relaxed text-foreground">
                {fmtDay(String(p.paidOn))} · {p.method === "cash" ? "Cash" : "Bank"} {fmtMoney(Number(p.amount))}
                {p.receiptNumber ? ` · receipt ${p.receiptNumber}` : ""}
                {p.bankReference ? ` · ref ${p.bankReference}` : ""}
                {p.method === "cash"
                  ? p.receivedAt
                    ? " · confirmed received by apprentice"
                    : p.disputedAt
                      ? ` · DISPUTED: ${p.disputeReason}`
                      : " · not yet confirmed by apprentice"
                  : ""}
              </li>
            ))}
          </ul>
        )}
        {!wages.length && <p className="text-sm text-muted-foreground">No wages recorded.</p>}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold text-foreground">Compliance issues</h2>
        {issues.length ? (
          <ul className="flex flex-col gap-2">
            {issues.map((i) => (
              <li key={i.id} className="break-inside-avoid text-sm leading-relaxed text-foreground">
                <span className="font-semibold capitalize">{i.severity}</span> · {i.title}
                {i.weekEnding ? ` (w/e ${fmtDay(i.weekEnding)})` : ""} · <span className="capitalize">{i.status}</span>
                {i.resolutionNote ? ` — ${i.resolutionNote} (${i.resolvedByName})` : ""}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">None.</p>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold text-foreground">Change history</h2>
        <ul className="flex flex-col gap-1">
          {trail.map((e) => (
            <li key={e.id} className="text-xs leading-relaxed text-foreground">
              {new Date(e.createdAt).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "short", timeStyle: "short" })} ·{" "}
              {e.actorName} · {e.summary}
            </li>
          ))}
        </ul>
      </section>
    </main>
  )
}
