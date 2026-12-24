const { chromium } = require('playwright'), fs = require('fs')
const S = '/tmp/claude-0/s/339152170138/scratchpad'
;(async () => {
  const [out, ...keys] = process.argv.slice(2)
  const b = await chromium.launch(); const p = await b.newPage()
  p.on('pageerror', (e) => console.log('E', e.message))
  await p.goto(`http://localhost:${process.env.PORT ?? 5188}/src/dev/posetest.html`); await p.waitForFunction(() => window.ready, null, { timeout: 60000 })
  const res = {}
  for (const k of keys) { const f = fs.readdirSync(`${S}/photos/real`).find((n) => n.startsWith(k)); res[k] = { file: f, ...(await p.evaluate((u) => window.arms(u), `/@fs${S}/photos/real/${f}`)) }
    const { out: [a, c], ppm, time, scores } = res[k]
    console.log(k, 'ms', time.join('+'), 'hands', scores.join(' '), 'moved cm', [13, 14, 15, 16].map((i) => (100 * Math.hypot(a.pts[i][0] - c.pts[i][0], a.pts[i][1] - c.pts[i][1]) / ppm).toFixed(0)).join(' '))
    fs.writeFileSync(out, JSON.stringify(res)) }
  await b.close()
})()
