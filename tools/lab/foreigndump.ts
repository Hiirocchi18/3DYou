/** foreigndump.ts keys...: level and hue of all pixels the networks take for skin, against the person's tone and without the smooth light, on the grid of castShadows. Writes foreign/<key>.json and .f32 (level, warm, rosy, skin, r, g, b per cell) */
import { readFileSync, writeFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { shade, least } from '@/bake/light'
import { average, EPS } from '@/bake/texels'
import { hueOf } from '@/bake/shadows'
import { luminance } from '@/core/image'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const model = await loadBody()
for (const key of process.argv.slice(2)) {
  const reading = await loadReading(key), photo = raw(key); reading.detail = { x: 0, y: 0, scale: 1, image: photo } as any
  const b: any = new ScanBuilder({ model, suit: null as any, skins: [], loadSkin: null as any }, reading, { height: null, frame: null })
  b.fit = () => deserialize(readFileSync(`${S}/lab/fit_${key}.bin`)); b.shape(marksOf(reading).tapes)
  const shot = b.skinShot(), light = b.light.light, tone = b.light.albedo[0], { camera, image } = shot, p = b.body.points as Float32Array
  let depth = 0; for (let i = 2; i < p.length; i += 3) depth -= (p[i] * 3) / p.length
  const step = Math.max(1, (0.0014 * camera.focal) / depth, Math.max(image.width, image.height) / 1100), w = Math.ceil(image.width / step), h = Math.ceil(image.height / step), out = new Float32Array(w * h * 7)
  const share = new Float32Array(4), normal = new Float64Array(3), rgb = new Float32Array(3), lit = new Float32Array(3), usual = Math.log(luminance(...(tone as [number, number, number])) + EPS), own = hueOf(tone), low = least(light)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 7, [px, py] = [(x + 0.5) * step, (y + 0.5) * step]; share.fill(0); const inside = shot.material(px, py, share); average(image, px, py, step, rgb); out.set(rgb, o + 4)
    if (share[1] < 0.5 || inside < 0.3 || !shot.normal(px, py, normal)) continue; shade(light, normal[0], normal[1], normal[2], lit); for (let c = 0; c < 3; c++) rgb[c] /= Math.max(low, lit[c]); out[o] = Math.log(luminance(rgb[0], rgb[1], rgb[2]) + EPS) - usual; const u = hueOf(rgb); out[o + 1] = u[0] - own[0]; out[o + 2] = u[1] - own[1]; out[o + 3] = share[1] }
  writeFileSync(`${S}/lab/foreign/${key}.f32`, new Uint8Array(out.buffer)); writeFileSync(`${S}/lab/foreign/${key}.json`, JSON.stringify({ w, h, step, tone: [...tone], own })); console.log(key, w, h, 'done') }
