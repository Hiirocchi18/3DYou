/** lidfold.ts name keys... : where does skin around the eyes fold over itself: in the shape, the residual, the expression or the gliding? */
import { existsSync, readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { eyeOf, glide, sight, socketsOf, SIDES } from '@/body/eyes'
import { averageShape } from '@/body/BodyModel'
import { loadBody, S } from './lib'
const model = await loadBody(), [name, ...keys] = process.argv.slice(2), q = model.quads, sockets = socketsOf(model), plain = model.shape(averageShape()).slice()
const near = { l: new Set(Array.from(sockets.l.vertices)), r: new Set(Array.from(sockets.r.vertices)) }
const normal = (p: ArrayLike<number>, i: number) => { const P = (k: number) => [0, 1, 2].map((c) => p[q[i * 4 + k] * 3 + c]), a = P(0), b = P(1), c = P(2), d = P(3), e = [0, 1, 2].map((k) => c[k] - a[k]), f = [0, 1, 2].map((k) => d[k] - b[k]), m = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...m) || 1; return m.map((x) => x / l) }
const turned = (p: ArrayLike<number>, by: ArrayLike<number>, s: 'l' | 'r') => { const out: string[] = []; for (let i = 0; i < q.length / 4; i++) { if (![0, 1, 2, 3].every((k) => near[s].has(q[i * 4 + k]))) continue; const a = normal(p, i), b = normal(by, i), dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; if (dot < 0.1) out.push(`${q[i * 4]}:${dot.toFixed(1)}`) } return out }
for (const key of keys) {
  if (!existsSync(`${S}/lab/${name}_${key}.bin`)) continue
  const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)) as any
  const shaped = model.shape(scan.shape).slice(), rest = shaped.slice(); for (let i = 0; i < scan.residual.length; i++) rest[i] += scan.residual[i]
  const usual = model.express(shaped.slice(), scan.expression), live = model.express(rest.slice(), scan.expression), glided = live.slice()
  const eyes: any = Object.fromEntries(SIDES.map((s) => [s, eyeOf(model, rest, s)])); glide(model, glided, eyes, sight(scan.gaze.yaw, scan.gaze.pitch))
  for (const s of SIDES) console.log(key, s, 'shape', turned(shaped, plain, s).length, '| expression alone', turned(usual, shaped, s).length, '| residual', turned(rest, shaped, s).join(' ') || 0, '| both', turned(live, usual, s).join(' ') || 0, '| glided', turned(glided, live, s).join(' ') || 0)
}
