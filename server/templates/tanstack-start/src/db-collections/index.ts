import { createCollection, localOnlyCollectionOptions } from '@tanstack/react-db'
import { z } from 'zod'

// Data the browser holds and queries live (TanStack DB). This one is an
// example of the shape: replace it with the app's own.
const Note = z.object({ id: z.number(), text: z.string() })
export type Note = z.infer<typeof Note>

export const notes = createCollection(localOnlyCollectionOptions({ getKey: (n) => n.id, schema: Note }))
