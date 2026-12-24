const { chromium } = require('playwright'), fs = require('fs')
const S = '/tmp/claude-0/s/339152170138/scratchpad'
;(async () => {
  const [out, variants, ...keys] = process.argv.slice(2)
  const b = await chromium.launch(); const p = await b.newPage()
  p.on('console', (m) => m.type() === 'error' && console.log(m.text().slice(0, 200))); p.on('pageerror', (e) => console.log('E', e.message))
  await p.goto(`http://localhost:${process.env.PORT ?? 5188}/src/dev/posetest.html`); await p.waitForFunction(() => window.ready, null, { timeout: 60000 })
  const res = {}
  for (const k of keys) { const f = fs.readdirSync(`${S}/photos/real`).find((n) => n.startsWith(k)); const t = Date.now(); res[k] = { file: f, ...(await p.evaluate(([u, v]) => window.poses(u, v), [`/@fs${S}/photos/real/${f}`, JSON.parse(variants)])) }; console.log(k, Date.now() - t, 'ms') ; fs.writeFileSync(out, JSON.stringify(res)) }
  await b.close()
})()
