"use client"

import { useActionState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { setActionChecklistItem, setActionReference, type ClosedLoopResult } from "@/app/actions/closed-loop"
import type { ActionRow } from "@/lib/data"

const NEEDS_REFERENCE = /police|action fraud|reference/i

export function ActionExtras({ action }: { action: ActionRow }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [refState, refAction, refPending] = useActionState<ClosedLoopResult, FormData>(setActionReference, { ok: true })
  const showReference = Boolean(action.externalReference) || NEEDS_REFERENCE.test(action.title)
  const done = action.checklist.filter((c) => c.done).length

  if (!action.coOwnerNames.length && !action.sourceNote && !showReference && !action.checklist.length) return null

  return (
    <div className="mt-2 flex flex-col gap-2 text-xs">
      {action.coOwnerNames.length > 0 && (
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground">Co-owners:</span> {action.coOwnerNames.join(", ")}
        </p>
      )}
      {action.sourceNote && (
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground">Source:</span> {action.sourceNote}
        </p>
      )}
      {showReference && (
        <form action={refAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="id" value={action.id} />
          <label htmlFor={`ref-${action.id}`} className="font-medium text-foreground">
            Reference
          </label>
          <input
            id={`ref-${action.id}`}
            name="reference"
            defaultValue={action.externalReference ?? ""}
            placeholder="Not yet obtained"
            maxLength={200}
            className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs"
          />
          <button
            type="submit"
            disabled={refPending}
            className="h-7 rounded-md border border-input px-2 font-medium hover:bg-muted disabled:opacity-50"
          >
            Save
          </button>
          {refState.error && <span role="alert" className="text-rag-red">{refState.error}</span>}
          {refState.message && <span className="text-muted-foreground">{refState.message}</span>}
        </form>
      )}
      {action.checklist.length > 0 && (
        <fieldset className="flex flex-col gap-1" disabled={pending}>
          <legend className="font-medium text-foreground">
            Checklist {done}/{action.checklist.length}
          </legend>
          {action.checklist.map((item, i) => (
            <label key={i} className="flex items-start gap-2 text-muted-foreground">
              <input
                type="checkbox"
                checked={item.done}
                className="mt-0.5"
                onChange={(e) => {
                  const fd = new FormData()
                  fd.set("id", String(action.id))
                  fd.set("index", String(i))
                  fd.set("done", String(e.target.checked))
                  start(async () => {
                    await setActionChecklistItem(fd)
                    router.refresh()
                  })
                }}
              />
              <span className={item.done ? "line-through" : undefined}>
                {item.label}
                {item.done && item.doneBy ? ` (${item.doneBy})` : ""}
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </div>
  )
}
