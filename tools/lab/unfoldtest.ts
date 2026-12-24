/** unfoldtest.ts from to keys... : unfolds the skin of stored scans and writes them anew */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { packScan } from '@/project/scan'
import { loose, steadyEars, unfold } from '@/fit/unfold'
import { loadBody, S } from './lib'
const model = await loadBody(), [from, to, ...keys] = process.argv.slice(2)
for (const key of keys) {
  if (!existsSync(`${S}/lab/${from}_${key}.bin`)) continue
  const { scan } = deserialize(readFileSync(`${S}/lab/${from}_${key}.bin`)) as any, rest = model.shape(scan.shape).slice(), before = scan.residual.slice(), t0 = performance.now()
  const free = loose(model, rest), seen = new Float32Array(13380).fill(1); steadyEars(model, rest, scan.residual, seen); const left = unfold({ model, rest, residual: scan.residual, expression: scan.expression, free })
  const ms = performance.now() - t0, moves: [number, number][] = []; for (let v = 0; v < 13380; v++) moves.push([Math.hypot(...[0, 1, 2].map((c) => scan.residual[v * 3 + c] - before[v * 3 + c])) * 1000, v]); moves.sort((a, b) => b[0] - a[0])
  console.log(key, 'left', left, 'moved', moves.filter((m) => m[0] > 0.2).length, 'most', moves.slice(0, 5).map((m) => `${m[1]} ${m[0].toFixed(1)}mm`).join(', '), ms.toFixed(0), 'ms')
  if (to !== '-') writeFileSync(`${S}/lab/${to}_${key}.pack`, await packScan(scan))
}
