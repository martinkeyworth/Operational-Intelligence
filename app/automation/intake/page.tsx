import { requireUser } from "@/lib/access"
import { isHr } from "@/lib/ownership-shared"
import { getIntakeQueue, getUnconfirmedPayslipAges, getEvidencePeople, londonToday } from "@/lib/automation"
import { ageBucket, ageDays, chaseLevel } from "@/lib/intake-shared"
import { AutomationFrame, Section, Pill, Empty, fmtDate, inputCls } from "@/components/automation/frame"
import { ActionForm } from "@/components/automation/action-form"
import { uploadIntake, approveIntake, rejectIntake } from "../actions"

export const metadata = { title: "Payslip intake" }

export default async function IntakePage() {
  const user = await requireUser()
  const allowed = isHr(user)
  const [queue, ages, people] = allowed ? await Promise.all([getIntakeQueue(), getUnconfirmedPayslipAges(), getEvidencePeople()]) : [[], [], []]
  const today = londonToday()
  const waiting = queue.filter((q) => q.status === "queued" || q.status === "duplicate")
  const done = queue.filter((q) => q.status === "imported" || q.status === "rejected").slice(0, 20)

  const buckets = new Map<string, { manager: number; individual: number }>()
  for (const a of ages) {
    const b = ageBucket(ageDays(a.uploadedAt.slice(0, 10), today))
    const cur = buckets.get(b) ?? { manager: 0, individual: 0 }
    if (a.side === "manager") cur.manager++
    else cur.individual++
    buckets.set(b, cur)
  }

  return (
    <AutomationFrame
      user={user}
      allowed={allowed}
      title="Payslip intake"
      subtitle="Item 1. Files land here first. Nothing becomes a payslip until HR approves it."
      reason="Payslip intake is HR only (Martin, Cosmin, Luke)."
    >
      <Section
        title="How files arrive"
        description="HR can upload here. An external mailbox watcher for HR@ can post to POST /api/automation/intake (multipart: file, optional record JSON, sourceRef) with the intake token. That watcher is a separate component and is not built in this app."
      >
        <ActionForm action={uploadIntake} label="Add to queue" encType="multipart/form-data" className="max-w-xl rounded-md border border-border bg-card p-4">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Payslip PDFs</span>
            <input name="files" type="file" accept="application/pdf" multiple required className="text-sm" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Extracted record (optional JSON, same shape as the bulk importer)</span>
            <textarea name="record" rows={3} className={`${inputCls} h-auto py-2 font-mono`} />
          </label>
        </ActionForm>
      </Section>

      <Section title={`Waiting for HR (${waiting.length})`}>
        {waiting.length === 0 ? (
          <Empty>Nothing waiting.</Empty>
        ) : (
          <ul className="flex flex-col gap-3">
            {waiting.map((q) => (
              <li key={q.id} className="flex flex-col gap-3 rounded-md border border-border bg-card p-4">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-semibold">{q.fileName}</span>
                  <Pill>{q.source}</Pill>
                  <Pill tone={q.ageDays >= 7 ? "bad" : q.ageDays >= 3 ? "warn" : "muted"}>{q.ageDays}d old</Pill>
                  {q.status === "duplicate" && <Pill tone="bad">Possible duplicate</Pill>}
                  <span className="text-muted-foreground">
                    Received {fmtDate(q.receivedAt)} · {q.detectedName ?? "person not detected"} · {q.taxYear ?? "?"} week {q.taxWeek ?? "?"}
                  </span>
                </div>
                {q.duplicateReason && <p className="text-sm text-destructive">{q.duplicateReason}</p>}
                {q.validationErrors.length > 0 && (
                  <ul className="list-disc pl-5 text-sm text-destructive">
                    {q.validationErrors.map((e) => <li key={e}>{e}</li>)}
                  </ul>
                )}
                <div className="grid gap-3 md:grid-cols-2">
                  <ActionForm action={approveIntake} label="Approve and import">
                    <input type="hidden" name="id" value={q.id} />
                    <label className="flex flex-col gap-1 text-sm">
                      <span>Person</span>
                      <select name="barberId" defaultValue={q.detectedBarberId ?? ""} className={inputCls} required>
                        <option value="">Choose…</option>
                        {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.active ? "" : " (inactive)"}</option>)}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-sm">
                      <span>Record JSON (edit to correct extracted values)</span>
                      <textarea name="record" rows={3} defaultValue={q.extracted ? JSON.stringify(q.extracted) : ""} className={`${inputCls} h-auto py-2 font-mono text-xs`} />
                    </label>
                  </ActionForm>
                  <ActionForm action={rejectIntake} label="Reject" variant="outline">
                    <input type="hidden" name="id" value={q.id} />
                    <label className="flex flex-col gap-1 text-sm">
                      <span>Reason (kept on record)</span>
                      <input name="reason" required className={inputCls} />
                    </label>
                  </ActionForm>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Unconfirmed payslips by age" description="Stage 8 confirmation tasks still open. 3+ days gets a reminder, 14+ days escalates to HR.">
        {buckets.size === 0 ? (
          <Empty>No unconfirmed sides.</Empty>
        ) : (
          <table className="w-full max-w-xl text-sm">
            <thead><tr className="text-left text-muted-foreground"><th className="py-1">Age</th><th>Manager side</th><th>Individual side</th><th>Chase</th></tr></thead>
            <tbody>
              {(["0-2 days", "3-6 days", "7-13 days", "14+ days"] as const).filter((b) => buckets.has(b)).map((b) => {
                const v = buckets.get(b)!
                const lvl = chaseLevel(b === "0-2 days" ? 0 : b === "3-6 days" ? 3 : b === "7-13 days" ? 7 : 14)
                return (
                  <tr key={b} className="border-t border-border">
                    <td className="py-1">{b}</td><td>{v.manager}</td><td>{v.individual}</td><td>{lvl}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Recently decided">
        {done.length === 0 ? <Empty>None yet.</Empty> : (
          <ul className="flex flex-col gap-1 text-sm">
            {done.map((q) => (
              <li key={q.id}>
                {q.fileName} · <Pill tone={q.status === "imported" ? "good" : "muted"}>{q.status}</Pill> by {q.reviewedByName ?? "—"} {fmtDate(q.reviewedAt)}
                {q.importedPayslipId ? ` · payslip #${q.importedPayslipId}` : ""}{q.rejectReason ? ` · ${q.rejectReason}` : ""}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </AutomationFrame>
  )
}
