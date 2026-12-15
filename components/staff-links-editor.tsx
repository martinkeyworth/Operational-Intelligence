"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ExternalLink, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  STAFF_LINK_LEVELS,
  STAFF_LINK_LEVEL_LABELS,
  type StaffLink,
} from "@/lib/staff-links-shared"
import { createStaffLink, deleteStaffLink, updateStaffLink } from "@/app/admin/staff-links/actions"

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"

function LinkFields({ link, idPrefix }: { link?: StaffLink; idPrefix: string }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${idPrefix}-label`}>Label</Label>
        <Input id={`${idPrefix}-label`} name="label" defaultValue={link?.label} required maxLength={60} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${idPrefix}-url`}>URL</Label>
        <Input id={`${idPrefix}-url`} name="url" type="url" defaultValue={link?.url} required placeholder="https://" />
      </div>
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor={`${idPrefix}-description`}>Short description (optional)</Label>
        <Input id={`${idPrefix}-description`} name="description" defaultValue={link?.description ?? ""} maxLength={140} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${idPrefix}-level`}>Who can see it</Label>
        <select id={`${idPrefix}-level`} name="minLevel" defaultValue={link?.minLevel ?? "team"} className={selectClass}>
          {STAFF_LINK_LEVELS.map((l) => (
            <option key={l} value={l}>
              {STAFF_LINK_LEVEL_LABELS[l]}
              {l === "team" ? " (everyone)" : " and above"}
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-end gap-3">
        <div className="flex w-24 flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-order`}>Order</Label>
          <Input id={`${idPrefix}-order`} name="sortOrder" type="number" min={0} max={999} defaultValue={link?.sortOrder ?? 0} />
        </div>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" name="enabled" defaultChecked={link?.enabled ?? true} className="h-4 w-4 accent-primary" />
          Enabled
        </label>
      </div>
    </div>
  )
}

function LinkRow({ link }: { link: StaffLink }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const save = (fd: FormData) =>
    start(async () => {
      const res = await updateStaffLink(fd)
      if (!res.ok) return setError(res.error)
      setError(null)
      setOpen(false)
      router.refresh()
    })

  const remove = () => {
    if (!confirm(`Delete "${link.label}"? This can't be undone.`)) return
    start(async () => {
      const res = await deleteStaffLink(link.id)
      if (!res.ok) return setError(res.error)
      router.refresh()
    })
  }

  return (
    <li className="rounded-lg border border-border bg-card">
      <div className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{link.label}</span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
              {STAFF_LINK_LEVEL_LABELS[link.minLevel]}
            </span>
            {!link.enabled && (
              <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">Disabled</span>
            )}
            <span className="text-xs tabular-nums text-muted-foreground">#{link.sortOrder}</span>
          </div>
          <a
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 truncate text-xs text-muted-foreground hover:text-foreground"
          >
            <span className="truncate">{link.url}</span>
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" className="flex-1 sm:flex-none" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? "Cancel" : "Edit"}
          </Button>
          <Button variant="outline" size="sm" onClick={remove} disabled={pending} aria-label={`Delete ${link.label}`}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {open && (
        <form action={save} className="flex flex-col gap-3 border-t border-border p-4">
          <input type="hidden" name="id" value={link.id} />
          <LinkFields link={link} idPrefix={`link-${link.id}`} />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={pending} className="w-full sm:w-auto sm:self-start">
            {pending ? "Saving…" : "Save changes"}
          </Button>
        </form>
      )}
      {!open && error && <p role="alert" className="px-4 pb-4 text-sm text-destructive">{error}</p>}
    </li>
  )
}

export function StaffLinksEditor({ links }: { links: StaffLink[] }) {
  const router = useRouter()
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const create = (fd: FormData) =>
    start(async () => {
      const res = await createStaffLink(fd)
      if (!res.ok) return setError(res.error)
      setError(null)
      setAdding(false)
      router.refresh()
    })

  return (
    <div className="flex flex-col gap-4">
      {links.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          No staff links yet. Add the first one below.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {links.map((l) => (
            <LinkRow key={l.id} link={l} />
          ))}
        </ul>
      )}

      {adding ? (
        <form action={create} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
          <h2 className="text-sm font-semibold">New staff link</h2>
          <LinkFields idPrefix="new-link" link={{ id: 0, label: "", url: "", description: null, sortOrder: (links.at(-1)?.sortOrder ?? 0) + 10, enabled: true, minLevel: "team" }} />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" disabled={pending}>{pending ? "Adding…" : "Add link"}</Button>
            <Button type="button" variant="outline" onClick={() => setAdding(false)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <Button variant="outline" className="w-full sm:w-auto sm:self-start" onClick={() => setAdding(true)}>
          <Plus className="h-4 w-4" />
          Add staff link
        </Button>
      )}
    </div>
  )
}
