"use client"

import { useActionState, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { startRegistration, type Step1State } from "@/app/people/register/actions"
import {
  APPRENTICE_START_DATE_HINT,
  REGISTRATION_TYPES,
  REGISTRATION_TYPE_LABEL,
  STEP1_LABEL,
  startDateLabel,
  type RegistrationType,
  type Step1Field,
} from "@/lib/people/registration-shared"

const selectClass =
  "h-11 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

export function RegistrationStep1Form({
  sites,
  managers,
  writeBlock,
}: {
  sites: { id: number; name: string }[]
  managers: { id: string; name: string }[]
  writeBlock: string | null
}) {
  const router = useRouter()
  const [type, setType] = useState<RegistrationType | "">("")
  const [state, action, pending] = useActionState<Step1State, FormData>(startRegistration, null)

  useEffect(() => {
    if (state?.ok) router.push(state.next)
  }, [state, router])

  const errors = state && !state.ok ? (state.errors ?? {}) : {}
  const err = (k: Step1Field) =>
    errors[k] ? (
      <p id={`reg-${k}-error`} className="text-sm text-destructive">
        {errors[k]}
      </p>
    ) : null
  const described = (k: Step1Field, extra?: string) =>
    [errors[k] ? `reg-${k}-error` : null, extra].filter(Boolean).join(" ") || undefined

  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="reg-fullName">{STEP1_LABEL.fullName}</Label>
        <Input id="reg-fullName" name="fullName" autoComplete="off" required aria-invalid={!!errors.fullName} aria-describedby={described("fullName")} />
        {err("fullName")}
      </div>

      <fieldset className="flex flex-col gap-2" aria-describedby={described("employmentType")}>
        <legend className="mb-1 text-sm font-medium text-foreground">{STEP1_LABEL.employmentType}</legend>
        <div className="grid grid-cols-2 gap-2">
          {REGISTRATION_TYPES.map((t) => (
            <label
              key={t}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-input px-3 text-sm text-foreground has-[:checked]:border-primary has-[:checked]:bg-secondary"
            >
              <input type="radio" name="employmentType" value={t} checked={type === t} onChange={() => setType(t)} className="accent-primary" />
              {REGISTRATION_TYPE_LABEL[t]}
            </label>
          ))}
        </div>
        {err("employmentType")}
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="reg-siteId">{STEP1_LABEL.siteId}</Label>
        <select id="reg-siteId" name="siteId" defaultValue="" required className={selectClass} aria-invalid={!!errors.siteId} aria-describedby={described("siteId")}>
          <option value="" disabled>
            Choose a site
          </option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        {err("siteId")}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="reg-managerUserId">{STEP1_LABEL.managerUserId}</Label>
        <select id="reg-managerUserId" name="managerUserId" defaultValue="" required className={selectClass} aria-invalid={!!errors.managerUserId} aria-describedby={described("managerUserId")}>
          <option value="" disabled>
            Choose a manager
          </option>
          {managers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        {err("managerUserId")}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="reg-startDate">{startDateLabel(type || null)}</Label>
        {type === "apprentice" && (
          <p id="reg-startDate-hint" className="text-sm leading-relaxed text-muted-foreground">
            {APPRENTICE_START_DATE_HINT}
          </p>
        )}
        <Input
          id="reg-startDate"
          name="startDate"
          type="date"
          lang="en-GB"
          required
          aria-invalid={!!errors.startDate}
          aria-describedby={described("startDate", type === "apprentice" ? "reg-startDate-hint" : undefined)}
        />
        {err("startDate")}
      </div>

      {writeBlock && <p className="text-sm text-muted-foreground">{writeBlock}</p>}
      {state && !state.ok && state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending || !!writeBlock} className="min-h-11 w-full sm:w-auto sm:self-start">
        {pending ? "Saving…" : "Save and continue to personal details"}
      </Button>
    </form>
  )
}
