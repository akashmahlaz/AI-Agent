// The live workspace's single sign-on from the server: verified domains
// with the live DNS check, and the OpenID Connect setup, test and switch.
// The page puts what it loaded in a context; the steps use it when it's
// there and the design's sample when it isn't (the other preview states).
import { createContext, useContext } from 'react'
import { api, post } from '@/lib/api'
import type { Domain } from './sso.data'

export interface ApiDomain {
  id: string
  domain: string
  token: string
  verifiedAt: string | null
  createdAt: string
  lastCheckedAt: string | null
  people: number
}
export interface ApiResolver {
  resolver: string
  ip: string
  state: 'ok' | 'miss' | 'bad'
  values: string[]
}
export interface ApiSso {
  slug: string
  redirectUri: string
  signOutUri: string
  samlEntityId: string
  samlAcs: string
  challenge: string
  domains: ApiDomain[]
  connection: null | {
    provider: string
    protocol: 'saml' | 'oidc'
    issuer: string
    clientId: string
    secretSet: boolean
    mapping: Record<string, string>
    enabled: boolean
    testedAt: string | null
    testClaims: Record<string, unknown> | null
    testError: string | null
    updatedAt: string
    /** SAML: where the metadata came from (null: a file), and when its certificate ends. */
    metadataUrl: string | null
    certificateUntil: string | null
  }
  signIns: { ok: number; failed: number; people?: number; last?: string | null; why?: string | null; maxHours?: number | null }
}

export const ssoQuery = (ws: string) => ({
  queryKey: ['workspace', ws, 'sso'] as const,
  queryFn: () => api<ApiSso>(`/workspaces/${ws}/sso`),
})

const send = <T>(method: string, path: string, body?: unknown) => api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })

export const ssoApi = {
  addDomain: (ws: string, domain: string) => post<{ id: string; domain: string; token: string }>(`/workspaces/${ws}/domains`, { domain }),
  removeDomain: (ws: string, id: string) => send('DELETE', `/workspaces/${ws}/domains/${id}`),
  check: (ws: string, id: string) => post<{ verified: boolean; seen: number; of: number; resolvers: ApiResolver[] }>(`/workspaces/${ws}/domains/${id}/check`, {}),
  save: (ws: string, body: { protocol: 'oidc'; provider: string; issuer: string; clientId: string; clientSecret?: string } | { protocol: 'saml'; provider: string; metadataUrl?: string; metadata?: string }) => send('PUT', `/workspaces/${ws}/sso`, body),
  test: (ws: string) => post<{ url: string }>(`/workspaces/${ws}/sso/test`, {}),
  enable: (ws: string, enabled: boolean) => post<{ enabled: boolean }>(`/workspaces/${ws}/sso/enable`, { enabled }),
}

/** The rollout and everyone it touches (GET /workspaces/{id}/sso/enforcement). */
export interface ApiEnforcement {
  graceDays: number
  savedAt: string | null
  enforceAt: string | null
  enforcedAt: string | null
  allowExternal: boolean
  remindedAt: string | null
  domain: string | null
  people: { id: string; n: string; e: string; method: string; seen: string | null; outside: boolean; suspended: boolean; owner: boolean }[]
}
export const enforcementQuery = (ws: string) => ({
  queryKey: ['workspace', ws, 'sso-enforcement'] as const,
  queryFn: () => api<ApiEnforcement>(`/workspaces/${ws}/sso/enforcement`),
})
export const enforceApi = {
  save: (ws: string, graceDays: number, allowExternal: boolean) => send<ApiEnforcement>('PUT', `/workspaces/${ws}/sso/enforcement`, { graceDays, allowExternal }),
  enforce: (ws: string, confirm: string) => post<{ enforced: boolean; signedOut: number }>(`/workspaces/${ws}/sso/enforce`, { confirm }),
  remind: (ws: string, uid: string) => post<{ sent: boolean }>(`/workspaces/${ws}/members/${uid}/sso-reminder`, {}),
}

export interface Live {
  ws: string
  /** The workspace's name, for the page's wording. */
  name: string
  data: ApiSso
  refresh: () => void
}

/** "SAML 2.0 · https://…", under the connected provider's name. */
export const connMeta = (c: NonNullable<ApiSso['connection']>) => (c.protocol === 'saml' ? 'SAML 2.0' : 'OpenID Connect') + ' · ' + c.issuer

/** The connected provider's name ("Okta"), or "your identity provider". */
export const providerName = (c: ApiSso['connection']) => {
  const n: Record<string, string> = { okta: 'Okta', google: 'Google Workspace', entra: 'Microsoft Entra ID' }
  return c ? (n[c.provider] ?? 'your identity provider') : 'your identity provider'
}
export const LiveSso = createContext<Live | null>(null)
export const useLiveSso = () => useContext(LiveSso)

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
export function toDomain(d: ApiDomain): Domain {
  return { n: d.domain, ok: !!d.verifiedAt, when: day.format(new Date(d.verifiedAt ?? d.createdAt)), people: d.people, id: d.id, token: d.token }
}

/** The SCIM section (GET /workspaces/{id}/scim). */
export interface ApiScim {
  enabled: boolean
  baseUrl: string | null
  token: { last4: string; createdAt: string; lastUsedAt: string | null; by: string | null } | null
  log: { id: string; kind: 'ok' | 'problem' | 'info'; text: string; detail: string; request: string; at: string }[]
  groups: { id: string; name: string; colour: string; idpGroup: string | null; members: number }[]
}
export const scimQuery = (ws: string) => ({
  queryKey: ['workspace', ws, 'scim'] as const,
  queryFn: () => api<ApiScim>(`/workspaces/${ws}/scim`),
})
export const scimApi = {
  enable: (ws: string, enabled: boolean) => send<{ enabled: boolean }>('PUT', `/workspaces/${ws}/scim`, { enabled }),
  token: (ws: string) => post<{ token: string; last4: string }>(`/workspaces/${ws}/scim/token`, {}),
}
