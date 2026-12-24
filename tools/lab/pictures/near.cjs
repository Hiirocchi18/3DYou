/**
 * node near.cjs <pack name> <key> <what> [lights=photo,studio]: enlarged parts of a face, seen by the photo's camera.
 * <what>: comma list of mouth, eyes, eyel, eyer, face. Writes shots/<name>_<key>_near_<what>_<light>.png and near_<key>.json (the crops).
 */
const { chromium } = require('playwright')
const { writeFileSync, readFileSync, existsSync } = require('fs')
const S = '/tmp/claude-0/s/339152170138/scratchpad'
;(async () => {
  const [name, key, what = 'mouth', lights = 'photo,studio'] = process.argv.slice(2)
  const crops = JSON.parse(readFileSync(`${S}/lab/crops_${key}.json`))
  const b = await chromium.launch()
  const p = await b.newPage({ viewport: { width: 500, height: 600 } })
  p.setDefaultTimeout(300000)
  p.on('console', (m) => { if (m.type() === 'error') console.log(m.type(), m.text().slice(0, 400)) })
  p.on('pageerror', (e) => console.log('pageerror', String(e.stack).slice(0, 800)))
  try {
    await p.goto('http://localhost:' + (process.env.PORT ?? 5188) + '/src/dev/scan.html?webgl=1')
    await p.waitForFunction(() => window.ready === true)
    await p.evaluate((u) => window.load(u), `/@fs${S}/lab/${name}_${key}.pack`)
    for (const w of what.split(',')) for (const light of lights.split(',')) {
      const { crop, size } = crops[w]
      const url = await p.evaluate((l) => window.see(l), { shot: 'photo', light, crop, width: size[0], height: size[1], exposures: +(process.env.EXP ?? 4), without: process.env.WITHOUT ? process.env.WITHOUT.split(',') : [] })
      writeFileSync(`${__dirname}/shots/${name}_${key}_near_${w}_${light}.png`, Buffer.from(url.split(',')[1], 'base64'))
    }
  } catch (e) { console.log('FAILED', String(e).slice(0, 1500)) }
  await b.close()
})()
