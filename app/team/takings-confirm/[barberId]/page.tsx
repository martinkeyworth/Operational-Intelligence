import { notFound } from "next/navigation"
import { eq } from "drizzle-orm"
import { AppShell } from "@/components/app-shell"
import { AccessNotice } from "@/components/access-notice"
import { TakingsConfirmForm } from "@/components/takings-confirm-form"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"
import { barbers } from "@/lib/db/schema"
import { requireUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import { attestationState } from "@/lib/confirmation-rules-shared"
import { latestAttestation } from "@/lib/confirmation-store"
import { getLatestWeek } from "@/lib/data"
import { currentTakingsValues } from "@/lib/reattestation"
import { TAKINGS_SELF_MESSAGE, takingsConfirmers, takingsKey } from "@/lib/reattestation-shared"
import { loadDirectory } from "@/lib/routing/server"
import { loadVarianceLines } from "@/lib/takings-variance"
import { TakingsVarianceList } from "@/components/takings-variance-list"

const gbp = (n: unknown) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(Number(n ?? 0))

export default async function TakingsConfirmPage({
  params,
  searchParams,
}: {
  params: Promise<{ barberId: string }>
  searchParams: Promise<{ week?: string }>
}) {
  const user = await requireUser()
  const barberId = Number((await params).barberId)
  if (!Number.isInteger(barberId)) notFound()
  const weekEnding = (await searchParams).week ?? String((await getLatestWeek()) ?? "")
  const [barber] = await db
    .select({ id: barbers.id, name: barbers.name, userId: barbers.userId, managerUserId: barbers.managerUserId, siteId: barbers.siteId })
    .from(barbers)
    .where(eq(barbers.id, barberId))
  if (!barber || !weekEnding) notFound()

  const { dir, people } = await loadDirectory()
  const active = new Set(people.map((p) => p.userId))
  const who = takingsConfirmers({
    barberUserId: barber.userId,
    managerUserId: barber.managerUserId && active.has(barber.managerUserId) ? barber.managerUserId : null,
    siteManagerUserIds: (dir.siteManagers[barber.siteId] ?? []).map((p) => p.userId),
    ceoUserId: dir.ceo?.userId ?? null,
  })
  const canConfirm = who.userIds.includes(user.id) || (who.userIds.length === 0 && isHrUser(user))
  const values = await currentTakingsValues(barberId, weekEnding)
  const varianceLines = values ? await loadVarianceLines(barberId, weekEnding) : []
  const att = await latestAttestation(takingsKey(barberId, weekEnding)).catch(() => null)
  const state = values ? attestationState(att, values) : null

  if (!canConfirm)
    return (
      <AccessNotice
        user={user}
        meta="Takings · manager confirmation"
        title="Not yours to confirm"
        reason={barber.userId === user.id ? TAKINGS_SELF_MESSAGE : "Only this barber's manager confirms their takings."}
      />
    )

  return (
    <AppShell user={user}>
      <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 md:p-8">
        <header className="flex flex-col gap-1">
          <p className="text-sm text-muted-foreground">Takings · manager confirmation</p>
          <h1 className="text-2xl font-semibold text-balance">
            {barber.name} · W/E {weekEnding}
          </h1>
        </header>
        {
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Figures covered by your attestation</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {!values ? (
                <p className="text-sm text-muted-foreground">No takings have been entered for this week yet.</p>
              ) : (
                <>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                    <dt className="text-muted-foreground">Cash</dt>
                    <dd className="text-right tabular-nums">{gbp(values.cash)}</dd>
                    <dt className="text-muted-foreground">Card</dt>
                    <dd className="text-right tabular-nums">{gbp(values.card)}</dd>
                    <dt className="text-muted-foreground">Cash rent</dt>
                    <dd className="text-right tabular-nums">{gbp(values.cashRent)}</dd>
                    <dt className="text-muted-foreground">Card rent</dt>
                    <dd className="text-right tabular-nums">{gbp(values.cardRent)}</dd>
                    <dt className="font-medium">Total takings</dt>
                    <dd className="text-right font-medium tabular-nums">{gbp(values.total)}</dd>
                  </dl>
                  <TakingsVarianceList lines={varianceLines} />
                  {state?.state === "valid" ? (
                    <p className="text-sm text-muted-foreground">
                      Confirmed by {att?.attestedByName} on {att ? new Date(att.attestedAt).toLocaleString("en-GB") : ""}.
                    </p>
                  ) : (
                    <>
                      {state?.state === "stale" ? (
                        <p role="status" className="rounded-md border border-border bg-muted p-3 text-sm">
                          {state.reason}
                        </p>
                      ) : null}
                      <TakingsConfirmForm barberId={barberId} weekEnding={weekEnding} stale={state?.state === "stale"} />
                    </>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        }
      </main>
    </AppShell>
  )
}
