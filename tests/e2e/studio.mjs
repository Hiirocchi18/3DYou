/* global process, Buffer, URL, window, document, performance, setTimeout, console, HTMLCanvasElement, localStorage, DataTransfer, DragEvent, ClipboardEvent, File, DOMMatrix, getComputedStyle */
/**
 * Walks through the built site the way a visitor would. Run after `npm run build`:
 *   node tests/e2e/studio.mjs [folder] [photo]
 * The folder is dist by default. With the path of a full-body photo the photo is measured as well, which takes
 * minutes without a graphics card. Pictures of the photo run go to the folder in SHOTS, if that is set. With ONLY=photo
 * nothing but the way from the photo to the studio is walked. CLOSE is the path of a close-up of the same person's face.
 * Needs Playwright with Chromium installed globally.
 *
 * The server below behaves like GitHub Pages: a sub-path, and no special headers. Fails when a request leaves the
 * site, when anything is logged as an error, when too much is loaded up front, or when a step does not work.
 */
import assert from 'node:assert/strict'
import { createReadStream, existsSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join, normalize, resolve } from 'node:path'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = resolve(process.argv[2] || 'dist')
const photo = process.argv[3] ? resolve(process.argv[3]) : null
if (photo && !existsSync(photo)) throw new Error(`No photo at ${photo}.`)
const closeUp = process.env.CLOSE ? resolve(process.env.CLOSE) : null
if (closeUp && !existsSync(closeUp)) throw new Error(`No close-up at ${closeUp}.`)
if (!existsSync(join(root, 'index.html'))) throw new Error(`No built site in ${root}. Run "npm run build" first.`)

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
// under a sub-path, as on GitHub Pages
const BASE = '/3dyou/'
/** Every file that was handed out, with its size. */
const served = []
const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://x').pathname)
  if (!path.startsWith(BASE)) return response.writeHead(404).end()
  const file = join(root, normalize(path.slice(BASE.length)) || '.')
  const target = file.startsWith(root) && existsSync(file) ? (statSync(file).isDirectory() ? join(file, 'index.html') : file) : null
  if (!target || !existsSync(target)) return response.writeHead(404).end()
  const { size, mtime } = statSync(target)
  served.push({ path: target.slice(root.length + 1), size })
  response.writeHead(200, { 'content-type': TYPES[extname(target)] ?? 'application/octet-stream', 'content-length': size, 'last-modified': mtime.toUTCString() })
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
  // Software drawing needs seconds per picture. The next one waits until the last is really done, so that they do
  // not pile up in front of everything the page asks for, and a breath longer to leave room for the page itself.
  await context.addInitScript(() => {
    let drawing = null
    let fence = null
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      const made = getContext.call(this, kind, ...rest)
      if (kind === 'webgl2' && made) drawing = made
      return made
    }
    const drawn = () => !fence || drawing.isContextLost() || drawing.getSyncParameter(fence, drawing.SYNC_STATUS) === drawing.SIGNALED
    const waiting = new Set()
    let last = 0
    window.requestAnimationFrame = (call) => {
      const id = ++last
      waiting.add(id)
      const next = () => {
        if (!waiting.has(id)) return
        if (!drawn()) return void setTimeout(next, 150)
        waiting.delete(id)
        call(performance.now())
        fence = drawing && drawing.fenceSync(drawing.SYNC_GPU_COMMANDS_COMPLETE, 0)
        drawing?.flush()
      }
      setTimeout(next, 500)
      return id
    }
    window.cancelAnimationFrame = (id) => waiting.delete(id)
    Object.defineProperty(window, 'devicePixelRatio', { get: () => 0.5 })
    // the small pictures that saving makes hold up everything as well; the photo at the end is saved by itself
    if (!localStorage.getItem('3dyou-settings')) localStorage.setItem('3dyou-settings', JSON.stringify({ autosave: false }))
  })
  context.on('request', (request) => {
    const url = request.url()
    if (!url.startsWith(origin) && !/^(data|blob):/.test(url)) strangers.push(url)
  })
  const page = await context.newPage()
  page.setDefaultTimeout(180_000)
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    // MediaPipe sends its notes to the error channel, and without a server the browser reports every attempt
    if (text.startsWith('INFO: ') || (step.startsWith('offline') && text.includes('net::ERR_'))) return
    errors.push(`${step}: ${text} ${message.location().url}`)
  })
  page.on('pageerror', (error) => errors.push(`${step}: ${error.message}`))
  const begin = (name) => {
    step = name
    console.log(`- ${name}`)
  }
  const stage = page.locator('[aria-roledescription="3D view"]')

  begin('first load')
  await page.goto(`${origin}${BASE}?webgl=1`)
  await page.getByRole('button', { name: 'Start without a photo' }).waitFor()
  await page.waitForLoadState('networkidle')
  // the service worker reloads the page once to add the headers that the networks need for threads
  await page.waitForFunction(() => window.crossOriginIsolated)
  const code = served.filter(({ path }) => /\.(html|js|css|woff2)$/.test(path) && !path.startsWith('sw.js'))
  const heavy = served.filter(({ path }) => /^(models|runtime|assets\/.*\.pack)/.test(path))
  assert.deepEqual(heavy, [], 'Large files were loaded before they were needed')
  console.log(`  ${code.length} files of code, ${Math.round(served.reduce((sum, f) => sum + f.size, 0) / 1000)} kB with the copies for offline use`)

  if (!photo || process.env.ONLY !== 'photo') await withoutPhoto({ page, begin, stage })

  if (photo) await withPhoto({ page, begin, stage })

  begin('offline')
  server.close()
  server.closeAllConnections()
  await page.goto(`${origin}${BASE}?webgl=1`)
  await page.getByRole('button', { name: 'Open a project' }).click()
  await page.getByRole('dialog').getByRole('listitem').first().getByRole('button').first().click()
  await stage.waitFor()
  assert.doesNotMatch((await page.locator('body').textContent()) ?? '', /could not be/, 'Something is missing offline')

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

