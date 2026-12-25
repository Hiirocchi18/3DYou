/** facefeat.ts: colour of the face alone (faces/ cache, large) for everybody → facefeat.json */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
import { byteToLinear, linearToLab, luminance } from '@/core/image'
const eye = Object.fromEntries(readFileSync(`${S}/work/skin_labels.txt`, 'utf8').trim().split('\n').map((l) => l.split(' ')))
// cheeks, nose, forehead, chin: patches around landmarks that nothing covers as a rule
const PATCHES = [50, 101, 36, 205, 187, 280, 330, 266, 425, 411, 151, 9, 108, 337, 69, 299, 5, 4, 199, 200, 175]
const out: any = {}
for (const f of readdirSync(`${S}/lab/faces`)) {
  const key = f.slice(0, 3), { w, h, data, points } = deserialize(readFileSync(`${S}/lab/faces/${f}`)) as any
  const at = (i: number) => [points[i * 3], points[i * 3 + 1]], wide = Math.hypot(at(234)[0] - at(454)[0], at(234)[1] - at(454)[1]), R = Math.max(1, 0.035 * Math.max(wide, 0.6 * Math.hypot(at(10)[0] - at(152)[0], at(10)[1] - at(152)[1])))
  const px: number[][] = []
  for (const id of PATCHES) { const [cx, cy] = at(id); for (let y = Math.floor(cy - R); y <= cy + R; y++) for (let x = Math.floor(cx - R); x <= cx + R; x++) if (x >= 0 && y >= 0 && x < w && y < h && Math.hypot(x - cx, y - cy) <= R) { const i = (y * w + x) * 4, c = [0, 1, 2].map((k) => byteToLinear(data[i + k])); if (c[0] >= c[2] * 0.95) px.push([luminance(c[0], c[1], c[2]), ...c]) } }
  px.sort((a, b) => a[0] - b[0])
  const mid = (l: number[]) => l.sort((a, b) => a - b)[l.length >> 1]
  const steps = [0.15, 0.3, 0.5, 0.7, 0.85].map((q) => { const s = px.slice(Math.floor(px.length * (q - 0.08)), Math.ceil(px.length * (q + 0.08))); const y = mid(s.map((p) => p[0])); return { L: linearToLab(y, y, y)[0], rg: mid(s.map((p) => Math.log((p[1] + 0.003) / (p[2] + 0.003)))), gb: mid(s.map((p) => Math.log((p[2] + 0.003) / (p[3] + 0.003)))) } })
  const mean = [1, 2, 3].map((c) => px.reduce((s, p) => s + p[c], 0) / px.length)
  out[key] = { eye: +eye[key], steps, mean: linearToLab(mean[0], mean[1], mean[2]) }
}
writeFileSync(`${S}/lab/facefeat.json`, JSON.stringify(out)); console.log(Object.keys(out).length)
