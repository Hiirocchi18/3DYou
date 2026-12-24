/** mouthtilt.ts name keys...: what the photo shows between the lips, how far the camera looks up or down at the mouth, and where the teeth end in its view */
import { existsSync, readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { BONES } from '@/body/skeleton'
import { lipsOf, LOWER_ROW, teethAt, toothSize, UPPER_ROW } from '@/body/mouth'
import { skinPositions } from '@/core/mesh'
import { readMouth } from '@/photo/teeth'
import { settleLips } from '@/fit/lips'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const model = await loadBody(), [name, ...keys] = process.argv.slice(2), head = BONES.indexOf('head' as any)
for (const key of keys) {
  if (!existsSync(`${S}/lab/${name}_${key}.bin`) || !existsSync(`${S}/lab/fit_${key}.bin`)) continue
  const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)) as any, fit = deserialize(readFileSync(`${S}/lab/fit_${key}.bin`)) as any, r: any = await loadReading(key), detail: any = { x: 0, y: 0, scale: 1, image: raw(key) }
  const look = readMouth(settleLips(r.face, detail), detail)
  const rest = model.shape(scan.shape).slice(); for (let i = 0; i < scan.residual.length; i++) rest[i] += scan.residual[i]
  const live = model.express(rest.slice(), scan.expression), m = fit.state.matrices, posed = skinPositions(live, model.skinBones, model.skinWeights, m)
  const { columns } = lipsOf(model), mid = columns[7], v = mid.lower[2], p = [0, 1, 2].map((c) => posed[v * 3 + c]), l = Math.hypot(...p), d = p.map((x) => x / l), M = m.subarray(head * 16, head * 16 + 16)
  const back = [0, 1, 2].map((c) => M[c * 4] * d[0] + M[c * 4 + 1] * d[1] + M[c * 4 + 2] * d[2]), tilt = -back[1] / back[2], z0 = live[v * 3 + 2]
  const at = (t: number) => (w: number) => live[w * 3 + 1] + t * (live[w * 3 + 2] - z0), size = toothSize(rest), t = teethAt(live, size)
  const share = (k: number) => { const top = Math.min(...mid.upper.map(at(k))), bottom = Math.max(...mid.lower.map(at(k))), gap = top - bottom, u = t.upper + k * (live[UPPER_ROW.edge * 3 + 2] - z0), w = t.lower + k * (live[LOWER_ROW.edge * 3 + 2] - z0); return `gap ${(gap * 1000).toFixed(1)} upper ${((top - u) / gap).toFixed(2)} lower ${((w - bottom) / gap).toFixed(2)}` }
  console.log(key, 'photo', look ? `upper ${look.upper.toFixed(2)} lower ${look.lower.toFixed(2)} (${look.gap.toFixed(1)} px)` : 'closed', '| tilt', tilt.toFixed(2), '| teeth behind the lip', ((z0 - live[UPPER_ROW.edge * 3 + 2]) * 1000).toFixed(1), 'mm | by height', share(0), '| in view', share(tilt))
}
