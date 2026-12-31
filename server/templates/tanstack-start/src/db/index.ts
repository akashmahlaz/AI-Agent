import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from './schema'

const open = () => {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('This app has no database yet: set DATABASE_URL.')
  return drizzle(url, { schema })
}

let one: ReturnType<typeof open> | undefined
/** The database, opened when it is first needed. For server code only. */
export const db = () => (one ??= open())
