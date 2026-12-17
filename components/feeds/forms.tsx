"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { addManualValue, replayQueueItem, type ActionState } from "@/app/feeds/actions"

const initial: ActionState = { ok: false }

function Result({ state }: { state: ActionState }) {
  if (state.error) return <p role="alert" className="text-sm text-destructive">{state.error}</p>
  if (state.message) return <p role="status" className="text-sm text-foreground">{state.message}</p>
  return null
}

export function ManualValueForm({ kpiKey, today, disabled }: { kpiKey: string; today: string; disabled?: string | null }) {
  const [state, action, pending] = useActionState(addManualValue, initial)
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4">
      <input type="hidden" name="kpiKey" value={kpiKey} />
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="value">Value</Label>
          <Input id="value" name="value" type="number" step="any" min="0" required />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="asOf">As of</Label>
          <Input id="asOf" name="asOf" type="date" max={today} defaultValue={today} required />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="reviewBy">Review by (expires)</Label>
          <Input id="reviewBy" name="reviewBy" type="date" min={today} required />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="reasonNoApi">Why there is no API</Label>
        <Textarea id="reasonNoApi" name="reasonNoApi" required maxLength={500} rows={2} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="sourceNote">Where the number came from</Label>
        <Textarea id="sourceNote" name="sourceNote" required maxLength={500} rows={2} />
      </div>
      {disabled && <p className="text-sm text-muted-foreground">{disabled}</p>}
      <Button type="submit" disabled={pending || !!disabled} className="w-full sm:w-auto">
        {pending ? "Saving" : "Save manual value"}
      </Button>
      <Result state={state} />
    </form>
  )
}

export function ReplayButton({ queueId, disabled }: { queueId: number; disabled?: boolean }) {
  const [state, action, pending] = useActionState(replayQueueItem, initial)
  return (
    <form action={action} className="flex flex-col items-start gap-1">
      <input type="hidden" name="queueId" value={queueId} />
      <Button type="submit" size="sm" variant="outline" disabled={pending || disabled}>
        {pending ? "Replaying" : "Replay"}
      </Button>
      <Result state={state} />
    </form>
  )
}
