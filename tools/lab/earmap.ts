/** earmap.ts: the left ear of the average body. Layers of skin (x in mm) over z (columns) and y (rows), outermost first */
import { averageShape } from '@/body/BodyModel'
import { SKIN_VERTS } from '@/body/BodyModel'
import { loadBody } from './lib'
const model = await loadBody(), p = model.shape(averageShape()), quads = model.quads
const at = (i: number) => [p[i * 3] * 1000, p[i * 3 + 1] * 1000, p[i * 3 + 2] * 1000]
console.log('top', at(12364).map((v) => v.toFixed(1)).join(' '), 'beside', at(12161).map((v) => v.toFixed(1)).join(' '))
// rays along x
const tris: number[][] = []
for (let q = 0; q < quads.length; q += 4) for (const t of [[0, 1, 2], [0, 2, 3]]) { const v = t.map((k) => quads[q + k]); if (v.every((i) => i < SKIN_VERTS && p[i * 3] > 0.05 && p[i * 3 + 1] > 1.48)) tris.push(v) }
const zs = Array.from({ length: 17 }, (_, i) => 76 - i * 4), ys = Array.from({ length: 16 }, (_, i) => 1590 - i * 5)
console.log('y\\z  ' + zs.map((z) => String(z).padStart(9)).join(''))
for (const y of ys) console.log(y + ' ' + zs.map((z) => {
  const hits: number[] = []
  for (const [a, b, c] of tris) {
    const [A, B, C] = [at(a), at(b), at(c)], d = (B[2] - A[2]) * (C[1] - A[1]) - (C[2] - A[2]) * (B[1] - A[1]); if (!d) continue
    const s = ((z - A[2]) * (C[1] - A[1]) - (C[2] - A[2]) * (y - A[1])) / d, t = ((B[2] - A[2]) * (y - A[1]) - (z - A[2]) * (B[1] - A[1])) / d
    if (s >= 0 && t >= 0 && s + t <= 1) hits.push(A[0] + s * (B[0] - A[0]) + t * (C[0] - A[0]))
  }
  return [...new Set(hits.sort((m, n) => n - m).map((v) => v.toFixed(0)))].slice(0, 3).join('/').padStart(9)
}).join(''))
// vertices on the head right above the ear, and in the groove behind it
const near = (x: number, y: number, z: number) => { let best = 0, d = 1e9; for (let i = 0; i < SKIN_VERTS; i++) { const q = at(i), e = (q[0] - x) ** 2 + (q[1] - y) ** 2 + (q[2] - z) ** 2; if (e < d) [d, best] = [e, i] } return `${best} (${at(best).map((v) => v.toFixed(1)).join(' ')}) off ${Math.sqrt(d).toFixed(1)}` }
for (const arg of process.argv.slice(2)) { const [x, y, z] = arg.split(',').map(Number); console.log(arg, 'left', near(x, y, z), 'right', near(-x, y, z)) }
