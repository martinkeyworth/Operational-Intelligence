"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type Result = { ok: boolean; message: string }
type Action = (prev: Result | null, fd: FormData) => Promise<Result>

/** One server action per form; shows the action's own success/error message. */
export function ActionForm({
  action,
  label,
  variant = "default",
  className,
  encType,
  children,
}: {
  action: Action
  label: string
  variant?: "default" | "outline" | "destructive" | "secondary"
  className?: string
  encType?: "multipart/form-data"
  children?: React.ReactNode
}) {
  const [state, formAction, pending] = useActionState(action, null)
  return (
    <form action={formAction} encType={encType} className={cn("flex flex-col gap-2", className)}>
      {children}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button type="submit" variant={variant} disabled={pending} className="w-full sm:w-auto">
          {pending ? "Working…" : label}
        </Button>
        {state && (
          <p role={state.ok ? "status" : "alert"} className={cn("text-sm", state.ok ? "text-foreground" : "text-destructive")}>
            {state.message}
          </p>
        )}
      </div>
    </form>
  )
}
