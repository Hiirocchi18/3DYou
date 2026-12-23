/* global process, URL, window, document, performance, setTimeout, clearTimeout, console */
/**
 * Walks through the built site the way a visitor without a photo would. Run after `npm run build`:
 *   node tests/e2e/studio.mjs [folder]      (default dist; needs Playwright with Chromium installed globally)
 * Fails when a request leaves the site, when anything is logged as an error, or when a step does not work.
 */
import assert from 'node:assert/strict'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join, normalize, resolve } from 'node:path'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = resolve(process.argv[2] ?? 'dist')
if (!existsSync(join(root, 'index.html'))) throw new Error(`No built site in ${root}. Run "npm run build" first.`)

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
// under a sub-path, as on GitHub Pages
const BASE = '/3dyou/'
const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://x').pathname)
  if (!path.startsWith(BASE)) return response.writeHead(404).end()
  const file = join(root, normalize(path.slice(BASE.length)) || '.')
  const target = file.startsWith(root) && existsSync(file) ? (statSync(file).isDirectory() ? join(file, 'index.html') : file) : null
  if (!target || !existsSync(target)) return response.writeHead(404).end()
  response.writeHead(200, { 'content-type': TYPES[extname(target)] ?? 'application/octet-stream', 'content-length': statSync(target).size, 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' })
  createReadStream(target).pipe(response)
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
const origin = `http://127.0.0.1:${server.address().port}`

const browser = await chromium.launch()
const strangers = []
const errors = []
let step = 'start'
try {
  const context = await browser.newContext({ viewport: { width: 900, height: 620 }, reducedMotion: 'reduce', locale: 'en-GB', acceptDownloads: true })
  // software drawing needs seconds per picture: a slower clock leaves room for the page itself
  await context.addInitScript(() => {
    window.requestAnimationFrame = (call) => setTimeout(() => call(performance.now()), 2500)
    window.cancelAnimationFrame = clearTimeout
  })
  context.on('request', (request) => {
    const url = request.url()
    if (!url.startsWith(origin) && !/^(data|blob):/.test(url)) strangers.push(url)
  })
  const page = await context.newPage()
  page.setDefaultTimeout(180_000)
  page.on('console', (message) => message.type() === 'error' && errors.push(`${step}: ${message.text()}`))
  page.on('pageerror', (error) => errors.push(`${step}: ${error.message}`))
  const begin = (name) => {
    step = name
    console.log(`- ${name}`)
  }
  const tab = async (name) => {
    begin(name)
    await page.getByRole('tab', { name }).click()
    await page.getByRole('heading', { level: 2, name }).waitFor()
  }
  const tape = async (name, value) => {
    const field = page.getByRole('textbox', { name: new RegExp(`^${name}`) }).first()
    await field.fill(String(value))
    await field.press('Enter')
  }
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  const stage = page.locator('[aria-roledescription="3D view"]')

  await page.goto(`${origin}${BASE}?webgl=1`)
  await page.getByRole('button', { name: 'Start without a photo' }).click()
  await stage.waitFor()

  await tab('Body')
  const waist = page.locator('dt', { hasText: 'Waist' }).locator('xpath=following-sibling::dd')
  const before = await waist.textContent()
  await tape('Weight', 80)
  await page.waitForFunction(([old]) => [...document.querySelectorAll('dt')].find((d) => d.textContent === 'Waist')?.nextElementSibling?.textContent !== old, [before])
  await undo.click()
  await page.waitForFunction(([old]) => [...document.querySelectorAll('dt')].find((d) => d.textContent === 'Waist')?.nextElementSibling?.textContent === old, [before])
  await page.getByRole('button', { name: 'Redo', exact: true }).click()

  await tab('Face')
  await page.getByRole('button', { name: 'Big smile' }).click()
  await tab('Hair')
  await page.getByRole('radio', { name: 'Bob', exact: true }).check({ force: true })
  await tab('Outfit')
  await page.getByRole('button', { name: 'Hoodie' }).click()
  await page.getByRole('list', { name: /worn now/i }).getByText('Hoodie').waitFor()
  await tab('Finish')
  await page.getByRole('button', { name: /^Evening/ }).click()
  await tab('Move')
  await page.getByRole('button', { name: 'Gestures' }).click()
  await page.locator('[data-id="wave"]').click()
  await tab('Scene')
  await page.getByRole('button', { name: 'Golden evening' }).click()
  await page.waitForFunction(() => /golden evening/i.test(document.querySelector('[aria-roledescription="3D view"]')?.getAttribute('aria-label') ?? ''))

  begin('undo')
  await undo.click()
  assert.doesNotMatch((await stage.getAttribute('aria-label')) ?? '', /golden evening/i)
  await page.getByRole('button', { name: 'Redo', exact: true }).click()

  begin('save')
  await page.getByRole('textbox', { name: 'Name of this avatar' }).fill('Robin').catch(() => {})
  await page.getByRole('button', { name: /saving and projects/i }).click()
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as a file' }).click()])
  const saved = join(tmpdir(), `3dyou-e2e-${process.pid}.3dyou`)
  await file.saveAs(saved)
  await page.getByRole('button', { name: /saving and projects/i }).click()
  await page.getByRole('button', { name: 'Save in this browser' }).click()
  await page.getByText('Project saved in this browser').waitFor()

  begin('open again')
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Start over' }).click()
  await page.getByRole('button', { name: /go to the start|leave without saving/i }).click()
  await page.getByRole('button', { name: 'Open a project' }).click()
  await page.getByRole('dialog').getByRole('listitem').first().getByRole('button').first().click()
  await stage.waitFor()
  const label = (await stage.getAttribute('aria-label')) ?? ''
  assert.match(label, /hoodie/i)
  assert.match(label, /golden evening/i)

  begin('open the file')
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Open a project' }).click()
  await page.locator('[data-project-file]').setInputFiles(saved)
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.match((await stage.getAttribute('aria-label')) ?? '', /hoodie/i)

  assert.deepEqual(strangers, [], 'Requests left the site')
  assert.deepEqual(errors, [], 'Errors were logged')
  console.log('Everything works.')
} catch (error) {
  console.error(`Failed at "${step}"`, errors)
  throw error
} finally {
  await browser.close()
  server.close()
}
