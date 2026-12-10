"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { addMinimumWage, removeMinimumWage } from "@/app/admin/pay-rates/actions"
import { fmtDay, fmtMoney } from "@/lib/pay-shared"
import type { MinWageBandRow, MinWageEntry } from "@/lib/pay-rates"

const CORRECTION_WINDOW_MS = 24 * 60 * 60 * 1000

function canRemove(entry: MinWageEntry, today: string) {
  return (
    entry.effectiveFrom > today ||
    Date.now() - new Date(entry.createdAt).getTime() < CORRECTION_WINDOW_MS
  )
}

export function MinWagePanel({ bands, today }: { bands: MinWageBandRow[]; today: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const missing = bands.filter((b) => !b.current).length

  function run(action: (fd: FormData) => Promise<{ ok: boolean; error?: string }>, okText: string) {
    return (fd: FormData) => {
      setError(null)
      setMessage(null)
      startTransition(async () => {
        const res = await action(fd)
        if (res.ok) {
          setMessage(okText)
          router.refresh()
        } else {
          setError(res.error ?? "Something went wrong.")
        }
      })
    }
  }

  return (
    <section
      aria-labelledby="min-wage-heading"
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id="min-wage-heading" className="text-sm font-semibold text-foreground">
          Minimum wage
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {missing > 0
            ? `${missing} band${missing === 1 ? "" : "s"} not set yet. Staff in those bands can't be checked.`
            : "Each employee's rate is checked against the band for their age and apprenticeship."}
        </p>
      </div>

      <ul className="grid grid-cols-2 gap-2">
        {bands.map((b) => (
          <li key={b.band} className="flex flex-col gap-0.5 rounded-md bg-secondary p-3">
            <span className="text-xs text-muted-foreground">{b.label}</span>
            <span className="font-mono text-base font-semibold text-foreground">
              {b.current ? fmtMoney(b.current.hourlyRate) : "Not set"}
            </span>
            {b.next && (
              <span className="text-[11px] text-muted-foreground">
                {fmtMoney(b.next.hourlyRate)} from {fmtDay(b.next.effectiveFrom)}
              </span>
            )}
          </li>
        ))}
      </ul>

      <Button
        type="button"
        variant="outline"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="h-11 w-full sm:w-auto sm:self-start"
      >
        {open ? "Close" : "Set minimum wage"}
      </Button>

      {open && (
        <div className="flex flex-col gap-5 border-t border-border pt-4">
          <form action={run(addMinimumWage, "Minimum wage saved.")} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mw-band" className="text-xs text-muted-foreground">
                Band
              </Label>
              <select
                id="mw-band"
                name="band"
                required
                className="h-11 rounded-md border border-input bg-background px-3 text-base text-foreground"
              >
                {bands.map((b) => (
                  <option key={b.band} value={b.band}>
                    {b.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="flex flex-1 flex-col gap-1.5">
                <Label htmlFor="mw-rate" className="text-xs text-muted-foreground">
                  Rate (£ per hour)
                </Label>
                <Input
                  id="mw-rate"
                  name="hourlyRate"
                  inputMode="decimal"
                  placeholder="12.21"
                  required
                  className="h-11 text-base"
                />
              </div>
              <div className="flex flex-1 flex-col gap-1.5">
                <Label htmlFor="mw-from" className="text-xs text-muted-foreground">
                  Starts from
                </Label>
                <Input
                  id="mw-from"
                  name="effectiveFrom"
                  type="date"
                  defaultValue={today}
                  required
                  className="h-11 text-base"
                />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mw-reason" className="text-xs text-muted-foreground">
                Note (optional)
              </Label>
              <Input
                id="mw-reason"
                name="reason"
                maxLength={200}
                placeholder="e.g. April government rates"
                className="h-11 text-base"
              />
            </div>
            <Button type="submit" disabled={pending} className="h-11 w-full sm:w-auto sm:self-start">
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save minimum wage"}
            </Button>
          </form>

          {(error || message) && (
            <p
              role={error ? "alert" : "status"}
              className={error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
            >
              {error ?? message}
            </p>
          )}

          <div className="flex flex-col gap-2">
            <p className="text-xs font-semibold text-foreground">History</p>
            {bands.every((b) => b.history.length === 0) ? (
              <p className="text-sm text-muted-foreground">No minimum wage rates entered yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {bands.flatMap((b) =>
                  b.history.map((h) => (
                    <li key={h.id} className="flex items-center gap-3 py-2">
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="text-sm text-foreground">
                          {b.label}: <span className="font-mono font-semibold">{fmtMoney(h.hourlyRate)}</span>
                          {" from "}
                          {fmtDay(h.effectiveFrom)}
                          {h.effectiveFrom > today ? " (scheduled)" : ""}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          Set by {h.setByName}
                          {h.reason ? ` · ${h.reason}` : ""}
                        </span>
                      </div>
                      {canRemove(h, today) && (
                        <form action={run(removeMinimumWage, "Rate removed.")}>
                          <input type="hidden" name="id" value={h.id} />
                          <Button
                            type="submit"
                            variant="ghost"
                            size="icon"
                            disabled={pending}
                            className="h-11 w-11"
                            aria-label={`Remove ${b.label} rate from ${fmtDay(h.effectiveFrom)}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </form>
                      )}
                    </li>
                  )),
                )}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
