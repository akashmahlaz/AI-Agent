// Sample data for /admin/sso (design: sso.html). People and groups come from
// the shared workspace data, so names and numbers agree with Members.
import { NAME } from '@/lib/brand'
import type { GroupId } from '@/app/org/data'

export type ProvId = 'okta' | 'google' | 'entra' | 'other'
export type Proto = 'saml' | 'oidc'

export interface Provider {
  n: string
  /** Where the app is made, in the provider's own admin. */
  app: string
  /** Four steps per protocol. `**x**` marks the words the design sets in bold. */
  steps: Record<Proto, string[]>
  meta: string
  issuer: string
}

export const PROV: Record<ProvId, Provider> = {
  okta: { n: 'Okta', app: 'In Okta Admin, open Applications, then Create App Integration.', steps: { saml: ['Choose **SAML 2.0** and name it after this workspace.', 'Paste the two values below into **Single sign-on URL** and **Audience URI**.', 'Set **Name ID format** to EmailAddress.', 'Add a group attribute statement named **groups**, filter **Starts with eng-**.'], oidc: ['Choose **OIDC** and **Web Application**.', 'Paste the redirect URI below into **Sign-in redirect URIs**.', 'Under **Assignments**, add the people or groups who should get in.', 'Add a **groups** claim, filter **Starts with eng-**.'] }, meta: 'https://kirana.okta.example/app/exk8x2/sso/saml/metadata', issuer: 'https://kirana.okta.example' },
  google: { n: 'Google Workspace', app: 'In the Google Admin console, open Apps, then Web and mobile apps, then Add custom SAML app.', steps: { saml: ['Name the app after this workspace and skip the Google IdP page for now.', 'Paste the two values below into **ACS URL** and **Entity ID**.', 'Set **Name ID** to Basic Information, Primary email.', 'Map **Group membership** to an app attribute named **groups**.'], oidc: ['In Google Cloud, create an **OAuth client ID** for a web application.', 'Paste the redirect URI below into **Authorized redirect URIs**.', 'Limit it to your organization on the consent screen.', 'Groups come from the Directory API; we ask for read-only access.'] }, meta: 'https://accounts.google.example/o/saml2/idp?idpid=C03k1x', issuer: 'https://accounts.google.example' },
  entra: { n: 'Microsoft Entra ID', app: 'In the Entra admin center, open Enterprise applications, then New application, then Create your own.', steps: { saml: ['Choose **Integrate any other application**, then open **Single sign-on** and pick SAML.', 'Paste the two values below into **Reply URL** and **Identifier**.', 'Keep **user.userprincipalname** as the unique user identifier.', 'Add a **group claim** for groups assigned to the application.'], oidc: ['Open App registrations, then **New registration**, web platform.', 'Paste the redirect URI below as a **Web redirect URI**.', 'Create a client secret under **Certificates & secrets**.', 'Add the **groups** optional claim to the ID token.'] }, meta: 'https://login.entra.example/7d2c/federationmetadata/2007-06/federationmetadata.xml', issuer: 'https://login.entra.example/7d2c/v2.0' },
  other: { n: 'Another provider', app: 'Create a new SAML or OpenID Connect application in your identity provider.', steps: { saml: ['Use **SP-initiated** sign-in.', 'Paste the two values below as the **ACS URL** and **Entity ID**.', 'Send the email address as the **Name ID**.', 'Send groups in an attribute named **groups**.'], oidc: ['Create a confidential web client.', 'Paste the redirect URI below as an allowed redirect.', 'Request the **openid email profile** scopes.', 'Include a **groups** claim in the ID token.'] }, meta: '', issuer: '' },
}
export const PROV_IDS = Object.keys(PROV) as ProvId[]

/** Our side of the connection: what the admin pastes into their provider. */
export const SITE = `https://${NAME}.example`
export const SSO_BASE = `${SITE}/sso/kirana-labs`
export const SCIM_URL = `${SITE}/scim/v2/kirana-labs`
export const CHALLENGE = `_${NAME}-challenge`
/** The sample OpenID client ID when the setup is already filled in. */
export const CLIENT_ID = '0oa8x2kq7f'

export const spValues = (proto: Proto): [string, string][] =>
  proto === 'saml'
    ? [['Single sign-on URL', SSO_BASE + '/saml/acs'], ['Audience (Entity ID)', SSO_BASE]]
    : [['Sign-in redirect URI', SSO_BASE + '/oidc/callback'], ['Sign-out redirect URI', SITE + '/login']]

