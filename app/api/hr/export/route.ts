import { NextResponse } from "next/server"
import { asc, eq, inArray } from "drizzle-orm"
import { canManagePay, getAccessUser } from "@/lib/access"
import { db } from "@/lib/db"
import { apprenticeWagePayments, apprenticeWageRecords, apprenticeWeeklyHours } from "@/lib/db/schema"
import { getCompliancePeople, getIssues, getWeekCompliance } from "@/lib/compliance"
import { getAuditTrail } from "@/lib/hr-audit"
import { dayOfWeek, isIsoDate } from "@/lib/rota-shared"
import { audit } from "@/lib/hr-audit"

export const dynamic = "force-dynamic"

type Cell = string | number | boolean | null | undefined

function csv(rows: Cell[][]): string {
  return rows
    .map((r) =>
      r
        .map((c) => {
          if (c == null) return ""
          let s = String(c)
          // Stop spreadsheet apps treating a cell as a formula.
          if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
          return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
        })
        .join(","),
    )
    .join("\r\n")
}

const hrs = (mins: number | null | undefined) => (mins == null ? "" : (mins / 60).toFixed(2))

function file(name: string, rows: Cell[][]) {
  return new NextResponse("\uFEFF" + csv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  })
}

export async function GET(req: Request) {
  const user = await getAccessUser()
  if (!user || !canManagePay(user)) return NextResponse.json({ error: "Not allowed" }, { status: 403 })

  const url = new URL(req.url)
  const type = url.searchParams.get("type")
  const actor = { id: user.id, name: user.name }

  if (type === "week") {
    const week = url.searchParams.get("week") ?? ""
    if (!isIsoDate(week) || dayOfWeek(week) !== 6) return NextResponse.json({ error: "Bad week" }, { status: 400 })
    const data = await getWeekCompliance(week)
    await audit({ barberId: null, entity: "export", action: "week", summary: `Exported compliance for w/e ${week}`, actor })
    return file(`hr-compliance-${week}.csv`, [
      ["Week ending", "Apprentice", "Site", "Hours", "Wage status", "Balance owed", "Manager declared", "Apprentice declared", "Open issues", "High issues"],
      ...data.rows.map((r) => [
        week,
        r.person.name,
        r.person.siteName,
        r.hoursStatus,
        r.wageStatus,
        r.balance,
        r.managerDeclared,
        r.apprenticeDeclared,
        r.openIssues,
        r.highIssues,
      ]),
    ])
  }

  if (type === "issues") {
    const issues = await getIssues({ status: "all" })
    await audit({ barberId: null, entity: "export", action: "issues", summary: "Exported all compliance issues", actor })
    return file("hr-compliance-issues.csv", [
      ["ID", "Raised", "Apprentice", "Site", "Week ending", "Type", "Severity", "Title", "Detail", "Due", "Status", "Closed by", "Closed at", "Note"],
      ...issues.map((i) => [
        i.id,
        i.createdAt.slice(0, 10),
        i.barberName,
        i.siteName,
        i.weekEnding,
        i.kind,
        i.severity,
        i.title,
        i.detail,
        i.dueDate,
        i.status,
        i.resolvedByName,
        i.resolvedAt?.slice(0, 10),
        i.resolutionNote,
      ]),
    ])
  }

  if (type === "person") {
    const barberId = Number(url.searchParams.get("barber"))
    const person = (await getCompliancePeople()).find((p) => p.barberId === barberId)
    if (!person) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const [hours, wages, trail, issues] = await Promise.all([
      db.select().from(apprenticeWeeklyHours).where(eq(apprenticeWeeklyHours.barberId, barberId)).orderBy(asc(apprenticeWeeklyHours.weekEnding)),
      db.select().from(apprenticeWageRecords).where(eq(apprenticeWageRecords.barberId, barberId)).orderBy(asc(apprenticeWageRecords.weekEnding)),
      getAuditTrail(barberId, 2000),
      getIssues({ status: "all", barberId }),
    ])
    const payments = wages.length
      ? await db.select().from(apprenticeWagePayments).where(inArray(apprenticeWagePayments.wageRecordId, wages.map((w) => w.id)))
      : []

    const rows: Cell[][] = [["Pay record for", person.name, person.siteName], []]
    rows.push(["WEEKLY HOURS"], ["Week ending", "Status", "Worked hrs", "Holiday hrs", "Paid hrs", "Rota hrs", "Contracted hrs", "Overtime hrs", "Confirmed by", "Confirmed at"])
    for (const h of hours)
      rows.push([
        String(h.weekEnding), h.status, hrs(h.workedMins), hrs(h.holidayMins), hrs(h.paidMins), hrs(h.rotaPaidMins),
        hrs(h.contractedMins), hrs(h.overtimeMins), h.confirmedByName, h.confirmedAt?.toISOString(),
      ])
    rows.push([], ["WAGES"], ["Week ending", "Paid hrs", "Gross pay", "Below minimum", "Due"])
    for (const w of wages) rows.push([String(w.weekEnding), hrs(w.paidMins), w.grossPay, w.belowMinimum, String(w.dueDate)])
    rows.push([], ["PAYMENTS"], ["Week ending", "Paid on", "Method", "Amount", "Reference / receipt", "Safe wallet", "Handed over by", "Received", "Disputed", "Dispute reason", "Recorded by"])
    for (const p of payments) {
      const w = wages.find((x) => x.id === p.wageRecordId)
      rows.push([
        w ? String(w.weekEnding) : "", String(p.paidOn), p.method, p.amount, p.bankReference ?? p.receiptNumber, p.safeWalletRef,
        p.handedOverByName, p.receivedAt?.toISOString(), p.disputedAt?.toISOString(), p.disputeReason, p.recordedByName,
      ])
    }
    rows.push([], ["ISSUES"], ["Raised", "Week ending", "Severity", "Title", "Status", "Note"])
    for (const i of issues) rows.push([i.createdAt.slice(0, 10), i.weekEnding, i.severity, i.title, i.status, i.resolutionNote])
    rows.push([], ["CHANGE HISTORY"], ["When", "Who", "What"])
    for (const e of trail) rows.push([e.createdAt, e.actorName, e.summary])

    await audit({ barberId, entity: "export", action: "person", summary: `Exported full pay record`, actor })
    const slug = person.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")
    return file(`pay-record-${slug}.csv`, rows)
  }

  return NextResponse.json({ error: "Unknown export" }, { status: 400 })
}
