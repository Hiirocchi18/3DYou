/** allfold.ts name keys... : quads of the skin that the residual turns over, by region */
import { existsSync, readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { SKIN_VERTS } from '@/body/BodyModel'
import { socketsOf } from '@/body/eyes'
import { loadBody, S } from './lib'
const model = await loadBody(), [name, ...keys] = process.argv.slice(2), q = model.quads, sockets = socketsOf(model)
const eye = new Set([...sockets.l.vertices, ...sockets.r.vertices])
const normal = (p: ArrayLike<number>, i: number) => { const P = (k: number) => [0, 1, 2].map((c) => p[q[i * 4 + k] * 3 + c]), a = P(0), b = P(1), c = P(2), d = P(3), e = [0, 1, 2].map((k) => c[k] - a[k]), f = [0, 1, 2].map((k) => d[k] - b[k]), m = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...m) || 1; return m.map((x) => x / l) }
for (const key of keys) {
  if (!existsSync(`${S}/lab/${name}_${key}.bin`)) continue
  const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)) as any
  const shaped = model.shape(scan.shape).slice(), rest = shaped.slice(); for (let i = 0; i < scan.residual.length; i++) rest[i] += scan.residual[i]
  const usual = model.express(shaped.slice(), scan.expression), live = model.express(rest.slice(), scan.expression), J = model.joints(shaped)
  const out: Record<string, string[]> = {}
  for (let i = 0; i < q.length / 4; i++) {
    if (q[i * 4] >= SKIN_VERTS) continue
    const a = normal(live, i), b = normal(usual, i), dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    if (dot > 0) continue
    const v = q[i * 4], y = shaped[v * 3 + 1], x = Math.abs(shaped[v * 3]), z = shaped[v * 3 + 2]
    const where = eye.has(v) ? 'eyes' : y > J.neck_01[1] ? (x > 0.055 && z < J.head[2] + 0.07 ? 'ears' : y < J.head[1] + 0.05 && z > J.head[2] + 0.07 ? 'mouth/nose' : 'head') : y < 0.12 ? 'feet' : x > 0.5 ? 'hands' : 'body'
    ;(out[where] ??= []).push(`${v}`)
  }
  console.log(key, Object.entries(out).map(([w, l]) => `${w} ${l.length} (${l.slice(0, 6).join(' ')})`).join(' | ') || 'none')
}
