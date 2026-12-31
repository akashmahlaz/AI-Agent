import { createTRPCRouter, publicProcedure } from './init'

export const trpcRouter = createTRPCRouter({
  health: publicProcedure.query(() => ({ ok: true })),
})
export type TRPCRouter = typeof trpcRouter
