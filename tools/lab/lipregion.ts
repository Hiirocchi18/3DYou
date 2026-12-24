/** lipregion.ts out.png skin-N name:key... : the skin map around the lips, enlarged: base, neutral base, then colour of each scan, with the lines of lipsOf */
import { readFileSync, writeFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { neutralFace } from '@/bake/neutral'
import { RenderSurface } from '@/body/surface'
import { lipsOf } from '@/body/mouth'
import { BONE } from '@/body/skeleton'
import { headShare } from '@/bake/even'
import { loadBody, png, S } from './lib'
import { raw } from './stage'
const [out, skin, ...scans] = process.argv.slice(2), model = await loadBody(), surface = new RenderSurface(model.quads, 13380, { bones: model.skinBones, weights: model.skinWeights }, { quads: model.uvQuads, uvs: model.uvs })
const head = Float32Array.from({ length: surface.pointCount }, (_, i) => { let s = 0; for (let k = i * 4; k < i * 4 + 4; k++) if (surface.skin.bones[k] === BONE.head || surface.skin.bones[k] === BONE.neck_01) s += surface.skin.weights[k]; return headShare(s) })
const base = raw(skin), maps: any[] = [base, neutralFace(base, model, surface, head).map], alpha: any[] = [null, null]
for (const s of scans) { const [n, k] = s.split(':'), { scan } = deserialize(readFileSync(`${S}/lab/${n}_${k}.bin`)) as any; maps.push(scan.body.color); alpha.push(scan.body.extra) }
const uvAt = new Float32Array(13380 * 2); { const seen = new Uint8Array(13380); for (let i = 0; i < model.quads.length; i++) { const v = model.quads[i]; if (v < 13380 && !seen[v]) { seen[v] = 1; uvAt[v * 2] = model.uvs[model.uvQuads[i] * 2]; uvAt[v * 2 + 1] = 1 - model.uvs[model.uvQuads[i] * 2 + 1] } } }
const { columns } = lipsOf(model), pts = columns.flatMap((c: any) => [...c.upper, ...c.lower]).map((v: number) => [uvAt[v * 2], uvAt[v * 2 + 1]]).filter((p) => p[0] < 0.7 || p[1] < 0.8)
const lo = [0, 1].map((c) => Math.min(...pts.map((p) => p[c])) - 0.008), hi = [0, 1].map((c) => Math.max(...pts.map((p) => p[c])) + 0.008), W = 700, H = Math.round((W * (hi[1] - lo[1])) / (hi[0] - lo[0]))
console.log('uv window', lo, hi, W, H)
const n = maps.length + alpha.filter(Boolean).length, pix = new Uint8ClampedArray(W * H * n * 4).fill(255); let row = 0
const put = (m: any, pick: (o: number, d: any) => number[]) => { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = lo[0] + ((hi[0] - lo[0]) * x) / W, v = lo[1] + ((hi[1] - lo[1]) * y) / H, o = (Math.min(m.height - 1, (v * m.height) | 0) * m.width + Math.min(m.width - 1, (u * m.width) | 0)) * 4, q = ((row * H + y) * W + x) * 4, c = pick(o, m.data); pix[q] = c[0]; pix[q + 1] = c[1]; pix[q + 2] = c[2] }
  for (const [u, v] of pts) { const x = Math.round(((u - lo[0]) / (hi[0] - lo[0])) * W), y = Math.round(((v - lo[1]) / (hi[1] - lo[1])) * H) + row * H; for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const q = ((y + b) * W + x + a) * 4; if (q > 0 && q < pix.length - 4) { pix[q] = 0; pix[q + 1] = 255; pix[q + 2] = 0 } } } row++ }
maps.forEach((m, i) => { put(m, (o, d) => [d[o], d[o + 1], d[o + 2]]); if (alpha[i]) put(alpha[i], (o, d) => [d[o + 1], d[o + 1], d[o + 1]]) })
png(out, W, H * n, pix, 4)
