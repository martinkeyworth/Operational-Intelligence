"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { submitDeclaration } from "@/app/team/hr-actions"
import { AddPhotoPrompt } from "@/components/content-upload/add-photo-prompt"
import { addPhotoHref } from "@/lib/content-upload-shared"
import {
  DECLARATION_QUESTIONS,
  MAX_DECLARATION_COMMENT,
  questionText,
  type DeclarationAnswers,
  type DeclarationRole,
} from "@/lib/declarations-shared"

export function DeclarationForm({
  barberId,
  weekEnding,
  role,
}: {
  barberId: number
  weekEnding: string
  role: DeclarationRole
}) {
  const router = useRouter()
  const [answers, setAnswers] = useState<DeclarationAnswers>({})
  const [comment, setComment] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [photoForId, setPhotoForId] = useState<number | null>(null)

  const flagged = DECLARATION_QUESTIONS.filter((q) => answers[q.key] === q.concernAnswer)

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    startTransition(async () => {
      const res = await submitDeclaration({ barberId, weekEnding, role, answers: { ...answers, comment } })
      if (!res.ok) {
        setError(res.error)
        return
      }
      // An apprentice's own submission offers the content step before the page moves on.
      if (role === "apprentice" && typeof res.id === "number") setPhotoForId(res.id)
      else router.refresh()
    })
  }

  if (photoForId != null) {
    return (
      <AddPhotoPrompt
        href={addPhotoHref("apprentice-declaration", photoForId)}
        message="Declaration submitted. Want to add a photo of a cut from this week?"
        onSkip={() => {
          setPhotoForId(null)
          router.refresh()
        }}
      />
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      {DECLARATION_QUESTIONS.map((q, i) => (
        <fieldset key={q.key} className="flex flex-col gap-2">
          <legend className="text-sm font-medium leading-relaxed text-foreground">
            {i + 1}. {questionText(q, role)}
          </legend>
          <div className="flex gap-2">
            {(["yes", "no"] as const).map((v) => (
              <Button
                key={v}
                type="button"
                variant={answers[q.key] === v ? "default" : "outline"}
                aria-pressed={answers[q.key] === v}
                onClick={() => setAnswers((a) => ({ ...a, [q.key]: v }))}
                className="h-11 flex-1 sm:w-28 sm:flex-none"
              >
                {v === "yes" ? "Yes" : "No"}
              </Button>
            ))}
          </div>
        </fieldset>
      ))}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="decl-comment" className="text-sm">
          {flagged.length ? "Explain the answers above (required)" : "Anything else HR should know? (optional)"}
        </Label>
        <Textarea
          id="decl-comment"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={MAX_DECLARATION_COMMENT}
          rows={3}
          className="text-base"
        />
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">
        Once submitted this can&apos;t be changed. The other person&apos;s answers stay hidden until you&apos;ve both
        submitted. HR sees both.
      </p>

      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}

      <Button
        type="submit"
        disabled={pending || DECLARATION_QUESTIONS.some((q) => !answers[q.key])}
        className="h-11 w-full sm:w-auto sm:self-start"
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Submit declaration"}
      </Button>
    </form>
  )
}
