/**
 * Small pictures for the shelves, taken from the real garments on the dev page with the same light and framing.
 * Needs a running dev server.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { WARDROBE } from '../../../src/wardrobe/catalogue'

interface PageLike {
  goto(url: string): Promise<unknown>
  evaluate<A, R>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>
  on(event: 'pageerror', listener: (error: Error) => void): void
}
interface PlaywrightLike {
  chromium: { launch(): Promise<{ newPage(options: { viewport: { width: number; height: number } }): Promise<PageLike>; close(): Promise<void> }> }
}

const SIZE = 256
const DRAWN = 768

/** How a garment of each slot is looked at: turn in degrees and height of the camera. */
const VIEW: Record<string, string> = {
  shoes: 'turn=52&lift=0.42', socks: 'turn=52&lift=0.2', hat: 'turn=32&lift=0.12', bottom: 'turn=18', top: 'turn=18', outer: 'turn=18', dress: 'turn=18',
}

export async function shootThumbs(server: string, folder: string, only: readonly string[]): Promise<void> {
  const { chromium } = createRequire(import.meta.url)('playwright') as PlaywrightLike
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: DRAWN, height: DRAWN } })
    page.on('pageerror', (error) => console.error(error.message))
    const query = (id: string, slot: string) => `wear=${id}&body3d=0&floor=0&sim=0&focus=item&pose=${slot === 'dress' ? 'rest' : 'stand'}&w=${DRAWN}&h=${DRAWN}&${VIEW[slot] ?? ''}`
    mkdirSync(folder, { recursive: true })
    let started = false
    for (const { id, slot } of WARDROBE) {
      if (only.length && !only.includes(id)) continue
      if (!started) await page.goto(`${server}/src/dev/wardrobe.html?${query(id, slot)}`)
      started = true
      const base64 = await page.evaluate(
        async ({ query, size }) => {
          const app = window as unknown as { ready: Promise<unknown>; shoot: (query: string) => Promise<unknown> }
          for (let i = 0; i < 300 && !app.shoot; i++) await new Promise((done) => setTimeout(done, 100))
          await app.ready
          await app.shoot(query)
          const bitmap = await createImageBitmap(document.querySelector('canvas')!, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' })
          const out = new OffscreenCanvas(size, size)
          out.getContext('2d')!.drawImage(bitmap, 0, 0)
          const bytes = new Uint8Array(await (await out.convertToBlob({ type: 'image/webp', quality: 0.8 })).arrayBuffer())
          return btoa(String.fromCharCode(...bytes))
        },
        { query: query(id, slot), size: SIZE },
      )
      const bytes = Buffer.from(base64, 'base64')
      writeFileSync(`${folder}/${id}.webp`, bytes)
      console.log(`${id} ${(bytes.length / 1024).toFixed(1)} kB`)
    }
  } finally {
    await browser.close()
  }
}
