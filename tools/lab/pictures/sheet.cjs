const { chromium } = require('playwright')
const { writeFileSync } = require('fs')
;(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 700, height: 900 } }); p.setDefaultTimeout(100000)
  p.on('console', (m) => { const t = m.text(); if (!/GL Driver/.test(t)) console.log(m.type(), t.slice(0, 600)) }); p.on('pageerror', (e) => console.log('pageerror', String(e.stack).slice(0, 800)))
  await p.goto('http://localhost:' + (process.env.PORT ?? 5187) + '/src/dev/scan.html?webgl=1'); await p.waitForFunction(() => window.ready === true)
  await p.evaluate((w) => window.load(w), process.argv[2])
  const look = { shot: 'face', zoom: 7, orbit: 9, lift: 7, light: 'photo', width: 1000, height: 700 }
  await p.evaluate((l) => window.see(l), look)
  console.log(JSON.stringify(await p.evaluate(() => {
    const { view } = window.parts; const head = view.head; let mesh; head.group.traverse((o) => { if (o.name === 'eye shade') mesh = o })
    const s = Array.from(mesh.geometry.attributes.strength.array), q = mesh.geometry.attributes.position.array, e = head.eyes[0]
    const row = (c) => Array.from({ length: 11 }, (_, r) => { const i = c * 11 + r; return [s[i].toFixed(2), ((q[i * 3] - e.centre[0]) * 1000).toFixed(1), ((q[i * 3 + 1] - e.centre[1]) * 1000).toFixed(1), ((q[i * 3 + 2] - e.centre[2]) * 1000).toFixed(1)].join(' ') })
    return { visible: mesh.visible, order: mesh.renderOrder, radius: e.radius, centre: e.centre, col6: row(6), col12: row(12), col20: row(20), blending: mesh.material.blending, transparent: mesh.material.transparent, depthTest: mesh.material.depthTest }
  }), null, 1))
  const shot = async (n) => writeFileSync(`${__dirname}/shots/sheet_${n}.png`, Buffer.from((await p.evaluate((l) => window.see(l), look)).split(',')[1], 'base64'))
  await shot(0)
  await p.evaluate(() => { let mesh; window.parts.view.head.group.traverse((o) => { if (o.name === 'eye shade') mesh = o }); mesh.visible = false; window.sheet = mesh })
  await shot(1)
  await b.close()
})()
