import { Check, X } from "lucide-react"
import { PERSONAL_FIELDS, type PersonalKey } from "@/lib/personal-details-shared"

export const SELF_SERVICE_COUNT = PERSONAL_FIELDS.length

export function selfServiceSummary(missing: readonly PersonalKey[]): string {
  const have = SELF_SERVICE_COUNT - missing.length
  return `${have} of ${SELF_SERVICE_COUNT} self-service details present`
}

export function SelfServiceChecklist({
  missing,
  compact = false,
}: {
  missing: readonly PersonalKey[]
  compact?: boolean
}) {
  const gap = new Set(missing)
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs font-medium text-foreground">{selfServiceSummary(missing)}</p>
      <ul className={compact ? "flex flex-wrap gap-x-3 gap-y-1" : "flex flex-col gap-1"}>
        {PERSONAL_FIELDS.map((f) => {
          const isMissing = gap.has(f.key)
          return (
            <li key={f.key} className="flex items-center gap-1.5 text-xs leading-relaxed">
              {isMissing ? (
                <X className="size-3.5 text-destructive" aria-hidden="true" />
              ) : (
                <Check className="size-3.5 text-muted-foreground" aria-hidden="true" />
              )}
              <span className={isMissing ? "text-foreground" : "text-muted-foreground"}>
                {f.label}
                <span className="sr-only">{isMissing ? " — missing" : " — present"}</span>
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
