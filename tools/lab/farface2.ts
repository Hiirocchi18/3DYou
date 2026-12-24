/** farface2.ts out key: the head of somebody who looks aside, from the photo's camera | left | front | right at rest | with the changes that the environment turns on. Rows: VARIANTS (comma separated env names, + joins) */
import { readFileSync, existsSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { BONE } from '@/body/skeleton'
import { viewCamera } from '@/fit/surface'
import { loadBody, loadReading, S, png, shade } from './lib'
import { raw } from './stage'
const [out, key] = process.argv.slice(2), model = await loadBody(), size = 420
const variants = (process.env.VARIANTS ?? 'none').split(','), rows: Uint8ClampedArray[] = []
const file = [`${S}/lab/${process.env.FIT ?? ''}fit_${key}.bin`, `${S}/lab/fit_${key}.bin`].find((f) => existsSync(f))!
for (const variant of variants) {
  for (const v of variants.flatMap((x) => x.split('+'))) delete process.env[v]
  for (const v of variant.split('+')) if (v !== 'none') process.env[v] = '1'
  const reading = await loadReading(key); reading.detail = { x: 0, y: 0, scale: 1, image: raw(key) } as any
  const b: any = new ScanBuilder({ model, suit: null as any, skins: [], loadSkin: null as any }, reading, { height: null, frame: null })
  b.fit = () => deserialize(readFileSync(file)); b.shape(marksOf(reading).tapes)
  const { own, state, rest } = b.body, tris = b.triangles as Uint32Array
  const v = reading.head, cam = viewCamera(b.body.camera, v.crop, size), k = v.size / size
  const photo = new Uint8ClampedArray(size * size * 4).fill(255)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const j = (Math.floor(y * k) * v.size + Math.floor(x * k)) * 4; for (let c = 0; c < 3; c++) photo[(y * size + x) * 4 + c] = v.image.data[j + c] }
  const looks = [new Uint8ClampedArray(size * size * 3).map((_, i) => photo[Math.floor(i / 3) * 4 + (i % 3)]), shade(own.posed, tris, cam as any, size, { data: photo }, 1)]
  const mid = [0, 1, 2].map((c) => (rest[132 * 3 + c] + rest[12161 * 3 + c] * 0.5 + rest[5564 * 3 + c] * 0.5) / 2)
  for (const deg of [-65, 0, 65]) {
    const a = (deg * Math.PI) / 180, p = own.rest, q = new Float32Array(13380 * 3)
    for (let i = 0; i < q.length; i += 3) { const [x, y, z] = [p[i] - mid[0], p[i + 1] - mid[1] + 0.03, p[i + 2] - mid[2]]; q[i] = x * Math.cos(a) + z * Math.sin(a); q[i + 1] = y; q[i + 2] = -x * Math.sin(a) + z * Math.cos(a) - 0.9 }
    looks.push(shade(q, tris, { width: size, height: size, focal: size * 3.6, cx: size / 2, cy: size / 2 } as any, size, { data: new Uint8ClampedArray(size * size * 4).fill(120) }, 1))
  }
  const row = new Uint8ClampedArray(size * size * 15)
  looks.forEach((l, j) => { for (let y = 0; y < size; y++) row.set(l.subarray(y * size * 3, (y + 1) * size * 3), (y * size * 5 + j * size) * 3) })
  rows.push(row); console.log(key, variant, 'done')
}
const all = new Uint8ClampedArray(rows.length * size * size * 15); rows.forEach((r, k) => all.set(r, k * size * size * 15)); png(`${S}/lab/${out}.png`, size * 5, size * rows.length, all)
