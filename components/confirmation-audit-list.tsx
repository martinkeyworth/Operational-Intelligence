import type { ConfirmationAuditRow } from "@/lib/confirmation-audit"
import { EXCEPTION_LABEL, OVERRIDE_STATE_LABEL, penceToPounds, type ExceptionType } from "@/lib/confirm-exceptions-shared"

const KIND_LABEL: Record<string, string> = {
  "marketing-week": "Marketing week",
  "training-week": "Training week",
  "site-week": "Site week",
}

const str = (v: unknown) => (typeof v === "string" ? v : "")
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])

function fmt(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })
}

export function ConfirmationAuditList({ rows }: { rows: ConfirmationAuditRow[] }) {
  return (
    <section id="confirmation-audit" aria-labelledby="confirmation-audit-title" className="scroll-mt-24 rounded-lg border bg-card text-card-foreground">
      <div className="flex flex-col gap-1 border-b px-4 py-3">
        <h2 id="confirmation-audit-title" className="text-sm font-semibold">
          Confirmation audit
        </h2>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Every weekly confirmation: who confirmed, when, which email trigger ran and who it actually went to (from the email log).
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">No confirmations recorded yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="px-4 py-2 font-medium">Confirmation</th>
                <th scope="col" className="px-4 py-2 font-medium">Confirmer</th>
                <th scope="col" className="px-4 py-2 font-medium">Confirmed at</th>
                <th scope="col" className="px-4 py-2 font-medium">Email trigger</th>
                <th scope="col" className="px-4 py-2 font-medium">Recipients</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const d = r.detail ?? {}
                const recipients = list(d.emailRecipients)
                const failures = list(d.emailFailures)
                const isOverride = r.entity === "confirmation-override"
                const cleared = isOverride && r.action === "override-cleared"
                const exceptions = Array.isArray(d.exceptions) ? (d.exceptions as { type?: string; amountPence?: number | null; note?: string | null }[]) : []
                return (
                  <tr key={r.id} className="border-b align-top last:border-0">
                    <td className="px-4 py-2">
                      <div className="font-medium">
                        {KIND_LABEL[str(d.confirmationKind)] ?? str(d.confirmationKind)}
                        {str(d.siteName) ? ` · ${str(d.siteName)}` : ""}
                      </div>
                      <div className="text-xs text-muted-foreground">w/e {str(d.weekEnding)} · #{r.id}</div>
                      {isOverride && (
                        <div
                          className={
                            cleared
                              ? "mt-1 inline-flex rounded border px-1.5 py-0.5 text-xs text-muted-foreground"
                              : "mt-1 inline-flex rounded border border-destructive px-1.5 py-0.5 text-xs font-medium text-destructive"
                          }
                        >
                          {cleared ? "Override flag cleared by manager" : OVERRIDE_STATE_LABEL}
                        </div>
                      )}
                      {isOverride && !cleared && exceptions.length > 0 && (
                        <ul className="mt-1 text-xs leading-relaxed">
                          {exceptions.map((e, i) => (
                            <li key={i}>
                              {EXCEPTION_LABEL[e.type as ExceptionType] ?? e.type}
                              {typeof e.amountPence === "number" ? ` ${penceToPounds(e.amountPence)}` : ""}
                              {e.note ? ` — ${e.note}` : ""}
                            </li>
                          ))}
                          {str(d.note) && <li>Note: {str(d.note)}</li>}
                        </ul>
                      )}
                      {cleared && <div className="mt-1 text-xs text-muted-foreground">{r.summary}</div>}
                    </td>
                    <td className="px-4 py-2">
                      <div>{str(d.confirmerName)}</div>
                      <div className="text-xs text-muted-foreground">{str(d.confirmerEmail)}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2">{fmt(str(d.confirmedAt) || r.createdAt)}</td>
                    <td className="px-4 py-2">{str(d.emailTrigger) || "none"}</td>
                    <td className="px-4 py-2">
                      {recipients.length ? recipients.join(", ") : <span className="text-muted-foreground">None sent</span>}
                      {failures.length > 0 && <div className="text-xs text-destructive">Failed: {failures.join(", ")}</div>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
