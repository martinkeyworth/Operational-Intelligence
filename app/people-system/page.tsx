import Link from "next/link"
import { redirect } from "next/navigation"
import { Pill } from "@/components/automation/frame"
import { PeopleFrame, Panel, hrefWith, nameOf, siteName } from "@/components/people-system/frame"
import { getAccessUser } from "@/lib/access"
import { handlePeopleList } from "@/lib/people/api-shared"
import { hygieneFindings } from "@/lib/people/guards-shared"
import { computeKpis } from "@/lib/people/kpi-shared"
import { STATE_LABEL } from "@/lib/people/lifecycle-shared"
import { onboardingExceptions } from "@/lib/people/onboarding-shared"
import { resolveContext, type PeopleContext } from "@/lib/people/server"
import { addDays } from "@/lib/people/types"

export const dynamic = "force-dynamic"

export default async function PeopleSystemPage({ searchParams }: { searchParams: Promise<{ asOf?: string }> }) {
  const user = await getAccessUser()
  if (!user) redirect("/sign-in")
  const ctx = await resolveContext(user, await searchParams)
  const list = handlePeopleList(ctx.data, ctx.viewer, ctx.asOf, ctx.today)
  const people = list.status === 200 ? list.body : []
  const isHr = ctx.viewer.isHr && !ctx.viewer.accountSuspended

  return (
    <PeopleFrame user={user} path="/people-system" asOf={ctx.asOf} title="People" subtitle="One effective-dated record per person: lifecycle, employment type, site, manager, role and pay basis, as they stood on any date.">
      {list.status !== 200 ? (
        <div role="status" className="rounded-md border border-border bg-card p-4 text-sm text-foreground">
          {"error" in list.body ? list.body.error : "Not available."}
        </div>
      ) : (
        <>
          {isHr && <HrPanels ctx={ctx} />}
          <Panel title={isHr ? "Everyone" : ctx.viewer.personId && people.length <= 1 ? "Your record" : "People you can see"} description={isHr ? undefined : "Scope is worked out on the server from who manages whom on each date. A direct link to anyone else returns 403."}>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Name</th>
                    <th className="px-3 py-2 font-medium">State</th>
                    <th className="px-3 py-2 font-medium">Type</th>
                    <th className="px-3 py-2 font-medium">Site</th>
                    <th className="px-3 py-2 font-medium">Manager</th>
                    <th className="px-3 py-2 font-medium">Your access</th>
                  </tr>
                </thead>
                <tbody>
                  {people.map((p) => (
                    <tr key={p.id} className="border-t border-border">
                      <td className="px-3 py-2">
                        <Link className="font-medium text-foreground underline-offset-2 hover:underline" href={hrefWith(`/people-system/${p.id}`, ctx.asOf)}>
                          {p.name}
                        </Link>
                      </td>
                      <td className="px-3 py-2">{p.state ? STATE_LABEL[p.state] : "—"}</td>
                      <td className="px-3 py-2">{p.current.employmentType ?? "—"}</td>
                      <td className="px-3 py-2">{siteName(ctx.data, p.current.siteId)}</td>
                      <td className="px-3 py-2">{nameOf(ctx.data, p.current.managerId)}</td>
                      <td className="px-3 py-2"><Pill tone={p.level === "hr" ? "good" : "muted"}>{p.level}</Pill></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </PeopleFrame>
  )
}

function HrPanels({ ctx }: { ctx: PeopleContext }) {
  const kpis = computeKpis(ctx.data, ctx.asOf, addDays(ctx.asOf, -90))
  const exceptions = onboardingExceptions(ctx.data, ctx.today)
  const hygiene = hygieneFindings(ctx.data, ctx.today)
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <Link href={hrefWith("/people-system/payroll", ctx.asOf)} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
          Payroll instruction and confirmations
        </Link>
      </div>
      <Panel title="KPIs" description="Every figure is derived from the records below and lists the people behind it. None are typed in.">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {kpis.map((k) => (
            <details key={k.key} className="rounded-lg border border-border bg-card p-4">
              <summary className="cursor-pointer list-none">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{k.group}</p>
                <p className="mt-1 text-sm text-foreground">{k.label}</p>
                <p className="mt-2 text-2xl font-semibold tracking-tight text-foreground">{k.value}</p>
              </summary>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {k.personIds.length ? k.personIds.map((id) => nameOf(ctx.data, id)).join(", ") : "Nobody"}
                {k.note ? ` — ${k.note}` : ""}
              </p>
            </details>
          ))}
        </div>
      </Panel>
      {!ctx.migrated && (
        <div role="status" className="rounded-md border border-border bg-muted px-4 py-3 text-sm text-foreground">
          The Stage 10 history tables are not created yet, so the timelines below are empty. Current details still come from live records.
        </div>
      )}
      <Panel title={`Gaps to fill (${ctx.gaps.length})`} description="Facts the existing records don't evidence. They are left blank rather than guessed, so HR can supply them.">
        <details className="rounded-lg border border-border bg-card">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-foreground">Show all gaps</summary>
          <ul className="flex flex-col divide-y divide-border border-t border-border">
            {ctx.gaps.map((g, i) => (
              <li key={`${g.barberId}-${g.field}-${i}`} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:gap-3">
                <span className="font-medium text-foreground sm:w-48 sm:shrink-0">{g.name}</span>
                <span className="text-muted-foreground sm:w-40 sm:shrink-0">{g.field}</span>
                <span className="text-foreground">{g.detail}</span>
              </li>
            ))}
            {!ctx.gaps.length && <li className="px-4 py-3 text-sm text-muted-foreground">No gaps.</li>}
          </ul>
        </details>
      </Panel>
      <Panel title="Exceptions" description="Onboarding and right-to-work items, and access that no longer matches someone's state.">
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
          {[...exceptions.map((e) => ({ k: `${e.kind}-${e.personId}`, tone: "warn" as const, tag: e.kind, text: `${nameOf(ctx.data, e.personId)}: ${e.detail}` })),
            ...hygiene.map((h) => ({ k: `${h.kind}-${h.accountId}`, tone: "bad" as const, tag: h.kind, text: h.detail }))].map((row) => (
            <li key={row.k} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-center sm:gap-3">
              <Pill tone={row.tone}>{row.tag}</Pill>
              <span className="text-foreground">{row.text}</span>
            </li>
          ))}
          {!exceptions.length && !hygiene.length && <li className="px-4 py-3 text-sm text-muted-foreground">No exceptions.</li>}
        </ul>
      </Panel>
    </>
  )
}
