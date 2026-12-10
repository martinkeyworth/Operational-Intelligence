"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { CalendarClock, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { acknowledgeMyRota } from "@/app/team/rota/actions"

export function RotaAcknowledge({ count }: { count: number }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function confirm() {
    setError(null)
    startTransition(async () => {
      const res = await acknowledgeMyRota()
      if (res.ok) router.refresh()
      else setError(res.error)
    })
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-primary/40 bg-primary/10 p-4">
      <div className="flex items-start gap-3">
        <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="flex flex-col gap-1">
          <p className="text-sm font-semibold text-foreground">
            {count === 1 ? "1 rota change to confirm" : `${count} rota changes to confirm`}
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Check your hours below, then confirm you&apos;ve seen them. Speak to your manager if something looks wrong.
          </p>
        </div>
      </div>
      <Button onClick={confirm} disabled={pending} className="min-h-11 w-full sm:w-auto sm:self-start">
        {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        I&apos;ve seen my rota
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
