import Link from "next/link"
import { Card } from "@/components/ui/card"
import { getAccessUser } from "@/lib/access"
import { getBarberForUser } from "@/lib/team"
import { loadPersonalDetails } from "@/lib/personal-details"
import { MY_DETAILS_HREF, needsSelfPrompt } from "@/lib/personal-details-shared"
import { loadRegistration } from "@/lib/people/registration"
import { selfPromptGaps } from "@/lib/people/registration-shared"

/** Front-screen to-do (same style as "Confirm your pay rate and hours"). Only for the person themselves. */
export async function PersonalDetailsPrompt({ className = "" }: { className?: string }) {
  const user = await getAccessUser().catch(() => null)
  if (!user) return null
  const barber = await getBarberForUser(user.id).catch(() => null)
  if (!barber) return null
  const loaded = await loadPersonalDetails(barber.id).catch(() => null)
  if (!loaded?.ready) return null
  const registration = await loadRegistration(barber.id).catch(() => null)
  const registering = registration?.status === "incomplete"
  if (!registering && !needsSelfPrompt({ hasLogin: true, active: Boolean(barber.active), details: loaded.details })) return null
  const missing = selfPromptGaps(loaded.details, registration)
  if (missing.length === 0) return null

  return (
    <Card className={`flex flex-col gap-3 border-primary/50 p-5 ${className}`}>
      <h2 className="text-base font-semibold text-foreground">
        To do <span className="text-muted-foreground">(1)</span>
      </h2>
      <Link href={MY_DETAILS_HREF} className="flex min-h-11 items-center justify-between gap-3 rounded-md bg-secondary px-3 py-2">
        <span className="flex flex-col gap-0.5">
          <span className="text-sm font-medium text-foreground">Add your missing personal details</span>
          <span className="text-xs text-muted-foreground">{missing.map((g) => g.label).join(", ")}</span>
        </span>
        <span className="text-sm text-muted-foreground" aria-hidden="true">
          {"›"}
        </span>
      </Link>
    </Card>
  )
}
