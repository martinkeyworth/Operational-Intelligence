import { requireUser } from "@/lib/access"
import { canSeeCustomerLoop, canEditCustomerLoop } from "@/lib/ownership-shared"
import { getCustomerSignals, londonToday } from "@/lib/automation"
import { SIGNAL_SOURCES, SIGNAL_KINDS, isStale } from "@/lib/customer-loop-shared"
import { AutomationFrame, Section, Pill, Empty, fmtDate, inputCls } from "@/components/automation/frame"
import { ActionForm } from "@/components/automation/action-form"
import { addSignal, importSignals, moveSignal } from "../actions"

export const metadata = { title: "Customer loop" }

export default async function CustomersPage() {
  const user = await requireUser()
  const allowed = canSeeCustomerLoop(user)
  const edit = canEditCustomerLoop(user)
  const today = londonToday()
  const data = allowed ? await getCustomerSignals(today) : null
  const siteName = new Map((data?.sites ?? []).map((s: { id: number; name: string }) => [s.id, s.name]))

  return (
    <AutomationFrame
      user={user}
      allowed={allowed}
      title="Customer loop"
      subtitle="Item 11. Owned by Mario. Counts and lists only, no ratings or scores. Booksy, Google and Wix are entered manually or by CSV: none of them is connected automatically."
      reason="The customer loop is for Mario, HR and Cosmin."
    >
      {data && (
        <>
          <Section title="Counts">
            <pre className="overflow-x-auto rounded-md border border-border bg-muted p-3 text-xs">{JSON.stringify(data.counts, null, 2)}</pre>
          </Section>
          {edit && (
            <div className="grid gap-4 lg:grid-cols-2">
              <Section title="Log one item">
                <ActionForm action={addSignal} label="Log" className="rounded-md border border-border bg-card p-4">
                  <div className="grid gap-2 md:grid-cols-2">
                    <select name="source" className={inputCls}>{SIGNAL_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}</select>
                    <select name="kind" className={inputCls}>{SIGNAL_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select>
                    <input type="date" name="receivedOn" defaultValue={today} className={inputCls} />
                    <select name="siteId" className={inputCls}><option value="">No site</option>{data.sites.map((s: { id: number; name: string }) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                  </div>
                  <input name="customerRef" placeholder="Customer (name or initials)" className={inputCls} />
                  <input name="externalRef" placeholder="Link or reference" className={inputCls} />
                  <textarea name="summary" required rows={2} placeholder="What they said" className={`${inputCls} h-auto py-2`} />
                </ActionForm>
              </Section>
              <Section title="Import CSV" description="Columns: source, kind, receivedOn, siteId, customerRef, summary, externalRef.">
                <ActionForm action={importSignals} label="Import" encType="multipart/form-data" className="rounded-md border border-border bg-card p-4">
                  <input type="file" name="csv" accept=".csv,text/csv" required className="text-sm" />
                </ActionForm>
              </Section>
            </div>
          )}
          <Section title={`Items (${data.rows.length})`}>
            {data.rows.length === 0 ? <Empty>Nothing logged yet.</Empty> : (
              <ul className="flex flex-col gap-2">
                {data.rows.map((r) => (
                  <li key={r.id} className="flex flex-col gap-2 rounded-md border border-border bg-card p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Pill>{r.source}</Pill><Pill>{r.kind}</Pill>
                      <Pill tone={r.status === "closed" ? "good" : r.status === "open" && isStale(r.receivedOn, today) ? "bad" : "warn"}>{r.status}{r.status === "open" && isStale(r.receivedOn, today) ? " · stale" : ""}</Pill>
                      <span className="text-muted-foreground">{fmtDate(r.receivedOn)}{r.siteId ? ` · ${siteName.get(r.siteId) ?? ""}` : ""}{r.customerRef ? ` · ${r.customerRef}` : ""} · {r.entryMethod}</span>
                    </div>
                    <p className="leading-relaxed">{r.summary}</p>
                    {r.response && <p className="text-muted-foreground">Response: {r.response}</p>}
                    {edit && r.status !== "closed" && (
                      <ActionForm action={moveSignal} label={r.status === "open" ? "Mark actioned" : "Close"} variant="outline" className="max-w-xl">
                        <input type="hidden" name="id" value={r.id} />
                        <input type="hidden" name="to" value={r.status === "open" ? "actioned" : "closed"} />
                        <input name="response" defaultValue={r.response ?? ""} placeholder="What was done" className={inputCls} />
                      </ActionForm>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </AutomationFrame>
  )
}
