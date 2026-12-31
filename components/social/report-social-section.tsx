import Link from "next/link"
import { Card } from "@/components/ui/card"
import { PLATFORM_NAME, SOCIAL_PLATFORMS } from "@/lib/social/brands-shared"
import type { SocialClose } from "@/lib/social/store"

const signed = (v: number | null) => (v === null ? "—" : v > 0 ? `+${v}` : String(v))

/** Board report social section. Every figure comes from the daily social feed intake. */
export function ReportSocialSection({ close, weekEnding }: { close: SocialClose | null; weekEnding: string }) {
  if (!close || !close.week.latestSnapshot) {
    return (
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground">Social</h2>
        <p className="mt-2 text-sm text-muted-foreground">No social feed snapshot has been received for this week yet.</p>
      </Card>
    )
  }
  const { week, lines } = close
  const short = lines.filter((l) => l.state === "short")
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold text-foreground">Social — from the daily feed</h2>
        <Link href={`/social?week=${weekEnding}`} className="text-xs font-medium text-muted-foreground hover:text-foreground">
          Open brand view
        </Link>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th scope="col" className="px-5 py-2 font-medium">Brand</th>
              {SOCIAL_PLATFORMS.map((p) => (
                <th key={p} scope="col" className="px-3 py-2 text-right font-medium">{`${PLATFORM_NAME[p]} posts`}</th>
              ))}
              <th scope="col" className="px-3 py-2 text-right font-medium">Follower movement</th>
              <th scope="col" className="px-3 py-2 font-medium">Chain</th>
              <th scope="col" className="px-5 py-2 font-medium">Reviews</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {week.brands.map((b) => {
              const moves = [b.cells.instagram.movement, b.cells.facebook.movement].filter((m): m is number => m !== null)
              return (
                <tr key={b.brand}>
                  <td className="px-5 py-2 text-foreground">{b.label}</td>
                  {SOCIAL_PLATFORMS.map((p) => (
                    <td key={p} className="px-3 py-2 text-right tabular-nums text-foreground">
                      {b.cells[p].state === "tracked" ? b.cells[p].posts.length : <span className="text-muted-foreground">n/a</span>}
                    </td>
                  ))}
                  <td className="px-3 py-2 text-right tabular-nums text-foreground">
                    {moves.length ? signed(moves.reduce((a, c) => a + c, 0)) : "—"}
                  </td>
                  <td className="px-3 py-2 text-foreground">
                    {!b.chain.applies ? <span className="text-muted-foreground">Not in loop</span> : b.chain.gaps.length ? <span className="font-medium text-destructive">{`${b.chain.gaps.length} gap${b.chain.gaps.length === 1 ? "" : "s"}`}</span> : "Complete"}
                  </td>
                  <td className="px-5 py-2 text-foreground">
                    {b.reviews ? (b.reviews.rating === null ? "Not shown" : `${b.reviews.rating} (${b.reviews.reviewCount ?? "—"})`) : "—"}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="border-t border-border px-5 py-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Cadence gaps</h3>
        {!week.covered ? (
          <p className="mt-1 text-sm text-muted-foreground">The intake does not yet cover the whole week, so no cadence judgement is made.</p>
        ) : short.length === 0 ? (
          <p className="mt-1 text-sm text-foreground">Every row with a minimum set was met.</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {short.map((l) => (
              <li key={`${l.row.brand}:${l.row.contentType}`} className="text-foreground">
                {`${l.brandLabel} · ${PLATFORM_NAME[l.row.platform]} · ${l.typeLabel}: required ${l.row.weeklyMinimum}, actual ${l.actual ?? 0}`}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  )
}
