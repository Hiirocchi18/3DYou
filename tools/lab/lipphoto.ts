/** lipphoto.ts keys... : what the photo itself shows of lips and of the skin beside them (linear, no light taken away), by landmark rings */
import { linear } from '@/bake/texels'
import { luminance } from '@/core/image'
import { hueOf, LIPS } from '@/bake/shadows'
import { rasterTriangles } from '@/core/raster'
import { loadReading } from './lib'
import { raw } from './stage'
for (const key of process.argv.slice(2)) {
  const r = (await loadReading(key)) as any, image = raw(key), x = 0, y = 0, scale = 1, f = r.face.points, W = image.width, H = image.height
  const at = (id: number) => [(f[id * 3] - x) * scale, (f[id * 3 + 1] - y) * scale]
  const ring = LIPS.map(at), inner = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191].map(at)
  const mask = (pts: number[][], k: number) => { const m = [0, 1].map((c) => pts.reduce((s, p) => s + p[c], 0) / pts.length), q = pts.flatMap((p) => [m[0] + (p[0] - m[0]) * k, m[1] + (p[1] - m[1]) * k]), o = new Uint8Array(W * H); rasterTriangles([...q, ...m], 2, pts.flatMap((_, i) => [pts.length, i, (i + 1) % pts.length]), W, H, (i) => (o[i] = 1)); return o }
  const lips = mask(ring, 0.96), open = mask(inner, 1.05), cheek = new Uint8Array(W * H)
  for (const id of [50, 280, 205, 425, 4, 9, 151]) { const [cx, cy] = at(id), R = Math.hypot(at(61)[0] - at(291)[0], at(61)[1] - at(291)[1]) * 0.12; for (let py = Math.floor(cy - R); py < cy + R; py++) for (let px = Math.floor(cx - R); px < cx + R; px++) if (px >= 0 && py >= 0 && px < W && py < H) cheek[py * W + px] = 1 }
  const tone = (m: Uint8Array, not?: Uint8Array) => { const list: number[][] = []; for (let i = 0; i < W * H; i++) if (m[i] && !not?.[i]) list.push([0, 1, 2].map((c) => linear[image.data[i * 4 + c]])); list.sort((a, b) => luminance(a[0], a[1], a[2]) - luminance(b[0], b[1], b[2])); const mid = list.slice(list.length * 0.25, list.length * 0.75 + 1); return [0, 1, 2].map((c) => mid.reduce((s, v) => s + v[c], 0) / mid.length) }
  const [L, C] = [tone(lips, open), tone(cheek)], [w, o] = hueOf(L), [w0, o0] = hueOf(C)
  console.log(key, 'photo lips', L.map((v) => v.toFixed(3)).join(' '), 'cheeks/nose/forehead', C.map((v) => v.toFixed(3)).join(' '), `L ${Math.log(luminance(L[0], L[1], L[2]) / luminance(C[0], C[1], C[2])).toFixed(2)} warm ${(w - w0).toFixed(2)} rosy ${(o - o0).toFixed(2)}`)
}
