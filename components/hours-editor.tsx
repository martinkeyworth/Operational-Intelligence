"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangle, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { saveWeeklyHours } from "@/app/team/hours/actions"
import { fmtMins, fmtShortDay } from "@/lib/rota-shared"
import {
  DAY_KINDS,
  dayPaidMinutes,
  summariseWeek,
  type DayKind,
  type HoursDay,
} from "@/lib/hours-shared"
import { workingWeekStatus } from "@/lib/working-week-shared"

export function HoursEditor({
  barberId,
  weekEnding,
  initialDays,
  initialNote,
  contractedHours,
  under18,
  today,
  employedDates,
}: {
  barberId: number
  weekEnding: string
  initialDays: HoursDay[]
  initialNote: string | null
  contractedHours: number | null
  under18: boolean
  /** Europe/London date; the working-week-complete test is evaluated against it. */
  today: string
  employedDates: string[]
}) {
  const router = useRouter()
  const [days, setDays] = useState(initialDays)
  const [note, setNote] = useState(initialNote ?? "")
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const summary = useMemo(() => summariseWeek(days, { contractedHours, under18 }), [days, contractedHours, under18])
  const working = useMemo(() => workingWeekStatus(days, today), [days, today])
  const canConfirm = working.complete

  function update(i: number, patch: Partial<HoursDay>) {
    setDays((prev) => prev.map((d, j) => (j === i ? { ...d, ...patch } : d)))
  }

  function setKind(i: number, kind: DayKind) {
    const d = days[i]
    if (kind === "worked") {
      update(i, {
        kind,
        start: d.start ?? d.rotaShift?.start ?? "09:00",
        end: d.end ?? d.rotaShift?.end ?? "17:00",
      })
    } else {
      update(i, { kind })
    }
  }

  function submit(intent: "save" | "confirm") {
    setError(null)
    setMessage(null)
    const fd = new FormData()
    fd.set("barberId", String(barberId))
    fd.set("weekEnding", weekEnding)
    fd.set("intent", intent)
    fd.set("note", note)
    fd.set("days", JSON.stringify(days))
    startTransition(async () => {
      const res = await saveWeeklyHours(fd)
      if (res.ok) {
        setMessage(intent === "confirm" ? "Hours confirmed and wages calculated." : "Draft saved.")
        router.refresh()
      } else {
        setError(res.error)
      }
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
        {days.map((d, i) => {
          const employed = employedDates.includes(d.date)
          const differs =
            d.kind === "worked" &&
            (d.start !== d.rotaShift?.start || d.end !== d.rotaShift?.end || d.extraMins > 0)
          return (
            <li key={d.date} className="flex flex-col gap-3 px-4 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col">
                  <span className="text-sm font-semibold text-foreground">{fmtShortDay(d.date)}</span>
                  <span className="text-xs text-muted-foreground">
                    Rota: {d.rotaShift ? `${d.rotaShift.start}–${d.rotaShift.end}` : "day off"}
                  </span>
                </div>
                <span className="font-mono text-sm font-semibold text-foreground">
                  {fmtMins(dayPaidMinutes(d))} paid
                </span>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`kind-${i}`} className="text-xs text-muted-foreground">
                  What happened
                </Label>
                <select
                  id={`kind-${i}`}
                  value={d.kind}
                  disabled={!employed}
                  onChange={(e) => setKind(i, e.target.value as DayKind)}
                  className="h-11 rounded-md border border-input bg-background px-3 text-base text-foreground"
                >
                  {DAY_KINDS.filter((k) => (employed ? k.key !== "not-employed" : k.key === "not-employed")).map(
                    (k) => (
                      <option key={k.key} value={k.key}>
                        {k.label}
                      </option>
                    ),
                  )}
                </select>
              </div>

              {d.kind === "worked" && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`start-${i}`} className="text-xs text-muted-foreground">
                      Start
                    </Label>
                    <Input
                      id={`start-${i}`}
                      type="time"
                      value={d.start ?? ""}
                      onChange={(e) => update(i, { start: e.target.value })}
                      className="h-11 text-base"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`end-${i}`} className="text-xs text-muted-foreground">
                      Finish
                    </Label>
                    <Input
                      id={`end-${i}`}
                      type="time"
                      value={d.end ?? ""}
                      onChange={(e) => update(i, { end: e.target.value })}
                      className="h-11 text-base"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`break-${i}`} className="text-xs text-muted-foreground">
                      Break (mins)
                    </Label>
                    <Input
                      id={`break-${i}`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={180}
                      value={d.breakMins}
                      onChange={(e) => update(i, { breakMins: Number(e.target.value) || 0 })}
                      className="h-11 text-base"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`extra-${i}`} className="text-xs text-muted-foreground">
                      Extra work (mins)
                    </Label>
                    <Input
                      id={`extra-${i}`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={600}
                      value={d.extraMins}
                      onChange={(e) => update(i, { extraMins: Number(e.target.value) || 0 })}
                      className="h-11 text-base"
                    />
                  </div>
                </div>
              )}

              {d.kind === "holiday" && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Paid at the rota&apos;s hours for this day ({fmtMins(d.rotaPaidMins)}).
                </p>
              )}

              {employed && (differs || d.kind !== "off") && (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={`note-${i}`} className="text-xs text-muted-foreground">
                    Note {differs ? "(why it differs from the rota)" : "(optional)"}
                  </Label>
                  <Input
                    id={`note-${i}`}
                    value={d.note ?? ""}
                    maxLength={200}
                    onChange={(e) => update(i, { note: e.target.value || null })}
                    className="h-11 text-base"
                  />
                </div>
              )}
            </li>
          )
        })}
      </ul>

      <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-4">
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Worked</dt>
          <dd className="font-mono text-base font-semibold text-foreground">{fmtMins(summary.workedMins)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Paid holiday</dt>
          <dd className="font-mono text-base font-semibold text-foreground">{fmtMins(summary.holidayMins)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Total paid</dt>
          <dd className="font-mono text-base font-semibold text-foreground">{fmtMins(summary.paidMins)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Contracted</dt>
          <dd className="font-mono text-base font-semibold text-foreground">
            {summary.contractedMins == null ? "Not set" : fmtMins(summary.contractedMins)}
          </dd>
        </div>
      </dl>

      {summary.warnings.length > 0 && (
        <ul className="flex flex-col gap-1.5 rounded-lg border border-border bg-secondary px-4 py-3" role="status">
          {summary.warnings.map((w) => (
            <li key={w} className="flex items-start gap-2 text-sm leading-relaxed text-secondary-foreground">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              {w}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="week-note" className="text-xs text-muted-foreground">
          Note for HR (optional)
        </Label>
        <Textarea
          id="week-note"
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          className="min-h-20 text-base"
        />
      </div>

      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm text-foreground">
          {message}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => submit("save")}
          className="h-11 w-full sm:w-auto"
        >
          Save draft
        </Button>
        <Button
          type="button"
          disabled={pending || !canConfirm}
          onClick={() => submit("confirm")}
          className="h-11 w-full sm:w-auto"
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Confirm hours"}
        </Button>
      </div>
      {!canConfirm && (
        <p className="text-xs text-muted-foreground">{working.message}</p>
      )}
    </div>
  )
}
