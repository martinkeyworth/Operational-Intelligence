import { requireUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import { isCeoEmail } from "@/lib/access-types"
import { AppShell } from "@/components/app-shell"
import { AccessNotice } from "@/components/access-notice"
import { PageHeader } from "@/components/ui-bits"
import { PayConfirmForm } from "@/components/pay/pay-confirm-form"
import { NmwPayWeekPanel } from "@/components/nmw/nmw-pay-week-panel"
import { PayQueryPanel } from "@/components/pay/pay-query-panel"
import { loadPayQueriesFor, payQueryWriteBlock } from "@/lib/pay-query"
import { querySidesFor, type PayQueryTarget } from "@/lib/pay-query-shared"
import { loadNmwPayWeek } from "@/lib/nmw/server"
import { individualConfirmSchemaReady, loadPayTimelines, payConfirmSchemaReady, PAY_CONFIRM_LOCK } from "@/lib/pay-oversight"
import { canRecordPaySide, payWeekStatusLabel, type SideState } from "@/lib/pay-oversight-shared"
import { londonToday } from "@/lib/pay-rates"
import { isIsoDate } from "@/lib/rota-shared"

export const dynamic = "force-dynamic"

function SideCard({ title, s }: { title: string; s: SideState }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border p-3">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{s.roleLabel}</span>
      <span className="text-sm font-medium text-foreground">{title}</span>
      <span className="text-sm text-foreground">
        {s.state === "confirmed"
          ? `Confirmed by ${s.byName} · ${new Date(s.at!).toLocaleString("en-GB", { timeZone: "Europe/London" })}`
          : s.state === "not-due"
            ? "Not due yet"
            : s.state === "disputed"
              ? `Disputed by ${s.byName} · ${new Date(s.at!).toLocaleString("en-GB", { timeZone: "Europe/London" })}`
              : "Outstanding"}
      </span>
      {(s.state === "confirmed" || s.state === "disputed") && s.source && <span className="text-xs text-muted-foreground">{s.source}</span>}
    </div>
  )
}

export default async function PayConfirmPage({ searchParams }: { searchParams: Promise<{ barber?: string; week?: string }> }) {
  const user = await requireUser()
  const sp = await searchParams
  const barberId = Number(sp.barber)
  const week = sp.week ?? ""
  const deny = (reason: string) => <AccessNotice user={user} meta="Pay" title="Weekly pay confirmation" reason={reason} />
  if (!Number.isInteger(barberId) || barberId <= 0 || !isIsoDate(week)) return deny("That pay week link is not valid.")

  const [t] = await loadPayTimelines([barberId])
  const w = t?.weeks.find((x) => x.weekEnding === week)
  if (!t || !w) return deny("No pay is recorded for that week.")

  const isPerson = !!t.person.userId && t.person.userId === user.id
  const isManager = !!w.managerUserId && w.managerUserId === user.id
  if (!isPerson && !isManager && !isHrUser(user)) return deny("Only the person paid, their manager for that week, or HR can see this.")

  const wk = { finished: w.finished, notReadyReason: w.notReadyReason, gross: w.gross, paid: w.paid }
  const person = { userId: t.person.userId, managerUserId: w.managerUserId, scope: w.scope }
  const locked =
    process.env.VERCEL_ENV !== "production" || !(await payConfirmSchemaReady()) || (isPerson && !(await individualConfirmSchemaReady()))
  const canInd = isPerson && canRecordPaySide(user.id, "individual", "confirmed", person, wk, w.individual).ok
  const canMgr = isManager && canRecordPaySide(user.id, "manager", "confirmed", person, wk, w.manager).ok
  const nmw = await loadNmwPayWeek(barberId, week, londonToday())
  const queryTarget: PayQueryTarget = { kind: "week", barberId, weekEnding: week }
  const [queries, queryLock] = await Promise.all([loadPayQueriesFor(queryTarget), payQueryWriteBlock()])

  return (
    <AppShell user={user}>
      <PageHeader meta={`Pay · w/e ${week}`} title={`${t.person.name} — weekly pay`} subtitle={payWeekStatusLabel(w)} />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div><dt className="text-muted-foreground">Hours</dt><dd className="text-foreground">{w.hoursLabel}</dd></div>
            <div><dt className="text-muted-foreground">Gross</dt><dd className="font-mono tabular-nums text-foreground">{w.gross == null ? "—" : `£${w.gross.toFixed(2)}`}</dd></div>
            <div><dt className="text-muted-foreground">SSP</dt><dd className="font-mono tabular-nums text-foreground">£{w.ssp.toFixed(2)}</dd></div>
            <div><dt className="text-muted-foreground">Paid</dt><dd className="font-mono tabular-nums text-foreground">£{w.paid.toFixed(2)}</dd></div>
          </dl>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Fully confirmed only when BOTH sides below are present. Each side is confirmed by that named person only — no one,
            including HR, can confirm on someone else&apos;s behalf.
          </p>
        </section>
        <NmwPayWeekPanel data={nmw} showReportLink={isHrUser(user)} />
        <section className="grid gap-3 sm:grid-cols-2">
          <SideCard title="I have been paid correctly" s={w.individual} />
          <SideCard title="Payment was made correctly" s={w.manager} />
        </section>
        {(canInd || canMgr) && (
          <section className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
            {locked ? (
              <p role="status" className="text-sm text-muted-foreground">{PAY_CONFIRM_LOCK}</p>
            ) : canInd ? (
              <PayConfirmForm
                barberId={barberId}
                week={week}
                side="individual"
                label="Confirm pay correct"
                statement={`I, ${user.name}, confirm I have been paid correctly — £${w.paid.toFixed(2)} for ${w.hoursLabel} — for the week ending ${week}.`}
              />
            ) : (
              <PayConfirmForm
                barberId={barberId}
                week={week}
                side="manager"
                label="Confirm payment made"
                statement={`I, ${user.name}, as ${t.person.name}'s manager, confirm £${w.paid.toFixed(2)} was paid correctly for the week ending ${week}.`}
              />
            )}
          </section>
        )}
        <PayQueryPanel
          target={queryTarget}
          queries={queries}
          sides={querySidesFor(
            { userId: user.id, isCeo: isCeoEmail(user.email ?? ""), isHr: isHrUser(user) },
            { personUserId: t.person.userId, managerUserId: w.managerUserId },
            "week",
          )}
          isHr={isHrUser(user)}
          viewerId={user.id}
          locked={queryLock}
        />
      </div>
    </AppShell>
  )
}
