// Passkeys (WebAuthn): add one to the signed-in account, and sign in with
// one from the email field's suggestions (conditional mediation). The
// server checks everything; this file only turns base64url into bytes and
// back around navigator.credentials.
import { api, saveSession, type AuthResponse } from './api'

const toBytes = (s: string) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  const out = new Uint8Array(b.length)
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i)
  return out
}

const toB64 = (buf: ArrayBuffer) => {
  let s = ''
  for (const c of new Uint8Array(buf)) s += String.fromCharCode(c)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const passkeysSupported = () => typeof window !== 'undefined' && 'PublicKeyCredential' in window && !!navigator.credentials

export type Passkey = { id: string; name: string; createdAt: string; lastUsedAt: string | null; synced: boolean }

type Descriptor = { type: 'public-key'; id: string; transports?: string[] }
type CreateOptions = Omit<PublicKeyCredentialCreationOptions, 'challenge' | 'user' | 'excludeCredentials'> & {
  challenge: string
  user: { id: string; name: string; displayName: string }
  excludeCredentials: Descriptor[]
}

/** Makes a passkey on this device and keeps it on the account. */
export async function addPasskey(): Promise<{ id: string; name: string }> {
  if (!passkeysSupported()) throw new Error("This browser can't make passkeys.")
  const o = await api<CreateOptions>('/auth/passkeys/options', { method: 'POST' })
  const cred = (await navigator.credentials.create({
    publicKey: {
      ...o,
      challenge: toBytes(o.challenge),
      user: { ...o.user, id: toBytes(o.user.id) },
      excludeCredentials: o.excludeCredentials.map((c) => ({ type: c.type, id: toBytes(c.id), transports: c.transports as AuthenticatorTransport[] | undefined })),
    },
  })) as PublicKeyCredential | null
  if (!cred) throw new Error('No passkey was made.')
  const r = cred.response as AuthenticatorAttestationResponse
  const key = r.getPublicKey()
  if (!key) throw new Error("This device makes a kind of key we can't check yet. Try another device or a security key.")
  return api('/auth/passkeys', {
    method: 'POST',
    body: JSON.stringify({
      id: toB64(cred.rawId),
      clientDataJson: toB64(r.clientDataJSON),
      authenticatorData: toB64(r.getAuthenticatorData()),
      publicKey: toB64(key),
      publicKeyAlgorithm: r.getPublicKeyAlgorithm(),
      transports: r.getTransports?.() ?? [],
    }),
  })
}

/**
 * Offers this device's passkeys in the email field's suggestions (the field
 * needs autocomplete "username webauthn"); resolves with the session once
 * one is picked, or null when the browser can't or the wait is aborted.
 */
export async function passkeyAutofill(signal: AbortSignal): Promise<AuthResponse | null> {
  if (!passkeysSupported()) return null
  const pkc = PublicKeyCredential as unknown as { isConditionalMediationAvailable?: () => Promise<boolean> }
  if (!(await pkc.isConditionalMediationAvailable?.())) return null
  const o = await api<{ challenge: string; rpId: string; userVerification: UserVerificationRequirement; timeout: number }>('/auth/passkey/options', { method: 'POST' })
  let cred: PublicKeyCredential | null
  try {
    cred = (await navigator.credentials.get({
      mediation: 'conditional' as CredentialMediationRequirement,
      signal,
      publicKey: { challenge: toBytes(o.challenge), rpId: o.rpId, userVerification: o.userVerification, timeout: o.timeout, allowCredentials: [] },
    })) as PublicKeyCredential | null
  } catch (e) {
    if (signal.aborted || (e instanceof DOMException && (e.name === 'AbortError' || e.name === 'NotAllowedError'))) return null
    throw e
  }
  if (!cred) return null
  const r = cred.response as AuthenticatorAssertionResponse
  const auth = await api<AuthResponse>('/auth/passkey/sign-in', {
    method: 'POST',
    body: JSON.stringify({ id: toB64(cred.rawId), clientDataJson: toB64(r.clientDataJSON), authenticatorData: toB64(r.authenticatorData), signature: toB64(r.signature) }),
  })
  saveSession(auth)
  return auth
}
