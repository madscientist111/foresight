import { Button } from '@/components/ui/button'

// Placeholder shell for step 1: proves the SPA is served and Tailwind/shadcn are wired up.
export const HomePage = () => (
  <main className="flex min-h-dvh items-center justify-center bg-background p-6">
    <section className="w-full max-w-md rounded-xl border border-border bg-card p-8 text-center shadow-sm">
      <h1 className="font-heading text-2xl font-semibold text-card-foreground">Foresight</h1>
      <p className="mt-2 text-sm text-muted-foreground">Policy assignments — setup in progress.</p>
      <Button asChild className="mt-6">
        <a href="/api/docs">API docs</a>
      </Button>
    </section>
  </main>
)
