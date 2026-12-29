"use client"

import { useActionState } from "react"
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { setEmploymentType, type EmploymentFormState } from "@/app/people/[id]/employment-actions"
import { EmploymentDateCorrection } from "@/components/people/employment-date-correction"
import {
  EMPLOYMENT_LABEL,
  EMPLOYMENT_OPTIONS,
  employmentValueLabel,
  isCorrected,
  ukDateLabel,
  ukDateTimeLabel,
  type EmploymentStatus,
} from "@/lib/people/employment-type-shared"

const fmtDate = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/London",
  })

export function EmploymentTypeCard({
  barberId,
  status,
  canEdit,
  writeLock,
  flagNote,
  today,
}: {
  barberId: number
  status: EmploymentStatus
  canEdit: boolean
  writeLock: string | null
  flagNote: string | null
  today: string
}) {
  const [state, action, pending] = useActionState<EmploymentFormState, FormData>(setEmploymentType, { ok: false })
  const unevidenced = status.kind === "unevidenced"
  const latest = status.history.at(-1)
  const minDate = latest ? latest.effectiveFrom : undefined

  return (
    <section id="employment" aria-labelledby="employment-h" className="scroll-mt-24 flex flex-col gap-3">
      <h2 id="employment-h" className="text-sm font-semibold text-foreground">
        Employment type
      </h2>
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-col gap-1">
          <p className="text-xs text-muted-foreground">Current (as of {fmtDate(today)})</p>
          <p className={`flex items-center gap-2 text-base font-semibold ${unevidenced ? "text-destructive" : "text-foreground"}`}>
            {unevidenced && <AlertTriangle className="size-4" aria-hidden="true" />}
            {status.label}
          </p>
          {status.current && status.source === "history" && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              Set by {status.current.actorName ?? status.current.actorUserId} on {fmtDate(status.current.recordedAt)} · effective{" "}
              {fmtDate(status.current.effectiveFrom)}
              {status.current.evidence ? ` · Evidence: ${status.current.evidence}` : ""}
            </p>
          )}
          {status.source === "profit-split" && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              No employment type recorded; a profit-split pay basis is on record, which payroll treats as self-employed.
            </p>
          )}
          {unevidenced && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              Not treated as employed. TaxAssist payroll lists this as an exception until HR records the type.
              {status.current?.evidence ? ` Last note: ${status.current.evidence}.` : ""}
            </p>
          )}
          {flagNote && (
            <p className="mt-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs leading-relaxed text-foreground">
              <span className="font-medium">Needs HR input first.</span> {flagNote}
            </p>
          )}
        </div>

        {canEdit && (
          <form action={action} className="flex flex-col gap-3 border-t border-border pt-4">
            <input type="hidden" name="barberId" value={barberId} />
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium text-foreground">Set employment type</legend>
              <div className="flex flex-wrap gap-4">
                {EMPLOYMENT_OPTIONS.map((v) => (
                  <label key={v} className="flex min-h-11 items-center gap-2 text-sm text-foreground">
                    <input type="radio" name="value" value={v} required className="size-4 accent-primary" />
                    {EMPLOYMENT_LABEL[v]}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="emp-from">Effective from</Label>
                <Input id="emp-from" name="effectiveFrom" type="date" required min={minDate} className="h-11" />
                {latest && (
                  <p className="text-xs text-muted-foreground">
                    Must be after the last change ({fmtDate(latest.effectiveFrom)}). To fix a wrong date on an existing entry, use
                    &quot;Correct effective date&quot; in the history below.
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="emp-evidence">Evidence</Label>
                <Input id="emp-evidence" name="evidence" required maxLength={500} placeholder="e.g. contract, HMRC record" className="h-11" />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="emp-reason">Reason for change</Label>
              <Textarea id="emp-reason" name="reason" required minLength={5} maxLength={500} rows={2} />
            </div>
            {writeLock && <p className="text-xs leading-relaxed text-muted-foreground">{writeLock}</p>}
            {state.error && (
              <p role="alert" className="text-sm text-destructive">
                {state.error}
              </p>
            )}
            {state.ok && state.message && (
              <p role="status" className="text-sm text-foreground">
                {state.message}
              </p>
            )}
            <Button type="submit" disabled={pending || Boolean(writeLock)} className="min-h-11 w-full sm:w-auto sm:self-start">
              {pending ? "Saving…" : "Save employment type"}
            </Button>
          </form>
        )}

        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <h3 className="text-xs font-semibold text-muted-foreground">History (oldest first)</h3>
          {status.history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No employment type has ever been recorded.</p>
          ) : (
            <ol className="flex flex-col divide-y divide-border">
              {status.history.map((r) => (
                <li key={r.id} className="flex flex-col gap-0.5 py-2">
                  <span className="text-sm font-medium text-foreground">
                    {employmentValueLabel(r.value)} from {fmtDate(r.effectiveFrom)}
                    {!r.dateEvidenced && <span className="font-normal text-muted-foreground"> (date not evidenced)</span>}
                    {r.effectiveFrom > today && <span className="font-normal text-muted-foreground"> · scheduled</span>}
                    {isCorrected(r) && (
                      <span className="ml-2 rounded border border-border px-1.5 py-0.5 text-xs font-medium text-foreground">
                        Corrected
                      </span>
                    )}
                  </span>
                  <span className="text-xs leading-relaxed text-muted-foreground">
                    Set by {r.actorName ?? r.actorUserId} on {fmtDate(r.recordedAt)} · {r.reason}
                    {r.evidence ? ` · ${r.evidence}` : ""}
                  </span>
                  {r.corrections?.map((c, i) => (
                    <span key={i} className="text-xs leading-relaxed text-foreground">
                      Effective date corrected from {ukDateLabel(c.oldDate)} to {ukDateLabel(c.newDate)} by {c.correctedBy} on{" "}
                      {ukDateTimeLabel(c.correctedAt)} · {c.reason}
                    </span>
                  ))}
                  {canEdit && (
                    <EmploymentDateCorrection barberId={barberId} entryId={r.id} currentDate={r.effectiveFrom} writeLock={writeLock} />
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </section>
  )
}
