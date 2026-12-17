import { requireUser } from "@/lib/access"
import { canSeeRaid, draftFromFeedException, type RaidDraft } from "@/lib/raid/raid-shared"
import { raidMode } from "@/lib/raid/schema"
import { loadFeedsOverview } from "@/lib/feeds/loader"
import { feedById } from "@/lib/feeds/registry-shared"
import { RaidFrame } from "@/components/raid/frame"
import { CreateRaidForm } from "@/components/raid/forms"

export const metadata = { title: "Raise a RAID item" }
export const dynamic = "force-dynamic"

export default async function NewRaidPage({ searchParams }: { searchParams: Promise<{ feed?: string; kind?: string }> }) {
  const user = await requireUser()
  const allowed = canSeeRaid(user)
  const sp = await searchParams
  let prefill: Partial<RaidDraft> | undefined
  if (allowed && sp.feed && sp.kind) {
    const feed = feedById(sp.feed)
    const overview = feed ? await loadFeedsOverview() : null
    const exc = overview?.exceptions.find((e) => e.feedId === sp.feed && e.kind === sp.kind)
    if (feed && exc) prefill = draftFromFeedException({ feedId: feed.id, feedName: feed.label, area: feed.owner, kind: exc.kind, severity: exc.severity, detail: exc.detail }, Date.now())
  }
  return (
    <RaidFrame user={user} allowed={allowed} active="/raid/new" mode={await raidMode()} title="Raise an item" subtitle="Every field marked required is checked again on the server. Duplicates are blocked or flagged before saving.">
      <CreateRaidForm prefill={prefill} />
    </RaidFrame>
  )
}
