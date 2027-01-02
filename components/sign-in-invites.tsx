"use client"

import { useState } from "react"
import { Loader2, Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { sendSignInInvite } from "@/app/admin/people/actions"
import type { InviteCandidate } from "@/lib/auth/first-run"

function InviteRow({ person }: { person: InviteCandidate }) {
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setPending(true)
    setMessage(null)
    const res = await sendSignInInvite(new FormData(e.currentTarget))
    setPending(false)
    setMessage(res.ok ? { ok: true, text: `Invite sent to ${res.email}` } : { ok: false, text: res.error ?? "Invite failed." })
  }

  return (
    <li className="flex flex-col gap-2 py-3 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{person.name}</p>
        <p className="text-xs text-muted-foreground">
          {person.siteName ?? "No site"} · {person.pendingInvite ? "Invite sent, not used yet" : "No sign-in yet"}
        </p>
      </div>
      <form onSubmit={onSubmit} className="flex flex-col gap-2 md:flex-row md:items-center">
        <input type="hidden" name="barberId" value={person.barberId} />
        {person.recordEmail ? (
          <span className="text-sm text-muted-foreground">{person.recordEmail}</span>
        ) : (
          <Input
            name="email"
            type="email"
            required
            placeholder="Email for their record"
            aria-label={`Email for ${person.name}`}
            className="h-8 md:w-64"
          />
        )}
        <Button type="submit" size="sm" variant="outline" disabled={pending} className="gap-1.5">
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
          {person.pendingInvite ? "Resend invite" : "Send invite"}
        </Button>
      </form>
      {message && (
        <p role="status" className={message.ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>
          {message.text}
        </p>
      )}
    </li>
  )
}

export function SignInInvites({ people, ready }: { people: InviteCandidate[]; ready: boolean }) {
  return (
    <section aria-labelledby="sign-in-invites" className="mb-8 rounded-lg border bg-card p-4">
      <h2 id="sign-in-invites" className="text-base font-semibold text-foreground">Sign-in invites</h2>
      <p className="mt-1 text-sm text-muted-foreground leading-relaxed text-pretty">
        Send a person a link to choose their own password. It only goes to the email on their person record, and
        their new sign-in is linked to that record.
      </p>
      {!ready ? (
        <p className="mt-3 text-sm text-muted-foreground">Invites open once the first-run migration has been applied.</p>
      ) : people.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">Every active person already has a sign-in.</p>
      ) : (
        <ul className="mt-2 divide-y">
          {people.map((p) => (
            <InviteRow key={p.barberId} person={p} />
          ))}
        </ul>
      )}
    </section>
  )
}
