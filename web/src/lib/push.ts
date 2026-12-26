// Phone and desktop notifications for this browser (web push): turn them
// on (asks the browser, subscribes with the server's key, tells the
// server), off, or send a test. The worker that shows them is /sw.js.
import { api, post } from '@/lib/api'

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

/** "BKx…" (base64url) to the bytes subscribe() takes. */
function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

/** A name for this browser in the device list: "Chrome on Mac". */
export function deviceLabel(ua = navigator.userAgent): string {
  const b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const o = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return o ? `${b} on ${o}` : b
}

async function registration() {
  await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  return navigator.serviceWorker.ready
}

/** This browser's subscription, if notifications are on here. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration('/')
  return reg ? reg.pushManager.getSubscription() : null
}

/** Turns notifications on here. Call it from a click: browsers ask only then. */
export async function enablePush(): Promise<'on' | 'denied' | 'unsupported'> {
  if (!pushSupported()) return 'unsupported'
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') return 'denied'
  const reg = await registration()
  const { publicKey } = await api<{ publicKey: string }>('/push/key')
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }))
  const j = sub.toJSON()
  await post('/push/subscriptions', { endpoint: j.endpoint, keys: j.keys, label: deviceLabel() })
  return 'on'
}

export interface PushDevice {
  id: string
  label: string
  service: string
  createdAt: string
  lastOkAt: string | null
}
export const pushDevices = () => api<{ devices: PushDevice[] }>('/push/subscriptions').then((r) => r.devices)

/** Turns notifications off here and forgets this browser on the server. */
export async function disablePush() {
  const sub = await currentSubscription()
  if (!sub) return
  await post('/push/unsubscribe', { endpoint: sub.endpoint })
  await sub.unsubscribe()
}

/** Forgets another of the person's browsers. */
export const removePushDevice = (id: string) => api(`/push/subscriptions/${id}`, { method: 'DELETE' })

export const testPush = () => post<{ sent: number }>('/push/test', {})