/** The 8 public DNS resolvers the live check asks: city and address. */
export const RESOLVERS: [string, string][] = [['Mumbai', '1.1.1.1'], ['Singapore', '8.8.8.8'], ['Frankfurt', '9.9.9.9'], ['London', '1.0.0.1'], ['Virginia', '8.8.4.4'], ['São Paulo', '208.67.222.222'], ['Tokyo', '149.112.112.112'], ['Sydney', '64.6.64.6']]

export interface Domain {
  n: string
  ok: boolean
  /** When it was verified (ok) or added. */
  when: string
  /** People who sign in with this address (verified only). */
  people?: number
  /** A TXT record is there, but with an old value. */
  err?: boolean
  /** Live checks run so far: the first sees 3 of 8, the next all 8. */
  tries?: number
  /** The server's id and the TXT value to add (live data). */
  id?: string
  token?: string
}

/** The TXT value for a domain, stable for each name. */
export const tokenFor = (d: string) => 'lc-verify=' + [...d].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, '0') + 'k3x9'
export const OLD_TOKEN = 'lc-verify=5e01aa7cq2m4'

export const domainsFor = (state: 'filled' | 'fresh' | 'error'): Domain[] =>
  state === 'fresh'
    ? [{ n: 'kirana.example', ok: false, when: 'just now' }]
    : [
        { n: 'kirana.example', ok: true, when: 'Sep 3', people: 44 },
        { n: 'kiranalabs.example', ok: false, when: '2 days ago', err: state === 'error' },
      ]

/** Okta groups pushed to groups here, with their size. */
export const GROUP_PUSH: [string, GroupId, number][] = [['eng-payments', 'payments', 10], ['eng-storefront', 'storefront', 9], ['eng-platform', 'platform', 11], ['eng-mobile', 'mobile', 9], ['eng-data', 'data', 8], ['eng-security', 'security', 6]]

export type LogKind = 'ok' | 'bad' | 'inf'
export interface LogLine {
  time: string
  kind: LogKind
  /** The line's words, with the name it is about set in bold. */
  pre: string
  who?: string
  post?: string
  sub: string
  src: string
  /** Just added: it slides in, tinted. */
  fresh?: boolean
}

export const LOG: LogLine[] = [
  { time: '10:42', kind: 'ok', pre: 'Created ', who: 'Neha Kapoor', post: ' and added them to Payments', sub: 'From eng-payments · seat added', src: 'POST /Users' },
  { time: '10:42', kind: 'ok', pre: 'Group push ', who: 'eng-payments', sub: '10 members, 1 added', src: 'PATCH /Groups' },
  { time: '09:15', kind: 'bad', pre: 'Rejected ', who: 'ravi.kumar@mail.example', sub: 'Not on a verified domain. Assign people by their kirana.example address in Okta.', src: 'POST /Users' },
  { time: 'Yesterday', kind: 'ok', pre: 'Updated ', who: 'Rohan Das', sub: 'Display name changed in Okta', src: 'PATCH /Users' },
  { time: 'Dec 22', kind: 'ok', pre: 'Deactivated ', who: 'Gabriel Silva', sub: 'Unassigned in Okta. Suspended here; seat frees on Jan 1.', src: 'PATCH /Users' },
  { time: 'Dec 20', kind: 'inf', pre: 'Full sync', sub: 'Checked 48 people and 6 groups, no changes', src: 'GET /Users' },
]
/** The line the "Something failed" state adds at the top. */
export const LOG_ERROR: LogLine = { time: '10:51', kind: 'bad', pre: 'Okta couldn\u2019t reach the SCIM endpoint', sub: 'The token was rejected. It may have been replaced; generate a new one and paste it into Okta.', src: 'POST /Users' }
export const LOG_SYNC: LogLine = { time: 'now', kind: 'inf', pre: 'Full sync', sub: 'Checked 48 people and 6 groups, no changes', src: 'GET /Users', fresh: true }

/** The one outside collaborator, outside the verified domain. */
export const OUTSIDER = { n: 'Dev Patel', e: 'dev.patel@contractor.example' }

/** "Today" in the sample: the rollout dates count from here. */
export const TODAY = new Date(2026, 11, 25)
export const dayAfter = (days: number) => {
  const d = new Date(TODAY)
  d.setDate(d.getDate() + days)
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
}
export const GRACE: [string, string][] = [['0', 'None'], ['7', '7 days'], ['12', 'Until Jan 6'], ['30', '30 days']]

/** A new SCIM token: lcs_ and 28 letters and digits that can't be misread. */
export const newToken = () => 'lcs_' + Array.from({ length: 28 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 31)]).join('')
