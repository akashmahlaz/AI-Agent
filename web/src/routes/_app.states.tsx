import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { StatesPage } from '@/app/gallery/states/states-page'

// /states: the main window's error and empty states, shown in place.
// #failed (the default), #conflict, #hours, #provider, #rate, #github,
// #offline, #maint, #policy, #viewer, #notasks, #norepos and #search open one.
export const Route = createFileRoute('/_app/states')({
  head: () => ({ meta: [{ title: `Error and empty states · ${NAME}` }] }),
  component: StatesPage,
})
