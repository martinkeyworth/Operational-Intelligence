"use client"

import { useActionState } from "react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { STANDARDS_ITEMS, type StandardsAnswers } from "@/lib/governance-shared"
import { submitStandardsCheck } from "@/app/governance/meeting-actions"

export function StandardsCheckCard({
  siteId,
  weekEnding,
  weekLabel,
  existing,
}: {
  siteId: number
  weekEnding: string
  weekLabel: string
  existing: { items: StandardsAnswers; failedCount: number; submittedByName: string | null; submittedAt: string } | null
}) {
  const [state, action, pending] = useActionState(submitStandardsCheck, null)

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div>
        <h2 className="text-base font-semibold text-foreground">Weekly standards check</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {weekLabel}. Separate from takings: answer what you actually saw in the shop. A failed item needs a note.
        </p>
      </div>

      {existing ? (
        <div className="flex flex-col gap-2 text-sm">
          <p className="text-foreground">
            Submitted by {existing.submittedByName ?? "unknown"} on{" "}
            {new Date(existing.submittedAt).toLocaleString("en-GB", { timeZone: "Europe/London" })} ·{" "}
            <span className="font-medium">{existing.failedCount} failed of {STANDARDS_ITEMS.length}</span>
          </p>
          <ul className="flex flex-col divide-y divide-border">
            {STANDARDS_ITEMS.map((it) => {
              const a = existing.items[it.key]
              return (
                <li key={it.key} className="flex flex-col gap-0.5 py-1.5 sm:flex-row sm:justify-between sm:gap-4">
                  <span>{it.label}</span>
                  <span className="text-muted-foreground">
                    {a?.ok ? "Pass" : "Fail"}
                    {a?.note ? ` – ${a.note}` : ""}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      ) : state?.ok ? (
        <p className="text-sm text-foreground">Submitted. Refresh to see the record.</p>
      ) : (
        <form action={action} className="flex flex-col gap-3">
          <input type="hidden" name="siteId" value={siteId} />
          <input type="hidden" name="weekEnding" value={weekEnding} />
          {STANDARDS_ITEMS.map((it) => (
            <fieldset key={it.key} className="flex flex-col gap-2 border-b border-border pb-3">
              <legend className="mb-1 text-sm font-medium text-foreground">{it.label}</legend>
              <div className="flex gap-4 text-sm">
                <label className="flex items-center gap-1.5">
                  <input type="radio" name={`item:${it.key}`} value="ok" required /> Pass
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="radio" name={`item:${it.key}`} value="fail" /> Fail
                </label>
              </div>
              <Input name={`note:${it.key}`} aria-label={`Note for ${it.label}`} placeholder="Note (required if failed)" maxLength={500} />
            </fieldset>
          ))}
          {state?.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
          <Button type="submit" disabled={pending} className="w-full sm:w-auto sm:self-start">
            Submit standards check
          </Button>
        </form>
      )}
    </Card>
  )
}
