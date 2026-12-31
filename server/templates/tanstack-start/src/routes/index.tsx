import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/')({ component: Home })

// Stands here until the app's first page takes its place.
function Home() {
  return (
    <main className="grid min-h-dvh place-content-center gap-3 px-6 text-center">
      <span className="bg-foreground/80 mx-auto size-2.5 animate-pulse rounded-full" />
      <h1 className="text-lg font-medium">Your app is taking shape</h1>
      <p className="text-muted-foreground text-sm">Each change shows here as it is made.</p>
    </main>
  )
}
