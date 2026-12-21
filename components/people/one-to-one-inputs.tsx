import { fmtMinutes } from "@/lib/rota/booksy-rota-shared"
import type { OneToOneInputs } from "@/lib/one-to-one-inputs"

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 bg-card px-4 py-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium text-foreground">{value}</dd>
    </div>
  )
}

export function OneToOneInputsSection({ inputs, isSelf }: { inputs: OneToOneInputs; isSelf: boolean }) {
  const { cpd, utilisation } = inputs
  return (
    <section id="one-to-one-inputs" aria-labelledby="oti-h" className="scroll-mt-24 flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="oti-h" className="text-sm font-semibold text-foreground">
          Inputs for this 1-2-1
        </h2>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {isSelf
            ? "Your CPD progress and utilisation, as your manager sees them when preparing your 1-2-1."
            : "CPD progress and utilisation to prepare the 1-2-1. Read-only."}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">CPD & training progress</h3>
        <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Plan" value={cpd.planStatus === "in-place" ? `In place${cpd.targetRole ? ` · ${cpd.targetRole}` : ""}` : "Missing"} />
          <Stat label="Last review" value={cpd.lastReviewedOn ?? "Never reviewed"} />
          <Stat label="Actions delivered" value={String(cpd.delivered)} />
          <Stat label="Actions outstanding" value={`${cpd.outstanding}${cpd.overdue ? ` (${cpd.overdue} overdue)` : ""}`} />
        </dl>
        {cpd.chases.length === 0 ? (
          <p className="text-xs leading-relaxed text-muted-foreground">No CPD chases sent.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
            {cpd.chases.map((c) => (
              <li key={c.ref} className="flex flex-col gap-0.5 px-4 py-3">
                <span className="text-sm font-medium text-foreground">{c.label}</span>
                <span className="text-xs leading-relaxed text-muted-foreground">
                  {c.detail} · chased {c.firstChasedOn}
                  {c.lastChasedOn && c.lastChasedOn !== c.firstChasedOn ? `, last ${c.lastChasedOn}` : ""}
                  {c.escalatedOn ? ` · escalated ${c.escalatedOn}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Utilisation{utilisation.kind === "booksy" ? ` · ${utilisation.source}, w/c ${utilisation.weekCommencing}` : ""}
        </h3>
        {utilisation.kind === "none" ? (
          <p className="rounded-lg border border-border bg-card px-4 py-3 text-sm text-foreground">{utilisation.label}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Site</th>
                  <th className="px-4 py-2 font-medium">Booked</th>
                  <th className="px-4 py-2 font-medium">Time Reservations</th>
                  <th className="px-4 py-2 font-medium">Available</th>
                  <th className="px-4 py-2 font-medium">Utilisation</th>
                  <th className="px-4 py-2 font-medium">Next week</th>
                </tr>
              </thead>
              <tbody>
                {utilisation.rows.map((r) => (
                  <tr key={r.siteId} className="border-t border-border">
                    <td className="px-4 py-2">{r.siteName}</td>
                    <td className="px-4 py-2">{fmtMinutes(r.bookedMinutes)}</td>
                    <td className="px-4 py-2">{fmtMinutes(r.reservationMinutes)}</td>
                    <td className="px-4 py-2">{fmtMinutes(r.availableMinutes)}</td>
                    <td className="px-4 py-2 font-medium">
                      {r.utilisationPct === null ? "No hours" : `${r.utilisationPct}%${r.overHundred ? " (over 100%, not capped)" : ""}`}
                    </td>
                    <td className="px-4 py-2">{r.nextWeekPct === null ? "—" : `${r.nextWeekPct}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs leading-relaxed text-muted-foreground">{utilisation.note}</p>
      </div>
    </section>
  )
}
