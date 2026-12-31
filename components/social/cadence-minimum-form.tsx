"use client"

import { useActionState } from "react"
import { saveCadenceMinimum, type CadenceSaveState } from "@/app/social/actions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export function CadenceMinimumForm({
  brand,
  contentType,
  value,
  label,
  disabledReason,
}: {
  brand: string
  contentType: string
  value: number | null
  label: string
  disabledReason: string | null
}) {
  const [state, action, pending] = useActionState<CadenceSaveState, FormData>(saveCadenceMinimum, null)
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="brand" value={brand} />
      <input type="hidden" name="contentType" value={contentType} />
      <label className="sr-only" htmlFor={`min-${brand}-${contentType}`}>
        {`Weekly minimum for ${label}`}
      </label>
      <Input
        id={`min-${brand}-${contentType}`}
        name="weeklyMinimum"
        inputMode="numeric"
        defaultValue={value ?? ""}
        placeholder="Not set"
        className="h-8 w-20 tabular-nums"
        disabled={!!disabledReason}
      />
      <Button type="submit" size="sm" variant="outline" disabled={pending || !!disabledReason} title={disabledReason ?? undefined}>
        {pending ? "Saving" : "Save"}
      </Button>
      {state && (
        <span role="status" className={state.ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>
          {state.message}
        </span>
      )}
    </form>
  )
}
