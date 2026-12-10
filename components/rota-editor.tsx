"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { removeRotaEntry, saveRotaChange, saveRotaPattern } from "@/app/team/rota/actions"
import { DAY_NAMES, fmtShortDay, type WeekPattern } from "@/lib/rota-shared"
import { fmtDay } from "@/lib/pay-shared"
import type { RotaChangeEntry, RotaPatternEntry } from "@/lib/rota"

type Result = { ok: true } | { ok: false; error: string }

function useSubmit(action: (fd: FormData) => Promise<Result>, onDone?: () => void) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [pending, startTransition] = useTransition()

  function submit(fd: FormData) {
    setError(null)
    setSaved(false)
    startTransition(async () => {
      const res = await action(fd)
      if (res.ok) {
        setSaved(true)
        onDone?.()
        router.refresh()
      } else setError(res.error)
    })
  }
  return { submit, error, saved, pending }
}

function Feedback({ error, saved, savedText }: { error: string | null; saved: boolean; savedText: string }) {
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    )
  if (saved) return <p className="text-sm text-primary">{savedText}</p>
  return null
}

function ShortNoticeOption({ canOverride }: { canOverride: boolean }) {
  if (!canOverride) return null
  return (
    <label className="flex min-h-11 items-center gap-3 text-sm text-foreground">
      <input type="checkbox" name="shortNotice" className="h-5 w-5 accent-primary" />
      Agreed short notice (less than 7 days)
    </label>
  )
}

