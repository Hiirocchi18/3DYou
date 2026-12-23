/**
 * Service worker of 3DYou. Three jobs:
 *  1. Adds the headers that let the networks use several processor threads, for hosts that cannot send them.
 *  2. Keeps the site usable without a connection: the page and its code as soon as the site was opened once,
 *     networks, clothes, movements and other assets once they were used.
 *  3. Never touches requests to other origins, and stores nothing a person made.
 *
 * The page registers "sw.js?v=<build>". A new build is a new worker, which waits until all tabs of the old one
 * are closed, so that no page ever mixes the code of two builds.
 */

const BUILD = new URL(self.location.href).searchParams.get('v') || 'dev'
const PREFIX = '3dyou-'
/** Page, scripts, styles and fonts of one build. */
const CODE = `${PREFIX}code-${BUILD}`
/** Everything whose name does not change with its content. Shared by all builds. */
const ASSETS = `${PREFIX}assets-1`
/** The page keeps the networks here by itself (src/photo/models.ts), so this worker neither copies nor removes them. */
const NETWORKS = `${PREFIX}models-`
/** Header on stored assets: the build that last made sure the copy is current. */
const CHECKED = 'x-3dyou-checked'
/** Leave this share of the storage to saved avatars. */
const MOST = 0.6

const SCOPE = new URL(self.registration.scope)
const PAGE = SCOPE.href
/** Vite puts these files directly into assets/ and writes a hash of their content into the names. */
const HASHED = /\/assets\/[^/]+-[\w-]{8}\.(?:js|mjs|css|woff2?|wasm|svg|webp|png|json)$/

self.addEventListener('install', (event) => {
  // the first worker has nobody to wait for
  if (!self.registration.active) self.skipWaiting()
  event.waitUntil(put(CODE, PAGE).catch(() => undefined))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CODE && name !== ASSETS && !name.startsWith(NETWORKS)).map((name) => caches.delete(name)))
      await self.clients.claim()
    })(),
  )
  // not part of activation: requests would have to wait for it
  storeCode().catch(() => undefined)
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname) || request.headers.has('range')) return
  // a page asks for its own worker script outside of the cache
  if (url.pathname.endsWith('/sw.js')) return
  if (request.mode === 'navigate') event.respondWith(page(request))
  else if (HASHED.test(url.pathname)) event.respondWith(code(request))
  else if (url.pathname.startsWith(`${SCOPE.pathname}models/`)) event.respondWith(fetch(request).then(isolated))
  else event.respondWith(asset(request, event))
})

/** The same answer with the headers that isolate the page from other sites. */
function isolated(response) {
  // answers the page may not read cannot be copied either
  if (response.status === 0 || response.type === 'opaqueredirect') return response
  const headers = new Headers(response.headers)
  headers.set('cross-origin-opener-policy', 'same-origin')
  headers.set('cross-origin-embedder-policy', 'require-corp')
  headers.set('cross-origin-resource-policy', 'same-origin')
  const empty = response.status === 204 || response.status === 304
  return new Response(empty ? null : response.body, { status: response.status, statusText: response.statusText, headers })
}

async function put(cacheName, url) {
  const response = await fetch(url, { cache: 'no-cache' })
  if (!response.ok) throw new Error(`${response.status}`)
  await store(cacheName, url, response.clone())
  return response
}

/** Keeps a copy if there is room. Running out of space is no reason to fail. */
async function store(cacheName, key, response) {
  try {
    if (cacheName === ASSETS) {
      const { usage = 0, quota = Infinity } = (await self.navigator.storage?.estimate?.()) ?? {}
      const size = Number(response.headers.get('content-length')) || 0
      if (usage + size > quota * MOST) return
    }
    await (await caches.open(cacheName)).put(key, response)
  } catch {
    // no space, or a private window
  }
}

/** The page itself always comes from the network when there is one, so that a new build is seen at once. */
async function page(request) {
  try {
    const response = await fetch(request)
    if (response.ok && new URL(request.url).pathname === SCOPE.pathname) await store(CODE, PAGE, response.clone())
    return isolated(response)
  } catch (error) {
    const kept = (await caches.match(request, { ignoreSearch: true })) ?? (await caches.match(PAGE, { ignoreSearch: true }))
    if (kept) return isolated(kept)
    throw error
  }
}

/** Files that never change under their name. */
async function code(request) {
  const kept = await caches.match(request)
  if (kept) return isolated(kept)
  const response = await fetch(request)
  if (response.ok) await store(CODE, request, response.clone())
  return isolated(response)
}

const checking = new Map()

/**
 * Networks, packs and pictures. A stored copy is used right away if this build has compared it with the server
 * before; otherwise the server is asked once whether it changed, which costs a few bytes.
 */
async function asset(request, event) {
  const cache = await caches.open(ASSETS).catch(() => null)
  const kept = await cache?.match(request)
  if (kept?.headers.get(CHECKED) === BUILD) return isolated(kept)
  // two requests for one file share the answer
  let answer = checking.get(request.url)
  if (!answer) {
    answer = refresh(request, kept, cache, event).finally(() => checking.delete(request.url))
    checking.set(request.url, answer)
  }
  return isolated((await answer).clone())
}

async function refresh(request, kept, cache, event) {
  const headers = new Headers(request.headers)
  const etag = kept?.headers.get('etag')
  const date = kept?.headers.get('last-modified')
  if (etag) headers.set('if-none-match', etag)
  else if (date) headers.set('if-modified-since', date)
  let response
  try {
    response = await fetch(request.url, { headers, cache: etag || date ? 'no-store' : 'no-cache', credentials: 'same-origin', signal: request.signal })
  } catch (error) {
    if (kept) return kept
    throw error
  }
  const current = response.status === 304 && kept ? kept : response
  if (response.status !== 304 && response.status !== 200) return kept && response.status >= 500 ? kept : response
  const copy = current.clone()
  const marked = new Headers(copy.headers)
  marked.set(CHECKED, BUILD)
  const work = store(ASSETS, request.url, new Response(copy.body, { status: 200, headers: marked }))
  if (cache) event.waitUntil(work)
  return current
}

/** Follows the names of built files from the page through scripts and styles, and keeps all of them. */
async function storeCode() {
  const cache = await caches.open(CODE)
  const first = (await cache.match(PAGE)) ?? (await put(CODE, PAGE))
  const seen = new Set()
  const waiting = [[PAGE, await first.text()]]
  while (waiting.length) {
    const [from, text] = waiting.pop()
    for (const [, name] of text.matchAll(/["'(`]([\w./-]+-[\w-]{8}\.(?:js|mjs|css|woff2?))["')`]/g)) {
      // scripts name others relative to themselves ("./name") or to the page ("assets/name")
      for (const base of name.startsWith('.') ? [from, PAGE] : [PAGE, from]) {
        const url = new URL(name, base)
        if (seen.has(url.href) || url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) continue
        seen.add(url.href)
        // a guess: a missing file must not look like an answer (some hosts send their page instead)
        const kept = await cache.match(url.href)
        const response = kept ?? (await fetch(url.href).catch(() => null))
        const type = response?.headers.get('content-type') ?? ''
        if (!response?.ok || type.includes('html')) continue
        if (!kept) await store(CODE, url.href, response.clone())
        if (/\.(?:m?js|css)$/.test(url.pathname)) waiting.push([url.href, await response.text()])
        break
      }
    }
  }
}
