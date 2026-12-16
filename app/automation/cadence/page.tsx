import { requireUser } from "@/lib/access"
import { canViewCadenceProof, canAttestCadence } from "@/lib/ownership-shared"
import { getCadence, getAttestations, londonToday } from "@/lib/automation"
import { AutomationFrame, Section, Pill, Empty, fmtDate, inputCls } from "@/components/automation/frame"
import { ActionForm } from "@/components/automation/action-form"
import { attestCadence } from "../actions"

export const metadata = { title: "Cadence proof" }

const TONE = { "on-time": "good", late: "warn", missed: "bad", upcoming: "muted" } as const

export default async function CadencePage() {
  const user = await requireUser()
  const allowed = canViewCadenceProof(user)
  const today = londonToday()
  const [cadence, attestations] = allowed ? await Promise.all([getCadence(today), getAttestations()]) : [null, []]

  return (
    <AutomationFrame
      user={user}
      allowed={allowed}
      title="Cadence proof"
      subtitle={cadence ? `Item 6. ${fmtDate(cadence.periodStart)} to ${fmtDate(cadence.periodEnd)}. Owned by Cosmin (COO); HR can see it.` : "Item 6."}
      reason="Cadence proof is for Cosmin and HR."
    >
      {cadence && (
        <Section title="Due and done">
          {cadence.items.length === 0 ? <Empty>Nothing due this period.</Empty> : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted-foreground"><th className="py-1">Item</th><th>Owner</th><th>Due</th><th>Done</th><th>Evidence</th><th>State</th></tr></thead>
              <tbody>
                {cadence.items.map((i) => (
                  <tr key={i.key} className="border-t border-border align-top">
                    <td className="py-1 pr-2">{i.title}</td>
                    <td className="pr-2">{i.owner}</td>
                    <td className="pr-2">{fmtDate(i.dueOn)}</td>
                    <td className="pr-2">{fmtDate(i.completedOn)}</td>
                    <td className="pr-2">{i.evidence ? <a href={i.evidence} className="underline">View</a> : "—"}</td>
                    <td><Pill tone={TONE[i.state]}>{i.state}</Pill></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
      )}
      {canAttestCadence(user) && (
        <Section title="Attest this period" description="Records a snapshot of the table above. Missed or late items need a note.">
          <ActionForm action={attestCadence} label="Attest" className="max-w-xl">
            <textarea name="note" rows={2} placeholder="Note" className={`${inputCls} h-auto py-2`} />
          </ActionForm>
        </Section>
      )}
      <Section title="Past attestations">
        {attestations.length === 0 ? <Empty>None yet.</Empty> : (
          <ul className="flex flex-col gap-1 text-sm">
            {attestations.map((a) => <li key={a.id}>{fmtDate(a.periodStart)} to {fmtDate(a.periodEnd)} · {a.attestedByName} {fmtDate(a.attestedAt)}{a.note ? ` · ${a.note}` : ""}</li>)}
          </ul>
        )}
      </Section>
    </AutomationFrame>
  )
}
