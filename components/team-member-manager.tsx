"use client"

import { useState, useTransition } from "react"
import { NON_APPRENTICE_ALLOWANCE_FOOTNOTE, NON_APPRENTICE_ALLOWANCE_LABEL } from "@/lib/holiday-shared"
import { useRouter } from "next/navigation"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import { RagDot } from "@/components/rag"
import { XCircle } from "lucide-react"
import { BarberRtbChart } from "@/components/barber-rtb-chart"
import {
  linkBarberUser,
  setManager,
  updateBarberProfile,
  decideLeave,
  scheduleOneToOneNow,
  rescheduleOneToOneNow,
  completeOneToOne,
  openThreeSixtyCycle,
} from "@/app/admin/team/actions"
import { cancelLeave } from "@/app/team/actions"
import { isHolidayLocked } from "@/lib/format"
import { AttestationField } from "@/components/attestation-field"
import type { getTeamMemberDetail } from "@/lib/team"

type Detail = NonNullable<Awaited<ReturnType<typeof getTeamMemberDetail>>>
type UserOpt = { id: string; name: string; email: string }

function fmtDate(iso: string) {
  return new Date(iso + "T00:00:00").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

/** True when a holiday request gives under one month's (30 days') notice —
 *  measured from when it was requested to the holiday start date. */
function isShortNotice(requestedAt: string | Date, startDate: string): boolean {
  const req = new Date(requestedAt)
  req.setHours(0, 0, 0, 0)
  const start = new Date(startDate + "T00:00:00")
  const days = Math.round((start.getTime() - req.getTime()) / (1000 * 60 * 60 * 24))
  return days < 30
}

export function TeamMemberManager({
  detail,
  users,
  calendarEnabled = false,
}: {
  detail: Detail
  users: UserOpt[]
  calendarEnabled?: boolean
}) {
  const { self } = detail
  const router = useRouter()
  const [pending, start] = useTransition()
  const [cycleMsg, setCycleMsg] = useState<string | null>(null)
  const [leaveError, setLeaveError] = useState<string | null>(null)
  const openCycle = self.openCycle
  const run = (fn: () => Promise<unknown>) => start(async () => {
    await fn()
    router.refresh()
  })
  // Approvals can be blocked by the site's concurrent time-off cap; capture the
  // reason so the manager sees why an approve didn't go through.
  const decideAndReport = (fd: FormData) =>
    start(async () => {
      setLeaveError(null)
      const res = (await decideLeave(fd)) as { ok: boolean; error?: string }
      if (res && res.ok === false && res.error) setLeaveError(res.error)
      router.refresh()
    })

  const pendingLeave = detail.recentLeave.filter(
    (l) => l.kind === "holiday" && l.status === "Pending",
  )
  const todayIso = new Date().toISOString().slice(0, 10)
  const approvedLeave = detail.recentLeave.filter(
    (l) => l.kind === "holiday" && l.status === "Approved" && l.endDate >= todayIso,
  )
  const cancelApproved = (id: number) =>
    start(async () => {
      setLeaveError(null)
      const fd = new FormData()
      fd.set("id", String(id))
      const res = (await cancelLeave(fd)) as { ok: boolean; error?: string }
      if (res && res.ok === false && res.error) setLeaveError(res.error)
      router.refresh()
    })

  return (
    <div className="space-y-4">
      {/* Snapshot */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Holiday left</p>
          {self.barber.isApprentice ? (
            <p className="mt-1 text-sm leading-relaxed text-foreground">
              Statutory entitlement in hours — see HR · Apprentice holiday.
            </p>
          ) : (
            <>
              <p className="mt-1 flex items-center gap-2 text-xl font-semibold text-foreground">
                <RagDot rag={self.holiday.rag} /> {self.holiday.remaining}/{self.holiday.allowance}d
                <span className="text-xs font-normal text-muted-foreground">{NON_APPRENTICE_ALLOWANCE_LABEL}</span>
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{NON_APPRENTICE_ALLOWANCE_FOOTNOTE}</p>
            </>
          )}
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Sickness (year)</p>
          <p className="mt-1 flex items-center gap-2 text-xl font-semibold text-foreground">
            <RagDot rag={self.sickness.rag} /> {self.sickness.days}d
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Apprentice gate</p>
          <p className="mt-1 flex items-center gap-2 text-xl font-semibold text-foreground">
            {self.apprentice ? (
              <>
                <RagDot rag={self.apprentice.rag} />
                {self.apprentice.pastGate ? "Past" : `${self.apprentice.daysToGate}d`}
              </>
            ) : (
              <span className="text-base font-normal text-muted-foreground">N/A</span>
            )}
          </p>
        </Card>
      </div>

      {/* RTB chart */}
      <Card className="p-5">
        <h3 className="text-sm font-semibold text-foreground">Weekly takings vs £500 RTB</h3>
        <div className="mt-3">
          <BarberRtbChart data={self.takings} />
        </div>
      </Card>

      {/* Link login + manager + profile */}
      <Card className="space-y-5 p-5">
        <h3 className="text-sm font-semibold text-foreground">Profile &amp; access</h3>

        <form
          action={(fd) => run(() => linkBarberUser(fd))}
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
        >
          <input type="hidden" name="barberId" value={self.barber.id} />
          <div className="flex-1">
            <Label htmlFor="link" className="text-xs">Linked login (so they see their own data)</Label>
            <select
              key={`${self.barber.id}-${detail.userId ?? ""}`}
              id="link"
              name="userId"
              defaultValue={detail.userId ?? ""}
              className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-base"
            >
              <option value="">— Not linked —</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.email})
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" size="sm" variant="outline" disabled={pending}>
            Save link
          </Button>
        </form>

        <form
          action={(fd) => run(() => setManager(fd))}
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
        >
          <input type="hidden" name="barberId" value={self.barber.id} />
          <div className="flex-1">
            <Label htmlFor="mgr" className="text-xs">1-2-1 manager</Label>
            <select
              key={`${self.barber.id}-${detail.managerUserId ?? ""}`}
              id="mgr"
              name="managerUserId"
              defaultValue={detail.managerUserId ?? ""}
              className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-base"
            >
              <option value="">— No manager —</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" size="sm" variant="outline" disabled={pending}>
            Save manager
          </Button>
        </form>

        <form
          key={`${self.barber.id}-${self.barber.role}-${self.barber.isApprentice}`}
          action={(fd) => run(() => updateBarberProfile(fd))}
          className="space-y-3"
        >
          <input type="hidden" name="barberId" value={self.barber.id} />
          <div>
            <Label htmlFor="role" className="text-xs">Role / title</Label>
            <select
              id="role"
              name="role"
              defaultValue={self.barber.role}
              className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-base"
            >
              {[
                "Manager",
                "Assistant Manager",
                "Senior Barber",
                "Barber",
                "Junior Barber",
                "Apprentice",
              ].map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
              {/* Preserve any legacy value not in the list above */}
              {![
                "Manager",
                "Assistant Manager",
                "Senior Barber",
                "Barber",
                "Junior Barber",
                "Apprentice",
              ].includes(self.barber.role) && (
                <option value={self.barber.role}>{self.barber.role}</option>
              )}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="start" className="text-xs">Start date</Label>
              <Input
                id="start"
                name="startDate"
                type="date"
                defaultValue={self.barber.startDate ?? ""}
                className="text-base"
              />
            </div>
            <div>
              <Label htmlFor="allow" className="text-xs">Holiday allowance (days *suggested, non-apprentices)</Label>
              <Input
                id="allow"
                name="holidayAllowance"
                type="number"
                min={0}
                defaultValue={detail.holidayAllowance}
                className="text-base"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <Checkbox name="isApprentice" defaultChecked={self.barber.isApprentice} />
            Apprentice (rota, hours, wages and HR compliance)
          </label>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Choosing the &quot;Apprentice&quot; title ticks this automatically when you save.
          </p>
          <Button type="submit" size="sm" disabled={pending}>
            Save profile
          </Button>
        </form>
      </Card>

      {/* Pending holiday approvals */}
      {pendingLeave.length > 0 && (
        <Card className="space-y-3 p-5">
          <h3 className="text-sm font-semibold text-foreground">Holiday requests to review</h3>
          <p className="text-xs text-muted-foreground">
            Limit: {self.holiday.siteHolidayCap === 1
              ? "1 person off at a time at this shop"
              : `${self.holiday.siteHolidayCap} people off at a time at this shop`}
            . Approvals that would exceed it are blocked.
          </p>
          {leaveError && (
            <div className="flex items-start gap-1.5 rounded-md border border-rag-red/30 bg-rag-red/10 p-2.5 text-xs text-rag-red">
              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{leaveError}</span>
            </div>
          )}
          {pendingLeave.map((l) => (
            <div
              key={l.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2"
            >
              <span className="flex flex-wrap items-center gap-2 text-sm text-foreground">
                <span>
                  {fmtDate(l.startDate)} → {fmtDate(l.endDate)}{" "}
                  <span className="text-muted-foreground">({l.days}d)</span>
                  {l.reason ? <span className="text-muted-foreground"> · {l.reason}</span> : null}
                </span>
                {isShortNotice(l.createdAt, l.startDate) && (
                  <Badge
                    variant="outline"
                    className="border-rag-amber/40 bg-rag-amber/15 text-rag-amber"
                  >
                    Short notice — exception
                  </Badge>
                )}
              </span>
              <div className="flex gap-2">
                <form action={decideAndReport} className="flex flex-col gap-2">
                  <input type="hidden" name="id" value={l.id} />
                  <input type="hidden" name="decision" value="approve" />
                  <AttestationField />
                  <Button type="submit" size="sm" disabled={pending} className="w-full sm:w-fit">Approve</Button>
                </form>
                <form action={(fd) => run(() => decideLeave(fd))}>
                  <input type="hidden" name="id" value={l.id} />
                  <input type="hidden" name="decision" value="decline" />
                  <Button type="submit" size="sm" variant="ghost" disabled={pending}>
                    Decline
                  </Button>
                </form>
              </div>
            </div>
          ))}
        </Card>
      )}

      {/* Upcoming approved holiday — cancellable by the manager */}
      {approvedLeave.length > 0 && (
        <Card className="space-y-3 p-5">
          <h3 className="text-sm font-semibold text-foreground">Upcoming approved holiday</h3>
          <p className="text-xs text-muted-foreground">
            Cancelling frees the day allowance and the shop&apos;s cover slot, and removes the
            shared-calendar entry.
          </p>
          {leaveError && pendingLeave.length === 0 && (
            <div className="flex items-start gap-1.5 rounded-md border border-rag-red/30 bg-rag-red/10 p-2.5 text-xs text-rag-red">
              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{leaveError}</span>
            </div>
          )}
          {approvedLeave.map((l) => (
            <div
              key={l.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2"
            >
              <span className="text-sm text-foreground">
                {fmtDate(l.startDate)} → {fmtDate(l.endDate)}{" "}
                <span className="text-muted-foreground">({l.days}d)</span>
              </span>
              {isHolidayLocked(l.startDate) ? (
                <span className="text-[11px] font-medium text-muted-foreground">
                  Started — fixed
                </span>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-rag-red hover:text-rag-red"
                  disabled={pending}
                  onClick={() => cancelApproved(l.id)}
                >
                  Cancel holiday
                </Button>
              )}
            </div>
          ))}
        </Card>
      )}

      {/* Cadences: 1-2-1 + 360 */}
      <Card className="space-y-4 p-5">
        <h3 className="text-sm font-semibold text-foreground">Cadences</h3>

        <form
          action={(fd) => run(() => scheduleOneToOneNow(fd))}
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
        >
          <input type="hidden" name="barberId" value={self.barber.id} />
          <div className="flex-1">
            <Label htmlFor="when" className="text-xs">
              {calendarEnabled
                ? `Schedule next 1-2-1 (creates a Google Calendar event for ${self.barber.name.split(" ")[0]} & manager on the shared LTZ calendar)`
                : `Schedule next 1-2-1 (emails an .ics invite to ${self.barber.name.split(" ")[0]} & manager)`}
            </Label>
            <Input id="when" name="scheduledFor" type="datetime-local" className="text-base" />
          </div>
          <Button type="submit" size="sm" disabled={pending}>Schedule</Button>
        </form>

        <div className="rounded-md border border-border p-3">
          <p className="text-xs font-medium text-muted-foreground">360 feedback cycle</p>
          {openCycle ? (
            <p className="mt-1 text-sm text-foreground">
              Open for <strong>{openCycle.period}</strong> · {openCycle.nominees.length}/5 nominees ·{" "}
              {openCycle.nominees.filter((n) => n.status === "Completed").length} responded
            </p>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">
              No open cycle. One opens automatically each month ahead of the 1-2-1; use this only to open
              one early.
            </p>
          )}
          <form
            className="mt-2"
            action={(fd) =>
              start(async () => {
                const res = await openThreeSixtyCycle(fd)
                setCycleMsg(
                  res?.alreadyOpen
                    ? `A 360 cycle for ${res.period} is already open.`
                    : res?.ok
                      ? `360 cycle opened for ${res.period}. The barber can nominate 5 reviewers in their Team Area.`
                      : "Could not open a 360 cycle.",
                )
                router.refresh()
              })
            }
          >
            <input type="hidden" name="barberId" value={self.barber.id} />
            <Button type="submit" size="sm" variant="outline" disabled={pending || Boolean(openCycle)}>
              {openCycle ? "360 cycle already open" : "Open 360 cycle now"}
            </Button>
          </form>
          {cycleMsg ? <p className="mt-2 text-xs text-muted-foreground">{cycleMsg}</p> : null}
        </div>

        {detail.oneToOneHistory.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Recent 1-2-1s</p>
            {detail.oneToOneHistory.map((o) => (
              <div
                key={o.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm"
              >
                <span className="text-foreground">
                  {new Date(o.scheduledFor).toLocaleString("en-GB", {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
                <div className="flex items-center gap-2">
                  <Badge variant="secondary" className="text-[10px]">{o.status}</Badge>
                  {o.googleEventId && <RsvpBadge barber={o.barberResponse} manager={o.managerResponse} />}
                  {o.status === "Scheduled" && (
                    <>
                      <form
                        action={(fd) => run(() => rescheduleOneToOneNow(fd))}
                        className="flex items-center gap-1.5"
                        title="Move this 1-2-1 to a new date/time"
                      >
                        <input type="hidden" name="id" value={o.id} />
                        <Input
                          name="scheduledFor"
                          type="datetime-local"
                          required
                          aria-label="New date and time"
                          className="h-8 w-[13.5rem] text-sm"
                        />
                        <Button type="submit" size="sm" variant="outline" disabled={pending}>
                          Move
                        </Button>
                      </form>
                      <form action={(fd) => run(() => completeOneToOne(fd))}>
                        <input type="hidden" name="id" value={o.id} />
                        <Button type="submit" size="sm" variant="ghost" disabled={pending}>
                          Mark done
                        </Button>
                      </form>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}

/** Compact badge summarising Google Calendar RSVP for a 1-2-1. */
function RsvpBadge({ barber, manager }: { barber: string; manager: string }) {
  const label = (s: string) =>
    s === "accepted" ? "Accepted" : s === "declined" ? "Declined" : s === "tentative" ? "Maybe" : "No reply"
  // Worst-case headline: a decline shows red; both accepted shows green.
  const both = [barber, manager]
  const variant: "default" | "secondary" | "destructive" | "outline" = both.includes("declined")
    ? "destructive"
    : both.every((s) => s === "accepted")
      ? "default"
      : "outline"
  return (
    <Badge variant={variant} className="text-[10px]" title={`Barber: ${label(barber)} · Manager: ${label(manager)}`}>
      RSVP: {label(barber)}/{label(manager)}
    </Badge>
  )
}
