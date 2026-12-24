/**
 * node match.cjs <pack name> <key> [parts=head,body] [light=photo]: the avatar seen by the photo's own camera, in the
 * same frame as the photo. Writes shots/<name>_<key>_match.png and .json, which match.py turns into pairs.
 */
const { chromium } = require('playwright')
const { writeFileSync } = require('fs')
const S = '/tmp/claude-0/s/339152170138/scratchpad'
;(async () => {
  const [name, key, light = 'photo'] = process.argv.slice(2)
  const b = await chromium.launch()
  const p = await b.newPage({ viewport: { width: 500, height: 600 } })
  p.setDefaultTimeout(300000)
  p.on('console', (m) => { if (m.type() === 'error') console.log(m.type(), m.text().slice(0, 400)) })
  p.on('pageerror', (e) => console.log('pageerror', String(e.stack).slice(0, 800)))
  try {
    await p.goto('http://localhost:' + (process.env.PORT ?? 5187) + '/src/dev/scan.html?webgl=1')
    await p.waitForFunction(() => window.ready === true)
    await p.evaluate((u) => window.load(u), `/@fs${S}/lab/${name}_${key}.pack`)
    const [w, h] = await p.evaluate(() => window.size())
    const k = Math.min(1, 2600 / Math.max(w, h)) * 1.5
    const size = { width: Math.round(w * k), height: Math.round(h * k) }
    const url = await p.evaluate(([s, l]) => window.see({ shot: 'photo', light: l, ...s }), [size, light])
    const boxes = await p.evaluate(() => Object.fromEntries(['head', 'hands', 'feet', 'trunk', 'body'].map((n) => [n, window.where(n)])))
    writeFileSync(`${__dirname}/shots/${name}_${key}_match${light === 'photo' ? '' : '_' + light}.png`, Buffer.from(url.split(',')[1], 'base64'))
    writeFileSync(`${__dirname}/shots/${name}_${key}_match.json`, JSON.stringify(boxes))
  } catch (e) { console.log('FAILED', String(e).slice(0, 1500)) }
  await b.close()
})()
