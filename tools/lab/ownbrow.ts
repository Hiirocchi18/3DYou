/** ownbrow.ts packs...: own colour of the brows in the skin map against the forehead above them (log level), for <pack>_<key>.bin */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { loadBody, S } from './lib'
const model = await loadBody(), lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
for (const n of process.argv.slice(2)) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${n}.bin`)), { color } = scan.body, W = color.width, H = color.height
  const ids = model.faceIds, uv = (id: number) => { let u = 0, v = 0; for (let k = 0; k < 3; k++) { const p = ids[id * 3 + k], w = model.faceWeights[id * 3 + k]; const o = UV.get(p)!; u += w * o[0]; v += w * o[1] } return [u * W, (1 - v) * H] }
  var UV = new Map<number, number[]>(); model.quads.forEach((p: number, i: number) => { if (!UV.has(p)) UV.set(p, [model.uvs[model.uvQuads[i] * 2], model.uvs[model.uvQuads[i] * 2 + 1]]) })
  const rows = [[70, 63, 105, 66, 107, 55, 65, 52, 53, 46], [336, 296, 334, 293, 300, 276, 283, 282, 295, 285]].map((list) => {
    const p = list.map(uv), [x0, x1] = [Math.min(...p.map((q) => q[0])), Math.max(...p.map((q) => q[0]))], [y0, y1] = [Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[1]))], h = y1 - y0
    const lums = (a: number, b: number) => { const l: number[] = []; for (let y = Math.round(a); y < b; y++) for (let x = Math.round(x0 + 0.1 * (x1 - x0)); x < x1 - 0.1 * (x1 - x0); x++) { const o = (y * W + x) * 4; l.push(0.2126 * lin(color.data[o]) + 0.7152 * lin(color.data[o + 1]) + 0.0722 * lin(color.data[o + 2])) } return l.sort((q, r) => q - r) }
    const brow = lums(y0, y1), up = lums(y0 - 1.1 * h, y0 - 0.3 * h), dark = brow.slice(0, Math.round(brow.length * 0.3)), m = (l: number[]) => l.reduce((q, r) => q + r, 0) / l.length
    return `brow ${m(dark).toFixed(3)} forehead ${m(up).toFixed(3)} log ${Math.log((m(dark) + 0.002) / (m(up) + 0.002)).toFixed(2)}`
  })
  console.log(n, rows.join(' | '))
}
