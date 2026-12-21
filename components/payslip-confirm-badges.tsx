import { confirmBadges, type BadgeTone, type PayslipConfirmStatus } from "@/lib/payslip-confirm-shared"
import { cn } from "@/lib/utils"

const TONE: Record<BadgeTone, string> = {
  done: "border-emerald-300 bg-emerald-50 text-emerald-900",
  pending: "border-amber-300 bg-amber-50 text-amber-950",
  unable: "border-red-300 bg-red-50 text-red-900",
  muted: "border-border bg-muted text-muted-foreground",
  exception: "border-dashed border-slate-400 bg-slate-50 text-slate-800",
}

export function PayslipConfirmBadges({ status }: { status: PayslipConfirmStatus | undefined }) {
  if (!status) return <span className="text-xs text-muted-foreground">—</span>
  const badges = confirmBadges(status)
  return (
    <span className="flex flex-wrap gap-1">
      {badges.map((b) => (
        <span
          key={b.side}
          title={b.title}
          className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium", TONE[b.tone])}
        >
          {b.label}
          <span className="sr-only">{`: ${b.title}`}</span>
        </span>
      ))}
    </span>
  )
}
