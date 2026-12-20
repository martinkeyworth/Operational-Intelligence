import { requireUser } from "@/lib/access"
import { loadMuseInputs } from "@/lib/muse/inputs"
import { generateMuseNarrative } from "@/lib/muse/muse"
import { rankRaidFocus, reviewProposal, socialFunnel } from "@/lib/muse/loop-shared"
import { FeedsFrame, Section } from "@/components/feeds/frame"
import { NarrativeCard } from "@/components/muse/narrative-card"
import { FactTable } from "@/components/muse/fact-table"

export const metadata = { title: "Muse analysis (preview)" }
export const dynamic = "force-dynamic"

export default async function MusePage() {
  const user = await requireUser()
  const allowed = user.canViewDashboard
  if (!allowed)
    return <FeedsFrame user={user} allowed={false} title="Muse analysis">{null}</FeedsFrame>

  const inputs = await loadMuseInputs()
  const { pack, owners, openItems } = inputs
  const todayISO = new Date().toISOString().slice(0, 10)
  const [coo, ceo] = await Promise.all([
    generateMuseNarrative({ pack, kind: "coo", owners, todayISO }),
    generateMuseNarrative({ pack, kind: "ceo", owners, todayISO }),
  ])
  const reviewsFor = (r: typeof coo) =>
    r.narrative.actions.map((a) => reviewProposal(a, { pack, open: openItems, approvedBy: null }))
  const focus = rankRaidFocus(inputs.raidFocus)
  const funnel = socialFunnel(pack)
  const failedSources = inputs.sources.filter((s) => !s.ok)

  return (
    <FeedsFrame
      user={user}
      allowed
      title="Muse analysis"
      subtitle={`Preview · week ending ${pack.weekEnding} · every claim cites a fact below`}
    >
      <div className="flex flex-col gap-6">
        <Section title="Data coverage" description="What Muse could see this week. Missing data is reported, never assumed.">
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-foreground">
            <span>{pack.coverage.present} of {pack.coverage.total} facts have data</span>
            <span>{pack.coverage.missing} missing</span>
            <span>{pack.coverage.stale} stale</span>
          </div>
          {failedSources.length > 0 && (
            <p className="mt-2 text-sm text-muted-foreground">
              Could not load: {failedSources.map((s) => s.source).join(", ")}.
            </p>
          )}
        </Section>

        <div className="grid gap-6 xl:grid-cols-2">
          <NarrativeCard title="COO narrative" result={coo} reviews={reviewsFor(coo)} />
          <NarrativeCard title="CEO narrative" result={ceo} reviews={reviewsFor(ceo)} />
        </div>

        <Section title="RAID focus" description="Ranked by exposure, age and dependencies. Empty when nothing needs attention.">
          {focus.length === 0 ? (
            <p className="text-sm text-muted-foreground">No RAID items need focus this week.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm text-foreground">
              {focus.map((i) => (
                <li key={i.ref}>
                  <span className="font-mono text-xs text-muted-foreground">{i.ref}</span> {i.title}
                  <span className="text-muted-foreground"> · {i.ageDays} days open · {i.dependents} dependent</span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Social to bookings funnel" description={funnel.reason}>
          <ol className="flex flex-wrap gap-2 text-sm">
            {funnel.stages.map((s) => (
              <li key={s.key} className="rounded-md border border-border px-3 py-2">
                <span className="block text-xs text-muted-foreground">{s.label}</span>
                <span className="tabular-nums text-foreground">{s.value === null ? "No data" : s.value.toLocaleString("en-GB")}</span>
              </li>
            ))}
          </ol>
        </Section>

        <Section title="Fact pack" description={`${pack.version} · hash ${pack.hash.slice(0, 12)}`}>
          <FactTable facts={pack.facts} />
        </Section>
      </div>
    </FeedsFrame>
  )
}
