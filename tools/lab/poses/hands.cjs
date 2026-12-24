const { chromium } = require('playwright'), fs = require('fs')
const S = '/tmp/claude-0/s/339152170138/scratchpad'
;(async () => {
  const [out, crops, ...keys] = process.argv.slice(2)
  const b = await chromium.launch(); const p = await b.newPage()
  p.on('pageerror', (e) => console.log('E', e.message))
  await p.goto(`http://localhost:${process.env.PORT ?? 5188}/src/dev/posetest.html`); await p.waitForFunction(() => window.ready, null, { timeout: 60000 })
  const res = {}
  for (const k of keys) { const f = fs.readdirSync(`${S}/photos/real`).find((n) => n.startsWith(k)); res[k] = { file: f, ...(await p.evaluate(([u, c]) => window.hands(u, c), [`/@fs${S}/photos/real/${f}`, JSON.parse(crops)])) }
    const r = res[k], w = [15, 16].map((i) => r.pts[i])
    for (const o of r.out) console.log(k, o.name, o.time + 'ms', o.hands.map((h) => `${h.side} ${h.score.toFixed(2)} at ${h.points[0].map((v) => v.toFixed(0))} dl ${(Math.hypot(h.points[0][0] - w[0][0], h.points[0][1] - w[0][1]) / r.tall).toFixed(2)} dr ${(Math.hypot(h.points[0][0] - w[1][0], h.points[0][1] - w[1][1]) / r.tall).toFixed(2)}`).join(' | '))
    fs.writeFileSync(out, JSON.stringify(res)) }
  await b.close()
})()
