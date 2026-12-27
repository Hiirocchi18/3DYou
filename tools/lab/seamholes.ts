/** seamholes.ts gar.bin garment: triangles missing at the seams between parts of a photo garment: how much of the texture along texture seams lies below the cut */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
const [file, id] = process.argv.slice(2), d: any = deserialize(readFileSync(file)), gs = d.garments ?? d.scan.garments, g = gs.find((x: any) => x.id === id)
const { indices: T, uvs, offsets, maps: { color } } = g, CUT = Number(process.env.CUT ?? 0.58) * 255
// points at the same place (same bind ids and weights) with other texture corners
const n = uvs.length / 2, key = (i: number) => [0, 1, 2].map((c) => g.bindIds[i * 3 + c] + ':' + g.bindWeights[i * 3 + c].toFixed(5)).join() + offsets[i * (offsets.length / n)].toFixed(6)
const same = new Map<string, number[]>(); for (let i = 0; i < n; i++) { const k = key(i); same.set(k, [...(same.get(k) ?? []), i]) }
const at = (i: number) => { const x = Math.min(color.width - 1, Math.max(0, Math.floor(uvs[i * 2] * color.width))), y = Math.min(color.height - 1, Math.max(0, Math.floor((1 - uvs[i * 2 + 1]) * color.height))); return color.data[(y * color.width + x) * 4 + 3] }
let [pairs, bad, both] = [0, 0, 0]; const list: string[] = []
for (const v of same.values()) { if (v.length < 2) continue; pairs++; const a = v.map(at), lo = Math.min(...a), hi = Math.max(...a); if (hi < CUT) { both++; continue } if (lo < CUT) { bad++; if (list.length < 24) list.push(a.join('/')) } }
console.log(id, 'points on seams', pairs, 'cut away on both sides', both, 'on one side only', bad, list.join(' '))
