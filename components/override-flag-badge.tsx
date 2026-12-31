import { Flag } from "lucide-react"
import { OVERRIDE_STATE_LABEL } from "@/lib/confirm-exceptions-shared"

/** Persistent red flag for a site week the COO confirmed with exceptions. */
export function OverrideFlagBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-destructive bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive"
      title={OVERRIDE_STATE_LABEL}
    >
      <Flag className="h-3 w-3 shrink-0" aria-hidden="true" />
      {compact ? "COO override" : OVERRIDE_STATE_LABEL}
    </span>
  )
}
