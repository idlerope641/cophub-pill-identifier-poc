// Offline shell for the standalone CopHub Pill Identifier POC.
// Caches only static shell assets. The pharmaceutical text index is NOT cached
// automatically; it is stored only when the user explicitly downloads it via
// the in-app Cache Storage control (see app.js).
const CACHE = 'cophub-pill-poc-shell-v2'
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './search.mjs',
  './codec.mjs',
  './manifest.webmanifest',
  './assets/cophub-emblem.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('cophub-pill-poc-shell-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== location.origin) return
  // Never intercept data files or the optional offline index cache; app.js
  // manages those explicitly.
  if (url.pathname.includes('/data/')) return
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('./index.html').then((hit) => hit || caches.match('./')).then((hit) => hit || Response.error()))
    )
    return
  }
  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res && res.ok) {
        const copy = res.clone()
        caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {})
      }
      return res
    }))
  )
})
