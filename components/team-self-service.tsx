"use client"

import { useState, useTransition } from "react"
import { NON_APPRENTICE_ALLOWANCE_FOOTNOTE, suggestedAllowanceLabel } from "@/lib/holiday-shared"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { CalendarDays, Plane, Thermometer, Users, CheckCircle2, XCircle, Pencil, Trash2 } from "lucide-react"
import {
  requestHoliday,
  logSickness,
  submitThreeSixtyNominees,
  cancelLeave,
  changeHoliday,
} from "@/app/team/actions"
import type { SelfView } from "@/lib/team"
import { isHolidayLocked } from "@/lib/format"

function fmtDate(iso: string) {
  return new Date(iso + "T00:00:00").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

export function TeamSelfService({
  self,
  readOnly = false,
}: {
  self: SelfView
  readOnly?: boolean
}) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <HolidayCard self={self} readOnly={readOnly} />
      <SicknessCard self={self} readOnly={readOnly} />
      <OneToOneCard self={self} />
      <ThreeSixtyCard self={self} readOnly={readOnly} />
    </div>
  )
}

export function HolidayCard({ self, readOnly }: { self: SelfView; readOnly: boolean }) {
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()
  const [done, setDone] = useState(false)
  const [declined, setDeclined] = useState<string | null>(null)
  // Validation failures (end before start, over allowance) were previously
  // swallowed — the form just closed as though it had worked.
  const [error, setError] = useState<string | null>(null)
  // Bound to the "To" picker's min so an end-before-start range can't be picked.
  const [from, setFrom] = useState("")

  return (
    // id="holiday" lets the nav deep-link (/team#holiday) scroll straight to
    // booking, so it's never buried below the takings cards on a phone.
    <Card id="holiday" className="scroll-mt-24 p-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Plane className="h-4 w-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold text-foreground">Holiday</h3>
        </div>
        <a href="/my-holidays" className="text-xs font-medium text-primary underline-offset-2 hover:underline">
          My holidays
        </a>
      </div>
      {self.barber.isApprentice ? (
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          Your statutory holiday entitlement is tracked in hours.{" "}
          <a href="#holiday-entitlement" className="font-medium text-foreground underline underline-offset-2">
            See your balance in hours
          </a>
          .
        </p>
      ) : (
        <>
          <p className="mt-3 text-2xl font-semibold tabular-nums text-foreground">
            {self.holiday.remaining}
            <span className="text-sm font-normal text-muted-foreground">
              {" "}
              / {suggestedAllowanceLabel(self.holiday.allowance)} left
            </span>
          </p>
          <p className="text-xs text-muted-foreground">{self.holiday.taken} days taken this year</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{NON_APPRENTICE_ALLOWANCE_FOOTNOTE}</p>
        </>
      )}

      {self.holiday.bookings.length > 0 && (
        <div className="mt-4 border-t border-border pt-4">
          {!readOnly && (
            <p className="mb-2 text-xs text-muted-foreground">
              Your holiday bookings — tap Change to move the dates or Cancel to
              free them up. You don&apos;t need to ask anyone.
            </p>
          )}
          <ul className="flex flex-col gap-2">
            {self.holiday.bookings.map((b) => (
              <HolidayBookingRow key={b.id} booking={b} readOnly={readOnly} />
            ))}
          </ul>
        </div>
      )}

      {readOnly ? null : !open ? (
        <Button variant="outline" size="sm" className="mt-4" onClick={() => setOpen(true)}>
          Request holiday
        </Button>
      ) : (
        <form
          action={(fd) =>
            start(async () => {
              setDone(false)
              setDeclined(null)
              setError(null)
              const res = await requestHoliday(fd)
              if (res?.autoDeclined) {
                setDeclined(res.error ?? "That request was automatically declined.")
                setOpen(false)
              } else if (res?.ok) {
                setDone(true)
                setOpen(false)
                setFrom("")
              } else {
                // Keep the form open so the dates can be corrected.
                setError(res?.error ?? "That request couldn't be saved.")
              }
            })
          }
          className="mt-4 flex flex-col gap-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="h-start" className="text-xs">From</Label>
              <Input
                id="h-start"
                name="startDate"
                type="date"
                required
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="text-base"
              />
            </div>
            <div>
              <Label htmlFor="h-end" className="text-xs">To</Label>
              <Input
                id="h-end"
                name="endDate"
                type="date"
                /* Can't choose an end before the start. */
                min={from || undefined}
                className="text-base"
              />
            </div>
          </div>
          {error && (
            <p className="text-xs text-destructive" role="alert">
              {error}
            </p>
          )}
          <Textarea name="reason" placeholder="Optional note" rows={2} className="text-base" />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "Sending…" : "Submit request"}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {done && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-600">
          <CheckCircle2 className="h-3.5 w-3.5" /> Request sent to leadership
        </p>
      )}
      {declined && (
        <div className="mt-3 flex items-start gap-1.5 rounded-md border border-rag-red/30 bg-rag-red/10 p-2.5 text-xs text-rag-red">
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{declined}</span>
        </div>
      )}
    </Card>
  )
}

