"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { saveRegistrationStep2, type Step2State } from "@/app/people/register/actions"
import { GAP_LABEL, PERSONAL_FIELDS, formatNi, type PersonalDetails } from "@/lib/personal-details-shared"
import { completeControl, qualificationsList, ukDate, type RegistrationExtras, type RegistrationStatus } from "@/lib/people/registration-shared"

function Current({ value }: { value: string | null }) {
  return value ? (
    <span className="text-xs text-muted-foreground">On record: {value}</span>
  ) : (
    <span className="text-xs font-medium text-destructive">{GAP_LABEL}</span>
  )
}

export function RegistrationStep2Form({
  barberId,
  details,
  extras,
  status,
  gaps,
  writeBlock,
}: {
  barberId: number
  details: PersonalDetails
  extras: RegistrationExtras
  status: RegistrationStatus | null
  gaps: { label: string }[]
  writeBlock: string | null
}) {
  const [state, action, pending] = useActionState<Step2State, FormData>(saveRegistrationStep2, null)
  const control = completeControl(status, gaps)
  const rtwCurrent =
    extras.rightToWorkSeen === true
      ? `Seen${extras.rightToWorkSeenOn ? ` on ${ukDate(extras.rightToWorkSeenOn)}` : " — date not recorded"}`
      : extras.rightToWorkSeen === false
        ? "Not yet seen"
        : null

  return (
    <form action={action} className="flex flex-col gap-6">
      <input type="hidden" name="barberId" value={barberId} />
      <p className="text-sm leading-relaxed text-muted-foreground">
        Leave a box blank to keep what is on the record. You can save part-way — the record stays “Registration
        incomplete” and every missing field is flagged until it is supplied.
      </p>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-sm font-semibold text-foreground">Emergency contact and identity</legend>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {PERSONAL_FIELDS.map((f) => (
            <div key={f.key} className="flex flex-col gap-1.5">
              <Label htmlFor={`r2-${f.key}`}>{f.label}</Label>
              <Input
                id={`r2-${f.key}`}
                name={f.key}
                type={f.key === "dateOfBirth" ? "date" : f.key === "emergencyContactPhone" ? "tel" : "text"}
                lang={f.key === "dateOfBirth" ? "en-GB" : undefined}
                autoComplete="off"
              />
              <Current
                value={
                  details[f.key]
                    ? f.key === "niNumber"
                      ? formatNi(details[f.key]!)
                      : f.key === "dateOfBirth"
                        ? ukDate(details[f.key])
                        : details[f.key]
                    : null
                }
              />
            </div>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-sm font-semibold text-foreground">Qualifications, right to work and training</legend>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="r2-qualificationsHeld">Qualifications held</Label>
          <Textarea id="r2-qualificationsHeld" name="qualificationsHeld" rows={3} placeholder={"One per line, e.g.\nNVQ Level 2 Barbering"} />
          <Current value={qualificationsList(extras.qualificationsHeld).join("; ") || null} />
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-foreground" id="r2-rtw-label">
            Right to work: evidence seen
          </span>
          <div role="radiogroup" aria-labelledby="r2-rtw-label" className="flex flex-col gap-2 sm:flex-row">
            {[
              ["yes", "Yes, seen"],
              ["no", "No, not yet"],
            ].map(([v, l]) => (
              <label
                key={v}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-input px-3 text-sm text-foreground has-[:checked]:border-primary has-[:checked]:bg-secondary"
              >
                <input type="radio" name="rightToWorkSeen" value={v} className="accent-primary" />
                {l}
              </label>
            ))}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="r2-rightToWorkSeenOn">Date seen</Label>
            <Input id="r2-rightToWorkSeenOn" name="rightToWorkSeenOn" type="date" lang="en-GB" />
          </div>
          <Current value={rtwCurrent} />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="r2-trainingRequirement">Training requirement</Label>
          <Input id="r2-trainingRequirement" name="trainingRequirement" placeholder="e.g. Level 2 required, or none" autoComplete="off" />
          <Current value={extras.trainingRequirement} />
        </div>
      </fieldset>

      {writeBlock && <p className="text-sm text-muted-foreground">{writeBlock}</p>}
      {state && (
        <p role={state.ok ? "status" : "alert"} className={state.ok ? "text-sm text-foreground" : "text-sm text-destructive"}>
          {state.ok ? state.message : state.error}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" name="intent" value="save" variant="outline" disabled={pending || !!writeBlock} className="min-h-11 w-full sm:w-auto">
          {pending ? "Saving…" : "Save — finish later"}
        </Button>
        <Button
          type="submit"
          name="intent"
          value="complete"
          disabled={pending || !!writeBlock || control.disabled}
          aria-describedby={control.reason ? "r2-complete-reason" : undefined}
          className="min-h-11 w-full sm:w-auto"
        >
          {control.label}
        </Button>
      </div>
      {control.reason && (
        <p id="r2-complete-reason" className="text-sm leading-relaxed text-muted-foreground">
          {control.reason}
        </p>
      )}
    </form>
  )
}
