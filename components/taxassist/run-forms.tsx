"use client"

import { useActionState } from "react"
import { Send, RefreshCw, Play, Check, X, Undo2, Trash2, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  addAdjustmentAction,
  approveAction,
  decideAction,
  generateNowAction,
  resetSandboxAction,
  sendAction,
  type ActionState,
} from "@/app/admin/taxassist/actions"

const initial: ActionState = { ok: false }

function Result({ state }: { state: ActionState }) {
  if (state.error)
    return (
      <p role="alert" className="text-sm leading-relaxed text-destructive">
        {state.error}
      </p>
    )
  if (state.ok && state.message)
    return (
      <p role="status" className="text-sm leading-relaxed text-foreground">
        {state.message}
      </p>
    )
  return null
}

export function GenerateControls({ weekEnd, hasRuns }: { weekEnd: string; hasRuns: boolean }) {
  const [state, action, pending] = useActionState(generateNowAction, initial)
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="weekEnd" value={weekEnd} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" name="mode" value="generate" disabled={pending} className="w-full sm:w-auto">
          <Play className="h-4 w-4" aria-hidden="true" />
          Generate now
        </Button>
        {hasRuns && (
          <Button type="submit" name="mode" value="regenerate" variant="outline" disabled={pending} className="w-full sm:w-auto">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Regenerate as new version
          </Button>
        )}
      </div>
      <Result state={state} />
    </form>
  )
}

export function DecisionControls({
  runKey,
  hash,
  needsOverride,
}: {
  runKey: string
  hash: string
  needsOverride: boolean
}) {
  const [aState, approve, aPending] = useActionState(approveAction, initial)
  const [dState, decide, dPending] = useActionState(decideAction, initial)
  return (
    <div className="flex flex-col gap-5">
      <form action={approve} className="flex flex-col gap-3">
        <input type="hidden" name="key" value={runKey} />
        <input type="hidden" name="hash" value={hash} />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="approve-notes">Approval notes (optional)</Label>
          <Textarea id="approve-notes" name="notes" rows={2} maxLength={500} />
        </div>
        {needsOverride && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="override">HR override reason (required while material exceptions or failed checks remain)</Label>
            <Textarea id="override" name="override" rows={2} maxLength={500} placeholder="Why is it safe to approve despite the exceptions?" />
          </div>
        )}
        <Button type="submit" disabled={aPending} className="w-full sm:w-auto sm:self-start">
          <Check className="h-4 w-4" aria-hidden="true" />
          {needsOverride ? "Approve with override" : "Approve this version"}
        </Button>
        <Result state={aState} />
      </form>

      <form action={decide} className="flex flex-col gap-3 border-t border-border pt-4">
        <input type="hidden" name="key" value={runKey} />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="decide-notes">Reason (required to reject or request changes)</Label>
          <Textarea id="decide-notes" name="notes" rows={2} maxLength={500} />
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" name="kind" value="changes_requested" variant="outline" disabled={dPending} className="w-full sm:w-auto">
            <Undo2 className="h-4 w-4" aria-hidden="true" />
            Request changes
          </Button>
          <Button type="submit" name="kind" value="rejected" variant="destructive" disabled={dPending} className="w-full sm:w-auto">
            <X className="h-4 w-4" aria-hidden="true" />
            Reject
          </Button>
        </div>
        <Result state={dState} />
      </form>
    </div>
  )
}

export function AdjustmentForm({ runKey, people }: { runKey: string; people: { barberId: number; name: string }[] }) {
  const [state, action, pending] = useActionState(addAdjustmentAction, initial)
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="key" value={runKey} />
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="adj-person">Employee</Label>
          <select
            id="adj-person"
            name="barberId"
            className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
            required
          >
            {people.map((p) => (
              <option key={p.barberId} value={p.barberId}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="adj-amount">Amount (£, negative to deduct)</Label>
          <Input id="adj-amount" name="amount" type="number" step="0.01" min={-5000} max={5000} required />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="adj-reason">Reason</Label>
          <Input id="adj-reason" name="reason" maxLength={200} required />
        </div>
      </div>
      <Button type="submit" variant="outline" disabled={pending} className="w-full sm:w-auto sm:self-start">
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add adjustment (creates new version)
      </Button>
      <Result state={state} />
    </form>
  )
}

export function SendControl({ runKey, enabled, reason }: { runKey: string; enabled: boolean; reason: string }) {
  const [state, action, pending] = useActionState(sendAction, initial)
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="key" value={runKey} />
      <Button type="submit" disabled={!enabled || pending} variant="outline" className="w-full sm:w-auto sm:self-start">
        <Send className="h-4 w-4" aria-hidden="true" />
        {enabled ? "Send to TaxAssist (dry run)" : "Send to TaxAssist"}
      </Button>
      <p className="text-xs leading-relaxed text-muted-foreground">{reason}</p>
      <Result state={state} />
    </form>
  )
}

export function ResetSandbox() {
  const [state, action, pending] = useActionState(resetSandboxAction, initial)
  return (
    <form action={action} className="flex flex-col gap-1">
      <Button type="submit" size="sm" variant="ghost" disabled={pending} className="self-start">
        <Trash2 className="h-4 w-4" aria-hidden="true" />
        Clear preview sandbox
      </Button>
      <Result state={state} />
    </form>
  )
}
