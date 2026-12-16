import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { Eye } from "lucide-react"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { getTeamSplits } from "@/lib/team-splits"
import { canEditSplits } from "@/lib/access-rules"
import { DEFAULT_BARBER_PCT, effectiveBarberPct } from "@/lib/split-config"
import { fmtDate } from "@/lib/format"

export const dynamic = "force-dynamic"

export default async function TeamSplitsPage() {
  const user = await requireUser()

  // HR set splits on the full Profit Split page.
  if (canEditSplits(user)) redirect("/admin/splits")

  const rows = await getTeamSplits(user.id)
  if (rows.length === 0) {
    return (
      <AccessNotice
        user={user}
        meta="Team splits"
        title="No team members to show"
        reason="This page lists the % splits of people whose manager is you, and nobody active is recorded with you as their manager. If that's wrong, ask HR to set you as their manager in Admin › Team."
      />
    )
  }

  return (
    <AppShell user={user}>
      <PageHeader
        meta="My team · view only"
        title="Team splits"
        subtitle="Each of your team's % share of their takings. Splits are set by Martin or Cosmin — contact them if one looks wrong."
      >
        <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground">
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          Read only
        </span>
      </PageHeader>

      <div className="px-5 py-6 md:px-8">
        <ul className="flex flex-col gap-2.5">
          {rows.map((r) => {
            const pct = effectiveBarberPct(r.barberPct)
            const isDefault = r.barberPct == null
            return (
              <li
                key={r.barberId}
                className="flex items-center justify-between gap-4 rounded-lg border border-border bg-card p-4"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-card-foreground">
                    {r.name}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {r.role} · {r.siteName}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {isDefault
                      ? `Not set yet — using the ${DEFAULT_BARBER_PCT}% group default`
                      : r.splitSetAt
                        ? `Set ${fmtDate(r.splitSetAt)}${r.splitSetBy ? ` by ${r.splitSetBy}` : ""}`
                        : "Set"}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end">
                  <span className="text-xl font-semibold tabular-nums text-card-foreground">
                    {pct}%
                  </span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    Business {100 - pct}%
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </AppShell>
  )
}
