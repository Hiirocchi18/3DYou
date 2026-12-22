import { readPack, type Pack } from './pack'

/** Resolves a file in public/ against the page, so the app also works from a sub-folder. */
export const assetUrl = (path: string) => new URL(`${import.meta.env.BASE_URL}${path}`, typeof document === 'undefined' ? self.location.href.replace(/assets\/[^/]*$/, '') : document.baseURI).href

export type OnBytes = (loaded: number, total: number) => void

/** Downloads a file and reports the bytes received. The total is 0 when the server does not send it. */
export async function fetchBytes(url: string, onBytes?: OnBytes, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`Could not load ${url.split('/').pop()} (${response.status})`)
  if (!onBytes || !response.body) return new Uint8Array(await response.arrayBuffer())
  const total = response.headers.get('content-encoding') ? 0 : Number(response.headers.get('content-length') ?? 0)
  const parts: Uint8Array[] = []
  let loaded = 0
  for (const reader = response.body.getReader(); ; ) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    loaded += value.length
    onBytes(loaded, total)
  }
  const out = new Uint8Array(loaded)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const packs = new Map<string, Promise<Pack<unknown>>>()

/** Loads a generated asset once. A failed download is forgotten, so the next call tries again. */
export function loadPack<T>(path: string, onBytes?: OnBytes): Promise<Pack<T>> {
  let pack = packs.get(path)
  if (!pack) {
    pack = fetchBytes(assetUrl(path), onBytes).then((bytes) => readPack(bytes))
    pack.catch(() => packs.delete(path))
    packs.set(path, pack)
  }
  return pack as Promise<Pack<T>>
}
