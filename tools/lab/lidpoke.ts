/** lidpoke.ts name key side : skin around an eye that lies inside the ball or is folded over, after gliding */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { eyeOf, glide, sight, socketsOf, SIDES } from '@/body/eyes'
import { averageShape } from '@/body/BodyModel'
import { loadBody, S } from './lib'
const model = await loadBody(), [name, key] = process.argv.slice(2)
const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)) as any
const rest = model.shape(scan.shape).slice(); for (let i = 0; i < scan.residual.length; i++) rest[i] += scan.residual[i]
const live = model.express(rest.slice(), scan.expression), eyes: any = Object.fromEntries(SIDES.map((s) => [s, eyeOf(model, rest, s)])), before = live.slice()
glide(model, live, eyes, sight(scan.gaze.yaw, scan.gaze.pitch))
const plain = model.shape(averageShape()), sockets = socketsOf(model)
console.log(key, 'gaze', scan.gaze.yaw.toFixed(2), scan.gaze.pitch.toFixed(2), 'expression', Object.entries(scan.expression).filter(([u, v]) => /eye/.test(u) && Math.abs(v as number) > 0.02).map(([u, v]) => `${u} ${(v as number).toFixed(2)}`).join(' '))
for (const s of SIDES) {
  const { centre, radius } = eyes[s], usual = eyeOf(model, plain, s), { vertices, height, share } = sockets[s]
  const rows: any[] = []
  for (let i = 0; i < vertices.length; i++) { const v = vertices[i], d = (p: Float32Array, c: any, r: number) => Math.hypot(p[v * 3] - c[0], p[v * 3 + 1] - c[1], p[v * 3 + 2] - c[2]) / r
    rows.push({ v, now: d(live, centre, radius), was: d(before, centre, radius), usual: d(plain, usual.centre, usual.radius), h: height[i], share: share[i], x: (live[v * 3] - centre[0]) / radius, y: (live[v * 3 + 1] - centre[1]) / radius, z: (live[v * 3 + 2] - centre[2]) / radius }) }
  const low = rows.filter((r) => r.h > 0.03 && r.now < 1.03).sort((a, b) => a.now - b.now)
  console.log(s, 'radius', (radius * 1000).toFixed(1), 'usual', (usual.radius * 1000).toFixed(1), 'low', low.length, low.slice(0, 12).map((r) => `${r.v}: ${r.was.toFixed(2)}→${r.now.toFixed(2)} usual ${r.usual.toFixed(2)} share ${r.share.toFixed(2)} at ${r.x.toFixed(2)},${r.y.toFixed(2)},${r.z.toFixed(2)}`).join('\n   '))
  // folded quads: normal turned against the usual one
  const near = new Set(Array.from(vertices)), q = model.quads, n = (p: Float32Array, i: number) => { const P = (k: number) => [0, 1, 2].map((c) => p[q[i * 4 + k] * 3 + c]), a = P(0), b = P(1), c = P(2), d = P(3), e = [0, 1, 2].map((k) => c[k] - a[k]), f = [0, 1, 2].map((k) => d[k] - b[k]); const m = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...m); return m.map((x) => x / l) }
  let count = 0; const list: string[] = []
  for (let i = 0; i < q.length / 4; i++) { if (![0, 1, 2, 3].every((k) => near.has(q[i * 4 + k]))) continue; const a = n(live, i), b = n(plain, i), dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; if (dot < 0.2 || a[2] * b[2] < 0 && Math.abs(b[2]) > 0.2) { count++; const v = q[i * 4]; list.push(`${v} dot ${dot.toFixed(2)} z ${b[2].toFixed(2)}→${a[2].toFixed(2)} at ${((live[v * 3] - centre[0]) / radius).toFixed(2)},${((live[v * 3 + 1] - centre[1]) / radius).toFixed(2)},${((live[v * 3 + 2] - centre[2]) / radius).toFixed(2)}`) } }
  console.log('   turned quads', count, list.slice(0, 14).join('\n      '))
}
