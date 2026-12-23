/**
 * Registers the service worker (public/sw.js). It keeps the site working offline and, on hosts that send no
 * special headers, makes several processor threads available to the networks. Everything works without it,
 * only slower and online.
 */

const RELOADED = '3dyou-isolated'
/** Later than this after opening the page, a reload would take something away from the person. */
const PATIENCE = 6000

/** Changes with every build, because the names of the built files are made from their content. */
const build = () => /-([\w-]{8})\.js$/.exec(new URL(import.meta.url).pathname)?.[1] ?? 'dev'

/** Remembers in this tab that the page was reloaded once, so that it can never happen in a loop. */
function firstReload(): boolean {
  try {
    if (sessionStorage.getItem(RELOADED)) return false
    sessionStorage.setItem(RELOADED, '1')
    return true
  } catch {
    // without a place to remember it there is no safe way to reload
    return false
  }
}

export interface WorkerOptions {
  /** Asked right before the one reload of a first visit. Return false once the person has begun with something. */
  mayReload?: () => boolean
}

/** Call once when the page opens. Resolves when the worker is in charge, or right away where there is none. */
export async function startWorker({ mayReload = () => true }: WorkerOptions = {}): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) return
  const opened = performance.now()
  let touched = false
  const touch = () => (touched = true)
  const signs = ['pointerdown', 'keydown', 'dragenter'] as const
  for (const sign of signs) window.addEventListener(sign, touch, { once: true, capture: true, passive: true })
  try {
    const { serviceWorker } = navigator
    const base = new URL(import.meta.env.BASE_URL, document.baseURI)
    await serviceWorker.register(new URL(`sw.js?v=${build()}`, base), { scope: base.pathname, updateViaCache: 'none' })
    if (!serviceWorker.controller) await new Promise((resolve) => serviceWorker.addEventListener('controllerchange', resolve, { once: true }))
    // threads need headers on the page itself, which only a page that came through the worker has
    if (!window.crossOriginIsolated && !touched && performance.now() - opened < PATIENCE && mayReload() && firstReload()) location.reload()
  } catch {
    // blocked by the browser or by the person's settings
  } finally {
    for (const sign of signs) window.removeEventListener(sign, touch, { capture: true })
  }
}
