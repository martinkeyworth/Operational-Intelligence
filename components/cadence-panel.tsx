"use client"

import { useActionState, useState } from "react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { FORUMS, type ForumEvidence } from "@/lib/governance-shared"
import type { SiteAssurance } from "@/lib/governance"
import { completeMeeting, recordMeeting } from "@/app/governance/meeting-actions"

export type CadenceData = {
  forums: ForumEvidence[]
  assurance: SiteAssurance[]
  assuranceWeek: string
}

const gbp = (n: number) =>
  n.toLocaleString("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 })
const fmt = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })

export function CadencePanel({ cadence }: { cadence: CadenceData }) {
  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="forums-h" className="flex flex-col gap-4">
        <div>
          <h2 id="forums-h" className="text-base font-semibold text-foreground">Forum evidence</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Dates come from meetings actually recorded, not a calendar. A meeting counts as fully evidenced only with
            attendance, minutes, actions out and completion.
          </p>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {cadence.forums.map((f) => (
            <ForumCard key={f.key} f={f} />
          ))}
        </div>
        <RecordMeetingForm />
      </section>

      <AssuranceTable rows={cadence.assurance} week={cadence.assuranceWeek} />
    </div>
  )
}

function ForumCard({ f }: { f: ForumEvidence }) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold text-foreground">{f.title}</h3>
        <span className="text-xs text-muted-foreground">Every {f.everyDays === 1 ? "day" : `${f.everyDays} days`} · {f.owner}</span>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
        <Fact label="Last held" value={f.lastHeld ? fmt(f.lastHeld) : "Never recorded"} />
        <Fact label="Days late" value={f.lastHeld ? String(f.daysLate) : "—"} />
        <Fact label="Held (90 days)" value={`${f.heldInLast90} of ${f.expectedInLast90}`} />
        <Fact label="Fully evidenced" value={`${f.withFullEvidence} of ${f.heldInLast90}`} />
      </dl>
      {f.recent.length > 0 && (
        <ul className="flex flex-col divide-y divide-border border-t border-border text-sm">
          {f.recent.map((m) => (
            <li key={m.id} className="flex flex-col gap-1 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium tabular-nums">{fmt(m.heldOn)}</span>
                <span className="text-xs text-muted-foreground">
                  {m.gaps.length ? `Missing: ${m.gaps.join(", ")}` : "Attendance, minutes, actions, complete"}
                </span>
              </div>
              {m.minutes && (
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer">Minutes</summary>
                  <pre className="mt-1 whitespace-pre-wrap font-sans leading-relaxed">{m.minutes}</pre>
                  {m.actionsOut && <pre className="mt-2 whitespace-pre-wrap font-sans leading-relaxed">Actions out: {m.actionsOut}</pre>}
                </details>
              )}
              {!m.completed && <CompleteMeeting id={m.id} />}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums text-foreground">{value}</dd>
    </div>
  )
}

function CompleteMeeting({ id }: { id: number }) {
  const [state, action, pending] = useActionState(completeMeeting, null)
  if (state?.ok) return <p className="text-xs text-muted-foreground">Completed.</p>
  return (
    <form action={action} className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-1 flex-col gap-1">
        <Label htmlFor={`note-${id}`} className="text-xs">What was done (actions out)</Label>
        <Input id={`note-${id}`} name="note" required maxLength={4000} />
      </div>
      <Button type="submit" size="sm" disabled={pending} className="w-full sm:w-auto">
        Complete
      </Button>
      {state?.error && <p role="alert" className="text-xs text-destructive">{state.error}</p>}
    </form>
  )
}

function RecordMeetingForm() {
  const [open, setOpen] = useState(false)
  const [state, action, pending] = useActionState(recordMeeting, null)
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date())
  if (!open)
    return (
      <Button variant="outline" onClick={() => setOpen(true)} className="w-full sm:w-auto sm:self-start">
        Record a meeting
      </Button>
    )
  return (
    <Card className="p-4">
      <form action={action} className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="forum">Forum</Label>
          <select id="forum" name="forum" required className="h-9 rounded-md border border-input bg-background px-2 text-sm">
            {FORUMS.filter((f) => f.key !== "daily-exception").map((f) => (
              <option key={f.key} value={f.key}>{f.title}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="heldOn">Held on</Label>
          <Input id="heldOn" name="heldOn" type="date" max={today} defaultValue={today} required />
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <Label htmlFor="attendees">Attendance</Label>
          <Input id="attendees" name="attendees" placeholder="Who attended, and apologies" />
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <Label htmlFor="agenda">Agenda</Label>
          <Textarea id="agenda" name="agenda" rows={2} />
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <Label htmlFor="minutes">Minutes</Label>
          <Textarea id="minutes" name="minutes" rows={4} />
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <Label htmlFor="actionsOut">Actions out (owner, due date)</Label>
          <Textarea id="actionsOut" name="actionsOut" rows={2} />
        </div>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <Checkbox name="completed" /> Meeting complete
        </label>
        <div className="flex flex-col gap-2 sm:col-span-2 sm:flex-row">
          <Button type="submit" disabled={pending} className="w-full sm:w-auto">Save record</Button>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)} className="w-full sm:w-auto">Cancel</Button>
        </div>
        {state?.error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{state.error}</p>}
        {state?.ok && <p className="text-sm text-muted-foreground sm:col-span-2">Recorded.</p>}
      </form>
    </Card>
  )
}

function AssuranceTable({ rows, week }: { rows: SiteAssurance[]; week: string }) {
  return (
    <section aria-labelledby="assurance-h" className="flex flex-col gap-3">
      <div>
        <h2 id="assurance-h" className="text-base font-semibold text-foreground">Site assurance · w/e {fmt(week)}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Submitted is not the same as fine. Submission facts and outcome facts are shown in separate columns and never
          combined into a single status.
        </p>
      </div>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Site</th>
              <th scope="col" className="px-3 py-2 font-medium">Takings in</th>
              <th scope="col" className="px-3 py-2 font-medium">Site confirmed</th>
              <th scope="col" className="px-3 py-2 font-medium">Standards check</th>
              <th scope="col" className="border-l border-border px-3 py-2 font-medium">Standards failed</th>
              <th scope="col" className="px-3 py-2 font-medium">Takings vs target</th>
              <th scope="col" className="px-3 py-2 font-medium">Overdue actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.siteId}>
                <th scope="row" className="px-3 py-2 text-left font-medium">{r.siteName}</th>
                <td className="px-3 py-2 tabular-nums">{r.takingsSubmitted} of {r.activeBarbers}</td>
                <td className="px-3 py-2">{r.siteConfirmed ? "Yes" : "No"}</td>
                <td className="px-3 py-2">{r.standardsSubmitted ? "Submitted" : "Not submitted"}</td>
                <td className="border-l border-border px-3 py-2 tabular-nums">{r.standardsFailed ?? "—"}</td>
                <td className="px-3 py-2 tabular-nums">
                  {gbp(r.takingsTotal)} / {gbp(r.weeklyTarget)} ({r.varianceToTarget >= 0 ? "+" : ""}{gbp(r.varianceToTarget)})
                </td>
                <td className="px-3 py-2 tabular-nums">{r.overdueActions}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
