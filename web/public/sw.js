// Phone and desktop notifications (web push). The server encrypts each
// message for this browser; this worker shows it, answers an agent's
// question straight from its buttons, and opens the task otherwise.
// Nothing is cached here: the app always loads fresh from the network.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let m = {}
  try {
    m = event.data ? event.data.json() : {}
  } catch {
    m = { title: event.data ? event.data.text() : 'lovecode' }
  }
  const options = {
    body: m.body || '',
    tag: m.tag || undefined,
    icon: '/logo.png',
    badge: '/favicon.svg',
    data: { url: m.url || '/', answers: m.answers || {} },
    actions: Array.isArray(m.actions) ? m.actions.slice(0, 2) : [],
    requireInteraction: !!(m.actions && m.actions.length),
  }
  event.waitUntil(self.registration.showNotification(m.title || 'lovecode', options))
})

async function openOrFocus(url) {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  for (const c of all) {
    if (new URL(c.url).origin === self.location.origin && 'focus' in c) {
      await c.focus()
      if ('navigate' in c) return c.navigate(url)
      return c
    }
  }
  return self.clients.openWindow(url)
}

self.addEventListener('notificationclick', (event) => {
  const n = event.notification
  const data = n.data || {}
  n.close()
  const link = event.action && data.answers ? data.answers[event.action] : null
  if (!link) {
    event.waitUntil(openOrFocus(data.url || '/'))
    return
  }
  // An answer from the notification: the signed link does it, once.
  const label = (n.actions || []).find((a) => a.action === event.action)?.title || 'your answer'
  event.waitUntil(
    fetch(link, { method: 'POST', mode: 'no-cors', credentials: 'omit' })
      .then(() => self.registration.showNotification('Sent: ' + label, { body: 'The agent carries on now. We’ll tell you when it’s ready for review.', tag: n.tag, data: { url: data.url } }))
      .catch(() => openOrFocus(data.url || '/')),
  )
})
