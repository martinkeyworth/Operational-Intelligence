"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ChevronDown, ChevronUp, Loader2, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { addPayRate, removePayRate, setPayDates } from "@/app/admin/pay-rates/actions"
import { ageOn, fmtDay, fmtHours, fmtMoney } from "@/lib/pay-shared"
import type { PayRateEntry, PayRateRow as Row } from "@/lib/pay-rates"

const CORRECTION_WINDOW_MS = 24 * 60 * 60 * 1000

function canRemove(entry: PayRateEntry, today: string) {
  if (entry.acknowledgedAt) return false
  return (
    entry.effectiveFrom > today ||
    Date.now() - new Date(entry.createdAt).getTime() < CORRECTION_WINDOW_MS
  )
}

function termsLine(e: PayRateEntry) {
  const hours = e.contractedHours != null ? ` × ${fmtHours(e.contractedHours)}` : ""
  const weekly = e.weeklyWage != null ? ` = ${fmtMoney(e.weeklyWage)}/wk` : ""
  return `${fmtMoney(e.hourlyRate)}${hours}${weekly}`
}

export function PayRateRow({ row, today }: { row: Row; today: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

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

  const age = row.dateOfBirth ? ageOn(row.dateOfBirth, today) : null
  const { current, minimum } = row

  return (
    <div className="rounded-lg border border-border bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center gap-3 p-4 text-left"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">{row.name}</span>
            {row.isApprentice && (
              <Badge variant="secondary" className="text-[10px]">
                Apprentice
              </Badge>
            )}
            {minimum.below && (
              <Badge variant="destructive" className="text-[10px]">
                Below minimum
              </Badge>
            )}
            {row.isApprentice && !current && (
              <Badge variant="destructive" className="text-[10px]">
                No rate
              </Badge>
            )}
            {current && !current.acknowledgedAt && (
              <Badge variant="outline" className="text-[10px]">
                Not confirmed
              </Badge>
            )}
          </div>
          <span className="truncate text-xs text-muted-foreground">
            {row.siteName} · {row.role}
            {age != null ? ` · age ${age}` : ""}
          </span>
          {current?.contractedHours != null && (
            <span className="text-xs text-muted-foreground">
              {fmtHours(current.contractedHours)}/wk · {fmtMoney(current.weeklyWage ?? 0)} a week
            </span>
          )}
          {row.next && (
            <span className="text-xs text-muted-foreground">
              {termsLine(row.next)} from {fmtDay(row.next.effectiveFrom)}
            </span>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end">
          <span className="font-mono text-base font-semibold text-foreground">
            {current ? fmtMoney(current.hourlyRate) : "—"}
          </span>
          <span className="text-[11px] text-muted-foreground">{current ? "per hour" : "not set"}</span>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        )}
      </button>

      {open && (
        <div className="flex flex-col gap-5 border-t border-border p-4">
          <div className="rounded-md bg-secondary p-3 text-sm leading-relaxed text-secondary-foreground">
            {minimum.missing ? (
              <>Add their {minimum.missing} below to check them against minimum wage.</>
            ) : minimum.minimumRate == null ? (
              <>Minimum wage for {minimum.bandLabel} isn&apos;t set yet.</>
            ) : (
              <>
                Minimum wage ({minimum.bandLabel}):{" "}
                <span className="font-mono font-semibold">{fmtMoney(minimum.minimumRate)}</span>
                {minimum.below && (
                  <span className="font-medium text-destructive"> · current rate is below this</span>
                )}
              </>
            )}
          </div>

          <form action={run(addPayRate, "Terms saved.")} className="flex flex-col gap-3">
            <input type="hidden" name="barberId" value={row.barberId} />
            <p className="text-xs font-semibold text-foreground">New pay terms</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`rate-${row.barberId}`} className="text-xs text-muted-foreground">
                  £ per hour
                </Label>
                <Input
                  id={`rate-${row.barberId}`}
                  name="hourlyRate"
                  inputMode="decimal"
                  placeholder="12.21"
                  defaultValue={current ? current.hourlyRate.toFixed(2) : ""}
                  required
                  className="h-11 text-base"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`hours-${row.barberId}`} className="text-xs text-muted-foreground">
                  Hours per week
                </Label>
                <Input
                  id={`hours-${row.barberId}`}
                  name="contractedHours"
                  inputMode="decimal"
                  placeholder="37.5"
                  defaultValue={current?.contractedHours ?? ""}
                  required
                  className="h-11 text-base"
                />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`from-${row.barberId}`} className="text-xs text-muted-foreground">
                Starts from
              </Label>
              <Input
                id={`from-${row.barberId}`}
                name="effectiveFrom"
                type="date"
                defaultValue={today}
                required
                className="h-11 text-base"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`reason-${row.barberId}`} className="text-xs text-muted-foreground">
                Reason (optional)
              </Label>
              <Input
                id={`reason-${row.barberId}`}
                name="reason"
                maxLength={200}
                placeholder="e.g. April minimum wage increase"
                className="h-11 text-base"
              />
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              The employee is asked to confirm new terms in their Team Area.
            </p>
            <Button type="submit" disabled={pending} className="h-11 w-full sm:w-auto sm:self-start">
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save terms"}
            </Button>
          </form>

          <form
            action={run(setPayDates, "Dates saved.")}
            className="flex flex-col gap-3 border-t border-border pt-4"
          >
            <input type="hidden" name="barberId" value={row.barberId} />
            <p className="text-xs font-semibold text-foreground">Minimum-wage details</p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="flex flex-1 flex-col gap-1.5">
                <Label htmlFor={`dob-${row.barberId}`} className="text-xs text-muted-foreground">
                  Date of birth
                </Label>
                <Input
                  id={`dob-${row.barberId}`}
                  name="dateOfBirth"
                  type="date"
                  defaultValue={row.dateOfBirth ?? ""}
                  className="h-11 text-base"
                />
              </div>
              <div className="flex flex-1 flex-col gap-1.5">
                <Label htmlFor={`appr-${row.barberId}`} className="text-xs text-muted-foreground">
                  Apprenticeship start
                </Label>
                <Input
                  id={`appr-${row.barberId}`}
                  name="apprenticeStartDate"
                  type="date"
                  defaultValue={row.apprenticeStartDate ?? ""}
                  className="h-11 text-base"
                />
              </div>
              <div className="flex flex-1 flex-col gap-1.5">
                <Label htmlFor={`leave-${row.barberId}`} className="text-xs text-muted-foreground">
                  Leaving date (if leaving)
                </Label>
                <Input
                  id={`leave-${row.barberId}`}
                  name="leavingDate"
                  type="date"
                  defaultValue={row.leavingDate ?? ""}
                  className="h-11 text-base"
                />
              </div>
            </div>
            <Button
              type="submit"
              variant="outline"
              disabled={pending}
              className="h-11 w-full sm:w-auto sm:self-start"
            >
              Save dates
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

          <div className="flex flex-col gap-2 border-t border-border pt-4">
            <p className="text-xs font-semibold text-foreground">History</p>
            {row.history.length === 0 ? (
              <p className="text-sm text-muted-foreground">No pay terms recorded yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {row.history.map((h) => (
                  <li key={h.id} className="flex items-center gap-3 py-2">
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="text-sm text-foreground">
                        <span className="font-mono font-semibold">{termsLine(h)}</span>
                        {" from "}
                        {fmtDay(h.effectiveFrom)}
                        {h.effectiveFrom > today ? " (scheduled)" : ""}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Set by {h.setByName}
                        {h.reason ? ` · ${h.reason}` : ""}
                        {" · "}
                        {h.acknowledgedAt
                          ? `confirmed ${fmtDay(h.acknowledgedAt)}`
                          : "not yet confirmed by employee"}
                      </span>
                    </div>
                    {canRemove(h, today) && (
                      <form action={run(removePayRate, "Terms removed.")}>
                        <input type="hidden" name="id" value={h.id} />
                        <Button
                          type="submit"
                          variant="ghost"
                          size="icon"
                          disabled={pending}
                          className="h-11 w-11"
                          aria-label={`Remove terms from ${fmtDay(h.effectiveFrom)}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
