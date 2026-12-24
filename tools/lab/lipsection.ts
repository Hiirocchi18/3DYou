/** lipsection.ts : the lips of the average body cut at a few places from side to side (x in mm): the vertical lines of vertices with height and depth */
import { averageShape, SKIN_VERTS } from '@/body/BodyModel'
import { edgesOf } from '@/fit/edges'
import { loadBody } from './lib'
const model = await loadBody(), p = model.shape(averageShape()), Q = model.quads
const lm = (id: number) => [0, 1, 2].map((c) => [0, 1, 2].reduce((s, k) => s + model.faceWeights[id * 3 + k] * p[model.faceIds[id * 3 + k] * 3 + c], 0) * 1000)
for (const id of [0, 11, 12, 13, 14, 15, 16, 17]) console.log('landmark', id, lm(id).map((v) => v.toFixed(1)).join(' '), 'on', [0, 1, 2].map((k) => `${model.faceIds[id * 3 + k]}:${model.faceWeights[id * 3 + k].toFixed(2)}`).join(' '))
// walk from landmark 0's vertex down along the middle line: neighbours with x = 0
const near = new Map<number, Set<number>>()
for (let q = 0; q < Q.length; q += 4) for (let k = 0; k < 4; k++) { const a = Q[q + k], b = Q[q + ((k + 1) % 4)]; if (a >= SKIN_VERTS || b >= SKIN_VERTS) continue; (near.get(a) ?? near.set(a, new Set()).get(a)!).add(b); (near.get(b) ?? near.set(b, new Set()).get(b)!).add(a) }
const mid = [...near.keys()].filter((v) => Math.abs(p[v * 3]) < 0.0004 && p[v * 3 + 2] > 0.02 && p[v * 3 + 1] > lm(17)[1] / 1000 - 0.02 && p[v * 3 + 1] < lm(0)[1] / 1000 + 0.02)
const start = mid.reduce((a, v) => (Math.hypot(p[v * 3 + 1] - lm(0)[1] / 1000, p[v * 3 + 2] - lm(0)[2] / 1000) < Math.hypot(p[a * 3 + 1] - lm(0)[1] / 1000, p[a * 3 + 2] - lm(0)[2] / 1000) ? v : a), mid[0])
const seen = new Set([start]); const order = [start]; let at = start
for (;;) { const next = [...near.get(at)!].filter((v) => mid.includes(v) && !seen.has(v)).sort((a, b) => p[a * 3 + 1] - p[b * 3 + 1])[0]; if (next === undefined) break; seen.add(next); order.push(next); at = next }
console.log(order.map((v) => `${v} y${(p[v * 3 + 1] * 1000).toFixed(1)} z${(p[v * 3 + 2] * 1000).toFixed(1)}`).join('\n'))
console.log('middle vertices', mid.length, 'walked', order.length)
// the whole mouth by columns: vertical edge loops through the red of the lips. From each vertex on the ring of the inner rim go outwards (red) and inwards (behind)
const up = (v: number) => p[v * 3 + 1] * 1000
{
  const from = 492, seenLow = new Set([from]), list = [from]; let now = from
  for (;;) { const next = [...near.get(now)!].filter((v) => Math.abs(p[v * 3]) < 0.0004 && !seenLow.has(v)).sort((a, b) => p[b * 3 + 1] - p[a * 3 + 1])[0]; if (next === undefined || list.length > 24) break; seenLow.add(next); list.push(next); now = next }
  console.log('lower:\n' + list.map((v) => `${v} y${up(v).toFixed(1)} z${(p[v * 3 + 2] * 1000).toFixed(1)}`).join('\n'))
}
