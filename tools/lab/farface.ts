/** farface.ts out keys...: the skin of the head from the left, the front and the right of the face: fitted face without own offsets | after the surface fit | at rest. FIT=prefix_ picks the stored fit, ROOT the code */
import { readFileSync, existsSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { BONE } from '@/body/skeleton'
import { rotate } from '@/core/vec'
import { loadBody, loadReading, S, png, shade } from './lib'
import { raw } from './stage'
const [out, ...keys] = process.argv.slice(2), model = await loadBody(), size = 360, rows: Uint8ClampedArray[] = []
for (const key of keys) {
  const reading = await loadReading(key), photo = raw(key); reading.detail = { x: 0, y: 0, scale: 1, image: photo } as any
  const b: any = new ScanBuilder({ model, suit: null as any, skins: [], loadSkin: null as any }, reading, { height: null, frame: null })
  const file = [`${S}/lab/${process.env.FIT ?? ''}fit_${key}.bin`, `${S}/lab/fit_${key}.bin`].find((f) => existsSync(f))!
  b.fit = () => deserialize(readFileSync(file)); b.shape(marksOf(reading).tapes)
  const { posed, own, state, rest } = b.body, tris = b.triangles as Uint32Array
  const m = state.matrices.subarray(BONE.head * 16, BONE.head * 16 + 16)
  // back into the space of the head at rest
  const back = (p: ArrayLike<number>) => { const o = new Float32Array(13380 * 3); for (let i = 0; i < 13380; i++) { const d = [0, 1, 2].map((c) => p[i * 3 + c] - m[12 + c]); for (let c = 0; c < 3; c++) o[i * 3 + c] = m[c * 4] * d[0] + m[c * 4 + 1] * d[1] + m[c * 4 + 2] * d[2] } return o }
  const looks = [back(posed), back(own.posed), Float32Array.from(own.rest.subarray(0, 13380 * 3))]
  const mid = [0, 1, 2].map((c) => (rest[132 * 3 + c] + rest[12161 * 3 + c] * 0.5 + rest[5564 * 3 + c] * 0.5) / 2)
  const row = new Uint8ClampedArray(size * size * 27)
  looks.forEach((p, k) => [-65, 0, 65].forEach((deg, j) => {
    const a = (deg * Math.PI) / 180, q = new Float32Array(p.length)
    for (let i = 0; i < p.length; i += 3) { const [x, y, z] = [p[i] - mid[0], p[i + 1] - mid[1] + 0.03, p[i + 2] - mid[2]]; q[i] = x * Math.cos(a) + z * Math.sin(a); q[i + 1] = y; q[i + 2] = -x * Math.sin(a) + z * Math.cos(a) - 0.9 }
    const cam = { width: size, height: size, focal: size * 3.6, cx: size / 2, cy: size / 2 }
    const v = shade(q, tris, cam as any, size, { data: new Uint8ClampedArray(size * size * 4).fill(120) }, 1)
    for (let y = 0; y < size; y++) row.set(v.subarray(y * size * 3, (y + 1) * size * 3), (y * size * 9 + (k * 3 + j) * size) * 3)
  }))
  rows.push(row); console.log(key, 'done')
}
const all = new Uint8ClampedArray(rows.length * size * size * 27); rows.forEach((r, k) => all.set(r, k * size * size * 27)); png(`${S}/lab/${out}.png`, size * 9, size * rows.length, all)
