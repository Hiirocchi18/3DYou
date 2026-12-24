/** mouths.ts keys...: cuts the mouths of read photos out, with their landmarks, into lab/mouths/<key>.bin, for trials that need nothing else. */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { serialize } from 'node:v8'
import { coversOf, visibleFace } from '@/photo/covers'
import { loadReading, S } from './lib'
import { raw } from './stage'
mkdirSync(`${S}/lab/mouths`, { recursive: true })
for (const key of process.argv.slice(2)) {
  if (!existsSync(`${S}/lab/raw/${key}.bin`)) { console.log(key, 'no raw'); continue }
  const reading = await loadReading(key)
  if (!reading.face) { console.log(key, 'no face'); continue }
  const covers = coversOf(reading.head, reading.face), face = visibleFace(reading.face, covers), image = raw(key) as any
  const at = (id: number) => [face.points[id * 3], face.points[id * 3 + 1]]
  const [a, b] = [at(61), at(291)], wide = Math.hypot(b[0] - a[0], b[1] - a[1]), mid = [(a[0] + b[0]) / 2, (at(0)[1] + at(17)[1]) / 2]
  const r = Math.ceil(wide * 1.4) + 6, x0 = Math.max(0, Math.floor(mid[0] - r)), y0 = Math.max(0, Math.floor(mid[1] - r)), x1 = Math.min(image.width, x0 + 2 * r), y1 = Math.min(image.height, y0 + 2 * r)
  const [w, h] = [x1 - x0, y1 - y0], data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) data.set(image.data.subarray(((y0 + y) * image.width + x0) * 4, ((y0 + y) * image.width + x1) * 4), y * w * 4)
  writeFileSync(`${S}/lab/mouths/${key}.bin`, serialize({ face: { ...face, points: Float32Array.from(face.points) }, mask: !!covers.mask, detail: { x: x0, y: y0, scale: 1, image: { width: w, height: h, data } } }))
  console.log(key, `mouth ${wide.toFixed(0)}px`, w, h)
}
