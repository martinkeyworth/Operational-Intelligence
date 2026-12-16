import { requireUser } from "@/lib/access"
import { isHr } from "@/lib/ownership-shared"
import { getWeekCloseBoard, londonToday } from "@/lib/automation"
import { addDays, closeChase, missingItems } from "@/lib/weekly-close-shared"
import { weekEndingFor } from "@/lib/rota-shared"
import { AutomationFrame, Section, Pill, Empty, fmtDate, inputCls } from "@/components/automation/frame"
import { ActionForm } from "@/components/automation/action-form"
import { closeWeek, reopenWeek } from "../actions"

export const metadata = { title: "Weekly apprentice close" }

export default async function WeekClosePage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const user = await requireUser()
  const allowed = isHr(user)
  const today = londonToday()
  const { week } = await searchParams
  const weekEnding = week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? weekEndingFor(week) : weekEndingFor(addDays(today, -7))
  const board = allowed ? await getWeekCloseBoard(weekEnding) : { ready: false, rows: [] }

  return (
    <AutomationFrame
      user={user}
      allowed={allowed}
      title="Weekly apprentice close"
      subtitle={`Item 2. Week ending ${fmtDate(weekEnding)}. A week can only be closed when nothing is missing, unless HR overrides with a reason.`}
      reason="Closing apprentice weeks is HR only."
    >
      <form className="flex flex-wrap items-end gap-2 text-sm">
        <label className="flex flex-col gap-1">
          <span>Week ending (Saturday)</span>
          <input type="date" name="week" defaultValue={weekEnding} className={inputCls} />
        </label>
        <button className="h-9 rounded-md border border-border px-3 hover:bg-muted">Show</button>
      </form>

      <Section title={`Apprentices (${board.rows.length})`}>
        {board.rows.length === 0 ? (
          <Empty>No active apprentices.</Empty>
        ) : (
          <ul className="flex flex-col gap-3">
            {board.rows.map((r) => {
              const missing = missingItems(r.items)
              return (
                <li key={r.barberId} className="flex flex-col gap-3 rounded-md border border-border bg-card p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{r.name}</span>
                    <span className="text-sm text-muted-foreground">{r.siteName ?? ""}</span>
                    {r.close?.status === "closed" ? (
                      <Pill tone="good">Closed by {r.close.closedByName} {fmtDate(r.close.closedAt)}{r.close.overrideReason ? " (override)" : ""}</Pill>
                    ) : missing.length ? (
                      <Pill tone="warn">{missing.length} missing</Pill>
                    ) : (
                      <Pill tone="good">Ready to close</Pill>
                    )}
                  </div>
                  <ul className="grid gap-1 text-sm md:grid-cols-2">
                    {r.items.map((i) => {
                      const chase = i.state === "missing" ? closeChase(i, today) : "none"
                      return (
                        <li key={i.key} className="flex flex-wrap items-baseline gap-2">
                          <Pill tone={i.state === "done" ? "good" : i.state === "na" ? "muted" : chase === "escalate" ? "bad" : "warn"}>
                            {i.state === "na" ? "n/a" : i.state}
                          </Pill>
                          <span>{i.label}</span>
                          <span className="text-muted-foreground">
                            {i.owner} · due {fmtDate(i.dueOn)}{chase !== "none" ? ` · ${chase}` : ""}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                  {r.close?.status === "closed" ? (
                    <ActionForm action={reopenWeek} label="Reopen week" variant="outline" className="max-w-md">
                      <input type="hidden" name="id" value={r.close.id} />
                      <input name="reason" required placeholder="Reason for reopening" className={inputCls} />
                    </ActionForm>
                  ) : (
                    <ActionForm action={closeWeek} label={missing.length ? "Close with HR override" : "Close week"} className="max-w-md">
                      <input type="hidden" name="barberId" value={r.barberId} />
                      <input type="hidden" name="weekEnding" value={weekEnding} />
                      {missing.length > 0 && (
                        <input name="overrideReason" required placeholder="Override reason (audited)" className={inputCls} />
                      )}
                    </ActionForm>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Section>
    </AutomationFrame>
  )
}
