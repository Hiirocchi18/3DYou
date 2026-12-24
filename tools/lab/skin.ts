/**
 * Repeats only the skin: BASE=eye NAME=mine skin.ts keys... takes clothes and hair from <BASE>_<key>.bin and writes
 * mine_<key>.bin/.pack. KEEP=1 also reuses the measured surface (body_<key>.bin), for work on the bake alone.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { readPack } from '@/core/pack'
import { packScan } from '@/project/scan'
import { lightOn } from '@/bake/light'
import { ScanBuilder } from '@/scan/build'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
import { skinPositions } from '@/core/mesh'
import type { Rgba } from '@/core/image'
const shrink = (p: Rgba, most: number): Rgba => { const k = Math.min(1, most / Math.max(p.width, p.height)), w = Math.round(p.width * k), h = Math.round(p.height * k), data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) { const X0 = Math.floor(x / k), X1 = Math.max(X0 + 1, Math.floor((x + 1) / k)), Y0 = Math.floor(y / k), Y1 = Math.max(Y0 + 1, Math.floor((y + 1) / k)); let s = 0, n = 0; for (let j = Y0; j < Math.min(p.height, Y1); j++) for (let i = X0; i < Math.min(p.width, X1); i++) { s += p.data[(j * p.width + i) * 4 + c]; n++ } data[(y * w + x) * 4 + c] = n ? s / n : 255 }
  return { width: w, height: h, data } }
/** The clothes of a finished scan in the pose of the photo. */
export function wornOf(garments: any[], body: any) { const parts = garments.map((g) => { const n = g.offsets.length / 3, p = new Float32Array(n * 3); for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { let s = g.offsets[i * 3 + c]; for (let k = 0; k < 3; k++) s += g.bindWeights[i * 3 + k] * body.own.rest[g.bindIds[i * 3 + k] * 3 + c]; p[i * 3 + c] = s } return { p: skinPositions(p, g.bones, g.weights, body.state.matrices), t: g.indices } })
  const points = new Float32Array(parts.reduce((s, x) => s + x.p.length, 0)), triangles = new Uint32Array(parts.reduce((s, x) => s + x.t.length, 0)); let a = 0, b = 0; for (const x of parts) { points.set(x.p, a); for (let i = 0; i < x.t.length; i++) triangles[b + i] = x.t[i] + a / 3; a += x.p.length; b += x.t.length } return { points, triangles } }
if (process.env.PLANES) (globalThis as any).ON_PLANES = (p: any) => { writeFileSync(`${S}/lab/planes_${process.argv[2]}.bin`, serialize(p)); process.exit(0) }
const model = await loadBody(), suit = await readPack<any>(new Uint8Array(readFileSync('/home/user/3DYou/public/assets/suit.pack')).buffer as any)
const skins = JSON.parse(readFileSync('/home/user/3DYou/public/assets/skins/skins.json', 'utf8'))
for (const key of process.argv.slice(2)) {
  const reading = await loadReading(key), photo = raw(key); reading.detail = { x: 0, y: 0, scale: 1, image: photo }
  const t = performance.now()
  const b: any = new ScanBuilder({ model, suit: { pieces: suit.arrays.suitPiece as any, layout: { uv: suit.arrays.suitUv as any, corners: suit.arrays.suitCorners as any } }, skins, loadSkin: async (f) => raw(f.match(/skin-\d+/)![0]) }, reading, { height: null, frame: null })
  const kept = `${S}/lab/body_${key}.bin`, old = deserialize(readFileSync(`${S}/lab/${process.env.BASE ?? 'eye'}_${key}.bin`))
  if (process.env.KEEP === '1' && existsSync(kept)) b.body = deserialize(readFileSync(kept))
  else {
    const file = `${S}/lab/fit_${key}.bin`, fit = process.env.FRESH !== '1' && existsSync(file) ? deserialize(readFileSync(file)) : b.fit()
    if (process.env.FRESH === '1') writeFileSync(file, serialize(fit))
    b.body = b.surface(fit); writeFileSync(kept, serialize(b.body))
  }
  b.light = lightOn(reading.body, b.body.mask); b.garments = old.scan.garments; b.strands = { hair: old.scan.hair, beard: old.scan.beard }; b.worn = wornOf(b.garments, b.body)
  if (process.env.HAIR === '1') b.hair()
  const mid = performance.now(), scan = await b.paint(shrink(photo, 1600), `lab-${key}`)
  console.log(key, ((mid - t) / 1000).toFixed(1), '+', ((performance.now() - mid) / 1000).toFixed(1), 's', 'eyes', JSON.stringify(scan.eyes, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)), 'gaze', scan.gaze.yaw.toFixed(2), scan.gaze.pitch.toFixed(2))
  const name = `${S}/lab/${process.env.NAME ?? 'skin'}_${key}`
  writeFileSync(`${name}.pack`, await packScan(scan)); writeFileSync(`${name}.bin`, serialize({ scan, marks: old.marks }))
}
