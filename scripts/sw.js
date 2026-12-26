const name = 'underbuy-BUILD_ID'
const weights = 'underbuy-birefnet-1cb0fb36'
const root = self.registration.scope
self.addEventListener('install', event => {
  event.waitUntil(caches.open(name).then(cache => cache.addAll(SHELL_FILES)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('underbuy-') && key !== name && key !== weights) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const {request} = event
  if (request.method !== 'GET' || !request.url.startsWith(root)) return
  const path = request.url.slice(root.length)
  if (request.mode === 'navigate' && ['', 'index.html'].includes(path.split('?')[0])) {
    event.respondWith(caches.open(name).then(cache => cache.match('index.html')))
  } else if (/^model-[0-1]\.bin$/.test(path)) {
    event.respondWith((async () => {
      const cache = await caches.open(weights)
      const saved = await cache.match(request)
      if (saved) return saved
      const response = await fetch(request)
      if (response.ok) await cache.put(request,response.clone()).catch(() => {})
      return response
    })())
  } else {
    event.respondWith(caches.open(name).then(cache => cache.match(request)).then(hit => hit || fetch(request)))
  }
})
