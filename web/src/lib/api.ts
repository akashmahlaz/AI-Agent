import { takeNext } from './next'
import { clearAppStorage } from './prefs'

// Thin client for the Rust API. Same token storage keys as the original
// Next.js frontend, so a signed-in user stays signed in after the switch.

// Empty string means same origin: the Rust server can serve this SPA itself
// (LOVECODE_WEB_DIR), which also removes CORS preflights from every call.
export const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')

const TOKEN_KEY = 'lovecode_access_token'
const EXPIRES_KEY = 'lovecode_access_token_expires_at'
const USER_KEY = 'lovecode_user'

export interface User {
  id?: string
  email?: string | null
  name?: string | null
  display_name?: string | null
  image?: string | null
}

export interface AuthResponse {
  user: User
  access_token: string
  expires_at: number
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** The server's short error code ("expired", "wrong_account"). */
    public code?: string,
    /** Extra fields the server sent with the error. */
    public detail?: Record<string, unknown>,
  ) {
    super(message)
  }
}

export function getToken(): string | null {
  if (typeof window === 'undefined') return null
  const token = localStorage.getItem(TOKEN_KEY)
  const expiresAt = Number(localStorage.getItem(EXPIRES_KEY) ?? '0')
  if (!token) return null
  if (expiresAt && expiresAt <= Date.now() / 1000) {
    clearSession()
    return null
  }
  return token
}

export function getUser(): User | null {
  if (typeof window === 'undefined') return null
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') as User | null
  } catch {
    return null
  }
}

export function saveSession(auth: AuthResponse) {
  localStorage.setItem(TOKEN_KEY, auth.access_token)
  localStorage.setItem(EXPIRES_KEY, String(auth.expires_at))
  localStorage.setItem(USER_KEY, JSON.stringify(auth.user))
}

/** Signs out of this browser: the session and every draft, panel size and cache the app kept (prefs.ts). */
export function clearSession() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(EXPIRES_KEY)
  localStorage.removeItem(USER_KEY)
  clearAppStorage()
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  const token = getToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetch(API_URL + path, { ...init, headers })
  if (res.status === 401 && token) {
    clearSession()
    const here = location.pathname + location.search
    if (!here.startsWith('/login')) location.replace('/login?next=' + encodeURIComponent(here))
  }
  return res
}

/** JSON request; throws ApiError with the server's message on non-2xx. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await apiFetch(path, init).catch((e: unknown) => {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new ApiError(0, navigator.onLine ? 'Couldn’t reach the server. Try again in a moment.' : 'You’re offline. Check your connection and try again.', 'offline')
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    let message = text
    let code: string | undefined
    let detail: Record<string, unknown> | undefined
    try {
      const body = JSON.parse(text) as { error?: string; message?: string; detail?: Record<string, unknown> }
      message = body.message ?? body.error ?? text
      code = body.error
      detail = body.detail
    } catch {
      // A proxy's own error page says nothing a person can use.
      if (/^\s*</.test(text) || res.status >= 502) message = 'The server didn’t answer. It may be updating, which takes a few seconds: try again in a moment.'
    }
    throw new ApiError(res.status, message || res.statusText, code, detail)
  }
  return (await res.json()) as T
}

export const post = <T>(path: string, body: unknown) =>
  api<T>(path, { method: 'POST', body: JSON.stringify(body) })

/** Signs out for good: the server forgets the session, then this browser does. */
export async function signOut(to = '/login') {
  if (getToken()) await apiFetch('/auth/logout', { method: 'POST', keepalive: true }).catch(() => {})
  clearSession()
  // A full reload drops every cache from memory, so the next account never sees this one's tasks.
  location.replace(to)
}

/** Where a person lands after signing in: where they were going, else an admin on the console and everyone else on a new task. */
export async function landing(next?: string): Promise<string> {
  const kept = takeNext()
  if (next ?? kept) return (next ?? kept)!
  const me = await api<{ role?: string }>('/auth/me').catch(() => null)
  return me?.role === 'admin' ? '/console' : '/chat'
}

export async function login(email: string, password: string) {
  const auth = await post<AuthResponse>('/auth/login', { email, password })
  saveSession(auth)
  return auth
}

export async function signup(displayName: string, email: string, password: string) {
  // The page says "By creating an account you agree to the Terms"; the server records which version.
  const auth = await post<AuthResponse>('/auth/signup', { display_name: displayName, email, password, acceptTerms: true })
  saveSession(auth)
  return auth
}

export const googleOAuthUrl = () => `${API_URL}/auth/oauth/google`
export const githubSignInUrl = () => `${API_URL}/auth/oauth/github/login`
