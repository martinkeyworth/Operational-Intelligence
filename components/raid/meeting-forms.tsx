"use client"

import { useActionState, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  captureMeetingMinutes,
  confirmMeetingOutcome,
  freezeAgenda,
  recordMeetingHeld,
  rejectMeetingOutcome,
  type MeetingActionState,
} from "@/app/raid/meetings/actions"
import type { Person } from "@/lib/raid/meeting-shared"

const initial: MeetingActionState = { ok: false }
const selectCls = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"

function Result({ state }: { state: MeetingActionState }) {
  return (
    <div className="flex flex-col gap-2">
      {state.ok && state.message && (
        <p role="status" className="text-sm text-primary">
          {state.message}
        </p>
      )}
      {state.error && (
        <div role="alert" className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <p>{state.error}</p>
          {!state.ok && state.message && <p>{state.message}</p>}
          {state.errors && state.errors.length > 1 && (
            <ul className="list-disc pl-5">
              {state.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {state.proposals && (
        <ul className="flex flex-col gap-2" aria-label="Outcomes found in the minutes">
          {state.proposals.map((p) => (
            <li key={p.id} className="flex flex-col gap-0.5 rounded-md border border-border px-3 py-2 text-sm">
              <span className="font-medium text-foreground">
                {p.kind}
                {p.ref ? ` on ${p.ref}` : ""} <span className="font-mono text-xs text-muted-foreground">line {p.id.split(":")[1]}</span>
              </span>
              <span className="text-muted-foreground">{p.raw}</span>
              <span className={p.ok ? "text-primary" : "text-destructive"}>{p.verdict}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function FreezeAgendaForm({ weekOf }: { weekOf: string }) {
  const [state, action, pending] = useActionState(freezeAgenda, initial)
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="weekOf" value={weekOf} />
      <Button type="submit" disabled={pending} className="w-full sm:w-auto">
        {pending ? "Freezing..." : "Freeze this agenda for the meeting"}
      </Button>
      <Result state={state} />
    </form>
  )
}

export function AttendanceForm({ meetingId, people, defaultDate }: { meetingId: number; people: Person[]; defaultDate: string }) {
  const [state, action, pending] = useActionState(recordMeetingHeld, initial)
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-4">
      <input type="hidden" name="meetingId" value={meetingId} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="heldOn">Held on</Label>
        <Input id="heldOn" name="heldOn" type="date" defaultValue={defaultDate} required className="max-w-xs" />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium text-foreground">Attendance</legend>
        {people.map((p) => (
          <div key={p.email} className="flex flex-wrap items-center gap-4 text-sm">
            <span className="w-20 text-foreground">{p.name}</span>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" name="attendees" value={p.email} defaultChecked /> Present
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" name="apologies" value={p.email} /> Apologies
            </label>
          </div>
        ))}
      </fieldset>
      <Button type="submit" disabled={pending} className="w-full sm:w-auto">
        {pending ? "Saving..." : "Record meeting as held"}
      </Button>
      <Result state={state} />
    </form>
  )
}

/** Paste Muse notes, or load an exported text file. The text is kept exactly as captured. */
export function MinutesForm({ meetingId, grammar }: { meetingId: number; grammar: string[] }) {
  const [state, action, pending] = useActionState(captureMeetingMinutes, initial)
  const [text, setText] = useState("")
  const [source, setSource] = useState("muse-paste")
  const [fileName, setFileName] = useState("")
  return (
    <form action={action} className="flex max-w-3xl flex-col gap-4">
      <input type="hidden" name="meetingId" value={meetingId} />
      <input type="hidden" name="fileName" value={fileName} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="source">Source</Label>
        <select id="source" name="source" value={source} onChange={(e) => setSource(e.target.value)} className={`${selectCls} max-w-xs`}>
          <option value="muse-paste">Pasted from Muse</option>
          <option value="muse-import">Imported Muse file</option>
          <option value="typed">Typed in the app</option>
        </select>
      </div>
      {source === "muse-import" && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="file">Muse export (.txt or .md)</Label>
          <Input
            id="file"
            type="file"
            accept=".txt,.md,text/plain,text/markdown"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (!f) return
              setFileName(f.name)
              setText(await f.text())
            }}
          />
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="text">Minutes</Label>
        <Textarea id="text" name="text" rows={12} value={text} onChange={(e) => setText(e.target.value)} required className="font-mono text-sm" />
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">How outcomes are picked up</summary>
          <p className="mt-1 leading-relaxed">One outcome per line, fields separated by |. Other lines are kept as notes. Nothing changes in the RAID log until each outcome is confirmed.</p>
          <ul className="mt-1 flex flex-col gap-0.5 font-mono">
            {grammar.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </details>
      </div>
      <Button type="submit" disabled={pending} className="w-full sm:w-auto">
        {pending ? "Capturing..." : "Capture minutes"}
      </Button>
      <Result state={state} />
    </form>
  )
}

export function OutcomeControls({ meetingId, outcomeId, isNewItem }: { meetingId: number; outcomeId: string; isNewItem: boolean }) {
  const [cState, confirm, cPending] = useActionState(confirmMeetingOutcome, initial)
  const [rState, reject, rPending] = useActionState(rejectMeetingOutcome, initial)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <form action={confirm} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="meetingId" value={meetingId} />
          <input type="hidden" name="outcomeId" value={outcomeId} />
          {isNewItem && (
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input type="checkbox" name="createAnyway" value="yes" /> Not a duplicate
            </label>
          )}
          <Button type="submit" size="sm" disabled={cPending}>
            {cPending ? "Checking..." : "Confirm into log"}
          </Button>
        </form>
        <form action={reject} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="meetingId" value={meetingId} />
          <input type="hidden" name="outcomeId" value={outcomeId} />
          <Label htmlFor={`reason-${outcomeId}`} className="sr-only">
            Reason for rejecting
          </Label>
          <Input id={`reason-${outcomeId}`} name="reason" placeholder="Reason to reject" className="h-8 w-48" />
          <Button type="submit" size="sm" variant="outline" disabled={rPending}>
            Reject
          </Button>
        </form>
      </div>
      <Result state={cState} />
      <Result state={rState} />
    </div>
  )
}
