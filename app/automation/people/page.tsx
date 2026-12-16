import Link from "next/link"
import { requireUser } from "@/lib/access"
import { canSeePeopleRhythm } from "@/lib/ownership-shared"
import { getPeopleRhythm, londonToday } from "@/lib/automation"
import { AutomationFrame, Pill, Empty, fmtDate } from "@/components/automation/frame"

export const metadata = { title: "People rhythm" }

const TONE = { done: "good", due: "warn", overdue: "bad", "not-set": "muted" } as const

export default async function PeopleRhythmPage() {
  const user = await requireUser()
  const allowed = canSeePeopleRhythm(user)
  const rows = allowed ? await getPeopleRhythm(londonToday()) : []

  return (
    <AutomationFrame
      user={user}
      allowed={allowed}
      title="People rhythm"
      subtitle="Item 10. 1-2-1s every 28 days, 360 cycles, learning reviews every 90 days and holiday balances, from the existing 1-2-1, learning and holiday records."
      reason="People rhythm is for HR and Cosmin."
    >
      {rows.length === 0 ? <Empty>No active people.</Empty> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="text-left text-muted-foreground"><th className="py-1">Person</th><th>1-2-1</th><th>360</th><th>Learning</th><th>Holiday</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.barberId} className="border-t border-border align-top">
                  <td className="py-2 pr-2">
                    <Link href={`/learning/plans/${r.barberId}`} className="font-medium underline">{r.name}</Link>
                    <div className="text-xs text-muted-foreground">{r.siteName ?? ""}{r.manager ? ` · ${r.manager}` : ""}</div>
                  </td>
                  {(["1-2-1", "360", "learning", "holiday"] as const).map((area) => {
                    const l = r.lines.find((x) => x.area === area)
                    return (
                      <td key={area} className="py-2 pr-2">
                        {l ? (
                          <div className="flex flex-col gap-1">
                            <Pill tone={TONE[l.state]}>{l.state}</Pill>
                            <span className="text-xs text-muted-foreground">{l.detail}{l.dueOn ? ` · due ${fmtDate(l.dueOn)}` : ""} · {l.owner}</span>
                          </div>
                        ) : "—"}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AutomationFrame>
  )
}