/** Files dragged onto the page land where they belong, and never make the browser leave it. */
async function dropped({ page, begin }) {
  begin('drop')
  const drop = (selector, name, pasted = false) =>
    page.evaluate(async ([selector, name, pasted]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 60, height: 80 })
      canvas.getContext('2d').fillRect(0, 0, 30, 40)
      const picture = await new Promise((done) => canvas.toBlob(done))
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(new File([picture], name, { type: 'image/png' }))
      if (pasted) return !document.querySelector(selector).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dataTransfer }))
      const send = (type) => !document.querySelector(selector).dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }))
      return [send('dragover'), send('drop')]
    }, [selector, name, pasted])
  assert.deepEqual(await drop('h1', 'whole.png'), [true, true])
  await page.getByLabel('Your height').waitFor()
  await page.getByLabel('Your height').fill('171')
  await page.getByRole('radio', { name: 'Medium deep' }).check({ force: true })
  assert.deepEqual(await drop('form p', 'face.png'), [true, true])
  await page.getByText('Close-up added').waitFor()
  await page.getByText('face.png').waitFor()
  // the same file can be chosen again after it was removed
  const field = page.locator('form input[type=file]')
  const face = { name: 'near.png', mimeType: 'image/png', buffer: Buffer.from('near') }
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Remove the close-up' }).click()
    await field.setInputFiles(face)
    await page.getByText('near.png').waitFor()
  }
  assert.deepEqual(await drop('[data-photo] img', 'other.png'), [true, true])
  // another photo: the close-up belonged to the one before, the height and the skin stay
  await page.getByText('Add a close-up of your face').waitFor()
  assert.equal(await page.getByLabel('Your height').inputValue(), '171')
  assert.ok(await page.getByRole('radio', { name: 'Medium deep' }).isChecked())
  await page.getByRole('button', { name: 'Back to the start' }).click()
  // a picture that was copied somewhere else can be pasted
  assert.equal(await drop('h1', 'copied.png', true), true)
  await page.getByLabel('Your height').waitFor()
  await page.getByRole('button', { name: 'Back to the start' }).click()
}

/** Where a foot and a hand are, counted from the hips in lengths of the upper body. A crouching avatar has its foot close to 0. */
function stance() {
  const y = (label) => new DOMMatrix(getComputedStyle(document.querySelector(`button[aria-label="${label}"][data-kind]`)).transform).m42
  const hips = y('Hips')
  return ['Left foot', 'Left hand'].map((label) => (hips - y(label)) / (hips - y('Head')))
}

