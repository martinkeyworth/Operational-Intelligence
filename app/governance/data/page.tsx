import { requireDashboard } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { loadDataGovernance } from "@/lib/data-governance"

export const dynamic = "force-dynamic"

function fmtDateTime(iso: string | null) {
  if (!iso) return "—"
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(
    new Date(iso),
  )
}

function fmtBytes(n: number) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${Math.round(n / 1024)} KB`
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 md:p-5">
      <h2 id={id} className="text-base font-semibold text-card-foreground">
        {title}
      </h2>
      {children}
    </section>
  )
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-mono text-sm text-foreground">{value}</dd>
    </div>
  )
}

const STATUS_STYLE: Record<string, string> = {
  ok: "bg-secondary text-secondary-foreground",
  skipped: "bg-muted text-muted-foreground",
  running: "bg-muted text-foreground",
  error: "bg-destructive text-destructive-foreground",
}

export default async function DataGovernancePage() {
  const user = await requireDashboard()
  const d = await loadDataGovernance()

  return (
    <AppShell user={user}>
      <PageHeader
        meta="Governance"
        title="Data & storage"
        subtitle="Schema ledger, scheduled job runs, retention and payslip storage. Everything here is read-only: nothing is migrated, purged or moved from this page."
      />
      <div className="flex flex-col gap-5 px-5 py-6 md:px-8">
        <Section id="schema" title="Schema and migration ledger">
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Fact label="Live tables" value={d.fingerprint.tables} />
            <Fact label="Live columns" value={d.fingerprint.columns} />
            <Fact label="Fingerprint" value={d.fingerprint.hash} />
            <Fact label="Defined in code" value={d.inventory.both.length + d.inventory.codeOnly.length} />
            <Fact label="Only in raw SQL" value={d.inventory.liveOnly.length} />
            <Fact label="In code, not live" value={d.inventory.codeOnly.length} />
            <Fact label="Ledger" value={d.migrations.ledgerPresent ? "Present" : "Not yet created"} />
            <Fact label="Pending migrations" value={d.migrations.pending.join(", ") || "None"} />
          </dl>
          {d.inventory.liveOnly.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                {`Tables without a code definition (${d.inventory.liveOnly.length})`}
              </summary>
              <p className="mt-2 break-words font-mono text-xs leading-relaxed text-foreground">
                {d.inventory.liveOnly.join(", ")}
              </p>
            </details>
          )}
        </Section>

        <Section id="cron" title="Scheduled jobs">
          <p className="text-sm leading-relaxed text-muted-foreground">
            {d.cronRuns === null
              ? `${d.schedules.length} schedules configured. Run history starts once the cron_runs table is created (migration pending), and only production runs are recorded.`
              : `${d.schedules.length} schedules configured. Latest ${d.cronRuns.length} runs below.`}
          </p>
          {d.cronRuns && d.cronRuns.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Job</th>
                    <th className="py-2 pr-3 font-medium">Started</th>
                    <th className="py-2 pr-3 font-medium">Finished</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium">Error</th>
                  </tr>
                </thead>
                <tbody>
                  {d.cronRuns.map((r) => (
                    <tr key={r.id} className="border-t border-border align-top">
                      <td className="py-2 pr-3 font-mono text-xs">{r.job}</td>
                      <td className="py-2 pr-3">{fmtDateTime(r.startedAt)}</td>
                      <td className="py-2 pr-3">{fmtDateTime(r.finishedAt)}</td>
                      <td className="py-2 pr-3">
                        <span className={`rounded px-2 py-0.5 text-xs ${STATUS_STYLE[r.status] ?? STATUS_STYLE.running}`}>
                          {r.status}
                        </span>
                      </td>
                      <td className="py-2 text-xs text-muted-foreground">{r.errorSummary ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ul className="flex flex-col gap-1 font-mono text-xs text-foreground">
              {d.schedules.map((s) => (
                <li key={`${s.path}-${s.schedule}`} className="flex flex-wrap justify-between gap-2 border-t border-border py-1.5">
                  <span className="break-all">{s.path}</span>
                  <span className="text-muted-foreground">{s.schedule}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section id="retention" title="Retention (report only)">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Counts of what each policy would remove. Purging is not enabled and has no code path.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Data</th>
                  <th className="py-2 pr-3 font-medium">Keep</th>
                  <th className="py-2 pr-3 font-medium">Rows</th>
                  <th className="py-2 pr-3 font-medium">Would purge</th>
                  <th className="py-2 font-medium">Oldest</th>
                </tr>
              </thead>
              <tbody>
                {d.retention.items.map((i) => (
                  <tr key={i.key} className="border-t border-border align-top">
                    <td className="py-2 pr-3">
                      <span className="block">{i.label}</span>
                      <span className="block text-xs leading-relaxed text-muted-foreground">{i.note}</span>
                    </td>
                    <td className="py-2 pr-3">{i.rule}</td>
                    <td className="py-2 pr-3 font-mono">{i.total}</td>
                    <td className="py-2 pr-3 font-mono">{i.wouldPurge}</td>
                    <td className="py-2">{fmtDateTime(i.oldest)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section id="payslips" title="Payslip PDF storage">
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Fact label="Payslips" value={d.payslipStorage.rows} />
            <Fact label="With PDF" value={d.payslipStorage.withPdf} />
            <Fact label="Stored in database" value={fmtBytes(d.payslipStorage.bytes)} />
            <Fact label="Blob storage" value={d.payslipStorage.blobEnabled ? "On" : "Off"} />
          </dl>
          <p className="text-sm leading-relaxed text-muted-foreground">
            PDFs are served from the database through the existing permission check. To move them to private Blob storage:
          </p>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed text-foreground">
            {d.payslipStorage.readiness.missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </Section>

        <Section id="ai" title="Stored AI analysis">
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Fact label="Weekly reports" value={d.aiCleanup.total} />
            <Fact label="With analysis text" value={d.aiCleanup.withText} />
            <Fact label="Provider error text" value={d.aiCleanup.errorRows} />
            <Fact label="Genuine analysis" value={d.aiCleanup.cleanRows} />
          </dl>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Error text is hidden on reports and left out of the board email. The stored rows are unchanged until clearing is approved.
          </p>
        </Section>
      </div>
    </AppShell>
  )
}
