import { requireUser } from "@/lib/access"
import { isHr } from "@/lib/ownership-shared"
import { getEvidencePeople, getRecentExports, londonToday } from "@/lib/automation"
import { PACK_SECTIONS } from "@/lib/evidence-pack-shared"
import { AutomationFrame, Section, Empty, fmtDate, inputCls } from "@/components/automation/frame"

export const metadata = { title: "HMRC evidence pack" }

export default async function EvidencePage() {
  const user = await requireUser()
  const allowed = isHr(user)
  const [people, exportsList] = allowed ? await Promise.all([getEvidencePeople(), getRecentExports()]) : [[], []]
  const today = londonToday()
  const names = new Map(people.map((p) => [p.id, p.name]))

  return (
    <AutomationFrame
      user={user}
      allowed={allowed}
      title="HMRC evidence pack"
      subtitle="Item 3. One zip for one person and one period: CSVs per section plus the payslip PDFs. Nothing outside that scope is included."
      reason="Evidence packs are HR only."
    >
      <Section title="Download a pack" description={`Sections: ${PACK_SECTIONS.join(", ")}. Each download is recorded in the HR audit log.`}>
        <form method="GET" action="/api/automation/evidence" className="flex max-w-2xl flex-col gap-3 rounded-md border border-border bg-card p-4 text-sm md:flex-row md:items-end">
          <label className="flex flex-1 flex-col gap-1">
            <span className="font-medium">Person</span>
            <select name="barberId" required className={inputCls}>
              <option value="">Choose…</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.isApprentice ? " · apprentice" : ""}{p.active ? "" : " (inactive)"}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">From</span>
            <input type="date" name="from" required defaultValue={`${today.slice(0, 4)}-04-06`} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">To</span>
            <input type="date" name="to" required defaultValue={today} className={inputCls} />
          </label>
          <button className="h-9 rounded-md bg-primary px-4 font-medium text-primary-foreground hover:opacity-90">Download zip</button>
        </form>
      </Section>
      <Section title="Recent exports">
        {exportsList.length === 0 ? <Empty>No packs exported yet.</Empty> : (
          <ul className="flex flex-col gap-1 text-sm">
            {exportsList.map((e) => (
              <li key={e.id}>{names.get(e.barberId) ?? `#${e.barberId}`} · {fmtDate(e.periodFrom)} to {fmtDate(e.periodTo)} · by {e.exportedByName} {fmtDate(e.exportedAt)}</li>
            ))}
          </ul>
        )}
      </Section>
    </AutomationFrame>
  )
}
