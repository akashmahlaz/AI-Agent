import type { LinkProps } from '@tanstack/react-router'

/**
 * A link target for a page that another part of the port adds (/inbox,
 * /admin/members…). Router paths are typed, so a page that doesn't exist on
 * this branch yet would not compile; this keeps the link typed as a path.
 * Once every route is in, `route('/inbox')` and `to="/inbox"` are the same.
 */
export const route = (path: string) => path as NonNullable<LinkProps['to']>
