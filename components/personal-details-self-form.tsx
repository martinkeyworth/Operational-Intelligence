"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { selfSupplyPersonalDetails, type PersonalActionState } from "@/app/people/personal-details-actions"
import { PERSONAL_FIELDS, type PersonalKey } from "@/lib/personal-details-shared"

export function PersonalDetailsSelfForm({ missing }: { missing: PersonalKey[] }) {
  const [result, action, pending] = useActionState<PersonalActionState, FormData>(selfSupplyPersonalDetails, null)
  const fields = PERSONAL_FIELDS.filter((f) => missing.includes(f.key))

  return (
    <form action={action} className="flex flex-col gap-4">
      {fields.map((f) => (
        <div key={f.key} className="flex flex-col gap-1.5">
          <Label htmlFor={`self-${f.key}`}>{f.label}</Label>
          <Input
            id={`self-${f.key}`}
            name={f.key}
            type={f.key === "dateOfBirth" ? "date" : f.key === "emergencyContactPhone" ? "tel" : "text"}
            autoComplete={f.key === "homeAddress" ? "street-address" : f.key === "dateOfBirth" ? "bday" : "off"}
          />
        </div>
      ))}
      <Button type="submit" disabled={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? "Saving…" : "Save my details"}
      </Button>
      {result && (
        <p role="status" className={result.ok ? "text-sm text-foreground" : "text-sm text-destructive"}>
          {result.ok ? result.message : result.error}
        </p>
      )}
    </form>
  )
}
