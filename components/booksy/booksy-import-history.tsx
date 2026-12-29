import { BOOKSY_IMPORT_LABEL, formatMinutes, penceToPounds } from "@/lib/booksy/import-shared"
import { ukDate } from "@/lib/people/registration-shared"

type Row = {
  id: number
  siteId: number
  weekEnding: string
  staffName: string
  barberId: number | null
  completedServiceValuePence: number
  completedCount: number
  visitMinutes: number | null
  workingMinutes: number | null
  importedByName: string
  importedAt: Date
}

const ukDateTime = (d: Date) =>
  d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  })

/** Read-only list of Booksy import rows, grouped by site and week. */
export function BooksyImportHistory({
  rows,
  sites,
  title = "Recent imports",
}: {
  rows: Row[]
  sites: { id: number; name: string }[]
  title?: string
}) {
  const siteName = new Map(sites.map((s) => [s.id, s.name]))
  const groups = new Map<string, Row[]>()
  for (const r of rows) {
    const k = `${r.siteId}|${r.weekEnding}`
    groups.set(k, [...(groups.get(k) ?? []), r])
  }

  return (
    <section aria-labelledby="booksy-history" className="flex flex-col gap-3">
      <h2 id="booksy-history" className="text-sm font-semibold text-foreground">
        {title}
      </h2>
      {groups.size === 0 && <p className="text-sm text-muted-foreground">No Booksy imports yet.</p>}
      {Array.from(groups.values()).map((g) => {
        const first = g[0]
        return (
          <div key={`${first.siteId}-${first.weekEnding}`} className="rounded-lg border border-border bg-card p-4">
            <div className="flex flex-col gap-1 text-sm sm:flex-row sm:items-baseline sm:justify-between">
              <p className="font-medium text-foreground">
                {siteName.get(first.siteId) ?? `Site ${first.siteId}`} · week ending {ukDate(first.weekEnding)}
              </p>
              <p className="text-xs text-muted-foreground">
                {BOOKSY_IMPORT_LABEL} · imported by {first.importedByName}, {ukDateTime(new Date(first.importedAt))}
              </p>
            </div>
            <ul className="mt-2 flex flex-col divide-y divide-border text-sm">
              {g.map((r) => (
                <li key={r.id} className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                  <span className="text-foreground">
                    {r.staffName}
                    {r.barberId === null && <span className="text-muted-foreground"> (not matched to an app record)</span>}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {penceToPounds(r.completedServiceValuePence)} from {r.completedCount} completed · visit{" "}
                    {formatMinutes(r.visitMinutes)} of {formatMinutes(r.workingMinutes)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </section>
  )
}
