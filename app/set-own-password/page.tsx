import { redirect } from "next/navigation"
import { headers } from "next/headers"
import { auth } from "@/lib/auth"
import { requirementsFor } from "@/lib/auth/first-run"
import { mustChangePassword } from "@/lib/auth/first-run-shared"
import { AuthBrand } from "@/components/auth-form"
import { Card } from "@/components/ui/card"
import { SetOwnPasswordForm } from "@/components/set-own-password-form"

// Reads the session directly: the app-wide access gate is what redirects here.
export default async function SetOwnPasswordPage() {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) redirect("/sign-in")
  if (!mustChangePassword(await requirementsFor(session.user.id))) redirect("/start")

  return (
    <main className="min-h-svh bg-background flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <AuthBrand />
        <Card className="w-full p-6">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Choose your own password</h1>
          <p className="text-sm text-muted-foreground mt-2 leading-relaxed text-pretty">
            Your password was set by an admin. Before you can use the app, replace it with one only you know.
          </p>
          <SetOwnPasswordForm />
        </Card>
      </div>
    </main>
  )
}
