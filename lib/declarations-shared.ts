// Client-safe weekly declaration questions and rules (stage 07).
import { addDaysIso } from "@/lib/rota-shared"

export type DeclarationRole = "manager" | "apprentice"

export type DeclarationQuestion = {
  key: string
  manager: string
  apprentice: string
  /** The answer that needs HR to look at it, whoever gives it. */
  concernAnswer: "yes" | "no"
}

export const DECLARATION_QUESTIONS: DeclarationQuestion[] = [
  {
    key: "hoursAccurate",
    manager: "Are the hours you recorded for them this week accurate and complete?",
    apprentice: "Do the hours recorded for you this week match what you actually worked?",
    concernAnswer: "no",
  },
  {
    key: "breaksTaken",
    manager: "Did they get all of their breaks this week?",
    apprentice: "Did you get all of your breaks this week?",
    concernAnswer: "no",
  },
  {
    key: "unpaidWork",
    manager: "Did they do any work that isn't in the recorded hours (opening up, cleaning, training, staying late)?",
    apprentice: "Did you do any work that isn't in your recorded hours (opening up, cleaning, training, staying late)?",
    concernAnswer: "yes",
  },
  {
    key: "deductions",
    manager: "Was anything taken off their pay, or did they pay for anything for work (tools, uniform, products, breakages)?",
    apprentice: "Was anything taken off your pay, or did you pay for anything for work (tools, uniform, products, breakages)?",
    concernAnswer: "yes",
  },
  {
    key: "sicknessRecorded",
    manager: "Is every day they were off sick recorded on Sickness & SSP (answer yes if they weren't off sick)?",
    apprentice: "Is every day you were off sick recorded correctly (answer yes if you weren't off sick)?",
    concernAnswer: "no",
  },
  {
    key: "paidInFull",
    manager: "Were they paid in full and on time for their last wage that was due?",
    apprentice: "Were you paid in full and on time for your last wage that was due?",
    concernAnswer: "no",
  },
]

export const MAX_DECLARATION_COMMENT = 500

/** Declarations are due the Sunday after the week ends, at 23:59 UK time. */
export function declarationDueDate(weekEnding: string): string {
  return addDaysIso(weekEnding, 1)
}

export function questionText(q: DeclarationQuestion, role: DeclarationRole): string {
  return role === "manager" ? q.manager : q.apprentice
}

export type DeclarationAnswers = Record<string, string>

export function validateAnswers(raw: unknown): { answers: DeclarationAnswers } | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "Answer every question." }
  const r = raw as Record<string, unknown>
  const answers: DeclarationAnswers = {}
  for (const q of DECLARATION_QUESTIONS) {
    const v = r[q.key]
    if (v !== "yes" && v !== "no") return { error: "Answer every question with yes or no." }
    answers[q.key] = v
  }
  const comment = typeof r.comment === "string" ? r.comment.trim() : ""
  if (comment.length > MAX_DECLARATION_COMMENT)
    return { error: `Keep the comment under ${MAX_DECLARATION_COMMENT} characters.` }
  const concerns = DECLARATION_QUESTIONS.filter((q) => answers[q.key] === q.concernAnswer)
  if (concerns.length && comment.length < 5)
    return { error: "Add a short comment explaining the answers that need HR to look at." }
  if (comment) answers.comment = comment
  return { answers }
}

export type DeclarationComparison = {
  mismatches: string[]
  concerns: { question: string; by: DeclarationRole[] }[]
}

/** Where the two sides disagree, and any answer that needs HR attention. */
export function compareDeclarations(
  manager: DeclarationAnswers | null,
  apprentice: DeclarationAnswers | null,
): DeclarationComparison {
  const mismatches: string[] = []
  const concerns: DeclarationComparison["concerns"] = []
  for (const q of DECLARATION_QUESTIONS) {
    const m = manager?.[q.key]
    const a = apprentice?.[q.key]
    if (m && a && m !== a) mismatches.push(q.apprentice)
    const by: DeclarationRole[] = []
    if (m === q.concernAnswer) by.push("manager")
    if (a === q.concernAnswer) by.push("apprentice")
    if (by.length) concerns.push({ question: q.apprentice, by })
  }
  return { mismatches, concerns }
}
