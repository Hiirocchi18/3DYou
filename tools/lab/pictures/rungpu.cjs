// node run.cjs <pack url or photo path> <prefix> '<json list of looks>'
const { chromium } = require('playwright')
const { writeFileSync } = require('fs')
;(async () => {
  const [what, prefix, looks] = [process.argv[2], process.argv[3], JSON.parse(process.argv[4])]
  const b = await chromium.launch({ args: process.env.GPU ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-angle=swiftshader'] : [] })
  const p = await b.newPage({ viewport: { width: 700, height: 900 } })
  p.setDefaultTimeout(900000)
  p.on('console', (m) => { if (m.type() !== 'debug') console.log(m.type(), m.text().slice(0, 400)) })
  p.on('pageerror', (e) => console.log('pageerror', String(e.stack).slice(0, 800)))
  try {
    await p.goto('http://localhost:' + (process.env.PORT ?? 5187) + '/src/dev/scan.html' + (process.env.GPU ? '' : '?webgl=1') + '')
    await p.waitForFunction(() => window.ready === true)
    const info = await p.evaluate(([w]) => (w.endsWith('.pack') ? window.load(w) : window.measure(w)), [what])
    console.log(JSON.stringify(info, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)))
    if (process.env.KEEP) { const part = await p.evaluate(async () => { const u = await window.keep(); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s) }); writeFileSync(process.env.KEEP, Buffer.from(part, 'base64')) }
    let i = 0
    for (const look of looks) { const url = await p.evaluate((l) => window.see(l), look); writeFileSync(`${__dirname}/shots/${prefix}_${i++}.png`, Buffer.from(url.split(',')[1], 'base64')) }
  } catch (e) { console.log('FAILED', String(e).slice(0, 1500)) }
  await b.close()
})()
