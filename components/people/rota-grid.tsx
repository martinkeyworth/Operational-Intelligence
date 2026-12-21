import Link from "next/link"
import type { RotaDay } from "@/lib/rota"
import { rotaCell, type RotaCellKind } from "@/lib/people-tab-shared"

export type RotaGridRow = {
  barberId: number
  name: string
  role: string
  hasRota: boolean
  days: RotaDay[]
  recordHref: string
  editHref: string | null
}

const SHORT_DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

const CELL_STYLE: Record<RotaCellKind, string> = {
  working: "bg-primary text-primary-foreground",
  off: "bg-muted text-muted-foreground",
  holiday: "bg-secondary text-secondary-foreground",
  sick: "bg-secondary text-secondary-foreground",
  "not-scheduled": "border border-dashed border-border text-muted-foreground",
}

export function RotaGrid({
  sites,
  weekEnding,
}: {
  sites: { site: string; rows: RotaGridRow[] }[]
  weekEnding: string
}) {
  if (sites.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
        No active people to show.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      {sites.map(({ site, rows }) => {
        const headingId = `site-${site.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`
        const scheduled = rows.filter((r) => r.hasRota).length
        return (
          <section key={site} aria-labelledby={headingId} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 id={headingId} className="text-sm font-semibold text-foreground">
                {site}
              </h3>
              <p className="text-xs text-muted-foreground">
                {rows.length} {rows.length === 1 ? "person" : "people"} · {scheduled} with a rota
              </p>
            </div>
            <div className="table-scroll rounded-lg border border-border bg-card">
              <table className="w-full min-w-[760px] text-sm">
                <caption className="sr-only">
                  Who works which days at {site}, week ending {weekEnding}
                </caption>
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th scope="col" className="px-3 py-2 font-medium">
                      Person
                    </th>
                    {SHORT_DAY.map((d) => (
                      <th key={d} scope="col" className="px-1 py-2 text-center font-medium">
                        {d}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.barberId} className="border-b border-border last:border-0">
                      <th scope="row" className="px-3 py-2 text-left align-middle font-medium">
                        <div className="flex flex-col gap-0.5">
                          <Link href={p.recordHref} className="text-foreground hover:underline">
                            {p.name}
                          </Link>
                          <span className="text-xs font-normal text-muted-foreground">
                            {p.role}
                            {!p.hasRota && " · no rota pattern"}
                          </span>
                          {p.editHref && (
                            <Link href={p.editHref} className="text-xs font-normal text-primary hover:underline">
                              Open rota
                            </Link>
                          )}
                        </div>
                      </th>
                      {p.days.map((day, i) => {
                        const c = rotaCell(day)
                        const label = `${p.name}, ${SHORT_DAY[i]}: ${c.text}`
                        const chip = (
                          <span
                            className={`inline-flex min-h-9 w-full items-center justify-center rounded-md px-1 text-center text-xs leading-tight ${CELL_STYLE[c.kind]} ${
                              c.kind === "working" ? "font-mono" : ""
                            }`}
                          >
                            {c.text}
                          </span>
                        )
                        return (
                          <td key={day.date} className="px-1 py-1.5 text-center">
                            {p.editHref ? (
                              <Link href={p.editHref} aria-label={`${label}. Open rota`} className="block rounded-md hover:opacity-80">
                                {chip}
                              </Link>
                            ) : (
                              <span aria-label={label} className="block">
                                {chip}
                              </span>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )
      })}
    </div>
  )
}
