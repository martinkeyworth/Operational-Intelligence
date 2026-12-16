import { requireUser } from "@/lib/access"
import { isHr } from "@/lib/ownership-shared"
import { getChanges } from "@/lib/automation"
import { publishGate, type ChangeRecord } from "@/lib/governance-automation-shared"
import { AutomationFrame, Section, Pill, Empty, fmtDate, inputCls } from "@/components/automation/frame"
import { ActionForm } from "@/components/automation/action-form"
import { createChange, approveChange, updateChangeRefs, publishChange } from "../actions"

export const metadata = { title: "Change control" }

export default async function ChangesPage() {
  const user = await requireUser()
  const allowed = isHr(user)
  const data = allowed ? await getChanges() : { ready: false as const, rows: [] }

  return (
    <AutomationFrame
      user={user}
      allowed={allowed}
      title="Change control"
      subtitle="Item 7. A register of changes and the checklist before one is marked published. This records the process; it does not merge or deploy code."
      reason="Change control is HR only."
    >
      <Section title="Register a change">
        <ActionForm action={createChange} label="Add change" className="max-w-2xl rounded-md border border-border bg-card p-4">
          <input name="title" required placeholder="What is changing" className={inputCls} />
          <textarea name="description" rows={2} placeholder="Detail" className={`${inputCls} h-auto py-2`} />
          <div className="grid gap-2 md:grid-cols-3">
            <select name="category" className={inputCls}><option value="app">App</option><option value="hr-pay">HR / pay</option><option value="rates">Rates</option><option value="access">Access</option></select>
            <select name="risk" className={inputCls}><option value="low">Low risk</option><option value="medium">Medium risk</option><option value="high">High risk</option></select>
            <select name="hasMigration" className={inputCls}><option value="no">No migration</option><option value="yes">Has migration</option></select>
          </div>
          <div className="grid gap-2 md:grid-cols-3">
            <input name="prRef" placeholder="PR (e.g. #23)" className={inputCls} />
            <input name="deployRef" placeholder="Deployment id" className={inputCls} />
            <input name="migrationRef" placeholder="Migration file" className={inputCls} />
          </div>
          <input name="rollbackNote" placeholder="Rollback plan" className={inputCls} />
        </ActionForm>
      </Section>

      <Section title={`Changes (${data.rows.length})`}>
        {data.rows.length === 0 ? <Empty>No changes registered.</Empty> : (
          <ul className="flex flex-col gap-3">
            {data.rows.map((c) => {
              const gate = publishGate(c as unknown as ChangeRecord)
              return (
                <li key={c.id} className="flex flex-col gap-3 rounded-md border border-border bg-card p-4 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{c.title}</span>
                    <Pill tone={c.status === "published" ? "good" : c.status === "rejected" ? "bad" : "warn"}>{c.status}</Pill>
                    <span className="text-muted-foreground">{c.category} · {c.risk} risk · by {c.requestedByName} {fmtDate(c.createdAt)}</span>
                  </div>
                  {c.description && <p className="leading-relaxed">{c.description}</p>}
                  <ul className="grid gap-1 md:grid-cols-2">
                    {gate.map((g) => <li key={g.key} className="flex gap-2"><Pill tone={g.ok ? "good" : "warn"}>{g.ok ? "done" : "missing"}</Pill>{g.label}</li>)}
                  </ul>
                  {c.status !== "published" && c.status !== "rejected" && (
                    <div className="grid gap-3 md:grid-cols-3">
                      {!c.approvedAt && (
                        <ActionForm action={approveChange} label="Record HR decision">
                          <input type="hidden" name="id" value={c.id} />
                          <select name="decision" className={inputCls}><option value="approved">Approve</option><option value="rejected">Reject</option></select>
                          <input name="note" placeholder="Note" className={inputCls} />
                        </ActionForm>
                      )}
                      <ActionForm action={updateChangeRefs} label="Update references" variant="outline">
                        <input type="hidden" name="id" value={c.id} />
                        <input name="prRef" defaultValue={c.prRef ?? ""} placeholder="PR" className={inputCls} />
                        <input name="deployRef" defaultValue={c.deployRef ?? ""} placeholder="Deployment" className={inputCls} />
                        <select name="hasMigration" defaultValue={c.hasMigration ? "yes" : "no"} className={inputCls}><option value="no">No migration</option><option value="yes">Has migration</option></select>
                        <input name="migrationRef" defaultValue={c.migrationRef ?? ""} placeholder="Migration" className={inputCls} />
                        <input name="rollbackNote" defaultValue={c.rollbackNote ?? ""} placeholder="Rollback" className={inputCls} />
                      </ActionForm>
                      <ActionForm action={publishChange} label="Mark published" variant="secondary">
                        <input type="hidden" name="id" value={c.id} />
                      </ActionForm>
                    </div>
                  )}
                  {c.approvedByName && <span className="text-muted-foreground">HR decision by {c.approvedByName} {fmtDate(c.approvedAt)}{c.approvalNote ? ` · ${c.approvalNote}` : ""}</span>}
                  {c.publishedAt && <span className="text-muted-foreground">Published by {c.publishedByName} {fmtDate(c.publishedAt)}</span>}
                </li>
              )
            })}
          </ul>
        )}
      </Section>
    </AutomationFrame>
  )
}
