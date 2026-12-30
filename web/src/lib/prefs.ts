// What this browser may remember. The cookie choices (cookies page, and
// Settings > Privacy) decide whether preferences such as the theme, the
// effort choice and the agent routes are kept between visits.

export const CONSENT_KEY = 'lc-cookie-consent'
/** Keys that only remember preferences; dropped when preferences are turned off. */
export const PREF_KEYS = ['lc-theme', 'lc-effort', 'lc-agent-routes', 'lc-send-enter'] as const

export type Consent = { prefs: boolean; analytics: boolean }
export const DEFAULT_CONSENT: Consent = { prefs: true, analytics: false }

/** Global Privacy Control turns analytics off whatever was chosen. */
export const gpc = () => typeof navigator !== 'undefined' && (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true

export function readConsent(): Consent {
  try {
    const raw = localStorage.getItem(CONSENT_KEY)
    const c = raw ? { ...DEFAULT_CONSENT, ...(JSON.parse(raw) as Partial<Consent>) } : DEFAULT_CONSENT
    return gpc() ? { ...c, analytics: false } : c
  } catch {
    return DEFAULT_CONSENT
  }
}

export function writeConsent(c: Consent) {
  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify({ prefs: c.prefs, analytics: gpc() ? false : c.analytics, at: Date.now() }))
    if (!c.prefs) for (const k of PREF_KEYS) localStorage.removeItem(k)
  } catch {
    // Storage blocked: nothing is remembered anyway.
  }
}

/** Remembers a preference only when preferences are allowed. */
export function savePref(key: (typeof PREF_KEYS)[number], value: string) {
  try {
    if (readConsent().prefs) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
}

/** On sign-out: every key the app keeps, except the theme and the cookie choices, which belong to the device. */
export function clearAppStorage() {
  for (const store of [localStorage, sessionStorage]) {
    try {
      for (const k of Object.keys(store)) {
        if ((k.startsWith('lovecode') || k.startsWith('lc-')) && k !== 'lc-theme' && k !== CONSENT_KEY) store.removeItem(k)
      }
    } catch {
      // Storage blocked.
    }
  }
}