function PatternForm({
  barberId,
  current,
  earliest,
  canOverride,
}: {
  barberId: number
  current: WeekPattern | null
  earliest: string
  canOverride: boolean
}) {
  const { submit, error, saved, pending } = useSubmit(saveRotaPattern)

  return (
    <form action={submit} className="flex flex-col gap-4">
      <input type="hidden" name="barberId" value={barberId} />
      <p className="text-sm leading-relaxed text-muted-foreground">
        Leave both times empty for a day off. Breaks are added automatically: 30 minutes under 6 hours, 60 minutes for 6 hours or more.
      </p>
      <ul className="flex flex-col gap-3">
        {DAY_NAMES.map((name, i) => (
          <li key={name} className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-foreground">{name}</span>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor={`start${i}`} className="sr-only">
                  {name} start
                </Label>
                <Input
                  id={`start${i}`}
                  name={`start${i}`}
                  type="time"
                  defaultValue={current?.[i]?.start ?? ""}
                  className="h-11 text-base"
                  aria-label={`${name} start`}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`end${i}`} className="sr-only">
                  {name} finish
                </Label>
                <Input
                  id={`end${i}`}
                  name={`end${i}`}
                  type="time"
                  defaultValue={current?.[i]?.end ?? ""}
                  className="h-11 text-base"
                  aria-label={`${name} finish`}
                />
              </div>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="effectiveFrom">Starts from</Label>
        <Input
          id="effectiveFrom"
          name="effectiveFrom"
          type="date"
          required
          min={canOverride ? undefined : earliest}
          defaultValue={earliest}
          className="h-11 text-base"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="patternNote">Note (optional)</Label>
        <Input id="patternNote" name="note" maxLength={300} className="h-11 text-base" />
      </div>
      <ShortNoticeOption canOverride={canOverride} />
      <Button type="submit" disabled={pending} className="min-h-11 w-full sm:w-auto sm:self-start">
        {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        Save rota
      </Button>
      <Feedback error={error} saved={saved} savedText="Rota saved. The apprentice will be asked to confirm it." />
    </form>
  )
}

function ChangeForm({ barberId, earliest, canOverride }: { barberId: number; earliest: string; canOverride: boolean }) {
  const [dayOff, setDayOff] = useState(false)
  const { submit, error, saved, pending } = useSubmit(saveRotaChange)

  return (
    <form action={submit} className="flex flex-col gap-4">
      <input type="hidden" name="barberId" value={barberId} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="changeDate">Date</Label>
        <Input
          id="changeDate"
          name="date"
          type="date"
          required
          min={canOverride ? undefined : earliest}
          defaultValue={earliest}
          className="h-11 text-base"
        />
      </div>
      <label className="flex min-h-11 items-center gap-3 text-sm text-foreground">
        <input
          type="checkbox"
          name="dayOff"
          checked={dayOff}
          onChange={(e) => setDayOff(e.target.checked)}
          className="h-5 w-5 accent-primary"
        />
        Day off instead
      </label>
      {!dayOff && (
        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="changeStart">Start</Label>
            <Input id="changeStart" name="start" type="time" required className="h-11 text-base" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="changeEnd">Finish</Label>
            <Input id="changeEnd" name="end" type="time" required className="h-11 text-base" />
          </div>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="changeReason">Reason</Label>
        <Input id="changeReason" name="reason" required maxLength={300} className="h-11 text-base" />
      </div>
      <ShortNoticeOption canOverride={canOverride} />
      <Button type="submit" disabled={pending} className="min-h-11 w-full sm:w-auto sm:self-start">
        {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        Save change
      </Button>
      <Feedback error={error} saved={saved} savedText="Change saved. The apprentice will be asked to confirm it." />
    </form>
  )
}

function RemoveButton({ kind, id, label }: { kind: "pattern" | "change"; id: number; label: string }) {
  const { submit, error, pending } = useSubmit(removeRotaEntry)
  return (
    <form action={submit} className="flex flex-col items-end gap-1">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="ghost" size="icon" disabled={pending} className="h-11 w-11" aria-label={`Remove ${label}`}>
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </form>
  )
}

function Status({ acknowledgedAt, shortNotice }: { acknowledgedAt: string | null; shortNotice: boolean }) {
  return (
    <span className="text-xs text-muted-foreground">
      {acknowledgedAt ? `Confirmed ${fmtDay(acknowledgedAt)}` : "Awaiting confirmation"}
      {shortNotice ? " · short notice" : ""}
    </span>
  )
}

export function RotaEditor({
  barberId,
  today,
  earliest,
  canOverride,
  currentPattern,
  patterns,
  upcomingChanges,
}: {
  barberId: number
  today: string
  earliest: string
  canOverride: boolean
  currentPattern: WeekPattern | null
  patterns: RotaPatternEntry[]
  upcomingChanges: RotaChangeEntry[]
}) {
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4" aria-labelledby="change-heading">
        <h2 id="change-heading" className="text-base font-semibold text-foreground">
          One-off change
        </h2>
        <ChangeForm barberId={barberId} earliest={earliest} canOverride={canOverride} />
        {upcomingChanges.length > 0 && (
          <ul className="flex flex-col divide-y divide-border border-t border-border">
            {upcomingChanges.map((c) => (
              <li key={c.id} className="flex items-start justify-between gap-3 pt-3">
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium text-foreground">
                    {fmtShortDay(c.date)} · {c.shift ? `${c.shift.start}–${c.shift.end}` : "Day off"}
                  </span>
                  <span className="text-xs text-muted-foreground">{c.reason}</span>
                  <Status acknowledgedAt={c.acknowledgedAt} shortNotice={c.shortNotice} />
                </div>
                {!c.acknowledgedAt && c.date > today && (
                  <RemoveButton kind="change" id={c.id} label={`change on ${fmtShortDay(c.date)}`} />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4" aria-labelledby="pattern-heading">
        <h2 id="pattern-heading" className="text-base font-semibold text-foreground">
          Repeating weekly rota
        </h2>
        <PatternForm barberId={barberId} current={currentPattern} earliest={earliest} canOverride={canOverride} />
        {patterns.length > 0 && (
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <h3 className="text-sm font-medium text-foreground">History</h3>
            <ul className="flex flex-col gap-2">
              {patterns.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-3">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm text-foreground">From {fmtDay(p.effectiveFrom)}</span>
                    <span className="text-xs text-muted-foreground">
                      Set by {p.setByName}
                      {p.note ? ` · ${p.note}` : ""}
                    </span>
                    <Status acknowledgedAt={p.acknowledgedAt} shortNotice={p.shortNotice} />
                  </div>
                  {!p.acknowledgedAt && p.effectiveFrom > today && (
                    <RemoveButton kind="pattern" id={p.id} label={`rota from ${fmtDay(p.effectiveFrom)}`} />
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  )
}
