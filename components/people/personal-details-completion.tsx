import Link from "next/link"
import { loadPersonalCompletion } from "@/lib/personal-details"
import { loadAllRegistrationFields } from "@/lib/people/registration"
import {
  REGISTRATION_STATE_LABEL,
  buildCompletionRows,
  completionSummary,
  registrationHref,
} from "@/lib/people/registration-shared"

export async function PersonalDetailsCompletion() {
  const [{ rows, ready }, registration] = await Promise.all([
    loadPersonalCompletion().catch(() => ({ rows: [], ready: false })),
    loadAllRegistrationFields().catch(() => new Map()),
  ])
  const all = buildCompletionRows(rows, registration)
  const open = all.filter((r) => !r.complete)

  return (
    <section aria-labelledby="personal-completion" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-col gap-1">
        <h2 id="personal-completion" className="text-sm font-medium text-foreground">
          Personal details completion (HR only)
        </h2>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {ready ? completionSummary(all) : "Personal details aren't switched on yet — the migration hasn't been applied."}
        </p>
      </div>
      {ready && open.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {open.map((r) => (
            <li key={r.barberId} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <Link
                href={registrationHref(r.barberId)}
                className="text-sm font-medium text-foreground underline-offset-4 hover:underline"
              >
                {r.name}
              </Link>
              <span className="text-xs leading-relaxed text-muted-foreground">
                {REGISTRATION_STATE_LABEL.incomplete} · {r.stateLabel} · missing {r.missingLabels.join(", ")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
