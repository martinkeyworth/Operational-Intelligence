import Link from "next/link"
import { Card } from "@/components/ui/card"
import type { PersonalDetails } from "@/lib/personal-details-shared"
import {
  REGISTRATION_STATE_LABEL,
  qualificationsList,
  registrationGaps,
  registrationHref,
  ukDate,
  type RegistrationExtras,
  type RegistrationStatus,
} from "@/lib/people/registration-shared"

/** HR-only: registration state and the three new personal-details fields on the person's record. */
export function RegistrationSummary({
  barberId,
  status,
  extras,
  details,
  completedAt,
}: {
  barberId: number
  status: RegistrationStatus | null
  extras: RegistrationExtras
  details: PersonalDetails
  completedAt: string | null
}) {
  const gaps = status === "complete" ? [] : registrationGaps(details, extras)
  const missing = (v: string | null, required: boolean) =>
    v ?? (
      <span className={required ? "font-medium text-destructive" : "text-muted-foreground"}>{required ? "Missing — not supplied" : "Not recorded"}</span>
    )
  const required = gaps.length > 0
  const heading =
    status === "complete"
      ? REGISTRATION_STATE_LABEL.complete
      : gaps.length
        ? REGISTRATION_STATE_LABEL.incomplete
        : "Qualifications, right to work and training"
  const rtw =
    extras.rightToWorkSeen === true
      ? `Evidence seen${extras.rightToWorkSeenOn ? ` on ${ukDate(extras.rightToWorkSeenOn)}` : ""}`
      : extras.rightToWorkSeen === false
        ? "Evidence not yet seen"
        : null

  return (
    <Card id="registration" className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">
          {heading}
        </h2>
        <Link href={registrationHref(barberId)} className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline">
          {gaps.length ? "Continue registration" : "Edit"}
        </Link>
      </div>
      {status === "complete" && completedAt && <p className="text-xs text-muted-foreground">Completed {ukDate(completedAt)}</p>}
      {gaps.length > 0 && (
        <p className="text-sm leading-relaxed text-foreground">
          Missing: <span className="text-destructive">{gaps.map((g) => g.label).join(", ")}</span>
        </p>
      )}
      <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Qualifications held</dt>
          <dd className="text-foreground">{missing(qualificationsList(extras.qualificationsHeld).join("; ") || null, required)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Right to work</dt>
          <dd className="text-foreground">{missing(rtw, required)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Training requirement</dt>
          <dd className="text-foreground">{missing(extras.trainingRequirement, required)}</dd>
        </div>
      </dl>
    </Card>
  )
}
