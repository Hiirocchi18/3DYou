/** mendtest.ts [keys…]: what the mender adds to the cut-outs of everybody (arms/ cache); env DRAW=1 → mend_<key>.png (brightened photo | cut-out, added in red) */
import { readFileSync, readdirSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { storedReading, png, S } from './lib'
import { components } from '@/core/image'
import { mendCutout } from '@/photo/mend'
import { pixelsPerMetre } from '@/photo/scale'
const keys = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync(`${S}/lab/arms`).map((f) => f.slice(0, 3)).sort()
for (const key of keys) {
  const r = (process.env.FULL ? await storedReading(key) : deserialize(readFileSync(`${S}/lab/arms/${key}.bin`))) as any, v = r.body, t0 = Date.now()
  const all = mendCutout(v, r.head ?? v, r.pose, r, pixelsPerMetre(r.pose)), m = all?.body, metre = (v.size / (2 * v.crop.half)) * pixelsPerMetre(r.pose), added = m ? m.matte.data.reduce((s: number, q: number, i: number) => s + q - v.matte.data[i], 0) / metre ** 2 : 0
  console.log(key, 'size', v.size, 'ppm', pixelsPerMetre(r.pose).toFixed(0), m ? `added ${(added * 1e4).toFixed(0)} cm²` : 'nothing', Date.now() - t0, 'ms')
  if (process.env.PIECES) { const n = v.size, { labels, list } = components(v.matte), k = n / (2 * v.crop.half) * pixelsPerMetre(r.pose); for (const c of list.slice(1).filter((c: any) => c.area > 0.0012 * k * k)) { const s: any = {}; for (let i = 0; i < labels.length; i++) if (labels[i] === c.id) for (const [name, p] of Object.entries(v.classes) as any) s[name] = (s[name] ?? 0) + p.data[i] / c.area; console.log('    piece', (c.area / k / k * 1e4).toFixed(0), 'cm² at', ((c.minX + c.maxX) / 2 / n).toFixed(2), ((c.minY + c.maxY) / 2 / n).toFixed(2), Object.entries(s).map(([a, b]: any) => `${a} ${b.toFixed(2)}`).join(' ')) } }
  if (!process.env.DRAW || (!m && !process.argv.slice(2).length)) continue
  const n = v.size, out = new Uint8Array(n * 2 * n * 3)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, o = (y * n * 2 + x) * 3, a = v.matte.data[i], b = m ? m.matte.data[i] : a
    for (let c = 0; c < 3; c++) out[o + c] = 255 * Math.pow(v.image.data[i * 4 + c] / 255, 0.5)
    out.set([255 * b, 255 * a, 255 * a], o + n * 3)
  }
  png(`${S}/lab/mend_${key}.png`, n * 2, n, out, 3)
}
