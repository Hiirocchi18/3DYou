/** PORT= node gallery.cjs <pack name> <key>: everything a judge needs to see of one person, in one browser session (gallery/<name>/raw/<key>_*.png) */
const { chromium } = require('playwright')
const { writeFileSync, mkdirSync } = require('fs')
const S = '/tmp/claude-0/s/339152170138/scratchpad'
;(async () => {
  const [name, key] = process.argv.slice(2), dir = `${S}/build/gallery/${name}/raw`; mkdirSync(dir, { recursive: true })
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 500, height: 600 } }); p.setDefaultTimeout(400000)
  p.on('console', (m) => { if (m.type() === 'error') console.log(m.text().slice(0, 300)) }); p.on('pageerror', (e) => console.log('pageerror', String(e.stack).slice(0, 600)))
  const t0 = Date.now(), lap = (n) => console.log(key, n, ((Date.now() - t0) / 1000).toFixed(0), 's')
  try {
    await p.goto('http://localhost:' + (process.env.PORT ?? 5190) + '/src/dev/scan.html?webgl=1'); await p.waitForFunction(() => window.ready === true)
    await p.evaluate((u) => window.load(u), `/@fs${S}/lab/${name}_${key}.pack`); lap('loaded')
    const save = async (what, look) => { const url = await p.evaluate((l) => window.see(l), look); writeFileSync(`${dir}/${key}_${what}.png`, Buffer.from(url.split(',')[1], 'base64')) }
    const [w, h] = await p.evaluate(() => window.size()), boxes = await p.evaluate(() => Object.fromEntries(['head', 'hands', 'feet', 'trunk', 'body'].map((n) => [n, window.where(n)])))
    const k = Math.min(1, (process.env.FEW ? 1100 : 1500) / Math.max(w, h)), size = { width: Math.round(w * k), height: Math.round(h * k) }
    const [x0, y0, x1, y1] = boxes.head, cx = ((x0 + x1) / 2) * w, cy = ((y0 + y1) / 2) * h, r = Math.max((x1 - x0) * w, (y1 - y0) * h) * 0.68
    const crop = [(cx - r) / w, (cy - r) / h, (cx + r) / w, (cy + r) / h]
    writeFileSync(`${dir}/${key}.json`, JSON.stringify({ ...boxes, crop, w, h }))
    const few = !!process.env.FEW
    for (const light of ['photo', 'studio']) { await save(`photo_${light}`, { shot: 'photo', light, ...size, exposures: few ? 2 : 3 }); await save(`face_${light}`, { shot: 'photo', light, width: few ? 720 : 900, height: few ? 720 : 900, crop, exposures: few ? 2 : 3 }) }
    lap('photo')
    // LEAN=1: only the two lights of the photo's view, and one look from the side
    if (process.env.LEAN) { await save('head_45', { shot: 'face', light: 'studio', orbit: 45, zoom: 0.7, width: 520, height: 520, exposures: 2 }); return lap('done') }
    for (const orbit of few ? [60, 180, -60] : [0, 60, 120, 180, -60]) await save(`full_${orbit}`, { shot: 'full', light: 'studio', orbit, width: 460, height: 900, exposures: 2 })
    lap('around')
    for (const orbit of few ? [45, -45] : [0, 45, 90, 180, -45, -90]) await save(`head_${orbit}`, { shot: 'face', light: 'studio', orbit, zoom: 0.7, width: 520, height: 520, exposures: 2 })
    if (few) return lap('done')
    await save('stand', { shot: 'full', light: 'studio', pose: 'rest', width: 460, height: 900, exposures: 2 }); await save('stand_180', { shot: 'full', light: 'studio', pose: 'rest', orbit: 180, width: 460, height: 900, exposures: 2 })
    lap('done')
  } catch (e) { console.log('FAILED', String(e).slice(0, 1500)) }
  finally { await b.close() }
})()
