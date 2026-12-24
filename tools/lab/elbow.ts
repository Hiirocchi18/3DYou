/** elbow.ts key bone...: the skin around some joints before and after the surface fit, over the photo: elbow_<key>.png. Also lists the skin that moved furthest there */
import { readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { skinPositions } from '@/core/mesh'
import { projectPoints } from '@/core/raster'
import { BONE } from '@/body/skeleton'
import { loadBody, loadReading, S, png, shade, viewCamera } from './lib'
import { raw } from './stage'
const [key, ...bones] = process.argv.slice(2), model = await loadBody(), reading = await loadReading(key), photo = raw(key); reading.detail = { x: 0, y: 0, scale: 1, image: photo } as any
const b: any = new ScanBuilder({ model, suit: null as any, skins: [], loadSkin: null as any }, reading, { height: null, frame: null })
const file = `${S}/lab/${process.env.FIT ?? ''}fit_${key}.bin`
if (process.env.MAKE) { const make = b.fit.bind(b); b.fit = () => { const f = make(); writeFileSync(file, serialize(f)); return f } } else { const fit = deserialize(readFileSync(file)); b.fit = () => fit }
const t0 = performance.now(); b.shape(marksOf(reading).tapes); console.log(key, 'shape', ((performance.now() - t0) / 1000).toFixed(0), 's')
const { posed, own, state, camera } = b.body, tris = (b.triangles as Uint32Array), size = 420, rows: Uint8ClampedArray[] = []
const world = state.world
for (const bone of bones) {
  const p = world.p[BONE[bone]], cx = camera.cx + (camera.focal * p[0]) / -p[2], cy = camera.cy - (camera.focal * p[1]) / -p[2], half = (0.13 * camera.focal) / -p[2], crop = { cx, cy, half }, cam = viewCamera(camera, crop, size)
  const under = { data: new Uint8ClampedArray(size * size * 4) }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const X = Math.round(cx - half + ((x + 0.5) * 2 * half) / size), Y = Math.round(cy - half + ((y + 0.5) * 2 * half) / size); if (X < 0 || Y < 0 || X >= photo.width || Y >= photo.height) continue; for (let c = 0; c < 4; c++) under.data[(y * size + x) * 4 + c] = photo.data[(Y * photo.width + X) * 4 + c] }
  const views = [shade(posed, [], cam, size, under), shade(posed.slice(0, 13380 * 3), tris, cam, size, under, 0.85), shade(own.posed.slice(0, 13380 * 3), tris, cam, size, under, 0.85)]
  const row = new Uint8ClampedArray(size * size * 9); views.forEach((v, k) => { for (let y = 0; y < size; y++) row.set(v.subarray(y * size * 3, (y + 1) * size * 3), (y * size * 3 + k * size) * 3) }); rows.push(row)
  const far: [number, number][] = []; for (let v = 0; v < 13380; v++) { if (Math.hypot(posed[v * 3] - p[0], posed[v * 3 + 1] - p[1], posed[v * 3 + 2] - p[2]) > 0.09) continue; far.push([v, Math.hypot(...[0, 1, 2].map((c) => own.posed[v * 3 + c] - posed[v * 3 + c]))]) }
  far.sort((a, c) => c[1] - a[1]); console.log(key, bone, far.slice(0, 12).map(([v, d]) => `${v}:${(d * 1000).toFixed(0)}mm`).join(' '), 'median', (far[far.length >> 1][1] * 1000).toFixed(1)) }
const all = new Uint8ClampedArray(rows.length * size * size * 9); rows.forEach((r, k) => all.set(r, k * size * size * 9)); png(`${S}/lab/elbow_${process.env.FIT ?? ''}${key}.png`, size * 3, size * rows.length, all)
