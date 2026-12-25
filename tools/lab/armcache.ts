/** armcache.ts keys…: pose marks, whether hands were found, and the planes of the body view at a quarter of their size (arms/<key>.bin) */
import { existsSync, writeFileSync } from 'node:fs'
import { serialize } from 'node:v8'
import { loadReading, S } from './lib'
for (const key of process.argv.slice(2)) {
  const to = `${S}/lab/arms/${key}.bin`
  if (existsSync(to)) continue
  try {
    const r = await loadReading(key), v = r.body, k = 4, n = v.size / k
    const small = (p: any) => { const data = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let s = 0; for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) s += p.data[(y * k + j) * v.size + x * k + i]; data[y * n + x] = s / (k * k) } return { width: n, height: n, data } }
    const { image } = v, rgb = new Uint8ClampedArray(n * n * 4); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let c = 0; c < 4; c++) rgb[(y * n + x) * 4 + c] = image.data[((y * k + 1) * v.size + x * k + 1) * 4 + c]
    writeFileSync(to, serialize({ width: r.width, height: r.height, focal: r.focal, pose: r.pose, hands: r.hands, body: { crop: v.crop, size: n, image: { width: n, height: n, data: rgb }, matte: small(v.matte), classes: Object.fromEntries(Object.entries(v.classes).map(([name, p]) => [name, small(p)])) } }))
    console.log(key, r.hands.l ? 'L' : '-', r.hands.r ? 'R' : '-')
  } catch (e) { console.log(key, String(e).slice(0, 120)) }
}
