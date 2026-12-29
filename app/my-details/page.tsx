import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { Card } from "@/components/ui/card"
import { getBarberForUser } from "@/lib/team"
import { loadPersonalDetails } from "@/lib/personal-details"
import { missingPersonalDetails } from "@/lib/personal-details-shared"
import { loadRegistration } from "@/lib/people/registration"
import { registrationGaps } from "@/lib/people/registration-shared"
import { PersonalDetailsSelfForm } from "@/components/personal-details-self-form"

export const metadata = {
  title: "My details · LTZ Governance",
  description: "Add the personal details missing from your staff record.",
}

export default async function MyDetailsPage() {
  const user = await requireUser()
  const barber = await getBarberForUser(user.id)
  const loaded = barber ? await loadPersonalDetails(barber.id) : null
  const missing = loaded ? missingPersonalDetails(loaded.details) : []
  const registration = barber ? await loadRegistration(barber.id).catch(() => null) : null
  const registering = registration?.status === "incomplete"
  const askQualifications = registering && registrationGaps(null, registration!.extras).some((g) => g.key === "qualificationsHeld")
  const hrHeld = registering ? registrationGaps(null, registration!.extras).filter((g) => !g.selfSuppliable) : []

  return (
    <AppShell user={user}>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-8 md:px-8">
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold text-balance">My details</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            HR (Martin, Cosmin, Luke) needs these on your record. Only HR can see them. To change something
            already on your record, ask HR.
          </p>
        </header>
        <Card className="flex flex-col gap-4 p-5">
          {!barber ? (
            <p className="text-sm text-muted-foreground">There is no staff record linked to your login.</p>
          ) : !loaded?.ready ? (
            <p className="text-sm text-muted-foreground">This page switches on shortly.</p>
          ) : missing.length === 0 && !askQualifications ? (
            <p className="text-sm text-foreground">
              {hrHeld.length
                ? `You've supplied everything asked of you. HR still needs to record: ${hrHeld.map((g) => g.label.toLowerCase()).join(", ")}.`
                : "Your record has everything HR needs. Thank you."}
            </p>
          ) : (
            <>
              <h2 className="text-base font-semibold text-foreground">Still missing</h2>
              <PersonalDetailsSelfForm missing={missing} askQualifications={askQualifications} />
              {hrHeld.length > 0 && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  HR will also record: {hrHeld.map((g) => g.label.toLowerCase()).join(", ")}.
                </p>
              )}
            </>
          )}
        </Card>
      </div>
    </AppShell>
  )
}
