/** seams.ts out.png keys... : the mouths of the photos with the inner edges of both lips, before (red, blue) and after settleLips (white, yellow) */
import { settleLips } from '@/fit/lips'
import { loadReading, png } from './lib'
import { raw } from './stage'
const UP = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308], LOW = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308]
const [out, ...keys] = process.argv.slice(2), W = 480, H = 260, cols = 3, rows = Math.ceil(keys.length / cols), pix = new Uint8ClampedArray(W * cols * H * rows * 3)
for (const [n, key] of keys.entries()) {
  const r = (await loadReading(key)) as any, image = raw(key), detail = { x: 0, y: 0, scale: 1, image } as any, t = Date.now(), face = settleLips(r.face, detail), took = Date.now() - t, p = r.face.points
  const cx = (p[61 * 3] + p[291 * 3]) / 2, cy = (p[13 * 3 + 1] + p[14 * 3 + 1]) / 2, k = (Math.hypot(p[61 * 3] - p[291 * 3], p[61 * 3 + 1] - p[291 * 3 + 1]) * 1.3) / W, ox = (n % cols) * W, oy = Math.floor(n / cols) * H
  const put = (x: number, y: number, rgb: number[]) => { if (x >= 0 && y >= 0 && x < W && y < H) for (let c = 0; c < 3; c++) pix[((oy + Math.floor(y)) * W * cols + ox + Math.floor(x)) * 3 + c] = rgb[c] }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = cx + (x - W / 2) * k - 0.5, v = cy + (y - H / 2) * k - 0.5, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, g = (a: number, b: number, c: number) => image.data[(Math.max(0, Math.min(image.height - 1, b)) * image.width + Math.max(0, Math.min(image.width - 1, a))) * 4 + c]; put(x, y, [0, 1, 2].map((c) => Math.min(255, 1.3 * ((g(i, j, c) * (1 - fu) + g(i + 1, j, c) * fu) * (1 - fv) + (g(i, j + 1, c) * (1 - fu) + g(i + 1, j + 1, c) * fu) * fv)))) }
  const line = (q: ArrayLike<number>, ids: number[], rgb: number[], dash: number) => { for (let e = 0; e + 1 < ids.length; e++) for (let s = 0; s < 60; s++) { if (dash && s % 20 > 8) continue; const f = s / 60, x = q[ids[e] * 3] * (1 - f) + q[ids[e + 1] * 3] * f, y = q[ids[e] * 3 + 1] * (1 - f) + q[ids[e + 1] * 3 + 1] * f; put((x - cx) / k + W / 2, (y - cy) / k + H / 2, rgb) } }
  line(p, UP, [255, 60, 60], 1); line(p, LOW, [60, 90, 255], 1); line(face.points, UP, [255, 255, 255], 0); line(face.points, LOW, [255, 255, 0], 0)
  const g = (q: ArrayLike<number>) => Math.hypot(q[13 * 3] - q[14 * 3], q[13 * 3 + 1] - q[14 * 3 + 1]).toFixed(1)
  console.log(key, 'mouth', (W * k / 1.3).toFixed(0), 'px, gap', g(p), '->', g(face.points), took, 'ms')
}
png(out, W * cols, H * rows, pix)
