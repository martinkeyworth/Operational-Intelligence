import Link from "next/link"
import { loadPersonalCompletion } from "@/lib/personal-details"
import { fieldLabel, COMPLETION_LABEL as STATE_LABEL } from "@/lib/personal-details-shared"

export async function PersonalDetailsCompletion() {
  const { rows, ready } = await loadPersonalCompletion().catch(() => ({ rows: [], ready: false }))
  const open = rows.filter((r) => r.state !== "complete")
  const awaitingPerson = open.filter((r) => r.state === "awaiting-person").length
  const hrGaps = open.length - awaitingPerson

  return (
    <section aria-labelledby="personal-completion" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-col gap-1">
        <h2 id="personal-completion" className="text-sm font-medium text-foreground">
          Personal details completion (HR only)
        </h2>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {ready
            ? `${rows.length - open.length} of ${rows.length} records complete · ${awaitingPerson} asked of the person in their own area · ${hrGaps} HR-completed gaps (no login).`
            : "Personal details aren't switched on yet — the migration hasn't been applied."}
        </p>
      </div>
      {ready && open.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {open.map((r) => (
            <li key={r.barberId} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between">
              <Link href={`/people/${r.barberId}#personal-details`} className="text-sm font-medium text-foreground underline-offset-4 hover:underline">
                {r.name}
              </Link>
              <span className="text-xs text-muted-foreground">
                {STATE_LABEL[r.state]} · missing {r.missing.map((k) => fieldLabel(k).toLowerCase()).join(", ")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
