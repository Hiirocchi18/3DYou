/**
 * Draws public/assets/previews: one small WebP per clip, pose and hand animation, drawn by src/dev/studio-previews.
 * Run after the motion library changed: npx tsx --tsconfig tsconfig.test.json tools/build-previews.ts [url of a running dev server]
 * Needs Playwright with Chromium, which is not a dependency of the app: install it globally first.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer, type ViteDevServer } from 'vite'

interface Page {
  goto: (url: string) => Promise<unknown>
  on: (event: 'pageerror', call: (error: Error) => void) => void
  waitForFunction: (code: string, arg?: unknown, options?: { timeout: number }) => Promise<unknown>
  evaluate: <T>(code: string) => Promise<T>
}
interface Playwright {
  chromium: { launch: () => Promise<{ newPage: () => Promise<Page>; close: () => Promise<void> }> }
}

const OUT = 'public/assets/previews'
const { chromium } = createRequire(import.meta.url)('playwright') as Playwright

let server: ViteDevServer | null = null
let base = process.argv[2]
if (!base) {
  server = await createServer({ cacheDir: '.work/previews-cache', server: { port: 5199 }, logLevel: 'error' })
  await server.listen()
  base = server.resolvedUrls?.local[0] ?? 'http://localhost:5199/'
}
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  page.on('pageerror', (error) => console.error(error.message))
  await page.goto(new URL('src/dev/studio-previews.html', base).href)
  await page.waitForFunction('window.previewsReady === true', null, { timeout: 90_000 })
  const list = await page.evaluate<{ kind: string; id: string }[]>('window.list')
  mkdirSync(OUT, { recursive: true })
  const names = new Set<string>()
  let bytes = 0
  for (const { kind, id } of list) {
    const url = await page.evaluate<string>(`window.strip(${JSON.stringify(kind)}, ${JSON.stringify(id)})`)
    const data = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
    // pose ids already start with their kind
    const name = `${kind === 'pose' ? id : `${kind}-${id}`}.webp`
    writeFileSync(`${OUT}/${name}`, data)
    names.add(name)
    bytes += data.length
  }
  // pictures of hair and clothes come from tools/lib/hair/thumbnails.ts and tools/lib/wardrobe/shelf.ts,
  // those of the examples are pictures taken in the studio
  for (const old of readdirSync(OUT)) if (!names.has(old) && !/^(hair|garment|example)-/.test(old)) rmSync(`${OUT}/${old}`)
  console.log(`${names.size} previews, ${Math.round(bytes / 1024)} kB, ${(bytes / names.size / 1024).toFixed(1)} kB each`)
} finally {
  await browser.close()
  await server?.close()
}
