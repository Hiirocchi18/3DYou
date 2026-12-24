/** handshow.ts tags(,) key side...: photo with the 21 marks, then the fitted skin of each <tag>fit_<key>.bin over it (tag! = before hands were settled) → handshow_<key>.png */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { averageShape } from '@/body/BodyModel'
import { Human, project, placeOf, skinPoints } from '@/fit/human'
import { quadTriangles } from '@/fit/body'
import { loadBody, loadReading, S, png, shade, viewCamera } from './lib'
import { raw } from './stage'
const [tags, key, ...sides] = process.argv.slice(2), model = await loadBody(), r = await loadReading(key), photo = raw(key), tris = quadTriangles(model.quads), size = 440, start = averageShape(); start.macros.age = 0.55
const rows: Uint8ClampedArray[] = [], names = tags.split(',')
for (const s of sides as ('l' | 'r')[]) {
  const panels: Uint8ClampedArray[] = []; let crop: any = null
  for (const name of names) { const f = deserialize(readFileSync(`${S}/lab/${name.replace('!', '')}fit_${key}.bin`)), st = name.endsWith('!') ? new Human(model, start, { frame: 0.3 }).evaluate(f.x) : f.state, { camera } = f, ppm = camera.focal / -st.world.p[0][2]
    if (!crop) { const [e, w] = ['lowerarm', 'hand'].map((n) => project(camera, placeOf(st, `${n}_${s}`))), m = r.hands[s]; const mx = m ? m[27] : w[0], my = m ? m[28] : w[1]; crop = { cx: (w[0] + mx + e[0] * 0.5) / 2.5, cy: (w[1] + my + e[1] * 0.5) / 2.5, half: 0.19 * ppm }
      const under = { data: new Uint8ClampedArray(size * size * 4) }; for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const X = Math.round(crop.cx - crop.half + ((x + 0.5) * 2 * crop.half) / size), Y = Math.round(crop.cy - crop.half + ((y + 0.5) * 2 * crop.half) / size); if (X < 0 || Y < 0 || X >= photo.width || Y >= photo.height) continue; for (let c = 0; c < 4; c++) under.data[(y * size + x) * 4 + c] = photo.data[(Y * photo.width + X) * 4 + c] }; crop.under = under }
    const cam = viewCamera(camera, crop, size), posed = new Float32Array(13380 * 3); skinPoints(model.shape(st.shape), model.skinBones, model.skinWeights, st.matrices, posed)
    const dot = (img: Uint8ClampedArray, x: number, y: number, rgb: number[], n = 3) => { for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) { const X = Math.round(x + i), Y = Math.round(y + j); if (X >= 0 && Y >= 0 && X < size && Y < size) for (let c = 0; c < 3; c++) img[(Y * size + X) * 3 + c] = rgb[c] } }
    const marks = (img: Uint8ClampedArray) => { const m = r.hands[s]; if (m) for (let i = 0; i < 21; i++) dot(img, ((m[i * 3] - crop.cx) / crop.half + 1) * 0.5 * size, ((m[i * 3 + 1] - crop.cy) / crop.half + 1) * 0.5 * size, i === 0 ? [255, 0, 0] : [255, 230, 0], i % 4 === 0 ? 3 : 2); return img }
    if (!panels.length) panels.push(marks(shade(posed, [], cam, size, crop.under)))
    const img = marks(shade(posed, tris, cam, size, crop.under, 0.6)); for (const n of ['lowerarm', 'hand', 'index_01', 'pinky_01', 'middle_tip'] as const) { const [u, v] = project(cam as any, placeOf(st, `${n}_${s}`)); dot(img, u, v, [0, 200, 255]) } panels.push(img) }
  const w = size * panels.length, row = new Uint8ClampedArray(w * size * 3); panels.forEach((p, k) => { for (let y = 0; y < size; y++) row.set(p.subarray(y * size * 3, (y + 1) * size * 3), (y * w + k * size) * 3) }); rows.push(row)
}
const w = size * (names.length + 1), all = new Uint8ClampedArray(rows.length * w * size * 3); rows.forEach((q, k) => all.set(q, k * w * size * 3)); png(`${S}/lab/handshow_${key}.png`, w, size * rows.length, all)
