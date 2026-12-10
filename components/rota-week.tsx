import { fmtMins, fmtShortDay } from "@/lib/rota-shared"
import type { RotaDay } from "@/lib/rota"

function DayStatus({ day }: { day: RotaDay }) {
  if (day.leave === "holiday")
    return <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">Holiday</span>
  if (day.leave === "sickness")
    return <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">Sick</span>
  if (!day.shift) return <span className="text-sm text-muted-foreground">Day off</span>
  return (
    <span className="font-mono text-sm font-semibold text-foreground">
      {day.shift.start}–{day.shift.end}
    </span>
  )
}

export function RotaWeek({ days, totalPaidMins }: { days: RotaDay[]; totalPaidMins: number }) {
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
        {days.map((day) => (
          <li key={day.date} className="flex flex-col gap-1 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-foreground">{fmtShortDay(day.date)}</span>
              <DayStatus day={day} />
            </div>
            {(day.shiftMins > 0 || day.source === "change") && (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {day.shiftMins > 0 ? (
                  <span>
                    {fmtMins(day.breakMins)} unpaid break · {fmtMins(day.paidMins)} paid
                  </span>
                ) : (
                  <span />
                )}
                {day.source === "change" && (
                  <span className="text-primary">One-off change{day.changeReason ? `: ${day.changeReason}` : ""}</span>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="flex items-center justify-between px-1 text-sm">
        <span className="text-muted-foreground">Paid hours this week</span>
        <span className="font-mono font-semibold text-foreground">{fmtMins(totalPaidMins)}</span>
      </p>
    </div>
  )
}
