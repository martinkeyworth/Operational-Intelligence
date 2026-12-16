import { and, eq, isNull } from "drizzle-orm"
import { db } from "@/lib/db"
import { siteStandardsPhotos } from "@/lib/db/schema"
import { getAccessUser, getManagedSiteIds } from "@/lib/access"
import { stage9SchemaReady } from "@/lib/automation-schema"
import { isCoo, isHr } from "@/lib/ownership-shared"
import { canViewSitePhotos } from "@/lib/site-photos-shared"

export const runtime = "nodejs"

const notFound = () => new Response("Not found", { status: 404 })

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getAccessUser()
  if (!user) return new Response("Unauthorized", { status: 401 })
  const id = Number((await ctx.params).id)
  if (!Number.isInteger(id) || id <= 0) return notFound()
  if (!(await stage9SchemaReady())) return notFound()

  const [photo] = await db
    .select({ siteId: siteStandardsPhotos.siteId, mime: siteStandardsPhotos.mime, data: siteStandardsPhotos.data })
    .from(siteStandardsPhotos)
    .where(and(eq(siteStandardsPhotos.id, id), isNull(siteStandardsPhotos.deletedAt)))
    .limit(1)
  if (!photo) return notFound()

  const managedSiteIds = await getManagedSiteIds(user)
  if (!canViewSitePhotos({ isHr: isHr(user), isCoo: isCoo(user), managedSiteIds }, photo.siteId)) return notFound()

  return new Response(new Uint8Array(photo.data as Buffer), {
    headers: {
      "Content-Type": photo.mime,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
    },
  })
}
