import { requireUser } from "@/lib/access"
import { isHr } from "@/lib/ownership-shared"
import { getRulesWatch } from "@/lib/automation"
import { AutomationFrame, Section, Pill, Empty, fmtDate, inputCls } from "@/components/automation/frame"
import { ActionForm } from "@/components/automation/action-form"
import { decideRule } from "../actions"

export const metadata = { title: "Rule watch" }

const show = (v: unknown) =>
  v && typeof v === "object" ? Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${x}`).join(", ") : "—"

export default async function RulesPage() {
  const user = await requireUser()
  const allowed = isHr(user)
  const data = allowed ? await getRulesWatch() : { ready: false as const, sources: [], proposals: [] }
  const open = data.proposals.filter((p) => p.status === "proposed")
  const decided = data.proposals.filter((p) => p.status !== "proposed")

  return (
    <AutomationFrame
      user={user}
      allowed={allowed}
      title="Rule watch"
      subtitle="Item 4. The daily job reads GOV.UK pages and proposes changes. It never changes a rate or anyone's pay. HR approves, and approval records the new effective-dated rate."
      reason="Rule changes are approved by HR only."
    >
      <Section title="Sources checked">
        {data.sources.length === 0 ? <Empty>No sources yet. They are seeded by the Stage 9 migration.</Empty> : (
          <ul className="flex flex-col gap-1 text-sm">
            {data.sources.map((s) => (
              <li key={s.id} className="flex flex-wrap gap-2">
                <a href={s.url} target="_blank" rel="noreferrer" className="font-medium underline">{s.title}</a>
                <Pill>{s.ruleKind}</Pill>
                <span className="text-muted-foreground">Last checked {fmtDate(s.lastCheckedAt)} · {s.lastStatus ?? "never"}{s.lastError ? ` · ${s.lastError}` : ""}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={`Proposals waiting for HR (${open.length})`}>
        {open.length === 0 ? <Empty>No proposed changes.</Empty> : (
          <ul className="flex flex-col gap-3">
            {open.map((p) => (
              <li key={p.id} className="flex flex-col gap-2 rounded-md border border-border bg-card p-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone="warn">{p.ruleKind}</Pill>
                  <a href={p.sourceUrl ?? "#"} target="_blank" rel="noreferrer" className="font-semibold underline">{p.sourceTitle ?? p.sourceKey}</a>
                  <span className="text-muted-foreground">Detected {fmtDate(p.detectedAt)} · effective {fmtDate(p.effectiveFrom)}</span>
                </div>
                <p><span className="text-muted-foreground">Now:</span> {show(p.oldValues)}</p>
                <p><span className="text-muted-foreground">Proposed:</span> {show(p.newValues)}</p>
                {p.impactSummary && <p className="leading-relaxed">{p.impactSummary}</p>}
                <ActionForm action={decideRule} label="Record decision" className="max-w-xl">
                  <input type="hidden" name="id" value={p.id} />
                  <div className="flex flex-col gap-2 md:flex-row">
                    <select name="decision" required className={inputCls}>
                      <option value="approved">Approve</option>
                      <option value="rejected">Reject</option>
                    </select>
                    <input type="date" name="effectiveFrom" defaultValue={p.effectiveFrom ?? ""} className={inputCls} />
                  </div>
                  <input name="note" placeholder="Note (required to reject)" className={inputCls} />
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Decided (kept on record)">
        {decided.length === 0 ? <Empty>None yet.</Empty> : (
          <ul className="flex flex-col gap-1 text-sm">
            {decided.map((p) => (
              <li key={p.id}>{p.ruleKind} · <Pill tone={p.status === "approved" ? "good" : "muted"}>{p.status}</Pill> by {p.decidedByName} {fmtDate(p.decidedAt)}{p.decisionNote ? ` · ${p.decisionNote}` : ""}{p.appliedRef ? ` · ${p.appliedRef}` : ""}</li>
            ))}
          </ul>
        )}
      </Section>
    </AutomationFrame>
  )
}
