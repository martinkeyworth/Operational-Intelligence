import Link from "next/link"
import { AlertTriangle, CheckCircle2, CircleSlash, MailX, ShieldCheck, XCircle } from "lucide-react"
import { requirePayAdmin } from "@/lib/access"
import { PageHeader } from "@/components/ui-bits"
import { Badge } from "@/components/ui/badge"
import { addDaysIso, dayOfWeek, isIsoDate } from "@/lib/rota-shared"
import { viewerOf } from "@/lib/taxassist/server"
import { getStore, MIGRATION_PENDING } from "@/lib/taxassist/store"
import {
  emailDraft,
  fmtWeekRange,
  followingPayWeek,
  reconcile,
  sendDecision,
  STATUS_LABEL,
  TAXASSIST_RECIPIENT,
  TAXASSIST_SEND_FLAG,
  type Check,
  type Run,
  type RunStatus,
} from "@/lib/taxassist/run-shared"
import { AdjustmentForm, DecisionControls, GenerateControls, ResetSandbox, SendControl } from "@/components/taxassist/run-forms"

export const dynamic = "force-dynamic"
export const metadata = { title: "TaxAssist payroll · HR" }

const gbp = (n: number) => `£${n.toFixed(2)}`
const h = (n: number) => `${Math.round(n * 100) / 100}h`
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

function StatusBadge({ status }: { status: RunStatus }) {
  const variant = status === "approved" || status === "sent" ? "default" : status === "rejected" ? "destructive" : "secondary"
  return <Badge variant={variant}>{STATUS_LABEL[status]}</Badge>
}

function CheckIcon({ status }: { status: Check["status"] }) {
  if (status === "pass") return <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-label="Pass" />
  if (status === "warn") return <AlertTriangle className="h-4 w-4 shrink-0 text-muted-foreground" aria-label="Warning" />
  return <XCircle className="h-4 w-4 shrink-0 text-destructive" aria-label="Fail" />
}

