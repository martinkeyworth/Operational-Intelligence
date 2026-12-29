import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { AccessNotice } from "@/components/access-notice"
import { Card } from "@/components/ui/card"
import { RegistrationSteps } from "@/components/people/registration-steps"
import { RegistrationStep1Form } from "@/components/people/registration-step1-form"
import { loadRegistrationOptions, registrationSchemaReady, registrationWriteBlock } from "@/lib/people/registration"
import { canStartRegistration } from "@/lib/people/registration-shared"

export const dynamic = "force-dynamic"
export const metadata = {
  title: "Register new person · LTZ Governance",
  description: "Create a new person record: basic information, then HR-only personal details.",
}

export default async function RegisterPersonPage() {
  const user = await requireUser()
  if (!canStartRegistration(user)) {
    return <AccessNotice user={user} meta="People" title="Register new person" reason="Only HR and leaders can register a new person." />
  }
  const [ready, options] = await Promise.all([
    registrationSchemaReady().catch(() => false),
    loadRegistrationOptions().catch(() => ({ sites: [], managers: [] })),
  ])

  return (
    <AppShell user={user}>
      <PageHeader meta="People" title="Register new person" subtitle="Step 1 of 2 — basic information. All fields are required to continue." />
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-6 md:px-8">
        <Link href="/people" className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden="true" /> Back to People
        </Link>
        <RegistrationSteps current={1} />
        <Card className="flex flex-col gap-4 p-5">
          {!ready ? (
            <p className="text-sm leading-relaxed text-muted-foreground">
              Registration switches on once the registration update (scripts/person-registration.sql) is applied.
            </p>
          ) : (
            <RegistrationStep1Form sites={options.sites} managers={options.managers} writeBlock={registrationWriteBlock()} />
          )}
        </Card>
        <p className="text-xs leading-relaxed text-muted-foreground">
          The record is created as not yet active. It is activated, and a login linked, from the team record as usual.
          Step 2 personal details are HR-only and every change is audit-logged.
        </p>
      </div>
    </AppShell>
  )
}
