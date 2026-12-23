"use client"

import { useActionState, useState } from "react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { hrSavePersonalDetails, type PersonalActionState } from "@/app/people/personal-details-actions"
import {
  COMPLETION_LABEL,
  GAP_LABEL,
  PERSONAL_FIELDS,
  formatNi,
  type CompletionState,
  type PersonalDetails,
} from "@/lib/personal-details-shared"

export function PersonalDetailsCard({
  barberId,
  details,
  state,
  ready,
}: {
  barberId: number
  details: PersonalDetails
  state: CompletionState
  ready: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [result, action, pending] = useActionState<PersonalActionState, FormData>(hrSavePersonalDetails, null)

  return (
    <Card id="personal-details" className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold text-foreground">Personal details</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            HR only (Martin, Cosmin, Luke). Every edit is audit-logged. Missing details are never guessed.
          </p>
        </div>
        <span className="rounded-md bg-secondary px-2 py-1 text-xs font-medium text-secondary-foreground">
          {COMPLETION_LABEL[state]}
        </span>
      </div>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {PERSONAL_FIELDS.map((f) => {
          const v = details[f.key]
          return (
            <div key={f.key} className="flex flex-col gap-0.5">
              <dt className="text-xs text-muted-foreground">{f.label}</dt>
              <dd className={v ? "text-sm text-foreground" : "text-sm font-medium text-destructive"}>
                {v ? (f.key === "niNumber" ? formatNi(v) : v) : GAP_LABEL}
              </dd>
            </div>
          )
        })}
      </dl>

      {!ready ? (
        <p className="text-sm text-muted-foreground">Editing switches on once the personal-details update is applied.</p>
      ) : editing ? (
        <form action={action} className="flex flex-col gap-3">
          <input type="hidden" name="barberId" value={barberId} />
          <p className="text-xs text-muted-foreground">Leave a box blank to keep what is on the record.</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {PERSONAL_FIELDS.map((f) => (
              <div key={f.key} className="flex flex-col gap-1.5">
                <Label htmlFor={`pd-${f.key}`}>{f.label}</Label>
                <Input
                  id={`pd-${f.key}`}
                  name={f.key}
                  type={f.key === "dateOfBirth" ? "date" : f.key === "emergencyContactPhone" ? "tel" : "text"}
                  autoComplete="off"
                />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" disabled={pending} className="w-full sm:w-auto">
              {pending ? "Saving…" : "Save details"}
            </Button>
            <Button type="button" variant="outline" onClick={() => setEditing(false)} className="w-full sm:w-auto">
              Close
            </Button>
          </div>
        </form>
      ) : (
        <Button variant="outline" onClick={() => setEditing(true)} className="w-full sm:w-auto sm:self-start">
          Edit personal details
        </Button>
      )}
      {result && (
        <p role="status" className={result.ok ? "text-sm text-foreground" : "text-sm text-destructive"}>
          {result.ok ? result.message : result.error}
        </p>
      )}
    </Card>
  )
}
