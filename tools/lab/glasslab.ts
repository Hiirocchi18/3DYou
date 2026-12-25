/**
 * glasslab.ts from to keys...: only the glasses of stored people. The body is kept in body_<key>.bin. Writes <to>_<key>.pack
 * (the scan `from` with these glasses), and glass_<key>.png: the unrolled photo | the traced frame and lenses | both pictures.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { readPack } from '@/core/pack'
import { packScan } from '@/project/scan'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { onFront, traceGlasses } from '@/fit/glasses'
import { bakeGlasses } from '@/bake/glasses'
import { loadBody, loadReading, png, S } from './lib'
import { raw } from './stage'
const model = await loadBody(), suit = await readPack<any>(new Uint8Array(readFileSync('/home/user/3DYou/public/assets/suit.pack')).buffer as any)
const [from, to, ...keys] = process.argv.slice(2)
for (const key of keys) {
  let t = performance.now(); const lap = (n: string) => { console.log(key, n, ((performance.now() - t) / 1000).toFixed(1), 's'); t = performance.now() }
  const reading = await loadReading(key), photo = raw(key); reading.detail = { x: 0, y: 0, scale: 1, image: photo }
  const b = new ScanBuilder({ model, suit: { pieces: suit.arrays.suitPiece as any, layout: { uv: suit.arrays.suitUv as any, corners: suit.arrays.suitCorners as any } }, skins: [], loadSkin: async () => photo }, reading, { height: null, frame: null }) as any
  const [fit, body] = [`${S}/lab/${process.env.FIT ?? ""}fit_${key}.bin`, `${S}/lab/${process.env.FIT ?? ""}body_${key}.bin`]
  if (existsSync(body)) Object.assign(b, deserialize(readFileSync(body)))
  else {
    if (existsSync(fit)) b.fit = () => deserialize(readFileSync(fit))
    b.shape(marksOf(reading).tapes)
    writeFileSync(body, serialize({ body: b.body, light: b.light }))
  }
  lap('body')
  b.worn ??= { points: new Float32Array(0), triangles: new Uint32Array(0) }
  const { Shot } = await import('@/bake/shot')
  const shot = new Shot(reading.detail, b.body.camera, reading, b.body.points, b.triangles); lap('shot')
  let traced: any = null, given: any = null
  const own = b.glasses.bind(b)
;(globalThis as any).__tilts = !!process.env.TILTS
  ;(globalThis as any).__glasses = (input: any, glasses: any) => { traced = glasses; given = input }
  const garment = own(shot); lap('glasses')
  if (!traced) { console.log(key, 'no glasses'); continue }
  const mm = (v: number) => +(v * 1000).toFixed(1)
  console.log(key, JSON.stringify({ front: Object.fromEntries(Object.entries(traced.front).map(([k, v]) => [k, typeof v === 'number' ? (k === 'roll' || k === 'tilt' ? +v.toFixed(3) : mm(v)) : (v as number[]).map(mm)])), half: mm(traced.half), low: mm(traced.low), high: mm(traced.high), middle: traced.middle.map(mm), size: traced.size.map(mm), rim: mm(traced.rim), thin: traced.thin, towards: given.towards.map((v: number) => +v.toFixed(2)), arms: ['l', 'r'].map((s) => ({ seen: traced.arms[s].seen, tall: [0, 7, 14, 21, 28, 38].map((i) => mm(traced.arms[s].tall[i])), ends: [0, 28, 38].map((i) => traced.arms[s].path[i].map(mm)) })), vertices: garment.offsets.length / 3, triangles: garment.indices.length / 3, metal: garment.glass.metal, opacity: garment.glass.opacity }))
  // pictures: 5 pixels to a millimetre, 170 x 80 mm
  const k = 5, W = 170 * k, H = 80 * k, rgb = new Uint8Array(W * H * 2 * 3 + W * Math.ceil(garment.maps.color.height * W / 1024) * 2 * 3)
  const at = { x: 0, y: 0 }, c = [0, 0, 0], th = { glasses: 0, hair: 0 }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x + 0.5 - W / 2) / k / 1000, v = (H / 2 - y - 0.5) / k / 1000
    const s = given.sight(onFront(traced.front, u, v), at)
    shot.color(at.x, at.y, c)
    const g = c.map((q) => 255 * Math.max(0, q) ** (1 / 2.2)), m = s > 0 ? (given.shown(at.x, at.y, th), th.glasses) : 0
    const f = traced.frame(u, v), l = traced.lens(u, v), edge = Math.min(Math.abs(f), Math.abs(l)) < 0.00025
    for (let q = 0; q < 3; q++) {
      rgb[(y * W + x) * 3 + q] = s > 0 ? g[q] * (1 - 0.35 * m) + (q === 0 ? 255 : 60) * 0.35 * m : 90
      rgb[((y + H) * W + x) * 3 + q] = edge ? [255, 40, 40][q] : s > 0 ? g[q] : 90
    }
  }
  const h2 = Math.ceil(garment.maps.color.height * W / 1024)
  for (const [n, map] of [garment.maps.color, garment.maps.seen].entries()) for (let y = 0; y < h2; y++) for (let x = 0; x < W; x++) {
    const i = (Math.min(map.height - 1, Math.floor((y * 1024) / W)) * 1024 + Math.floor((x * 1024) / W)) * 4
    for (let q = 0; q < 3; q++) rgb[((y + H * 2 + n * h2) * W + x) * 3 + q] = map.data[i + q]
  }
  png(`${S}/lab/glass_${key}.png`, W, 2 * H + 2 * h2, rgb, 3)
  const stored = `${S}/lab/${from}_${key}.bin`
  if (existsSync(stored)) {
    const { scan } = deserialize(readFileSync(stored))
    scan.garments = [...scan.garments.filter((g: any) => g.slot !== 'glasses'), garment]
    writeFileSync(`${S}/lab/${to}_${key}.pack`, await packScan(scan)); lap('pack')
  }
}
