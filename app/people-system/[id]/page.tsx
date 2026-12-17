import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { Pill } from "@/components/automation/frame"
import { PeopleFrame, Panel, gbp, nameOf, siteName } from "@/components/people-system/frame"
import { getAccessUser } from "@/lib/access"
import { handlePersonGet } from "@/lib/people/api-shared"
import { confirmationState, managerForPeriod } from "@/lib/people/confirm-shared"
import { STATE_LABEL } from "@/lib/people/lifecycle-shared"
import { holidayPosition } from "@/lib/people/payroll-shared"
import { canOpenExemplar, resolveContext } from "@/lib/people/server"
import { ATTR_LABEL, type PayBasis } from "@/lib/people/types"

export const dynamic = "force-dynamic"

function show(v: unknown, attr?: string): string {
  if (v === null || v === undefined) return "—"
  if (attr === "siteId") return siteName(v as number)
  if (typeof v === "object" && v && "kind" in v) {
    const p = v as PayBasis
    return p.kind === "hourly" ? `${gbp(p.rate)}/hour` : `${p.pct}% profit split`
  }
  return String(v)
}

export default async function PersonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ as?: string; asOf?: string }> }) {
  const user = await getAccessUser()
  if (!user) redirect("/sign-in")
  if (!canOpenExemplar(user)) {
    return <AccessNotice user={user} meta="People system" title="People system" reason="The Stage 10 people-system exemplar is HR only while it is in preview." />
  }
  const { id } = await params
  const ctx = resolveContext(user, await searchParams)
  const res = handlePersonGet(ctx.data, ctx.viewer, id, ctx.asOf, ctx.today)
  const path = `/people-system/${id}`

  if (res.status !== 200) {
    return (
      <PeopleFrame user={user} persona={ctx.persona} path={path} asOf={ctx.asOf} title="Person record">
        <div role="status" className="rounded-md border border-border bg-card p-4 text-sm text-foreground">
          <span className="font-medium">{res.status}:</span> {"error" in res.body ? res.body.error : ""}
        </div>
      </PeopleFrame>
    )
  }

  const p = res.body
  const full = p.level === "hr" || p.level === "self"
  const resolveName = (attr: string, v: unknown) => (attr === "managerId" ? nameOf(ctx.data, v as string) : show(v, attr))
  const holiday = full ? holidayPosition(ctx.data, id, ctx.asOf) : null
  const payslips = full ? ctx.data.payslips.filter((s) => s.personId === id && s.periodEnd <= ctx.asOf) : []

  return (
    <PeopleFrame user={user} persona={ctx.persona} path={path} asOf={ctx.asOf} title={p.name} subtitle={`${p.state ? STATE_LABEL[p.state] : "No state"}${p.stateSince ? ` since ${p.stateSince}` : ""} · viewing with ${p.level} access`}>
      <Panel title={`As of ${p.asOf}`}>
        <dl className="grid gap-3 rounded-lg border border-border bg-card p-4 text-sm sm:grid-cols-3">
          {(["employmentType", "siteId", "managerId", "role", "weeklyHours", ...(full ? ["payBasis"] : [])] as (keyof typeof ATTR_LABEL)[]).map((k) => (
            <div key={k} className="flex flex-col gap-0.5">
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">{ATTR_LABEL[k]}</dt>
              <dd className="text-foreground">{resolveName(k, p.current[k as keyof typeof p.current])}</dd>
            </div>
          ))}
        </dl>
      </Panel>

      <Panel title="History" description="Effective-dated. Each change keeps its reason and who made it; nothing is overwritten.">
        <ol className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
          {p.timeline.map((t, i) => (
            <li key={i} className="flex flex-col gap-1 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-muted-foreground">{t.date}</span>
                {t.kind === "lifecycle" ? (
                  <Pill tone="good">{STATE_LABEL[t.label as keyof typeof STATE_LABEL] ?? t.label} · episode {t.episode}</Pill>
                ) : (
                  <span className="text-foreground">
                    {ATTR_LABEL[t.attr]}: {resolveName(t.attr, t.before)} {"→"} {resolveName(t.attr, t.after)}
                  </span>
                )}
              </div>
              <p className="text-muted-foreground">{t.reason} · by {nameOf(ctx.data, t.actorId)}</p>
            </li>
          ))}
        </ol>
      </Panel>

      {p.onboarding.length > 0 && (
        <Panel title="Onboarding" description={p.rtw ? `Right to work: ${p.rtw.evidenceStatus}${p.rtw.recheckOn ? `, recheck ${p.rtw.recheckOn}` : ""}${p.rtw.documentRef ? ` · ref ${p.rtw.documentRef}` : ""}` : undefined}>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
            {p.onboarding.map((t) => (
              <li key={t.key} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <span className="text-foreground">{t.label}{t.mandatory ? " (required)" : ""}</span>
                <span className="text-muted-foreground">due {t.dueDate} · <Pill tone={t.done ? "good" : "warn"}>{t.done ? "done" : "open"}</Pill></span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {holiday && (
        <Panel title="Holiday">
          <p className="rounded-lg border border-border bg-card p-4 text-sm text-foreground">
            {holiday.kind === "not-applicable"
              ? holiday.reason
              : `Entitlement ${holiday.entitlementHours}h · accrued ${holiday.accruedHours}h · taken ${holiday.takenHours}h · balance ${holiday.balanceHours}h`}
          </p>
        </Panel>
      )}

      {payslips.length > 0 && (
        <Panel title="Payslip confirmations" description="Manager side is routed to the manager in force for that payslip period. An individual who can't log in is shown as unable, never confirmed on their behalf.">
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr><th className="px-3 py-2 font-medium">Period</th><th className="px-3 py-2 font-medium">Net</th><th className="px-3 py-2 font-medium">Manager (period)</th><th className="px-3 py-2 font-medium">Manager side</th><th className="px-3 py-2 font-medium">Individual side</th></tr>
              </thead>
              <tbody>
                {payslips.map((s) => {
                  const st = confirmationState(ctx.data, s)
                  return (
                    <tr key={s.id} className="border-t border-border">
                      <td className="px-3 py-2 font-mono text-xs">{s.periodStart} – {s.periodEnd}</td>
                      <td className="px-3 py-2">{gbp(s.net)}</td>
                      <td className="px-3 py-2">{nameOf(ctx.data, managerForPeriod(ctx.data, id, s.periodEnd))}</td>
                      <td className="px-3 py-2">{st ? <Pill tone={st.manager === "confirmed" ? "good" : st.manager === "unable" ? "bad" : "warn"}>{st.manager}</Pill> : "not applicable"}</td>
                      <td className="px-3 py-2">{st ? <Pill tone={st.individual === "confirmed" ? "good" : st.individual === "unable" ? "bad" : "warn"}>{st.individual}</Pill> : "not applicable"}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {p.sensitive && (
        <Panel title="Sensitive (HR and self only)">
          <p className="rounded-lg border border-border bg-card p-4 font-mono text-sm text-foreground">
            NI {p.sensitive.niNumber} · tax code {p.sensitive.taxCode} · bank ••{p.sensitive.bankLast4}
          </p>
        </Panel>
      )}
    </PeopleFrame>
  )
}
