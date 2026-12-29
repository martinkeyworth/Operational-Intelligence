"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { acceptPartialClose, type AcceptCloseState } from "@/app/leadership/weekly/close-actions"
import {
  notSignedOffLines,
  type GenerationGate,
  type MissingReportException,
  type PartialCloseAcceptance,
} from "@/lib/board-close-shared"

export function BoardCloseException({
  exception,
  gate,
  acceptance,
  canAccept,
}: {
  exception: MissingReportException
  gate: GenerationGate
  acceptance: PartialCloseAcceptance | null
  canAccept: boolean
}) {
  const [state, action, pending] = useActionState<AcceptCloseState, FormData>(acceptPartialClose, { ok: false })

  return (
    <section
      aria-labelledby="board-report-missing"
      className="flex flex-col gap-3 rounded-lg border border-destructive bg-card p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id="board-report-missing" className="text-base font-semibold text-destructive">
          {exception.title}
        </h2>
        <p className="text-sm text-muted-foreground">
          {`Due by Sunday ${exception.dueAt.replace("T", " ")} (UK). `}
          {exception.pendingGenerationOnly
            ? "Nothing is blocking it any more; it generates on the next cadence run."
            : "Outstanding weekly-close blockers:"}
        </p>
      </div>

      {exception.blockers.length > 0 && (
        <ul className="flex flex-col gap-2">
          {exception.blockers.map((b) => (
            <li
              key={b.key}
              className="flex flex-col gap-1 rounded-md border border-border p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="text-foreground">
                {b.label}
                {b.detail ? <span className="text-muted-foreground">{` · ${b.detail}`}</span> : null}
              </span>
              <span className="text-muted-foreground">
                {`Owner: ${b.owner} · ${b.financial ? "Financial — must be confirmed" : "Non-financial"}`}
              </span>
            </li>
          ))}
        </ul>
      )}

      {acceptance && (
        <ul className="flex flex-col gap-1 text-sm text-foreground">
          {notSignedOffLines(acceptance).map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}

      {canAccept && gate.awaitingAcceptance.length > 0 && (
        <form action={action} className="flex flex-col gap-2 rounded-md border border-border p-3">
          <input type="hidden" name="weekEnding" value={exception.weekEnding} />
          <p className="text-sm font-medium text-foreground">
            Accept the close with these non-financial sign-offs outstanding
          </p>
          {gate.awaitingAcceptance.map((i) => (
            <label key={i.key} className="flex items-center gap-2 text-sm text-foreground">
              <input type="checkbox" name="accept" value={i.key} defaultChecked />
              {i.label}
            </label>
          ))}
          {gate.hardBlockers.length > 0 && (
            <p className="text-sm text-muted-foreground">
              Financial confirmations still block the report until they are confirmed.
            </p>
          )}
          <Button type="submit" disabled={pending} className="w-full sm:w-auto sm:self-start">
            {pending ? "Recording…" : "Accept as not signed off"}
          </Button>
          {state.error && <p className="text-sm text-destructive">{state.error}</p>}
          {state.message && <p className="text-sm text-foreground">{state.message}</p>}
        </form>
      )}
    </section>
  )
}
