"use client"

import { useActionState, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { addSspRate, confirmSickness, recordApprenticeSickness } from "@/app/team/sickness/actions"
import { EVIDENCE_OPTIONS } from "@/lib/ssp-shared"

type Result = { ok: true; message?: string } | { ok: false; error: string } | null

function Status({ state }: { state: Result }) {
  if (!state) return null
  return state.ok ? (
    <p role="status" className="text-sm text-muted-foreground">{state.message ?? "Saved."}</p>
  ) : (
    <p role="alert" className="text-sm text-destructive">{state.error}</p>
  )
}

function EvidenceFields({ idPrefix, initial }: { idPrefix: string; initial?: { evidence: string; fitNoteFrom: string | null; fitNoteTo: string | null } }) {
  const [evidence, setEvidence] = useState(initial?.evidence ?? "none")
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${idPrefix}-evidence`}>Evidence</Label>
        <select
          id={`${idPrefix}-evidence`}
          name="evidence"
          value={evidence}
          onChange={(e) => setEvidence(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
        >
          {EVIDENCE_OPTIONS.map((o) => (
            <option key={o.key} value={o.key}>{o.label}</option>
          ))}
        </select>
      </div>
      {evidence === "fit-note" && (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-fnfrom`}>Fit note from</Label>
            <Input id={`${idPrefix}-fnfrom`} type="date" name="fitNoteFrom" required defaultValue={initial?.fitNoteFrom ?? ""} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-fnto`}>Fit note to</Label>
            <Input id={`${idPrefix}-fnto`} type="date" name="fitNoteTo" defaultValue={initial?.fitNoteTo ?? ""} />
          </div>
        </>
      )}
    </div>
  )
}

export function RecordSicknessForm({ people }: { people: { barberId: number; name: string }[] }) {
  const [state, action, pending] = useActionState(recordApprenticeSickness, null)
  const [start, setStart] = useState("")
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sick-barber">Apprentice</Label>
          <select id="sick-barber" name="barberId" required className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground">
            {people.map((p) => (
              <option key={p.barberId} value={p.barberId}>{p.name}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sick-start">First sick day</Label>
          <Input id="sick-start" type="date" name="startDate" required value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sick-end">Last sick day</Label>
          <Input id="sick-end" type="date" name="endDate" min={start || undefined} />
        </div>
      </div>
      <EvidenceFields idPrefix="new" />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="sick-reason">Note (optional)</Label>
        <Textarea id="sick-reason" name="reason" rows={2} maxLength={500} />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending ? "Saving…" : "Record and confirm"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  )
}

export function ConfirmSicknessForm({
  leaveRequestId,
  confirmed,
  initial,
}: {
  leaveRequestId: number
  confirmed: boolean
  initial: { evidence: string; fitNoteFrom: string | null; fitNoteTo: string | null }
}) {
  const [state, action, pending] = useActionState(confirmSickness, null)
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="leaveRequestId" value={leaveRequestId} />
      <EvidenceFields idPrefix={`c${leaveRequestId}`} initial={initial} />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button type="submit" size="sm" variant={confirmed ? "outline" : "default"} disabled={pending} className="w-full sm:w-auto">
          {pending ? "Saving…" : confirmed ? "Update evidence" : "Confirm absence"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  )
}

export function AddSspRateForm() {
  const [state, action, pending] = useActionState(addSspRate, null)
  const field = (name: string, label: string, props: React.ComponentProps<typeof Input>) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`ssp-${name}`}>{label}</Label>
      <Input id={`ssp-${name}`} name={name} {...props} />
    </div>
  )
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {field("effectiveFrom", "Effective from", { type: "date", required: true })}
        {field("weeklyRate", "Weekly rate (£)", { type: "number", step: "0.01", min: "0", required: true })}
        {field("awePercent", "% of AWE", { type: "number", min: "1", max: "100", defaultValue: 80, required: true })}
        {field("waitingDays", "Waiting days", { type: "number", min: "0", max: "7", defaultValue: 0, required: true })}
        {field("lowerEarningsLimit", "Lower earnings limit (£, blank = none)", { type: "number", step: "0.01", min: "0" })}
        {field("maxWeeks", "Maximum weeks", { type: "number", min: "1", max: "52", defaultValue: 28, required: true })}
        {field("aweWeeks", "AWE weeks", { type: "number", min: "1", max: "52", defaultValue: 8, required: true })}
        {field("note", "Source / note", { type: "text", maxLength: 300 })}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending ? "Saving…" : "Add SSP rule"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  )
}
