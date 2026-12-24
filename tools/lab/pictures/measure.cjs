/** node measure.cjs <photo> <name_key> [face photo] [port]: the whole scan in the browser as the app does it. Stores lab/<name_key>.pack, shots and times. */
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path')
const S = '/tmp/claude-0/s/339152170138/scratchpad'
;(async () => {
  const [photo, out, face = '', port5 = '5187'] = process.argv.slice(2)
  const srv = http.createServer((q, r) => { r.setHeader('access-control-allow-origin', '*'); r.setHeader('cross-origin-resource-policy', 'cross-origin'); const n = path.basename(q.url)
    if (q.method === 'POST') { const f = fs.createWriteStream(`${S}/lab/${n}.pack`); q.pipe(f); f.on('finish', () => r.end('ok')); return } fs.createReadStream(path.resolve(n === 'face' ? face : photo)).pipe(r) }).listen(0)
  const port = srv.address().port, b = await chromium.launch({ args: ['--enable-precise-memory-info'] }), p = await b.newPage({ viewport: { width: 500, height: 600 } }); p.setDefaultTimeout(900000)
  p.on('console', (m) => { const t = m.text(); if (/ s: |error/i.test(t) || m.type() === 'error') console.log(t.slice(0, 300)) }); p.on('pageerror', (e) => console.log('pageerror', String(e.stack).slice(0, 800)))
  const most = {}, watch = setInterval(() => { try { const me = process.pid, all = require('child_process').execSync('ps -eo pid,ppid,rss,args').toString().split('\n').slice(1).map((l) => l.trim().split(/\s+/)), kids = new Set([String(me)]); let grew = true; while (grew) { grew = false; for (const [a, pp] of all) if (kids.has(pp) && !kids.has(a)) { kids.add(a); grew = true } } let sum = 0, big = 0; for (const [a, , r] of all) if (kids.has(a) && a !== String(me)) { sum += +r; big = Math.max(big, +r) } most.sum = Math.max(most.sum || 0, sum); most.big = Math.max(most.big || 0, big) } catch {} }, 1000)
  try {
    await p.goto(`http://localhost:${port5}/src/dev/scan.html?webgl=1`); await p.waitForFunction(() => window.ready === true)
    const d = await p.evaluate(([u, f]) => window.measure(u, {}, f).catch((e) => ({ error: `${e.code} ${e.message} <- ${e.cause?.stack ?? e.cause}` })), [`http://localhost:${port}/photo`, face ? `http://localhost:${port}/face` : null])
    console.log(JSON.stringify(d).slice(0, 1500)); console.log('memory of the browser, MB: all', Math.round(most.sum / 1024), 'largest process', Math.round(most.big / 1024))
    if (!d.error) { await p.evaluate(async (u) => { await fetch(u, { method: 'POST', body: await window.keep() }) }, `http://localhost:${port}/${out}`)
      const [w, h] = await p.evaluate(() => window.size()), k = 1600 / Math.max(w, h)
      for (const [n, look] of Object.entries({ match: { shot: 'photo', width: Math.round(w * k), height: Math.round(h * k) }, full: { shot: 'full' }, side: { shot: 'full', orbit: 55 }, back: { shot: 'full', orbit: 180 }, face: { shot: 'face' } })) { const url = await p.evaluate((l) => window.see(l), look); fs.writeFileSync(`${__dirname}/shots/${out}_${n}.png`, Buffer.from(url.split(',')[1], 'base64')) }
      fs.writeFileSync(`${__dirname}/shots/${out}_match.json`, JSON.stringify(await p.evaluate(() => Object.fromEntries(['head', 'hands', 'feet', 'trunk', 'body'].map((n) => [n, window.where(n)]))))) }
  } catch (e) { console.log('FAILED', String(e).slice(0, 1500)) }
  clearInterval(watch); await b.close(); srv.close()
})()
