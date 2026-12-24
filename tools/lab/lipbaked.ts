/** lipbaked.ts name keys... : mean own colour of lip texels against that of the cheeks in the baked map, read through the face landmarks */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { linear } from '@/bake/texels'
import { luminance } from '@/core/image'
import { hueOf, LIPS } from '@/bake/shadows'
import { rasterTriangles } from '@/core/raster'
import { loadBody, S } from './lib'
const [name, ...keys] = process.argv.slice(2), model = await loadBody(), F = 13380
const uvAt = new Float32Array(F * 2); { const seen = new Uint8Array(F); for (let i = 0; i < model.quads.length; i++) { const v = model.quads[i]; if (v < F && !seen[v]) { seen[v] = 1; uvAt[v * 2] = model.uvs[model.uvQuads[i] * 2]; uvAt[v * 2 + 1] = model.uvs[model.uvQuads[i] * 2 + 1] } } }
const at = (id: number) => { let [u, v] = [0, 0]; for (let k = 0; k < 3; k++) { const w = model.faceWeights[id * 3 + k], p = model.faceIds[id * 3 + k]; u += w * uvAt[p * 2]; v += w * uvAt[p * 2 + 1] } return [u, 1 - v] }
for (const key of keys) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)) as any, map = scan.body.color, N = map.width
  const tone = (ids: number[], k: number, not?: number[]) => { const pts = ids.map(at), m = [0, 1].map((c) => pts.reduce((s, p) => s + p[c], 0) / pts.length), list: number[][] = [], skip = new Set<number>(); const run = (q: number[][], f: number, cb: (i: number) => void) => rasterTriangles([...q.flatMap((p) => [(m[0] + (p[0] - m[0]) * f) * N, (m[1] + (p[1] - m[1]) * f) * N]), m[0] * N, m[1] * N], 2, q.flatMap((_, i) => [q.length, i, (i + 1) % q.length]), N, N, cb)
    if (not) run(not.map(at), 1.1, (i) => skip.add(i)); run(pts, k, (i) => { if (!skip.has(i)) list.push([0, 1, 2].map((c) => linear[map.data[i * 4 + c]])) }); return [0, 1, 2].map((c) => list.reduce((s, v) => s + v[c], 0) / list.length) }
  const L = tone(LIPS, 0.9, [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191])
  const patches = [[50, 101, 205, 187], [280, 330, 425, 411], [151, 108, 9, 337]].map((ids) => tone(ids, 0.8)), C = [0, 1, 2].map((c) => patches.reduce((s, p) => s + p[c], 0) / 3), [w, o] = hueOf(L), [w0, o0] = hueOf(C)
  console.log(name, key, 'lips', L.map((v) => v.toFixed(3)).join(' '), 'cheeks/forehead', C.map((v) => v.toFixed(3)).join(' '), `L ${Math.log(luminance(L[0], L[1], L[2]) / luminance(C[0], C[1], C[2])).toFixed(2)} warm ${(w - w0).toFixed(2)} rosy ${(o - o0).toFixed(2)}`)
}
