"use client"

import { useActionState, useState } from "react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { raisePayQueryAction, resolvePayQueryAction, type PayQueryFormState } from "@/app/pay-queries/actions"
import {
  PAY_QUERY_DETAIL_MAX,
  PAY_QUERY_NOTE_MAX,
  PAY_QUERY_REASONS,
  PAY_QUERY_RESOLUTIONS,
  payQuerySummary,
  reasonLabel,
  resolutionLabel,
  sideLabel,
  type PayQuery,
  type PayQuerySide,
  type PayQueryTarget,
} from "@/lib/pay-query-shared"

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })

function TargetFields({ target }: { target: PayQueryTarget }) {
  return (
    <>
      <input type="hidden" name="kind" value={target.kind} />
      <input type="hidden" name="barberId" value={target.barberId} />
      {target.kind === "week" ? (
        <input type="hidden" name="week" value={target.weekEnding} />
      ) : (
        <input type="hidden" name="payslipId" value={target.payslipId} />
      )}
    </>
  )
}

function RaiseForm({ target, side }: { target: PayQueryTarget; side: PayQuerySide }) {
  const [open, setOpen] = useState(false)
  const [state, action, pending] = useActionState<PayQueryFormState, FormData>(raisePayQueryAction, { ok: false })
  const id = `pq-${target.barberId}-${side}`
  if (state.ok)
    return (
      <p role="status" className="text-sm text-foreground">
        {state.message}
      </p>
    )
  if (!open)
    return (
      <Button type="button" variant="outline" onClick={() => setOpen(true)} className="w-full sm:w-auto">
        {side === "manager" ? "Query this pay (as manager)" : "Query this pay (as CEO / HR)"}
      </Button>
    )
  return (
    <form action={action} className="flex flex-col gap-3 rounded-md border border-border p-3">
      <TargetFields target={target} />
      <input type="hidden" name="side" value={side} />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-foreground">What&apos;s wrong?</legend>
        {PAY_QUERY_REASONS.map((r) => (
          <label key={r.code} className="flex items-center gap-2 text-sm text-foreground">
            <input type="radio" name="reasonCode" value={r.code} required className="size-4 accent-primary" />
            {r.label}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-details`}>Tell HR more (needed for &ldquo;Something else&rdquo;)</Label>
        <Textarea id={`${id}-details`} name="details" maxLength={PAY_QUERY_DETAIL_MAX} rows={3} />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        This goes to HR (Luke / Cosmin) as an action. It does not confirm or dispute this week&apos;s pay — that stays as it is.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending ? "Sending…" : "Send query to HR"}
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={() => setOpen(false)} className="w-full sm:w-auto">
          Cancel
        </Button>
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
    </form>
  )
}

function ResolveForm({ query }: { query: PayQuery }) {
  const [state, action, pending] = useActionState<PayQueryFormState, FormData>(resolvePayQueryAction, { ok: false })
  if (state.ok)
    return (
      <p role="status" className="text-sm text-foreground">
        {state.message}
      </p>
    )
  return (
    <form action={action} className="flex flex-col gap-2 border-t border-border pt-3">
      <input type="hidden" name="queryId" value={query.id} />
      <div className="flex flex-col gap-2">
        <Label htmlFor={`pq-outcome-${query.id}`}>Outcome</Label>
        <select
          id={`pq-outcome-${query.id}`}
          name="outcome"
          required
          defaultValue=""
          className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
        >
          <option value="" disabled>
            Choose the outcome
          </option>
          {PAY_QUERY_RESOLUTIONS.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`pq-note-${query.id}`}>What was done</Label>
        <Textarea id={`pq-note-${query.id}`} name="note" required maxLength={PAY_QUERY_NOTE_MAX} rows={2} />
      </div>
      <Button type="submit" disabled={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? "Saving…" : "Resolve query"}
      </Button>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
    </form>
  )
}

/**
 * Pay queries for one pay week or payslip: the open/resolved list, "Query this
 * pay" for the person and/or their manager, and resolve for HR. Never changes
 * the confirmation state shown elsewhere on the page.
 */
export function PayQueryPanel({
  target,
  queries,
  sides,
  isHr,
  viewerId,
  locked,
}: {
  target: PayQueryTarget
  queries: PayQuery[]
  sides: PayQuerySide[]
  isHr: boolean
  viewerId: string
  locked: string | null
}) {
  return (
    <section id="pay-queries" aria-labelledby="pay-queries-title" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-col gap-1">
        <h2 id="pay-queries-title" className="text-sm font-medium text-foreground">
          Pay queries
        </h2>
        <p className="text-sm text-muted-foreground">{payQuerySummary(queries)}</p>
      </div>
      {queries.length > 0 && (
        <ul className="flex flex-col gap-3">
          {queries.map((q) => (
            <li key={q.id} className="flex flex-col gap-2 rounded-md border border-border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-foreground">{reasonLabel(q.reasonCode)}</span>
                <span
                  className={
                    q.status === "open"
                      ? "rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground"
                      : "rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
                  }
                >
                  {q.status === "open" ? "Open — with HR" : "Resolved"}
                </span>
              </div>
              <span className="text-xs text-muted-foreground">
                Raised by {q.raisedByName}
                {` (${sideLabel(q.side)})`} · {when(q.raisedAt)}
              </span>
              {q.details && <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{q.details}</p>}
              {q.status === "resolved" && (
                <p className="text-sm leading-relaxed text-foreground">
                  <span className="font-medium">{resolutionLabel(q.resolutionOutcome ?? "")}</span>
                  {q.resolvedByName ? ` — ${q.resolvedByName}` : ""}
                  {q.resolvedAt ? `, ${when(q.resolvedAt)}` : ""}
                  {q.resolutionNote ? `: ${q.resolutionNote}` : ""}
                </p>
              )}
              {q.status === "open" && isHr && !locked && q.raisedByUserId !== viewerId && <ResolveForm query={q} />}
            </li>
          ))}
        </ul>
      )}
      {sides.length > 0 &&
        (locked ? (
          <p role="status" className="text-sm text-muted-foreground">
            {locked}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {sides.map((s) => (
              <RaiseForm key={s} target={target} side={s} />
            ))}
          </div>
        ))}
    </section>
  )
}