function Section({ id, title, children, aside }: { id: string; title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={id} className="text-sm font-semibold text-foreground">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

export default async function TaxAssistPage({ searchParams }: { searchParams: Promise<{ week?: string; v?: string }> }) {
  const user = await requirePayAdmin()
  const viewer = viewerOf(user)
  const params = await searchParams
  const store = await getStore(user.id)
  const runs = await store.listRuns()

  const upcoming = followingPayWeek(new Date())
  const weekEnd = params.week && isIsoDate(params.week) && dayOfWeek(params.week) === 6 ? params.week : upcoming.weekEnd
  const weekStart = addDaysIso(weekEnd, -6)
  const weekRuns = runs.filter((r) => r.weekEnd === weekEnd).sort((a, b) => b.version - a.version)
  const selected: Run | null = weekRuns.find((r) => String(r.version) === params.v) ?? weekRuns[0] ?? null

  const weekOptions = Array.from(new Set([upcoming.weekEnd, addDaysIso(upcoming.weekEnd, -7), ...runs.map((r) => r.weekEnd)])).sort().reverse()
  const audit = (await store.listAudit()).filter((a) => a.detail.weekEnd === weekEnd)

  const checks = selected ? reconcile(selected.snapshot) : []
  const material = selected ? selected.snapshot.exceptions.filter((e) => e.severity === "material").length : 0
  const failed = checks.filter((c) => c.status === "fail").length
  const send = selected ? sendDecision(selected, viewer, { vercelEnv: process.env.VERCEL_ENV, sendFlag: process.env[TAXASSIST_SEND_FLAG] }) : null
  const draft = selected ? emailDraft(selected) : null
  const isLatest = selected && weekRuns[0]?.version === selected.version

  return (
    <>
      <PageHeader
        meta="HR · Martin, Cosmin & Luke"
        title="TaxAssist payroll"
        subtitle="Each Saturday at 00:00 UTC the app drafts the following week's pay requirement for employed staff. HR reviews, approves or sends back each version. Nothing is sent automatically."
      >
        <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          Secure area
        </span>
      </PageHeader>

      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <div role="status" className="flex flex-col gap-2 rounded-lg border-2 border-destructive/60 bg-destructive/10 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <MailX className="h-4 w-4 text-destructive" aria-hidden="true" />
            Sending: OFF until HR approval
            {store.mode === "sandbox" ? " · OFF in preview" : ""}
          </p>
          <p className="text-sm leading-relaxed text-foreground">
            Intended recipient <span className="font-mono">{TAXASSIST_RECIPIENT}</span>. No email has been or will be sent from this release, even after approval.
          </p>
          {store.mode === "sandbox" ? (
            <p className="text-sm leading-relaxed text-muted-foreground">
              Preview sandbox: inputs are read live from the database (read only). Runs, approvals and audit entries are kept in your browser session only. Nothing is written to the database.
            </p>
          ) : !store.ready ? (
            <p className="text-sm leading-relaxed text-destructive">{MIGRATION_PENDING}</p>
          ) : null}
          {store.mode === "sandbox" && <ResetSandbox />}
        </div>

        <Section id="weeks" title="Pay week (Sunday to Saturday)">
          <nav aria-label="Pay weeks" className="flex flex-wrap gap-2">
            {weekOptions.map((w) => (
              <Link
                key={w}
                href={`/admin/taxassist?week=${w}`}
                aria-current={w === weekEnd ? "page" : undefined}
                className={`rounded-md border px-3 py-1.5 text-sm ${w === weekEnd ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-secondary"}`}
              >
                w/e {w}
                {w === upcoming.weekEnd ? " · next" : ""}
              </Link>
            ))}
          </nav>
          <p className="text-sm leading-relaxed text-muted-foreground">{fmtWeekRange(weekStart, weekEnd)}</p>
          <GenerateControls weekEnd={weekEnd} hasRuns={weekRuns.length > 0} />
        </Section>

        <Section id="versions" title="Versions">
          {weekRuns.length === 0 ? (
            <p className="text-sm text-muted-foreground">No run for this week yet. The Saturday job, or Generate now, creates version 1.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
              {weekRuns.map((r) => (
                <li key={r.idempotencyKey}>
                  <Link
                    href={`/admin/taxassist?week=${weekEnd}&v=${r.version}`}
                    className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm hover:bg-secondary ${selected?.version === r.version ? "bg-secondary" : ""}`}
                  >
                    <span className="font-medium text-foreground">
                      v{r.version} · {r.trigger} · {when(r.createdAt)} · {r.createdBy.name}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="font-mono text-foreground">{gbp(r.snapshot.totals.gross)}</span>
                      <StatusBadge status={r.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>

        {selected && (
          <>
            <Section
              id="summary"
              title={`Version ${selected.version} summary`}
              aside={<span className="font-mono text-xs text-muted-foreground">hash {selected.contentHash.slice(0, 12)}</span>}
            >
              <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {[
                  ["Employees", String(selected.snapshot.totals.employees)],
                  ["Worked", `${h(selected.snapshot.totals.workedHours)} · ${gbp(selected.snapshot.totals.workedPay)}`],
                  ["Holiday", `${h(selected.snapshot.totals.holidayHours)} · ${gbp(selected.snapshot.totals.holidayPay)}`],
                  ["SSP", `${selected.snapshot.totals.sickDays}d · ${gbp(selected.snapshot.totals.ssp)}`],
                  ["Adjustments", gbp(selected.snapshot.totals.adjustments)],
                  ["Gross requirement", gbp(selected.snapshot.totals.gross)],
                  ["Considered / excluded", `${selected.snapshot.headcount.considered} / ${selected.snapshot.headcount.excluded}`],
                  ["Status", STATUS_LABEL[selected.status]],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-lg border border-border bg-card p-3">
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold text-foreground">{v}</dd>
                  </div>
                ))}
              </dl>
              {selected.decision && (
                <p className="text-sm leading-relaxed text-foreground">
                  {STATUS_LABEL[selected.decision.kind]} by {selected.decision.by.name} at {when(selected.decision.at)}
                  {selected.decision.notes ? `: ${selected.decision.notes}` : "."}
                  {selected.decision.override ? ` HR override: ${selected.decision.override.reason}` : ""}
                </p>
              )}
              {selected.status === "approved" && (
                <p className="text-sm text-muted-foreground">This approved snapshot is locked. Any change creates a new version that needs fresh approval.</p>
              )}
            </Section>

            <Section id="recon" title="Reconciliation" aside={<span className="text-xs text-muted-foreground">{failed} failed</span>}>
              <ul className="flex flex-col gap-2">
                {checks.map((c) => (
                  <li key={c.key} className="flex items-start gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm">
                    <CheckIcon status={c.status} />
                    <span className="leading-relaxed">
                      <span className="font-medium text-foreground">{c.label}.</span>{" "}
                      <span className="text-muted-foreground">{c.detail}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Section>

            <Section id="exceptions" title={`Exceptions (${selected.snapshot.exceptions.length})`} aside={<span className="text-xs text-muted-foreground">{material} material</span>}>
              {selected.snapshot.exceptions.length === 0 ? (
                <p className="text-sm text-muted-foreground">None.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {selected.snapshot.exceptions.map((e, i) => (
                    <li key={`${e.code}-${i}`} className="flex items-start gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm">
                      {e.severity === "material" ? (
                        <XCircle className="h-4 w-4 shrink-0 text-destructive" aria-label="Material" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-muted-foreground" aria-label="Warning" />
                      )}
                      <span className="leading-relaxed text-foreground">
                        {e.name ? <span className="font-medium">{e.name}: </span> : null}
                        {e.message}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section id="lines" title="Employees in this run">
              {selected.snapshot.lines.length === 0 ? (
                <p className="text-sm text-muted-foreground">No employed staff in this week.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead className="bg-secondary text-left text-xs text-secondary-foreground">
                      <tr>
                        {["Employee", "Rate", "Rota", "Worked", "Holiday", "Sick / SSP", "Adj.", "Gross", "Notes"].map((c) => (
                          <th key={c} scope="col" className="px-3 py-2 font-medium">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border bg-card">
                      {selected.snapshot.lines.map((l) => (
                        <tr key={l.barberId} className="align-top">
                          <td className="px-3 py-2">
                            <div className="font-medium text-foreground">{l.name}</div>
                            <div className="text-xs text-muted-foreground">
                              {l.payrollRef} · {l.siteName ?? "No site"} · {l.employedDays}/7 days employed
                            </div>
                          </td>
                          <td className="px-3 py-2 font-mono">{l.hourlyRate == null ? "Missing" : `${gbp(l.hourlyRate)}/h`}</td>
                          <td className="px-3 py-2 font-mono">{h(l.rotaHours)}</td>
                          <td className="px-3 py-2 font-mono">
                            {h(l.workedHours)}
                            <br />
                            {gbp(l.workedPay)}
                          </td>
                          <td className="px-3 py-2 font-mono">
                            {h(l.holidayHours)}
                            <br />
                            {gbp(l.holidayPay)}
                          </td>
                          <td className="px-3 py-2 font-mono">
                            {l.sickDays}d / {l.sspDays}d
                            <br />
                            {gbp(l.ssp)}
                          </td>
                          <td className="px-3 py-2 font-mono">{gbp(l.adjustments)}</td>
                          <td className="px-3 py-2 font-mono font-semibold">{gbp(l.gross)}</td>
                          <td className="px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                            {l.notes.length ? l.notes.join(" · ") : "None"}
                            <details className="mt-1">
                              <summary className="cursor-pointer text-foreground">Days</summary>
                              <ul className="mt-1 flex flex-col gap-0.5">
                                {l.days.map((d) => (
                                  <li key={d.date}>
                                    {d.date} · {d.category}
                                    {d.rotaHours != null ? ` · rota ${h(d.rotaHours)}` : ""} · {gbp(d.pay)}
                                    {d.note ? ` · ${d.note}` : ""}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-secondary font-mono text-sm text-secondary-foreground">
                      <tr>
                        <th scope="row" className="px-3 py-2 text-left font-sans">
                          Total
                        </th>
                        <td />
                        <td className="px-3 py-2">{h(selected.snapshot.lines.reduce((s, l) => s + l.rotaHours, 0))}</td>
                        <td className="px-3 py-2">{gbp(selected.snapshot.totals.workedPay)}</td>
                        <td className="px-3 py-2">{gbp(selected.snapshot.totals.holidayPay)}</td>
                        <td className="px-3 py-2">{gbp(selected.snapshot.totals.ssp)}</td>
                        <td className="px-3 py-2">{gbp(selected.snapshot.totals.adjustments)}</td>
                        <td className="px-3 py-2 font-semibold">{gbp(selected.snapshot.totals.gross)}</td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </Section>

            <Section id="exclusions" title={`Excluded (${selected.snapshot.exclusions.length})`}>
              {selected.snapshot.exclusions.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nobody excluded.</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {selected.snapshot.exclusions.map((x) => (
                    <li key={x.barberId} className="flex items-start gap-2 text-sm">
                      <CircleSlash className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="leading-relaxed text-foreground">
                        <span className="font-medium">{x.name}</span>: {x.reason}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            {viewer.isHr && isLatest && (selected.status === "pending_hr" || selected.status === "changes_requested") && selected.snapshot.lines.length > 0 && (
              <Section id="adjust" title="Other adjustments">
                <AdjustmentForm runKey={selected.idempotencyKey} people={selected.snapshot.lines.map((l) => ({ barberId: l.barberId, name: l.name }))} />
              </Section>
            )}

            {viewer.isHr && selected.status === "pending_hr" && (
              <Section id="decide" title="HR decision">
                {(material > 0 || failed > 0) && (
                  <p className="text-sm leading-relaxed text-destructive">
                    {material} material exception(s) and {failed} failed check(s) remain. Approval needs an HR override with a reason, which is audited.
                  </p>
                )}
                <DecisionControls runKey={selected.idempotencyKey} hash={selected.contentHash} needsOverride={material > 0 || failed > 0} />
              </Section>
            )}

            {draft && send && (
              <Section id="email" title="Email preview (what would be sent)">
                <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 text-sm">
                  <dl className="grid gap-1 sm:grid-cols-[6rem_1fr]">
                    <dt className="text-muted-foreground">To</dt>
                    <dd className="font-mono text-foreground">{draft.to}</dd>
                    <dt className="text-muted-foreground">Subject</dt>
                    <dd className="text-foreground">{draft.subject}</dd>
                    <dt className="text-muted-foreground">Attachment</dt>
                    <dd className="font-mono text-foreground">{draft.attachmentName}</dd>
                  </dl>
                  <pre className="whitespace-pre-wrap rounded-md bg-secondary p-3 font-mono text-xs leading-relaxed text-secondary-foreground">{draft.text}</pre>
                  <details>
                    <summary className="cursor-pointer text-foreground">Attachment contents (CSV)</summary>
                    <pre className="mt-2 overflow-x-auto rounded-md bg-secondary p-3 font-mono text-xs leading-relaxed text-secondary-foreground">{draft.csv}</pre>
                  </details>
                  <SendControl runKey={selected.idempotencyKey} enabled={viewer.isHr && selected.status === "approved"} reason={send.reason} />
                </div>
              </Section>
            )}
          </>
        )}

        <Section id="audit" title="Audit trail">
          {audit.length === 0 ? (
            <p className="text-sm text-muted-foreground">No entries for this week.</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {audit.map((a, i) => (
                <li key={`${a.at}-${i}`} className="rounded-md border border-border bg-card px-3 py-2 text-sm leading-relaxed">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{a.action}</Badge>
                    <span className="text-xs text-muted-foreground">
                      {when(a.at)} · {a.actor.name} · v{a.detail.version} · {gbp(a.detail.totals.gross)} · to {a.detail.recipient}
                    </span>
                  </div>
                  <p className="mt-1 text-foreground">{a.summary}</p>
                </li>
              ))}
            </ol>
          )}
        </Section>
      </div>
    </>
  )
}
