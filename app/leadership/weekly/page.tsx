import Link from "next/link"
import { requireUser } from "@/lib/access"
import { BRAND_LABEL, BUCKETS, inFilter, parseBrandFilter, type BrandBucket } from "@/lib/brands/brand-shared"
import { loadLeadershipRollup } from "@/lib/leadership/rollup"
import {
  COMPLETENESS_LABEL,
  SECTIONS,
  exceptionsByOwner,
  inputById,
  needsAttention,
  parseWeek,
  statusForBrand,
} from "@/lib/leadership/rollup-shared"
import { FeedsFrame, Section, StatusPill } from "@/components/feeds/frame"
import { BoardCloseException } from "@/components/board-close-exception"
import { loadBoardClose } from "@/lib/board-close"
import { COO_EMAIL } from "@/lib/access-types"
import { loadWeekVarianceSummary } from "@/lib/takings-variance"
import { TakingsVarianceClose } from "@/components/takings-variance-close"
import { OverrideFlagBadge } from "@/components/override-flag-badge"

export const metadata = { title: "Weekly leadership view" }
export const dynamic = "force-dynamic"

const fmtAsOf = (v: string | null) =>
  v ? new Date(v).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" }) : "No records"

export default async function LeadershipWeeklyPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string; brand?: string }>
}) {
  const user = await requireUser()
  const allowed = user.canViewDashboard
  const sp = await searchParams
  const week = parseWeek(sp.week, new Date().toISOString().slice(0, 10))
  const brand = parseBrandFilter(sp.brand)
  const [data, close, variances] = allowed
    ? await Promise.all([loadLeadershipRollup(week), loadBoardClose(week), loadWeekVarianceSummary(week)])
    : [null, null, []]
  const statuses = data ? data.statuses.map((s) => statusForBrand(s, brand)) : []
  const owners = exceptionsByOwner(statuses)
  const href = (b: BrandBucket | "all") => `/leadership/weekly?week=${week}${b === "all" ? "" : `&brand=${b}`}`

  return (
    <FeedsFrame
      user={user}
      allowed={allowed}
      active="/leadership/weekly"
      title={`Weekly leadership view · w/e ${week}`}
      subtitle="Every figure is derived from app records or connected feeds with its owner, source and as-of time. Nothing here is typed by hand; commentary is shown separately."
    >
      {data && (
        <>
          <nav aria-label="Brand filter" className="flex flex-wrap gap-2">
            {(["all", ...BUCKETS] as const).map((b) => (
              <Link
                key={b}
                href={href(b)}
                aria-current={brand === b ? "page" : undefined}
                className={`rounded-md border px-3 py-1.5 text-sm ${brand === b ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:bg-muted"}`}
              >
                {b === "all" ? "All brands" : BRAND_LABEL[b]}
              </Link>
            ))}
          </nav>

          {close?.exception && (
            <BoardCloseException
              exception={close.exception}
              gate={close.gate}
              acceptance={close.acceptance}
              canAccept={user.email.toLowerCase() === COO_EMAIL}
            />
          )}

          {close && close.exceptionFlags.length > 0 && (
            <Section
              title="Confirmed with exceptions — COO override"
              description="These site weeks feed the close and board report, but stay red-flagged until the site manager confirms the week."
            >
              <ul className="flex flex-col gap-2">
                {close.exceptionFlags.map((f) => (
                  <li key={f.key} className="flex flex-col gap-1 rounded-md border border-destructive bg-destructive/10 px-3 py-2">
                    <OverrideFlagBadge />
                    <p className="text-sm font-medium text-foreground">{f.label}</p>
                    <p className="text-xs leading-relaxed text-muted-foreground">{f.detail}</p>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section
            title="Explained takings variances"
            description="Where a barber's RTB differs from the RTB due, the reasons they gave, totalled by reason for each site."
          >
            <TakingsVarianceClose sites={variances} />
          </Section>

          {data.issues.length > 0 && (
            <Section title="Roll-up integrity problems" description="Inputs that are missing, duplicated or without provenance.">
              <ul className="flex flex-col gap-1 text-sm text-destructive">
                {data.issues.map((i) => (
                  <li key={`${i.input}-${i.problem}`}>{`${i.input}: ${i.problem}`}</li>
                ))}
              </ul>
            </Section>
          )}

          <Section title="Missing or stale inputs by owner" description="Exceptions first. Each links to the records behind it.">
            {owners.length === 0 ? (
              <p className="text-sm text-muted-foreground">Every expected input is in for this week.</p>
            ) : (
              <div className="flex flex-col gap-4">
                {owners.map((o) => (
                  <div key={o.owner.email} className="flex flex-col gap-2">
                    <h3 className="text-sm font-semibold text-foreground">{o.owner.name}</h3>
                    <ul className="flex flex-col gap-2">
                      {o.inputs.map(({ def, status }) => (
                        <li key={def.id} className="flex flex-col gap-1 rounded-md border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
                          <Link href={def.drillHref} className="text-sm text-foreground underline-offset-4 hover:underline">
                            {`${def.label}: ${status.entered} of ${status.expected} ${def.unit}`}
                          </Link>
                          <StatusPill status={status.completeness} label={COMPLETENESS_LABEL[status.completeness]} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </Section>

          <Section title="Overdue, escalated and decisions" description="From My actions ageing and RAID.">
            {data.exceptions.filter((e) => inFilter(e.bucket, brand)).length === 0 ? (
              <p className="text-sm text-muted-foreground">None this week.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {data.exceptions
                  .filter((e) => inFilter(e.bucket, brand))
                  .map((e, i) => (
                    <li key={`${e.href}-${i}`} className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
                      <Link href={e.href} className="text-sm text-foreground hover:underline">{e.label}</Link>
                      <StatusPill status={e.kind} label={e.kind} />
                    </li>
                  ))}
              </ul>
            )}
          </Section>

          <Section title="Movement vs previous week" description={`Compared with w/e ${data.previousWeekEnding}. Derived figures only.`}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Measure</th>
                    <th className="py-2 pr-4 font-medium">Brand</th>
                    <th className="py-2 pr-4 font-medium">This week</th>
                    <th className="py-2 pr-4 font-medium">Previous</th>
                    <th className="py-2 pr-4 font-medium">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {data.movements
                    .filter((m) => m.bucket === "all" || brand === "all" || m.bucket === brand)
                    .map((m) => (
                      <tr key={m.key} className="border-t border-border">
                        <td className="py-2 pr-4 text-foreground">{m.label}</td>
                        <td className="py-2 pr-4 text-muted-foreground">{m.bucket === "all" ? "All" : BRAND_LABEL[m.bucket]}</td>
                        <td className="py-2 pr-4 text-foreground">{m.current ?? "Not available"}</td>
                        <td className="py-2 pr-4 text-muted-foreground">{m.previous ?? "Not available"}</td>
                        <td className="py-2 pr-4 text-muted-foreground">{m.source}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </Section>

          {SECTIONS.map((sec) => {
            const list = statuses.filter((s) => inputById(s.id)?.section === sec.id)
            if (list.length === 0) return null
            return (
              <Section key={sec.id} title={sec.label}>
                <ul className="flex flex-col gap-2">
                  {list.map((s) => {
                    const def = inputById(s.id)!
                    return (
                      <li key={s.id} className="flex flex-col gap-2 rounded-md border border-border p-3">
                        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                          <Link href={def.drillHref} className="text-sm font-medium text-foreground hover:underline">{def.label}</Link>
                          <StatusPill status={needsAttention(s.completeness) ? "stale" : "fresh"} label={COMPLETENESS_LABEL[s.completeness]} />
                        </div>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {`${s.entered} of ${s.expected} ${def.unit} · owner ${def.owner.name} · source ${def.sources.join(", ")} · as of ${fmtAsOf(s.asOf)}`}
                        </p>
                        {brand === "all" && Object.keys(s.byBucket).length > 0 && (
                          <p className="text-xs text-muted-foreground">
                            {Object.entries(s.byBucket)
                              .map(([b, v]) => `${BRAND_LABEL[b as BrandBucket]} ${v!.entered}/${v!.expected}`)
                              .join(" · ")}
                          </p>
                        )}
                        {s.note && <p className="text-xs text-muted-foreground">{s.note}</p>}
                      </li>
                    )
                  })}
                </ul>
              </Section>
            )
          })}

          <Section title="Commentary" description="Narrative written by leadership. Labelled as commentary and kept apart from derived figures.">
            {data.commentary.length === 0 ? (
              <p className="text-sm text-muted-foreground">No commentary submitted for this week.</p>
            ) : (
              <div className="flex flex-col gap-3">
                {data.commentary.map((c) => (
                  <article key={c.label} className="flex flex-col gap-1 rounded-md border border-dashed border-border p-3">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{`Commentary · ${c.label} · ${c.author}`}</p>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{c.text}</p>
                  </article>
                ))}
              </div>
            )}
          </Section>

          {data.excludedKpiCodes.length > 0 && (
            <Section title="Manual KPIs not counted" description="Superseded or replaced by a connected feed, so they are not counted twice.">
              <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
                {data.excludedKpiCodes.map((k) => (
                  <li key={k.code}>{`${k.code}: ${k.reason}`}</li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
    </FeedsFrame>
  )
}
