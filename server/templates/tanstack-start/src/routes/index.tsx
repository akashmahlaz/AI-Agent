import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/')({
  component: Home,
})

function Home() {
  return (
    <main className="mx-auto max-w-xl px-6 py-24">
      <h1 className="text-2xl font-semibold">Your app starts here</h1>
      <p className="text-soft mt-3">This page is in src/routes/index.tsx.</p>
    </main>
  )
}
