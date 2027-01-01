import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { AccessNotice } from "@/components/access-notice"
import { Card } from "@/components/ui/card"
import { RegistrationSteps } from "@/components/people/registration-steps"
import { RegistrationStep2Form } from "@/components/people/registration-step2-form"
import { loadPersonalDetails } from "@/lib/personal-details"
import { missingPersonalDetails } from "@/lib/personal-details-shared"
import { SelfServiceChecklist } from "@/components/people/self-service-checklist"
import { loadRegistration, registrationWriteBlock } from "@/lib/people/registration"
import {
  REGISTRATION_STATE_LABEL,
  canEditRegistrationDetails,
  registrationGaps,
  ukDate,
} from "@/lib/people/registration-shared"

export const dynamic = "force-dynamic"
export const metadata = { title: "Registration · personal details · LTZ Governance" }

export default async function RegistrationStep2Page({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser()
  if (!canEditRegistrationDetails(user)) {
    return <AccessNotice user={user} meta="People" title="Personal details" reason="Personal details are HR-only (Martin, Cosmin, Luke)." />
  }
  const barberId = Number((await params).id)
  if (!Number.isInteger(barberId) || barberId <= 0) notFound()
  const [reg, personal] = await Promise.all([loadRegistration(barberId), loadPersonalDetails(barberId)])
  if (!personal) notFound()

  if (!reg || !personal.ready) {
    return (
      <AppShell user={user}>
        <PageHeader meta="People" title="Registration" />
        <p className="px-5 py-6 text-sm text-muted-foreground md:px-8">
          Registration switches on once the registration update (scripts/person-registration.sql) is applied.
        </p>
      </AppShell>
    )
  }

  const gaps = registrationGaps(personal.details, reg.extras)
  const statusLabel =
    reg.status === "complete"
      ? REGISTRATION_STATE_LABEL.complete
      : gaps.length
        ? REGISTRATION_STATE_LABEL.incomplete
        : "Registration details"

  return (
    <AppShell user={user}>
      <PageHeader meta="People · HR only" title={reg.name} subtitle="Step 2 of 2 — personal details. Every change is audit-logged." />
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-6 md:px-8">
        <Link href={`/people/${barberId}`} className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden="true" /> Back to {reg.name}&apos;s record
        </Link>
        <RegistrationSteps current={2} />

        <section aria-labelledby="reg-status" className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="reg-status" className="text-sm font-semibold text-foreground">
              {statusLabel}
            </h2>
            {reg.status === "complete" && reg.completedAt && (
              <span className="text-xs text-muted-foreground">
                Completed {ukDate(reg.completedAt)}
                {reg.completedBy ? ` by ${reg.completedBy}` : ""}
              </span>
            )}
          </div>
          {gaps.length === 0 ? (
            <p className="text-sm text-muted-foreground">Every required detail is on the record.</p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {gaps.length} required detail{gaps.length === 1 ? "" : "s"} missing — registration can&apos;t be completed until supplied:
              </p>
              <ul className="flex flex-wrap gap-2">
                {gaps.map((g) => (
                  <li key={g.key} className="rounded-md bg-secondary px-2 py-1 text-xs font-medium text-destructive">
                    {g.label}
                  </li>
                ))}
              </ul>
            </>
          )}
          <SelfServiceChecklist missing={missingPersonalDetails(personal.details)} />
        </section>

        <Card className="p-5">
          <RegistrationStep2Form
            barberId={barberId}
            details={personal.details}
            extras={reg.extras}
            status={reg.status}
            gaps={gaps.map((g) => ({ label: g.label }))}
            writeBlock={registrationWriteBlock()}
          />
        </Card>
      </div>
    </AppShell>
  )
}
