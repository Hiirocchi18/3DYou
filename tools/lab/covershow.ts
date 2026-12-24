/** covershow.ts keys...: what covers the face, drawn over the head view (yellow: glasses, cyan: mask), side by side: covers.png */
import { existsSync } from 'node:fs'
import { coverOn, coversOf } from '@/photo/covers'
import { loadReading, png, S } from './lib'
const tiles: { n: number; rgb: Uint8Array }[] = [], N = 384
for (const key of process.argv.slice(2)) {
  if (!existsSync(`${S}/readings/${key}.pack`)) { console.log(key, 'no reading'); continue }
  const r: any = await loadReading(key), t0 = Date.now(), c = coversOf(r.head, r.face), ms = Date.now() - t0, v = r.head, n = v.size, rgb = new Uint8Array(N * N * 3), cover = coverOn(c, { head: v, detail: { x: 0, y: 0, scale: 1 } })
  const sum = (p: any) => (p ? p.data.reduce((a: number, b: number) => a + b, 0) | 0 : 0)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = (Math.floor(y * n / N) * n + Math.floor(x * n / N)), g = c.glasses?.data[i] ?? 0, m = c.mask?.data[i] ?? 0, px = v.crop.cx - v.crop.half + (x + .5) / N * 2 * v.crop.half, py = v.crop.cy - v.crop.half + (y + .5) / N * 2 * v.crop.half, e = cover ? cover(px, py) : 0
    for (let k = 0; k < 3; k++) { let q = v.image.data[i * 4 + k]; q = q * (1 - .55 * g) + .55 * g * [255, 220, 0][k]; q = q * (1 - .55 * m) + .55 * m * [0, 230, 255][k]; if (e > .4 && e < .6) q = [255, 0, 60][k]; rgb[(y * N + x) * 3 + k] = q } }
  tiles.push({ n: N, rgb }); console.log(key, `${ms} ms`, 'glasses', sum(c.glasses), 'mask', sum(c.mask), 'dark', c.dark)
}
const cols = Math.min(5, tiles.length), rows = Math.ceil(tiles.length / cols), out = new Uint8Array(cols * rows * N * N * 3)
tiles.forEach(({ rgb }, t) => { for (let y = 0; y < N; y++) out.set(rgb.subarray(y * N * 3, (y + 1) * N * 3), (((t / cols) | 0) * N + y) * cols * N * 3 + (t % cols) * N * 3) })
png(`${S}/lab/covers.png`, cols * N, rows * N, out, 3)
