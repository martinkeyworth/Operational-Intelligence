"use client"

import Link from "next/link"
import { Camera } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { ADD_PHOTO_OF_CUT_LABEL } from "@/lib/content-upload-shared"

/** The "next step" offered straight after a cut or work submission is saved. */
export function AddPhotoPrompt({ href, message, onSkip }: { href: string; message: string; onSkip: () => void }) {
  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-md border border-border bg-muted px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="text-sm leading-relaxed text-foreground">{message}</p>
      <div className="flex shrink-0 gap-2">
        <Link href={href} className={`${buttonVariants()} h-10 flex-1 gap-2 sm:flex-none`}>
          <Camera className="h-4 w-4" aria-hidden="true" />
          {ADD_PHOTO_OF_CUT_LABEL}
        </Link>
        <Button type="button" variant="ghost" onClick={onSkip} className="h-10">
          Skip
        </Button>
      </div>
    </div>
  )
}
