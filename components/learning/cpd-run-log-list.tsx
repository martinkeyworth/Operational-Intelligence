import { fmtUkDateTime, type CpdRunLog } from "@/lib/cpd-chase-preview-shared"

const KIND_TEXT = { chase: "Chase", escalation: "Escalation", summary: "Leader summary" } as const

export function CpdRunLogList({ runs }: { runs: (CpdRunLog & { label: string })[] }) {
  if (runs.length === 0) {
    return <p className="text-sm leading-relaxed text-muted-foreground">No chase runs have sent anything yet.</p>
  }
  return (
    <div className="flex flex-col gap-4">
      {runs.map((run) => (
        <section key={run.runDate} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
            <h3 className="font-medium">Run {run.label}</h3>
            <span className="text-sm text-muted-foreground">
              {run.sent} sent{run.failed ? ` · ${run.failed} failed` : ""}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-1 pr-4 font-medium">Sent (UK)</th>
                  <th className="py-1 pr-4 font-medium">Type</th>
                  <th className="py-1 pr-4 font-medium">About</th>
                  <th className="py-1 pr-4 font-medium">To</th>
                  <th className="py-1 font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {run.entries.map((e, idx) => (
                  <tr key={`${e.to}-${e.ref ?? "summary"}-${idx}`} className="border-t border-border">
                    <td className="py-1 pr-4 whitespace-nowrap">{fmtUkDateTime(e.sentAt)}</td>
                    <td className="py-1 pr-4">{KIND_TEXT[e.kind]}</td>
                    <td className="py-1 pr-4">{e.personName ? `${e.personName} — ${e.findingLabel}` : "All chases this run"}</td>
                    <td className="py-1 pr-4">{e.to}</td>
                    <td className="py-1">{e.status === "sent" ? "Sent" : "Failed"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  )
}
