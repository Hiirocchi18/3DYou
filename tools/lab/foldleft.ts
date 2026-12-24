/** foldleft.ts name keys... : what stays folded after unfolding, with its place and how free it is */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { loose, steadyEars, unfold } from '@/fit/unfold'
import { socketsOf } from '@/body/eyes'
import { loadBody, S } from './lib'
const model = await loadBody(), [name, ...keys] = process.argv.slice(2), q = model.quads, sockets = socketsOf(model)
const normal = (p: ArrayLike<number>, i: number) => { const P = (k: number) => [0, 1, 2].map((c) => p[q[i * 4 + k] * 3 + c]), a = P(0), b = P(1), c = P(2), d = P(3), e = [0, 1, 2].map((k) => c[k] - a[k]), f = [0, 1, 2].map((k) => d[k] - b[k]), m = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...m) || 1; return m.map((x) => x / l) }
for (const key of keys) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)) as any, rest = model.shape(scan.shape).slice(), free = loose(model, rest); steadyEars(model, rest, scan.residual, new Float32Array(13380).fill(1))
  const left = unfold({ model, rest, residual: scan.residual, expression: scan.expression, free }), moved = rest.map((v, i) => v + scan.residual[i]), J = model.joints(rest)
  for (const [look, e] of [['rest', {}], ['photo', scan.expression]] as const) {
    const a = model.express(moved.slice(), e), b = model.express(rest.slice(), e), rows: string[] = []
    for (let i = 0; i < q.length / 4; i++) { const vs = [0, 1, 2, 3].map((k) => q[i * 4 + k]); if (vs.reduce((s, v) => s + free[v], 0) <= 0) continue; const m = normal(a, i), n = normal(b, i), dot = m[0] * n[0] + m[1] * n[1] + m[2] * n[2]; if (dot < 0.15) { const v = vs[0], s = sockets.l.vertices.indexOf(v), t = sockets.r.vertices.indexOf(v); rows.push(`${v}(${dot.toFixed(1)}) free ${vs.map((x) => free[x].toFixed(1)).join('/')} at ${((rest[v * 3] - J.head[0]) * 1000).toFixed(0)},${((rest[v * 3 + 1] - J.head[1]) * 1000).toFixed(0)},${((rest[v * 3 + 2] - J.head[2]) * 1000).toFixed(0)}${s >= 0 || t >= 0 ? ' eye h ' + (s >= 0 ? sockets.l.height[s] : sockets.r.height[t]).toFixed(2) : ''}`) } }
    console.log(key, left, look, rows.length, '\n   ' + rows.slice(0, 14).join('\n   '))
  }
}
