import { cn } from "@/lib/utils"
import type { Rag } from "@/lib/data"

// RAG is retired (stage 5) until the scoring process is redesigned. These
// components stay as no-colour shims so existing call sites keep compiling:
// RagDot renders nothing, RagBadge only renders an explicit factual label in
// a neutral style, and ragText never returns a status word.

export function RagDot(_props: { rag: Rag; className?: string }) {
  return null
}

export function RagBadge({
  label,
  className,
}: {
  rag: Rag
  label?: string
  className?: string
}) {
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

export function ragText(_rag: Rag): string {
  return ""
}