type HolidayBooking = SelfView["holiday"]["bookings"][number]

function HolidayBookingRow({
  booking,
  readOnly,
}: {
  booking: HolidayBooking
  readOnly: boolean
}) {
  const [pending, start] = useTransition()
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  // Bound to the "New to" picker's min so the end can't precede the start.
  const [newFrom, setNewFrom] = useState(booking.startDate)
  const approved = booking.status === "Approved"
  // Editable only up to the day it starts; once begun it's fixed.
  const locked = isHolidayLocked(booking.startDate)

  return (
    <li className="rounded-md border border-border px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm text-foreground">
          {fmtDate(booking.startDate)}
          {booking.startDate !== booking.endDate && ` → ${fmtDate(booking.endDate)}`}{" "}
          <span className="text-muted-foreground">({booking.days}d)</span>
          <span
            className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-medium ${
              approved
                ? "bg-rag-green/15 text-rag-green"
                : "bg-rag-amber/15 text-rag-amber"
            }`}
          >
            {approved ? "Approved" : "Pending"}
          </span>
        </div>
        {locked ? (
          <span className="text-[11px] font-medium text-muted-foreground">
            Started — fixed
          </span>
        ) : !readOnly && (
          <div className="flex gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 gap-1 px-2 text-xs"
              onClick={() => {
                setEditing((v) => !v)
                setError(null)
                setConfirming(false)
              }}
            >
              <Pencil className="h-3.5 w-3.5" /> Change
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 gap-1 px-2 text-xs text-rag-red hover:text-rag-red"
              disabled={pending}
              onClick={() => {
                if (!confirming) {
                  setConfirming(true)
                  setEditing(false)
                  return
                }
                start(async () => {
                  setError(null)
                  const fd = new FormData()
                  fd.set("id", String(booking.id))
                  const res = await cancelLeave(fd)
                  if (!res?.ok) setError(res?.error ?? "Could not cancel")
                })
              }}
            >
              <Trash2 className="h-3.5 w-3.5" /> {confirming ? "Confirm cancel" : "Cancel"}
            </Button>
          </div>
        )}
      </div>

      {confirming && !editing && (
        <p className="mt-2 text-xs text-muted-foreground">
          {approved
            ? "This will free your days and let someone else book that cover. Tap “Confirm cancel” again to remove it."
            : "Tap “Confirm cancel” again to withdraw this request."}
        </p>
      )}

      {editing && (
        <form
          action={(fd) =>
            start(async () => {
              setError(null)
              fd.set("id", String(booking.id))
              const res = await changeHoliday(fd)
              if (res?.ok) {
                setEditing(false)
              } else {
                setError(res?.error ?? "Could not change these dates")
              }
            })
          }
          className="mt-3 flex flex-col gap-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor={`c-start-${booking.id}`} className="text-xs">New from</Label>
              <Input
                id={`c-start-${booking.id}`}
                name="startDate"
                type="date"
                value={newFrom}
                onChange={(e) => setNewFrom(e.target.value)}
                required
                className="text-base"
              />
            </div>
            <div>
              <Label htmlFor={`c-end-${booking.id}`} className="text-xs">New to</Label>
              <Input
                id={`c-end-${booking.id}`}
                name="endDate"
                type="date"
                defaultValue={booking.endDate}
                /* Can't move the end before the start. */
                min={newFrom || undefined}
                className="text-base"
              />
            </div>
          </div>
          {approved && (
            <p className="text-xs text-muted-foreground">
              Changing an approved holiday cancels it and sends the new dates for approval.
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "Saving…" : "Save new dates"}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Keep as is
            </Button>
          </div>
        </form>
      )}

      {error && (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-rag-red">
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}
    </li>
  )
}

export function SicknessCard({ self, readOnly }: { self: SelfView; readOnly: boolean }) {
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()
  const [done, setDone] = useState(false)

  return (
    <Card id="sickness" className="scroll-mt-24 p-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Thermometer className="h-4 w-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold text-foreground">Sickness</h3>
        </div>
        
      </div>
      <p className="mt-3 text-2xl font-semibold tabular-nums text-foreground">
        {self.sickness.days}
        <span className="text-sm font-normal text-muted-foreground"> days this year</span>
      </p>
      <p className="text-xs text-muted-foreground">Review at 5 days · formal review from 6 days</p>

      {readOnly ? null : !open ? (
        <Button variant="outline" size="sm" className="mt-4" onClick={() => setOpen(true)}>
          Log sickness
        </Button>
      ) : (
        <form
          action={(fd) =>
            start(async () => {
              const res = await logSickness(fd)
              if (res?.ok) {
                setDone(true)
                setOpen(false)
              }
            })
          }
          className="mt-4 flex flex-col gap-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="s-start" className="text-xs">From</Label>
              <Input id="s-start" name="startDate" type="date" required className="text-base" />
            </div>
            <div>
              <Label htmlFor="s-end" className="text-xs">To</Label>
              <Input id="s-end" name="endDate" type="date" className="text-base" />
            </div>
          </div>
          <Textarea name="reason" placeholder="Optional note" rows={2} className="text-base" />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "Saving…" : "Log it"}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {done && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-600">
          <CheckCircle2 className="h-3.5 w-3.5" /> Logged and leadership notified
        </p>
      )}
    </Card>
  )
}

function OneToOneCard({ self }: { self: SelfView }) {
  const next = self.nextOneToOne
  return (
    <Card id="one-to-one" className="scroll-mt-24 p-5">
      <div className="flex items-center gap-2">
        <CalendarDays className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">Monthly 1-2-1</h3>
      </div>
      {next ? (
        <div className="mt-3">
          <p className="text-sm font-medium text-foreground">
            {next.scheduledFor.toLocaleString("en-GB", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </p>
          <p className="text-xs text-muted-foreground">
            Status: {next.status} · a calendar invite was emailed to you
          </p>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          Your next 1-2-1 will be scheduled automatically and emailed to you as a calendar invite.
        </p>
      )}
    </Card>
  )
}

function ThreeSixtyCard({ self, readOnly }: { self: SelfView; readOnly: boolean }) {
  const cycle = self.openCycle
  const [pending, start] = useTransition()
  const [done, setDone] = useState(false)
  const allSubmitted = cycle && cycle.nominees.length === 5

  return (
    <Card id="three-sixty" className="scroll-mt-24 p-5 md:col-span-2">
      <div className="flex items-center gap-2">
        <Users className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">360 Review</h3>
      </div>
      {!cycle ? (
        <p className="mt-3 text-sm text-muted-foreground">
          No 360 cycle is open right now. A new cycle opens each month ahead of your 1-2-1 — you&apos;ll
          nominate 5 reviewers here, and their feedback shapes your PBC review.
        </p>
      ) : allSubmitted && !done ? (
        <div className="mt-3">
          <p className="text-sm text-foreground">
            {readOnly ? "Nominees" : "Your 5 nominees"} for <strong>{cycle.period}</strong> have
            been invited (due {fmtDate(cycle.dueOn)}):
          </p>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {cycle.nominees.map((n) => (
              <li
                key={n.id}
                className="flex items-center justify-between rounded-md border border-border px-3 py-1.5 text-xs"
              >
                <span className="text-foreground">{n.name}</span>
                <span className="text-muted-foreground">{n.status}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : readOnly ? (
        <p className="mt-3 text-sm text-muted-foreground">
          A 360 cycle for <strong>{cycle.period}</strong> is open (due {fmtDate(cycle.dueOn)}).
          {cycle.nominees.length > 0
            ? ` ${cycle.nominees.length}/5 nominees submitted so far.`
            : " No nominees submitted yet."}
        </p>
      ) : (
        <>
          <p className="mt-3 text-sm text-muted-foreground">
            Nominate 5 people to give you 360 feedback for <strong>{cycle.period}</strong> (due{" "}
            {fmtDate(cycle.dueOn)}). They&apos;ll be emailed a link automatically, and their feedback
            feeds into your 1-2-1 and PBC review for the month.
          </p>
          <form
            action={(fd) =>
              start(async () => {
                const res = await submitThreeSixtyNominees(fd)
                if (res?.ok) setDone(true)
              })
            }
            className="mt-4 flex flex-col gap-3"
          >
            <input type="hidden" name="cycleId" value={cycle.id} />
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Input
                  name={`name_${i}`}
                  placeholder={`Reviewer ${i + 1} name`}
                  required
                  className="text-base"
                />
                <Input
                  name={`email_${i}`}
                  type="email"
                  placeholder="email@example.com"
                  required
                  className="text-base"
                />
              </div>
            ))}
            <div>
              <Button type="submit" size="sm" disabled={pending}>
                {pending ? "Sending invites…" : "Submit 5 nominees"}
              </Button>
            </div>
          </form>
        </>
      )}
      {done && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-600">
          <CheckCircle2 className="h-3.5 w-3.5" /> Nominees invited
        </p>
      )}
    </Card>
  )
}
