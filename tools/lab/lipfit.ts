/** lipfit.ts out.png [fitprefix:]key…: only the surface step on top of a kept fit; draws the profile through the middle: green = shape alone, grey = at rest, black = in the photo. DUMP=1 prints how far the lips stand out */
import { existsSync, readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { loadBody, loadReading, png, S } from './lib'
import { SKIN_VERTS } from '@/body/BodyModel'
const model = await loadBody()
const [out, ...args] = process.argv.slice(2)
const W = 400, H = 420, img = new Uint8Array(W * args.length * H * 3).fill(255)
const quads = model.quads
for (const [n, arg] of args.entries()) {
  const [prefix, key] = arg.includes(':') ? arg.split(':') : ['b8', arg]
  const reading = await loadReading(key)
  const b = new ScanBuilder({ model, suit: null as any, skins: [], loadSkin: null as any }, reading, { height: null, frame: null }) as any
  const file = `${S}/lab/${prefix}_fit_${key}.bin`
  if (!existsSync(file)) { console.log(key, 'no fit'); continue }
  b.fit = () => deserialize(readFileSync(file))
  // only the surface matters here
  b.lightOn = undefined
  let own: any
  try { b.shape(marksOf(reading).tapes); own = { shape: b.body.state.shape, residual: b.body.residual, expression: b.body.expression } } catch (e) { console.log(key, String(e).slice(0, 300)); continue }
  const rest = model.shape(own.shape) as Float32Array
  const neutral = rest.map((v, i) => v + own.residual[i])
  const photo = model.express(neutral.slice(), own.expression) as Float32Array
  const marks = model.faceLandmarks(neutral), cx = marks[1 * 3], cy = marks[0 * 3 + 1], cz = marks[1 * 3 + 2]
  const line = (p: Float32Array, rgb: number[], at: number) => {
    for (let q = 0; q < quads.length; q += 4) {
      const v = [0, 1, 2, 3].map((k) => quads[q + k])
      if (v.some((i) => i >= SKIN_VERTS)) continue
      const pts: number[][] = []
      for (let e = 0; e < 4; e++) {
        const a = v[e] * 3, c = v[(e + 1) % 4] * 3, xa = p[a] - at, xb = p[c] - at
        if (xa * xb > 0 || xa === xb) continue
        const t = xa / (xa - xb); pts.push([p[a + 2] + (p[c + 2] - p[a + 2]) * t, p[a + 1] + (p[c + 1] - p[a + 1]) * t])
      }
      if (pts.length < 2) continue
      for (let s = 0; s <= 60; s++) {
        const X = Math.round(W * 0.66 + (pts[0][0] + ((pts[1][0] - pts[0][0]) * s) / 60 - cz) * 4600), Y = Math.round(H * 0.45 - (pts[0][1] + ((pts[1][1] - pts[0][1]) * s) / 60 - cy) * 4600)
        if (X < 0 || X >= W || Y < 0 || Y >= H) continue
        const o = (Y * W * args.length + n * W + X) * 3; for (let k = 0; k < 3; k++) img[o + k] = rgb[k]
      }
    }
  }
  line(rest, [60, 200, 90], cx); line(neutral, [170, 170, 170], cx); line(photo, [0, 0, 0], cx)
  {
    const cam = b.body.camera, pm = model.faceLandmarks(b.body.own.posed as Float32Array).slice(), seen = (id: number) => [cam.cx - (cam.focal * pm[id * 3]) / pm[id * 3 + 2], cam.cy + (cam.focal * pm[id * 3 + 1]) / pm[id * 3 + 2]], fp = reading.face!.points, inPhoto = (id: number) => [fp[id * 3], fp[id * 3 + 1]]
    const d = (at: (id: number) => number[], a: number, c: number) => Math.hypot(at(a)[0] - at(c)[0], at(a)[1] - at(c)[1]), tall = d(inPhoto, 10, 152)
    const pct = (at: (id: number) => number[]) => [[13, 14], [0, 13], [14, 17], [61, 291], [0, 2], [17, 152]].map(([a, c]) => ((100 * d(at, a, c)) / tall).toFixed(1)).join(' ')
    console.log(key, 'face', tall.toFixed(0), 'px high; share of it in %: opening, upper lip, lower lip, width, nose to lip, lip to chin | photo', pct(inPhoto), '| avatar', pct(seen))
  }
  const m = model.faceLandmarks(photo), z = (id: number) => m[id * 3 + 2] * 1000
  const big = Object.entries(own.expression as Record<string, number>).filter(([k, v]) => /mouth|jaw/.test(k) && v > 0.15).map(([k, v]) => `${k} ${v.toFixed(2)}`)
  console.log(key, 'upper lip before the base of the nose', (z(0) - z(2)).toFixed(1), 'lower lip behind the upper', (z(0) - z(17)).toFixed(1), 'chin behind the upper', (z(0) - z(152)).toFixed(1), '|', big.join(', '))
}
png(`${S}/lab/${out}`, W * args.length, H, img, 3)
