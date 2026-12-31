import { redirect } from "next/navigation"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { BrandWeekView } from "@/components/social/brand-week-view"
import { CadenceTable } from "@/components/social/cadence-table"
import { canConfirmAreaWeek } from "@/lib/lead-routing-shared"
import { currentWeekEnding, ukDate } from "@/lib/dates-shared"
import { SOCIAL_STANDING_RULES } from "@/lib/social/brands-shared"
import { evaluateCadence } from "@/lib/social/cadence-shared"
import { loadCadenceRows, loadSocialWeek, socialSchemaReady, socialWriteBlock, SOCIAL_MIGRATION } from "@/lib/social/store"

export const metadata = { title: "Social and brands" }

const ISO = /^\d{4}-\d{2}-\d{2}$/

export default async function SocialPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const user = await requireUser()
  if (!user.canViewDashboard && !canConfirmAreaWeek(user, "Marketing")) redirect("/no-access")

  const sp = await searchParams
  const weekEnding = sp.week && ISO.test(sp.week) ? sp.week : currentWeekEnding()
  const ready = await socialSchemaReady()
  const [week, cadence, block] = await Promise.all([loadSocialWeek(weekEnding), loadCadenceRows(), socialWriteBlock()])
  const lines = evaluateCadence(cadence.rows, week)

  return (
    <AppShell user={user}>
      <PageHeader
        meta={`Marketing · w/e ${ukDate(weekEnding)}`}
        title="Social and brands"
        subtitle="Posts, followers and the Instagram → Facebook → Google replication chain per brand, from the daily social feed."
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        {!ready && (
          <Card className="border-primary/40 bg-primary/10 px-5 py-4 text-sm text-foreground">
            {`The social feed tables are not created yet (${SOCIAL_MIGRATION} is pending). Nothing has been ingested; the view fills once the migration is applied and the first snapshot arrives.`}
          </Card>
        )}

        <Card className="px-5 py-4">
          <h2 className="text-sm font-semibold text-foreground">Standing rules</h2>
          <ul className="mt-2 flex flex-col gap-1 text-sm leading-relaxed text-foreground">
            {SOCIAL_STANDING_RULES.map((r) => (
              <li key={r} className="text-pretty">{r}</li>
            ))}
          </ul>
        </Card>

        <form className="flex flex-wrap items-end gap-2" action="/social">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground" htmlFor="week">
            Week ending (Saturday)
            <input id="week" name="week" type="date" defaultValue={weekEnding} className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground" />
          </label>
          <button type="submit" className="h-9 rounded-md border border-border px-3 text-sm font-medium text-foreground hover:bg-muted">
            Show week
          </button>
        </form>

        <BrandWeekView week={week} />

        <CadenceTable lines={lines} source={cadence.source} canEdit={canConfirmAreaWeek(user, "Marketing")} editBlock={block} />
      </div>
    </AppShell>
  )
}
