/** glassdebug.ts key: what traceGlasses sees, in a snapshot whose src/fit/glasses.ts calls __half(front, half, input) (glassdebug.png) */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { readPack } from '@/core/pack'
import { ScanBuilder } from '@/scan/build'
import { Shot } from '@/bake/shot'
import { onFront } from '@/fit/glasses'
import { loadBody, loadReading, png, S } from './lib'
import { raw } from './stage'
const model = await loadBody(), suit = await readPack<any>(new Uint8Array(readFileSync('/home/user/3DYou/public/assets/suit.pack')).buffer as any)
for (const key of process.argv.slice(2)) {
  const reading = await loadReading(key), photo = raw(key); reading.detail = { x: 0, y: 0, scale: 1, image: photo }
  const b = new ScanBuilder({ model, suit: { pieces: suit.arrays.suitPiece as any, layout: { uv: suit.arrays.suitUv as any, corners: suit.arrays.suitCorners as any } }, skins: [], loadSkin: async () => photo }, reading, { height: null, frame: null }) as any
  Object.assign(b, deserialize(readFileSync(`${S}/lab/body_${key}.bin`))); b.worn ??= { points: new Float32Array(0), triangles: new Uint32Array(0) }
  const shot = new Shot(reading.detail, b.body.camera, reading, b.body.points, b.triangles)
  ;(globalThis as any).__half = (front: any, half: any, given: any) => {
    const { width: w, height: h } = half.shown, k = 5, W = 170 * k, H = 80 * k, rgb = new Uint8Array(W * (H + h) * 3), at = { x: 0, y: 0 }, c = [0, 0, 0], th = { glasses: 0, hair: 0 }
    console.log(key, JSON.stringify(front, (_, v) => (typeof v === 'number' ? +v.toFixed(4) : v)), 'towards', given.towards.map((v: number) => v.toFixed(2)).join(' '), 'dark', given.dark)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const u = (x + 0.5 - W / 2) / k / 1000, v = (H / 2 - y - 0.5) / k / 1000, s = given.sight(onFront(front, u, v), at)
      shot.color(at.x, at.y, c); if (s > 0) given.shown(at.x, at.y, th)
      for (let q = 0; q < 3; q++) rgb[(y * W + x) * 3 + q] = s > 0 ? 255 * Math.max(0, c[q]) ** (1 / 2.2) * (1 - 0.4 * th.glasses) + (q === 0 ? 255 : 40) * 0.4 * th.glasses : 90
    }
    const parts = [half.shown, half.far, { ...half.level, data: half.level.data.map((v: number) => 1 + v / 5) }]
    for (const [n, p] of parts.entries()) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let q = 0; q < 3; q++) rgb[((y + H) * W + x + n * (w + 6)) * 3 + q] = Math.max(0, Math.min(255, p.data[y * w + x] * 255))
    png(`${S}/lab/glassdebug_${key}.png`, W, H + h, rgb, 3)
  }
  console.log(key, b.glasses(shot) ? 'traced' : 'nothing')
}
