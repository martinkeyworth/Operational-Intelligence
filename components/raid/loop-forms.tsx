"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  approveProposalAction,
  editProposalAction,
  generatePackAction,
  importMinutesAction,
  rejectProposalAction,
  type LoopActionState,
} from "@/app/raid/meetings/loop-actions"

const initial: LoopActionState = { ok: false }
const selectCls = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"

function Result({ state }: { state: LoopActionState }) {
  if (!state.message && !state.error) return null
  return (
    <div className="flex flex-col gap-1 text-sm">
      {state.ok ? (
        <p role="status" className="text-primary">{state.message}</p>
      ) : (
        <div role="alert" className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive">
          {state.error && <p>{state.error}</p>}
          {state.message && <p>{state.message}</p>}
        </div>
      )}
      {state.details && state.details.length > 0 && (
        <ul className="list-disc pl-5 text-muted-foreground">
          {state.details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function GeneratePackForm({ weekOf }: { weekOf: string }) {
  const [state, action, pending] = useActionState(generatePackAction, initial)
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pack-week">Meeting week (Monday)</Label>
          <Input id="pack-week" name="weekOf" type="date" defaultValue={weekOf} className="sm:w-48" />
        </div>
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending ? "Generating..." : "Generate agenda pack"}
        </Button>
      </div>
      <Result state={state} />
    </form>
  )
}

export function ImportMinutesForm({ packs }: { packs: { id: string; label: string }[] }) {
  const [state, action, pending] = useActionState(importMinutesAction, initial)
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="imp-pack">Agenda pack these minutes are for</Label>
        <select id="imp-pack" name="packId" className={selectCls} required>
          {packs.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="imp-text">Minutes from Muse</Label>
        <Textarea
          id="imp-text"
          name="minutes"
          rows={8}
          required
          placeholder={"DECISION: ...\nACTION: R-0003 | owner@... | 2026-12-24 | ...\nNEW: Risk | Area | title\nCLOSE: I-0002 | evidence\nRETEST: ...\nUPDATE: A-0004 | note"}
          className="font-mono text-sm"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="imp-id">Submission ID (optional, for safe resubmission)</Label>
        <Input id="imp-id" name="submissionId" placeholder="e.g. muse-2026-12-15" />
      </div>
      <Button type="submit" disabled={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? "Checking..." : "Submit as pending proposals"}
      </Button>
      <Result state={state} />
    </form>
  )
}

export function ProposalControls({
  id,
  fields,
  editable,
  needsCreateAnyway,
}: {
  id: string
  fields: Record<string, string>
  editable: string[]
  needsCreateAnyway: boolean
}) {
  const [aState, approve, aPending] = useActionState(approveProposalAction, initial)
  const [rState, reject, rPending] = useActionState(rejectProposalAction, initial)
  const [eState, edit, ePending] = useActionState(editProposalAction, initial)
  return (
    <div className="flex flex-col gap-3">
      <form action={approve} className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input type="hidden" name="id" value={id} />
        {needsCreateAnyway && (
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" name="createAnyway" value="1" className="size-4" /> Create anyway (not a duplicate)
          </label>
        )}
        <Button type="submit" size="sm" disabled={aPending} className="w-full sm:w-auto">
          {aPending ? "Approving..." : "Approve into the log"}
        </Button>
      </form>
      <Result state={aState} />
      <details className="rounded-md border border-border px-3 py-2">
        <summary className="cursor-pointer text-sm font-medium text-foreground">Edit before approving</summary>
        <form action={edit} className="mt-3 flex flex-col gap-2">
          <input type="hidden" name="id" value={id} />
          {editable.map((f) => (
            <div key={f} className="flex flex-col gap-1">
              <Label htmlFor={`${id}-${f}`} className="capitalize">{f}</Label>
              <Input id={`${id}-${f}`} name={`f_${f}`} defaultValue={fields[f] ?? ""} />
            </div>
          ))}
          <Button type="submit" size="sm" variant="outline" disabled={ePending} className="w-full sm:w-auto sm:self-start">
            {ePending ? "Saving..." : "Save edits"}
          </Button>
          <Result state={eState} />
        </form>
      </details>
      <details className="rounded-md border border-border px-3 py-2">
        <summary className="cursor-pointer text-sm font-medium text-foreground">Reject</summary>
        <form action={reject} className="mt-3 flex flex-col gap-2">
          <input type="hidden" name="id" value={id} />
          <Label htmlFor={`${id}-reason`}>Reason (kept on record)</Label>
          <Input id={`${id}-reason`} name="reason" required />
          <Button type="submit" size="sm" variant="destructive" disabled={rPending} className="w-full sm:w-auto sm:self-start">
            {rPending ? "Rejecting..." : "Reject proposal"}
          </Button>
          <Result state={rState} />
        </form>
      </details>
    </div>
  )
}
