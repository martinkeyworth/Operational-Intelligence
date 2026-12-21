import Link from "next/link"
import type { RotaDay } from "@/lib/rota"

export type RotaGridRow = { barberId: number; name: string; siteName: string; days: RotaDay[] }

const SHORT_DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

function cellText(day: RotaDay): { text: string; working: boolean } {
  if (day.leave === "holiday") return { text: "Holiday", working: false }
  if (day.leave === "sickness") return { text: "Sick", working: false }
  if (day.shift && day.shiftMins > 0) return { text: `${day.shift.start}–${day.shift.end}`, working: true }
  if (day.source === "none") return { text: "—", working: false }
  return { text: "Off", working: false }
}

export function RotaGrid({ rows, weekEnding }: { rows: RotaGridRow[]; weekEnding: string }) {
  const bySite = new Map<string, RotaGridRow[]>()
  for (const r of rows) bySite.set(r.siteName, [...(bySite.get(r.siteName) ?? []), r])

  return (
    <div className="flex flex-col gap-6">
      {Array.from(bySite.entries()).map(([site, people]) => (
        <section key={site} aria-labelledby={`site-${site}`} className="flex flex-col gap-2">
          <h3 id={`site-${site}`} className="text-sm font-semibold text-foreground">
            {site}
          </h3>
          <div className="table-scroll rounded-lg border border-border bg-card">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">
                Who works which days at {site}, week ending {weekEnding}
              </caption>
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th scope="col" className="px-3 py-2 font-medium">
                    Person
                  </th>
                  {SHORT_DAY.map((d) => (
                    <th key={d} scope="col" className="px-2 py-2 text-center font-medium">
                      {d}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {people.map((p) => (
                  <tr key={p.barberId} className="border-b border-border last:border-0">
                    <th scope="row" className="px-3 py-2 text-left font-medium">
                      <Link href={`/people/rota?barber=${p.barberId}&week=${weekEnding}`} className="text-foreground hover:underline">
                        {p.name}
                      </Link>
                    </th>
                    {p.days.map((day) => {
                      const c = cellText(day)
                      return (
                        <td key={day.date} className="px-1 py-1.5 text-center">
                          <span
                            className={`inline-flex min-h-9 w-full items-center justify-center rounded-md px-1 font-mono text-xs ${
                              c.working ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                            }`}
                          >
                            {c.text}
                          </span>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  )
}
