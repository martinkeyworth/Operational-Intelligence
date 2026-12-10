import "server-only"
import { and, eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { apprenticeDeclarations } from "@/lib/db/schema"
import type { DeclarationAnswers, DeclarationRole } from "@/lib/declarations-shared"

export type DeclarationRecord = {
  role: DeclarationRole
  answers: DeclarationAnswers
  submittedByName: string
  submittedAt: string
  late: boolean
}

export type DeclarationState = {
  manager: DeclarationRecord | null
  apprentice: DeclarationRecord | null
}

function toRecord(r: typeof apprenticeDeclarations.$inferSelect): DeclarationRecord {
  return {
    role: r.role === "manager" ? "manager" : "apprentice",
    answers: r.answers,
    submittedByName: r.submittedByName,
    submittedAt: r.submittedAt.toISOString(),
    late: r.late,
  }
}

export async function getDeclarations(barberId: number, weekEnding: string): Promise<DeclarationState> {
  const rows = await db
    .select()
    .from(apprenticeDeclarations)
    .where(and(eq(apprenticeDeclarations.barberId, barberId), eq(apprenticeDeclarations.weekEnding, weekEnding)))
  const m = rows.find((r) => r.role === "manager")
  const a = rows.find((r) => r.role === "apprentice")
  return { manager: m ? toRecord(m) : null, apprentice: a ? toRecord(a) : null }
}

/**
 * What a viewer may see. Each side's answers stay hidden from the other until
 * both have submitted, so neither can copy the other. HR always sees both.
 */
export function visibleDeclarations(
  state: DeclarationState,
  viewer: "manager" | "apprentice" | "hr",
): DeclarationState & { otherHidden: boolean } {
  if (viewer === "hr") return { ...state, otherHidden: false }
  const both = !!state.manager && !!state.apprentice
  if (both) return { ...state, otherHidden: false }
  return viewer === "manager"
    ? { manager: state.manager, apprentice: null, otherHidden: !!state.apprentice }
    : { manager: null, apprentice: state.apprentice, otherHidden: !!state.manager }
}
