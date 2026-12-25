/** lipdraw.ts out.png keys…: the mouth in the photo, with the lip marks of the network (red) and after settleLips (green); below it without marks */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { png, S } from './lib'
import { settleLips } from '@/fit/lips'
const [out, ...keys] = process.argv.slice(2), T = 330, H = 230, img = new Uint8Array(T * keys.length * H * 2 * 3).fill(255), W = T * keys.length
const RINGS = [[61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291], [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308], [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308], [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291]]
keys.forEach((key, n) => {
  const { w, h, data, points } = deserialize(readFileSync(`${S}/lab/faces/${key}.bin`)) as any
  const image = { width: w, height: h, data }, face = { points, expression: {} } as any
  const settled = settleLips(face, { image, x: 0, y: 0, scale: 1 } as any).points
  const [x0, x1] = [points[61 * 3], points[291 * 3]].sort((a, b) => a - b), cx = (x0 + x1) / 2, cy = (points[13 * 3 + 1] + points[14 * 3 + 1]) / 2, k = (T * 0.72) / Math.max(4, x1 - x0)
  for (const row of [0, 1]) {
    for (let y = 0; y < H; y++) for (let x = 0; x < T; x++) {
      const X = cx + (x - T / 2) / k - 0.5, Y = cy + (y - H / 2) / k - 0.5, i = Math.floor(X), j = Math.floor(Y), u = X - i, v = Y - j
      for (let c = 0; c < 3; c++) { const at = (a: number, b: number) => data[(Math.max(0, Math.min(h - 1, b)) * w + Math.max(0, Math.min(w - 1, a))) * 4 + c]; img[((y + row * H) * W + n * T + x) * 3 + c] = (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v }
    }
    if (row) continue
    for (const [p, rgb] of [[points, [255, 40, 40]], [settled, [40, 230, 60]]] as const) for (const ring of RINGS) for (let r = 0; r + 1 < ring.length; r++) for (let s = 0; s <= 40; s++) {
      const [a, b] = [ring[r], ring[r + 1]], X = Math.round((p[a * 3] + ((p[b * 3] - p[a * 3]) * s) / 40 - cx) * k + T / 2), Y = Math.round((p[a * 3 + 1] + ((p[b * 3 + 1] - p[a * 3 + 1]) * s) / 40 - cy) * k + H / 2)
      if (X >= 0 && Y >= 0 && X < T && Y < H) for (let c = 0; c < 3; c++) img[(Y * W + n * T + X) * 3 + c] = rgb[c]
    }
  }
  const d = (p: any, a: number, b: number) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1]), tall = d(points, 10, 152)
  console.log(key, 'opening % of the face: network', ((100 * d(points, 13, 14)) / tall).toFixed(1), 'settled', ((100 * d(settled, 13, 14)) / tall).toFixed(1), '| upper lip', ((100 * d(points, 0, 13)) / tall).toFixed(1), ((100 * d(settled, 0, 13)) / tall).toFixed(1), '| lower lip', ((100 * d(points, 14, 17)) / tall).toFixed(1), ((100 * d(settled, 14, 17)) / tall).toFixed(1))
})
png(`${S}/lab/${out}`, W, H * 2, img, 3)
