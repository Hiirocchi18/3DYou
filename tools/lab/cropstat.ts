/** cropstat.ts keys...: what tells clipped hair from sleek long hair: height of the rim, and how much of the hair hangs away from the skull. FIT=prefix_ measures the input again with that fit. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { strandsFromPhoto } from '@/hair/fromPhoto'
import { PhotoHead } from '@/hair/photoHead'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const model = await loadBody(), own = PhotoHead.prototype.measureLift
PhotoHead.prototype.measureLift = function (this: any, view: any, field: any, nearest: number) {
  own.call(this, view, field, nearest)
  const { size, camera, mask } = view, q: any = [0, 0, 0], near = { gap: 0 }
  let [all, far, low, out] = [0, 0, 0, 0]; const gaps: number[] = []
  for (let y = 0; y < size; y += 2) for (let x = 0; x < size; x += 2) {
    if (mask.data[y * size + x] < 0.5) continue
    const d = view.approach(field, x + 0.5, y + 0.5, nearest, nearest + 0.5, near)
    const p = [((x + 0.5 - camera.cx) / camera.focal) * d, ((camera.cy - y - 0.5) / camera.focal) * d], l = this.place(p[0], p[1], -d, q)
    all++; if (near.gap > 0.03) far++; if (q[1] / l < -0.35) low++; if (l > 1.6) out++
    if (near.gap >= 0.001 && near.gap <= 0.12 && q[1] / l > 0) gaps.push(near.gap)
  }
  gaps.sort((a, b) => a - b)
  console.log(KEY, 'height', (this.height * 1000).toFixed(1), 'mm', 'pixels', all, 'far', (far / all).toFixed(3), 'low', (low / all).toFixed(3), 'out', (out / all).toFixed(3), 'rim', gaps.length, [0.5, 0.8, 0.95].map((a) => (gaps[Math.floor(a * gaps.length)] * 1000).toFixed(1)).join(' '))
  throw new Error('enough')
}
let KEY = ''
for (const key of process.argv.slice(2)) {
  KEY = key
  const fit = `${S}/lab/${process.env.FIT ?? ''}fit_${key}.bin`, file = `${S}/lab/${process.env.FIT ?? ''}input_${key}.bin`
  let input: any
  if (existsSync(file)) input = deserialize(readFileSync(file))
  else {
    const reading = await loadReading(key); reading.detail = { x: 0, y: 0, scale: 1, image: raw(key) } as any
    const b = new ScanBuilder({ model, suit: null as any, skins: [], loadSkin: null as any }, reading, { height: null, frame: null }) as any
    b.fit = () => deserialize(readFileSync(fit)); b.leaning = (f: any) => f
    b.shape(marksOf(reading).tapes)
    input = { head: b.body.head, body: b.body.body, posed: b.body.own.posed, rest: b.body.own.rest, matrices: b.body.state.matrices, light: b.light.light }
    writeFileSync(file, serialize(input))
  }
  try { strandsFromPhoto({ model, ...input }, { strands: 48000 }) } catch (e: any) { if (e.message !== 'enough') console.log(key, e.stack) }
}
