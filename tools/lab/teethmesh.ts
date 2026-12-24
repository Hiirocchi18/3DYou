/** teethmesh.ts out.png : both rows of teeth of the average body from the front, plain shaded, with the wire frame; counts */
import { readFileSync } from 'node:fs'
import { averageShape } from '@/body/BodyModel'
import { readPack } from '@/core/pack'
import { BoundMesh } from '@/render/BoundMesh'
import { loadBody, png } from './lib'
const model = await loadBody(), p = model.shape(averageShape()), path = process.argv[3] ?? 'public/assets/head/head.pack'
const b = readFileSync(path), pack = await readPack(new Uint8Array(b) as any) as any
for (const id of ['teeth', 'tongue']) { const m = new BoundMesh(pack, id); m.setBody(p); m.place(p); console.log(id, 'vertices', m.geometry.attributes.position.count, 'triangles', m.geometry.index!.count / 3) }
const m = new BoundMesh(pack, 'teeth'), tint = pack.arrays['teeth.tint'], open = pack.arrays['teeth.open'], wire = process.env.WIRE === '1'; m.setBody(p); m.place(model.express(p.slice(), { jawOpen: 0.12 })); const pos = m.geometry.attributes.position.array, nor = m.geometry.attributes.normal.array, tri = m.geometry.index!.array
const W = 1200, H = 520, s = 0.052 / W, pix = new Uint8ClampedArray(W * H * 3).fill(30), z = new Float32Array(W * H).fill(-1), cy = 1.4815
const X = (v: number) => W / 2 + pos[v * 3] / s, Y = (v: number) => H / 2 - (pos[v * 3 + 1] - cy) / s
for (let t = 0; t < tri.length; t += 3) { const [a, c, d] = [tri[t], tri[t + 1], tri[t + 2]], [ax, ay, bx, by, cx, cyy] = [X(a), Y(a), X(c), Y(c), X(d), Y(d)], area = (bx - ax) * (cyy - ay) - (cx - ax) * (by - ay); if (Math.abs(area) < 1e-6) continue
  for (let y = Math.max(0, Math.floor(Math.min(ay, by, cyy))); y <= Math.min(H - 1, Math.max(ay, by, cyy)); y++) for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx))); x <= Math.min(W - 1, Math.max(ax, bx, cx)); x++) { const w1 = ((x - ax) * (cyy - ay) - (cx - ax) * (y - ay)) / area, w2 = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area, w0 = 1 - w1 - w2; if (w0 < -0.001 || w1 < -0.001 || w2 < -0.001) continue; const d0 = w0 * pos[a * 3 + 2] + w1 * pos[c * 3 + 2] + w2 * pos[d * 3 + 2], o = y * W + x; if (d0 <= z[o]) continue; z[o] = d0; const n = [0, 1, 2].map((k) => w0 * nor[a * 3 + k] + w1 * nor[c * 3 + k] + w2 * nor[d * 3 + k]), l = Math.max(0, (n[2] * 0.8 + n[1] * 0.5 + n[0] * 0.2) / Math.hypot(...n)), edge = wire && Math.min(w0, w1, w2) < 0.04 ? 0.6 : 1, mix3 = (q: any, n: number, k: number) => (w0 * q[a * n + k] + w1 * q[c * n + k] + w2 * q[d * n + k]) / 255, o2 = open ? mix3(open, 1, 0) : 1, gum = tint ? 1 - mix3(tint, 4, 3) : 0; for (let k = 0; k < 3; k++) { const col = tint ? mix3(tint, 4, k) * (1 - gum) + [0.5, 0.2, 0.18][k] * gum : 0.8; pix[o * 3 + k] = 255 * Math.pow(Math.min(1, (0.25 + 0.85 * l) * col * o2), 1 / 2.2) * edge } } }
png(process.argv[2], W, H, pix)
