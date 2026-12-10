import Link from "next/link"
import { notFound } from "next/navigation"
import { ChevronLeft, Download, Printer } from "lucide-react"
import { requirePayAdmin } from "@/lib/access"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { buttonVariants } from "@/components/ui/button"
import { ComplianceIssueCard } from "@/components/compliance-issue-card"
import { getCompliancePeople, getIssues } from "@/lib/compliance"
import { getAuditTrail, HR_RETENTION_YEARS } from "@/lib/hr-audit"
import { fmtDay } from "@/lib/pay-shared"

export const dynamic = "force-dynamic"

export default async function ApprenticeCompliancePage({ params }: { params: Promise<{ barberId: string }> }) {
  await requirePayAdmin()
  const { barberId: raw } = await params
  const barberId = Number(raw)
  if (!Number.isInteger(barberId) || barberId <= 0) notFound()

  const person = (await getCompliancePeople()).find((p) => p.barberId === barberId)
  if (!person) notFound()

  const [issues, trail] = await Promise.all([getIssues({ status: "all", barberId }), getAuditTrail(barberId)])
  const open = issues.filter((i) => i.status === "open")
  const closed = issues.filter((i) => i.status !== "open")

  const facts: [string, string][] = [
    ["Site", person.siteName],
    ["Date of birth", person.dateOfBirth ? fmtDay(person.dateOfBirth) : "Not recorded"],
    ["Apprenticeship started", person.apprenticeStartDate ? fmtDay(person.apprenticeStartDate) : "Not recorded"],
    ["Leaving date", person.leavingDate ? fmtDay(person.leavingDate) : "—"],
  ]

  return (
    <>
      <PageHeader meta="HR Compliance" title={person.name} subtitle="Every issue and every change to this apprentice's pay records.">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Link href={`/hr-report/${barberId}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            Report / PDF
          </Link>
          <a href={`/api/hr/export?type=person&barber=${barberId}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Download className="h-4 w-4" aria-hidden="true" />
            CSV
          </a>
        </div>
      </PageHeader>

      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <Link href="/admin/compliance" className="flex items-center gap-1 text-sm text-muted-foreground">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          All apprentices
        </Link>

        <Card className="p-5">
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {facts.map(([k, v]) => (
              <div key={k} className="flex flex-col gap-0.5">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="text-sm font-medium text-foreground">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <section className="flex flex-col gap-3">
          <h2 className="text-base font-semibold text-foreground">
            Open issues <span className="text-muted-foreground">({open.length})</span>
          </h2>
          {open.length ? (
            <ul className="flex flex-col gap-3">
              {open.map((i) => (
                <ComplianceIssueCard key={i.id} issue={i} showPerson={false} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">None.</p>
          )}
        </section>

        {closed.length > 0 && (
          <section className="flex flex-col gap-3">
            <h2 className="text-base font-semibold text-foreground">Closed issues</h2>
            <ul className="flex flex-col gap-3">
              {closed.map((i) => (
                <ComplianceIssueCard key={i.id} issue={i} showPerson={false} />
              ))}
            </ul>
          </section>
        )}

        <Card className="flex flex-col gap-3 p-5">
          <div className="flex flex-col gap-1">
            <h2 className="text-base font-semibold text-foreground">Change history</h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Entries can&apos;t be edited or deleted and are kept for {HR_RETENTION_YEARS} years.
            </p>
          </div>
          {trail.length ? (
            <ol className="flex flex-col divide-y divide-border">
              {trail.map((e) => (
                <li key={e.id} className="flex flex-col gap-0.5 py-2.5">
                  <p className="text-sm leading-relaxed text-foreground">{e.summary}</p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(e.createdAt).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })}
                    {" · "}
                    {e.actorName}
                  </p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">No changes recorded yet.</p>
          )}
        </Card>
      </div>
    </>
  )
}
