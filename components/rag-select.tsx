import type { Rag } from "@/lib/data"

// RAG is retired (stage 5): manual RAG pinning is no longer offered. Kept as a
// no-op so existing call sites compile until they're tidied up.
export function RagSelect(_props: { id: number; rag: Rag; overridden?: boolean }) {
  return null
}