/** Every tab once with a plain avatar, then saving and opening. */
async function withoutPhoto({ page, begin, stage }) {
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

  await dropped({ page, begin })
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
  // each tab takes back what lies on it, and nothing else
  const back = page.getByRole('button', { name: 'Undo all changes here' })
  await page.getByText('Nose', { exact: true }).click()
  await tape('Length', 60)
  await back.click()
  await back.waitFor({ state: 'hidden' })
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
  await page.getByText('Poses', { exact: true }).click()
  await page.getByRole('group', { name: 'Poses' }).getByRole('button').nth(1).click()
  await page.getByText('Hands', { exact: true }).first().click()
  await page.getByRole('group', { name: 'Signals' }).getByRole('button').first().click()
  await page.getByText('Poses', { exact: true }).click()
  await page.getByRole('button', { name: 'Pose by hand' }).click()
  await page.waitForTimeout(6000)
  const stood = await page.evaluate(stance)
  assert.ok(stood[0] < -1, `The avatar does not stand while it is posed: ${stood}`)
  const hand = page.getByRole('button', { name: 'Left hand', exact: true })
  for (let i = 0; i < 6; i++) await hand.press('Shift+ArrowUp')
  await page.waitForTimeout(3000)
  const posed = await page.evaluate(stance)
  assert.ok(posed[1] > stood[1] + 0.15, `The arrow keys did not raise the hand: ${stood} became ${posed}`)
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await tab('Scene')
  await page.getByRole('button', { name: 'Golden evening' }).click()
  await page.waitForFunction(() => /golden evening/i.test(document.querySelector('[aria-roledescription="3D view"]')?.getAttribute('aria-label') ?? ''))

  begin('undo')
  await undo.click()
  assert.doesNotMatch((await stage.getAttribute('aria-label')) ?? '', /golden evening/i)
  await page.getByRole('button', { name: 'Redo', exact: true }).click()

  begin('save')
  await page.getByRole('button', { name: /saving and projects/i }).click()
  await page.getByRole('dialog').getByLabel('Name').fill('Robin')
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 600_000 }), page.getByRole('button', { name: 'Save as a file' }).click()])
  const saved = join(tmpdir(), `3dyou-e2e-${process.pid}.3dyou`)
  assert.equal(file.suggestedFilename(), 'Robin.3dyou')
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
  // it still knows what it began with
  await tab('Outfit')
  await page.getByRole('button', { name: 'Undo all changes here' }).click()
  await page.getByRole('list', { name: /worn now/i }).getByText('Hoodie').waitFor({ state: 'detached' })
  await undo.click()
  await page.getByRole('list', { name: /worn now/i }).getByText('Hoodie').waitFor()
  // and stands the way it was posed
  await tab('Move')
  await page.getByText('Poses', { exact: true }).click()
  await page.getByRole('button', { name: 'Go on posing' }).click()
  await page.waitForTimeout(6000)
  const stands = await page.evaluate(stance)
  assert.ok(stands.every((at, i) => Math.abs(at - posed[i]) < 0.05), `The pose changed by saving it: ${posed} became ${stands}`)
  await page.getByRole('button', { name: 'Done', exact: true }).click()

  begin('open the file')
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Open a project' }).click()
  await page.locator('[data-project-file]').setInputFiles(saved)
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  rmSync(saved)
  assert.match((await stage.getAttribute('aria-label')) ?? '', /hoodie/i)

  assert.deepEqual(served.filter(({ path }) => path.startsWith('models')), [], 'The networks were loaded without a photo')
}

/** The way from a photo to the studio, and back again from the saved file. */
async function withPhoto({ page, begin, stage }) {
  const { SHOTS } = process.env
  const shot = (name) => SHOTS && page.screenshot({ path: join(SHOTS, `${name}.png`) })
  begin('photo')
  await page.evaluate(() => localStorage.setItem('3dyou-settings', JSON.stringify({ autosave: true })))
  await page.goto(`${origin}${BASE}?webgl=1`)
  await page.locator('input[type=file]').first().setInputFiles(photo)
  await page.getByLabel('Your height').waitFor()
  if (closeUp) {
    await page.locator('form input[type=file]').setInputFiles(closeUp)
    await page.getByText('Close-up added').waitFor()
  }
  await shot('photo-1-questions')
  const from = Date.now()
  await page.getByRole('button', { name: 'Take my measurements' }).click()
  // several people in the picture: any of them will do
  const people = page.getByRole('heading', { name: 'Who should it be?' })
  const failed = page.locator('main [role=alert]')
  for (let before = ''; !(await stage.isVisible()); await page.waitForTimeout(1000)) {
    if (await people.isVisible()) await page.getByRole('button', { name: /^Person 1/ }).last().click()
    assert.equal(await failed.count(), 0, await failed.first().textContent({ timeout: 100 }).catch(() => ''))
    assert.ok(Date.now() - from < 30 * 60_000, 'Measuring took longer than 30 minutes')
    const now = (await page.locator('[role=status]').first().textContent({ timeout: 5000 }).catch(() => '')) ?? ''
    if (now !== before) console.log(`  ${Math.round((Date.now() - from) / 1000)} s ${now}`)
    before = now
  }
  await page.waitForTimeout(4000)
  await shot('photo-2-studio')
  const label = (await stage.getAttribute('aria-label')) ?? ''
  assert.match(label, /pose of the photo/i)
  // it took minutes, so it is kept without being asked
  await page.getByRole('button', { name: /^Saved\./ }).waitFor({ timeout: 600_000 })

  begin('compare')
  await page.getByRole('button', { name: 'Compare with the photo' }).first().click()
  await page.getByRole('slider', { name: /how much of the photo/i }).waitFor()
  await page.waitForTimeout(4000)
  await shot('photo-3-compare')
  await page.getByRole('button', { name: 'Stop comparing' }).click()

  begin('photo project')
  await page.getByRole('button', { name: /saving and projects/i }).click()
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 600_000 }), page.getByRole('button', { name: 'Save as a file' }).click()])
  const saved = join(tmpdir(), `3dyou-e2e-photo-${process.pid}.3dyou`)
  await file.saveAs(saved)
  console.log(`  project file ${(statSync(saved).size / 1e6).toFixed(1)} MB`)
  await page.goto(`${origin}${BASE}?webgl=1`)
  await page.getByRole('button', { name: 'Open a project' }).click()
  await page.locator('[data-project-file]').setInputFiles(saved)
  await stage.waitFor()
  rmSync(saved)
  assert.equal(await stage.getAttribute('aria-label'), label)
  await page.waitForTimeout(4000)
  await shot('photo-4-again')
}
