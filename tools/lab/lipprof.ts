/** lipprof.ts keys…: brightness (as a share of the lip's) and redness from the outer edge of the upper lip to that of the lower one, middle of the mouth; | marks the network's inner edges */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
import { byteToLinear, luminance } from '@/core/image'
for (const key of process.argv.slice(2)) {
  const { w, h, data, points: p } = deserialize(readFileSync(`${S}/lab/faces/${key}.bin`)) as any
  const at = (id: number) => [p[id * 3], p[id * 3 + 1]], lin = (x: number, y: number, c: number) => byteToLinear(data[(Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))) * 4 + c])
  const px = (x: number, y: number) => { const i = Math.floor(x - 0.5), j = Math.floor(y - 0.5), u = x - 0.5 - i, v = y - 0.5 - j; return [0, 1, 2].map((c) => (lin(i, j, c) * (1 - u) + lin(i + 1, j, c) * u) * (1 - v) + (lin(i, j + 1, c) * (1 - u) + lin(i + 1, j + 1, c) * u) * v) }
  const COL = [[37, 82, 87, 84], [0, 13, 14, 17], [267, 312, 317, 314]], rows: number[][] = [], stops = [0, 0, 0]
  const N = 34
  for (let i = 0; i < N; i++) { const sum = [0, 0, 0]
    for (const [a, b, c, d] of COL) { const A = at(a), D = at(d), t = -0.08 + (1.16 * i) / (N - 1); const q = px(A[0] + (D[0] - A[0]) * t, A[1] + (D[1] - A[1]) * t); q.forEach((v, k) => (sum[k] += v / 3)) } rows.push(sum) }
  const share = (id: number) => { const A = at(0), D = at(17), q = at(id); return (((q[0] - A[0]) * (D[0] - A[0]) + (q[1] - A[1]) * (D[1] - A[1])) / ((D[0] - A[0]) ** 2 + (D[1] - A[1]) ** 2) + 0.08) / 1.16 * (N - 1) }
  const [u, l] = [share(13), share(14)], lum = rows.map((r) => luminance(r[0], r[1], r[2])), top = Math.max(...lum.slice(Math.ceil(l), N - 4))
  const mark = (i: number) => (i - 0.5 < u && u <= i + 0.5 ? '|' : i - 0.5 < l && l <= i + 0.5 ? '|' : ' ')
  console.log(key, 'px/step', (Math.hypot(at(17)[0] - at(0)[0], at(17)[1] - at(0)[1]) * 1.16 / (N - 1)).toFixed(2), 'gap', (Math.hypot(at(14)[0] - at(13)[0], at(14)[1] - at(13)[1])).toFixed(1), 'px')
  console.log('  Y ', lum.map((v, i) => mark(i) + String(Math.round((100 * v) / top)).padStart(3)).join(''))
  console.log('  R ', rows.map((r, i) => mark(i) + String(Math.round(100 * Math.log((r[0] + 0.004) / (r[1] + 0.004)))).padStart(3)).join(''))
}
