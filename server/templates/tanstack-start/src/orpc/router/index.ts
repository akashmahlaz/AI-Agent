import { os } from '@orpc/server'
import * as z from 'zod'

const health = os
  .route({ method: 'GET', path: '/health' })
  .output(z.object({ ok: z.boolean() }))
  .handler(() => ({ ok: true }))

export default { health }
