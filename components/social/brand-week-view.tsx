import { Card } from "@/components/ui/card"
import { ukDate } from "@/lib/dates-shared"
import { PLATFORM_NAME, SOCIAL_PLATFORMS, type BrandWeek, type PlatformCell, type SocialWeek } from "@/lib/social/brands-shared"

const n = (v: number | null) => (v === null ? "—" : v.toLocaleString("en-GB"))
const signed = (v: number | null) => (v === null ? "—" : v > 0 ? `+${v}` : String(v))

function CellView({ cell }: { cell: PlatformCell }) {
  if (cell.state !== "tracked") {
    return (
      <div className="flex flex-col gap-1">
        <p className="text-xs font-medium text-muted-foreground">
          {cell.state === "not-by-design" ? "Not on this platform by design" : "No page found in this snapshot"}
        </p>
        <p className="text-xs leading-relaxed text-muted-foreground text-pretty">{cell.note}</p>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      {cell.accounts.map((a) => (
        <div key={a.ref} className="flex flex-col">
          {a.url ? (
            <a href={a.url} target="_blank" rel="noreferrer" className="text-sm font-medium text-foreground underline-offset-2 hover:underline">
              {a.label}
            </a>
          ) : (
            <span className="text-sm font-medium text-foreground">{a.label}</span>
          )}
          <span className="font-mono text-xs text-muted-foreground">{a.ref}</span>
          {a.shared && <span className="text-xs text-muted-foreground">{a.shared}</span>}
        </div>
      ))}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Posts this week</dt>
        <dd className="text-right font-medium tabular-nums text-foreground">{cell.posts.length}</dd>
        {cell.platform !== "google" && (
          <>
            <dt className="text-muted-foreground">Followers</dt>
            <dd className="text-right tabular-nums text-foreground">{n(cell.followers)}</dd>
            <dt className="text-muted-foreground">Movement (week)</dt>
            <dd className="text-right tabular-nums text-foreground">{signed(cell.movement)}</dd>
            <dt className="text-muted-foreground">Vs previous snapshot</dt>
            <dd className="text-right tabular-nums text-foreground">{signed(cell.latestDelta)}</dd>
          </>
        )}
        {cell.postCountTotal !== null && (
          <>
            <dt className="text-muted-foreground">Posts total</dt>
            <dd className="text-right tabular-nums text-foreground">{n(cell.postCountTotal)}</dd>
          </>
        )}
        {cell.newOnLatestDay !== null && (
          <>
            <dt className="text-muted-foreground">New on latest day</dt>
            <dd className="text-right tabular-nums text-foreground">{n(cell.newOnLatestDay)}</dd>
          </>
        )}
      </dl>
      {cell.posts.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          {cell.posts.map((p) => (
            <li key={p.id} className="font-mono">
              {p.date ?? "undated"} · {p.type ?? "post"} · {p.id}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ChainView({ bw }: { bw: BrandWeek }) {
  const c = bw.chain
  const steps = [
    { name: "Instagram", value: c.instagram, skip: bw.brand === "woodseats" },
    { name: "Facebook", value: c.facebook, skip: false },
    { name: "Google", value: c.google, skip: bw.brand === "faf" },
  ]
  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-wrap items-center gap-2 text-xs" aria-label="Replication chain">
        {steps.map((s, i) => (
          <li key={s.name} className="flex items-center gap-2">
            {i > 0 && <span aria-hidden="true" className="text-muted-foreground">{"→"}</span>}
            <span className={s.skip ? "rounded border border-dashed border-border px-2 py-0.5 text-muted-foreground line-through" : "rounded border border-border px-2 py-0.5 text-foreground"}>
              {s.name} <span className="tabular-nums">{s.skip ? "n/a" : n(s.value)}</span>
            </span>
          </li>
        ))}
      </ol>
      {c.note && <p className="text-xs text-muted-foreground">{c.note}</p>}
      {(c.loopGoogleMirrored !== null || c.lastGooglePostUtc) && (
        <p className="text-xs text-muted-foreground">
          {`Loop: ${n(c.loopGoogleMirrored)} of ${n(c.loopFacebookSeen)} Facebook posts mirrored to Google`}
          {c.lastGooglePostUtc ? ` · last Google post ${c.lastGooglePostUtc}` : ""}
          {c.reachable === false ? " · not reachable" : ""}
        </p>
      )}
      {c.gaps.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {c.gaps.map((g) => (
            <li key={g} className="rounded-sm bg-destructive/10 px-2 py-1 text-xs font-medium text-destructive">
              {`Gap: ${g}`}
            </li>
          ))}
        </ul>
      ) : c.applies ? (
        <p className="text-xs font-medium text-foreground">No downstream gaps over 24 hours.</p>
      ) : null}
    </div>
  )
}

export function BrandWeekView({ week }: { week: SocialWeek }) {
  return (
    <div className="flex flex-col gap-4">
      {week.brands.map((bw) => (
        <Card key={bw.brand} id={`brand-${bw.brand}`} className="scroll-mt-24 overflow-hidden">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-5 py-3">
            <h3 className="text-sm font-semibold text-foreground">{bw.label}</h3>
            {bw.reviews && (
              <p className="text-xs text-muted-foreground">
                {bw.reviews.rating === null && bw.reviews.reviewCount === null
                  ? "Google reviews: not shown on the listing"
                  : `Google reviews: ${bw.reviews.rating ?? "—"} · ${n(bw.reviews.reviewCount)} reviews · ${n(bw.reviews.newReviews)} new`}
              </p>
            )}
          </div>
          <div className="grid gap-4 px-5 py-4 md:grid-cols-3">
            {SOCIAL_PLATFORMS.map((p) => (
              <section key={p} aria-label={`${bw.label} ${PLATFORM_NAME[p]}`} className="flex flex-col gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{PLATFORM_NAME[p]}</h4>
                <CellView cell={bw.cells[p]} />
              </section>
            ))}
          </div>
          <div className="border-t border-border px-5 py-3">
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Replication chain</h4>
            <ChainView bw={bw} />
          </div>
        </Card>
      ))}

      {week.legacy.length > 0 && (
        <Card className="px-5 py-4">
          <h3 className="text-sm font-semibold text-foreground">Legacy pages (kept separate)</h3>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {week.legacy.map((l) => (
              <li key={l.label} className="text-foreground">
                {l.label} · {n(l.followers)} followers · {l.posts.length} posts this week
                <span className="block text-xs text-muted-foreground">{l.note}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {week.unmapped.length > 0 && (
        <Card className="px-5 py-4">
          <h3 className="text-sm font-semibold text-foreground">Not mapped to a brand</h3>
          <ul className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">
            {week.unmapped.map((u) => (
              <li key={`${u.kind}:${u.ref}`}>{`${u.kind} · ${u.label} (${u.ref})`}</li>
            ))}
          </ul>
        </Card>
      )}

      <p className="text-xs text-muted-foreground">
        {week.latestSnapshot ? `Latest snapshot ${ukDate(week.latestSnapshot)}.` : "No snapshot received yet."}
        {week.facebookStatus ? ` Facebook crawl status: ${week.facebookStatus}.` : ""}
      </p>
    </div>
  )
}
