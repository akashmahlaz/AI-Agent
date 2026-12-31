import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { db } from '#/db'
import * as schema from '#/db/schema'

const open = () =>
  betterAuth({
    database: drizzleAdapter(db(), { provider: 'pg', schema }),
    emailAndPassword: { enabled: true },
    plugins: [tanstackStartCookies()],
  })

let one: ReturnType<typeof open> | undefined
/** Sign-in. It needs DATABASE_URL and BETTER_AUTH_SECRET. For server code only. */
export const auth = () => (one ??= open())
