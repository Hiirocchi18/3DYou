/** lipshow.ts out keys...: mouths from lab/mouths: photo | edges of the landmarks (red) | after settleLips (green) with the ends of the upper (blue) and lower (yellow) teeth. */
import { existsSync, readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { settleLips } from '@/fit/lips'
import { readMouth } from '@/photo/teeth'
import { clamp } from '@/core/linalg'
import { S, png } from './lib'
const [out, ...keys] = process.argv.slice(2), W = 480, H = 330
const LINES = [[61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291], [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308], [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308], [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291]]
const list = keys.filter((k) => existsSync(`${S}/lab/mouths/${k}.bin`)), all = new Uint8ClampedArray(W * 3 * H * list.length * 3)
for (const [n, key] of list.entries()) {
  const { face, detail, mask } = deserialize(readFileSync(`${S}/lab/mouths/${key}.bin`)), t0 = Date.now(), after = mask ? face : settleLips(face, detail), look = mask ? null : readMouth(after, detail), ms = Date.now() - t0
  const at = (q: any, id: number) => [(q.points[id * 3] - detail.x) * detail.scale, (q.points[id * 3 + 1] - detail.y) * detail.scale]
  const [a, b] = [at(face, 61), at(face, 291)], mid = [(a[0] + b[0]) / 2, (at(face, 0)[1] + at(face, 17)[1]) / 2], wide = Math.hypot(b[0] - a[0], b[1] - a[1]) * 1.3, k = W / wide, { image } = detail
  const pixel = (x: number, y: number, c: number) => { const px = mid[0] + (x - W / 2) / k - 0.5, py = mid[1] + (y - H / 2) / k - 0.5, i = Math.floor(px), j = Math.floor(py), u = px - i, v = py - j, d = (p: number, q: number) => image.data[(clamp(q, 0, image.height - 1) * image.width + clamp(p, 0, image.width - 1)) * 4 + c]; return (d(i, j) * (1 - u) + d(i + 1, j) * u) * (1 - v) + (d(i, j + 1) * (1 - u) + d(i + 1, j + 1) * u) * v }
  for (let y = 0; y < H; y++) for (let x = 0; x < W * 3; x++) for (let c = 0; c < 3; c++) all[((n * H + y) * W * 3 + x) * 3 + c] = pixel(x % W, y, c)
  const stroke = (p: number[], q: number[], col: number, rgb: number[]) => { for (let t = 0; t <= 1; t += 0.004) { const x = Math.round((p[0] + (q[0] - p[0]) * t - mid[0]) * k + W / 2), y = Math.round((p[1] + (q[1] - p[1]) * t - mid[1]) * k + H / 2); if (x >= 0 && y >= 0 && x < W && y < H) for (let c = 0; c < 3; c++) all[((n * H + y) * W * 3 + x + W * col) * 3 + c] = rgb[c] } }
  for (const line of LINES) for (let i = 1; i < line.length; i++) { stroke(at(face, line[i - 1]), at(face, line[i]), 1, [255, 0, 0]); stroke(at(after, line[i - 1]), at(after, line[i]), 2, [0, 255, 0]) }
  if (look) { const [, up, low] = LINES, place = (i: number, t: number) => { const [p, q] = [at(after, up[i]), at(after, low[i])]; return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t] }; for (let i = 1; i < up.length; i++) { if (look.upper) stroke(place(i - 1, look.upper), place(i, look.upper), 2, [0, 80, 255]); if (look.lower) stroke(place(i - 1, 1 - look.lower), place(i, 1 - look.lower), 2, [255, 220, 0]) } }
  console.log(key, `mouth ${(wide / 1.3).toFixed(0)}px`, look ? `upper ${look.upper.toFixed(2)} lower ${look.lower.toFixed(2)} gap ${look.gap.toFixed(1)}px` : 'closed', after === face ? 'as the landmarks' : 'moved', `${ms} ms`)
}
png(`${S}/lab/${out}.png`, W * 3, H * list.length, all)
