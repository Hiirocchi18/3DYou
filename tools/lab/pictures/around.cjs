/** PORT= node around.cjs <name> <key> <light> <shot> <angles, e.g. 0,40,90,-40,-90> [zoom] [lift] [width x height]: the avatar from several sides (shots/<name>_<key>_around_<light>_<n>.png) */
const { chromium } = require('playwright')
const { writeFileSync } = require('fs')
const S = '/tmp/claude-0/s/339152170138/scratchpad'
;(async () => {
  const [name, key, light, shot, angles, zoom = '1', lift = '0', size = '560x700'] = process.argv.slice(2), [width, height] = size.split('x').map(Number)
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 500, height: 600 } }); p.setDefaultTimeout(300000)
  p.on('console', (m) => { if (m.type() === 'error') console.log(m.text().slice(0, 300)) }); p.on('pageerror', (e) => console.log('pageerror', String(e.stack).slice(0, 600)))
  await p.goto('http://localhost:' + (process.env.PORT ?? 5190) + '/src/dev/scan.html?webgl=1'); await p.waitForFunction(() => window.ready === true)
  await p.evaluate((u) => window.load(u), `/@fs${S}/lab/${name}_${key}.pack`)
  for (const [n, orbit] of angles.split(',').map(Number).entries()) {
    const url = await p.evaluate((l) => window.see(l), { shot, light, orbit, lift: +lift, zoom: +zoom, width, height, pose: process.env.POSE ?? 'photo', without: (process.env.WITHOUT ?? '').split(',').filter(Boolean) })
    writeFileSync(`${__dirname}/shots/${name}_${key}_around_${light}_${n}.png`, Buffer.from(url.split(',')[1], 'base64'))
  }
  await b.close()
})()
