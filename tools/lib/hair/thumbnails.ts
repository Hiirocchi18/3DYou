/**
 * Photographs the styles of the hair catalogue for public/assets/hair/<id>.webp, with the real strands on the real
 * renderer. Needs Playwright and a dev server:
 *
 *   npx vite --port 5184 &
 *   npx tsx --tsconfig tsconfig.test.json tools/lib/hair/thumbnails.ts [style ...]
 */
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { HAIR_STYLES, type HairStyleInfo } from '@/hair/styles'
import { ImageCoder } from '../browser'

const PAGE = process.env.HAIR_PAGE ?? 'http://localhost:5184/src/dev/hair.html'
const SIZE = 256

interface Page {
  goto(url: string): Promise<unknown>
  waitForFunction(test: () => unknown, arg: null, options: { timeout: number }): Promise<unknown>
  evaluate<A>(run: (arg: A) => unknown, arg: A): Promise<unknown>
  screenshot(options: { path: string }): Promise<unknown>
}
interface Playwright {
  chromium: { launch(): Promise<{ newPage(options: object): Promise<Page>; close(): Promise<void> }> }
}

const view = ({ id, kind, length }: HairStyleInfo): string => {
  const look = { hair: `style=${id}`, beard: `style=short-crop&beard=${id}`, brows: `brows=${id}` }[kind]
  const frame = kind === 'brows' ? 'orbit=20&zoom=2.6&up=0.05' : kind === 'beard' ? 'orbit=28&zoom=1.35&up=-0.02' : length === 'long' ? 'orbit=32&zoom=0.62&up=-0.13' : length === 'medium' ? 'orbit=32&zoom=0.88&up=-0.01' : 'orbit=32&zoom=1.08&up=0.02'
  return `webgl=1&${look}&${frame}&settle=20`
}

const ids = process.argv.slice(2)
const styles = HAIR_STYLES.filter((s) => s.thumbnail && (!ids.length || ids.includes(s.id)))
const { chromium } = createRequire(import.meta.url)('playwright') as Playwright
const browser = await chromium.launch()
const coder = await ImageCoder.open()
try {
  const page = await browser.newPage({ viewport: { width: SIZE * 2, height: SIZE * 2 } })
  for (const [i, style] of styles.entries()) {
    if (!i) {
      await page.goto(`${PAGE}?${view(style)}`)
      await page.waitForFunction(() => window.ready === true || window.failed, null, { timeout: 120000 })
    } else await page.evaluate((query) => window.draw(query), view(style))
    const failed = await page.evaluate(() => window.failed, null)
    if (failed) throw new Error(`${style.id}: ${String(failed)}`)
    const path = `${process.env.TMPDIR ?? '/tmp'}/hair-thumbnail-${process.pid}.png`
    await page.screenshot({ path })
    const file = await coder.webp(await coder.read(path, SIZE), 0.82)
    writeFileSync(`public/${style.thumbnail}`, file)
    console.log(style.id, file.length)
  }
} finally {
  await browser.close()
  await coder.close()
}
