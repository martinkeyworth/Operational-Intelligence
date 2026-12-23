import { cn } from "@/lib/utils"

/** Neutral factual label (counts, percentages). Never a RAG colour or status word. */
export function StatusLabel({ label, className }: { label: string; className?: string }) {
  if (!label) return null
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground",
        className,
      )}
    >
      {label}
    </span>
  )
}
