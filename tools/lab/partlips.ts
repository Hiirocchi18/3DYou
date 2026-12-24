/** partlips.ts keys...: partLips and settleMouth on the shape of a finished scan (FIT=n6_): gaps, edges against the marks in pixels, units and teeth, before and after. NAME= writes <NAME>_shaped_<key>.bin with the new body */
import { readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { BONES } from '@/body/skeleton'
import { lipGaps, lipsOf, teethOf, UPPER_ROW, LOWER_ROW } from '@/body/mouth'
import { skinPositions } from '@/core/mesh'
import { projectPoints } from '@/core/raster'
import { partLips, settleMouth } from '@/fit/mouth'
import { settleLips } from '@/fit/lips'
import { readMouth } from '@/photo/teeth'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const { FIT = 'n6_', NAME } = process.env, model = await loadBody(), { columns } = lipsOf(model), mid = columns.length >> 1
const UP = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308], LOW = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308], rim = (id: number) => model.faceIds[id * 3 + [0, 1, 2].reduce((a, k) => (model.faceWeights[id * 3 + k] > model.faceWeights[id * 3 + a] ? k : a), 0)]
for (const key of process.argv.slice(2)) {
  const { body } = deserialize(readFileSync(`${S}/lab/${FIT}shaped_${key}.bin`)) as any, r = (await loadReading(key)) as any, detail = { x: 0, y: 0, scale: 1, image: raw(key) } as any
  const face = settleLips(r.face, detail), look = readMouth(face, detail)!, { matrices } = body.state, head = BONES.indexOf('head'), rest = model.shape(body.state.shape), residual = body.residual.slice(), p = face.points
  if (!look) { console.log(key, 'closed'); continue }
  const say = (name: string, expression: any) => {
    const live = model.express(rest.map((v, i) => v + residual[i]), expression), posed = skinPositions(live, model.skinBones, model.skinWeights, matrices), view = projectPoints(body.camera, posed), y = (v: number) => view[v * 3 + 1], x = (v: number) => view[v * 3]
    const line = (ids: number[], at: number) => { for (let i = 1; i < ids.length; i++) { const [x0, y0, x1, y1] = [p[ids[i - 1] * 3], p[ids[i - 1] * 3 + 1], p[ids[i] * 3], p[ids[i] * 3 + 1]]; if ((x0 - at) * (x1 - at) <= 0) return y0 + ((y1 - y0) * (at - x0)) / (x1 - x0) } return NaN }
    const up = columns.map((c) => { const v = c.upper.reduce((a, q) => (y(q) > y(a) ? q : a)); return y(v) - line(UP, x(v)) }), low = columns.map((c) => { const v = c.lower.reduce((a, q) => (y(q) < y(a) ? q : a)); return y(v) - line(LOW, x(v)) })
    const open = Math.min(...columns[mid].lower.map(y)) - Math.max(...columns[mid].upper.map(y)), t = teethOf(rest.map((v, i) => v + residual[i])), edge = live[UPPER_ROW.edge * 3 + 1] + t.upper.edge - (rest[UPPER_ROW.edge * 3 + 1] + residual[UPPER_ROW.edge * 3 + 1])
    console.log(key, name, `gap ${open.toFixed(1)} of ${look.gap.toFixed(1)} px;`, 'mm', lipGaps(model, live).map((v) => (v * 1000).toFixed(1)).join(' '), '\n   upper off', up.map((v) => v.toFixed(1)).join(' '), '\n   lower off', low.map((v) => v.toFixed(1)).join(' '))
    console.log('   rest mm', lipGaps(model, rest.map((v, i) => v + residual[i])).map((v) => (v * 1000).toFixed(1)).join(' '), '\n   units', Object.entries(expression).filter(([u, v]) => /mouth|jaw/.test(u) && (v as number) > 0.03).map(([u, v]) => `${u.replace('mouth', 'm.')} ${(v as number).toFixed(2)}`).join(' '))
    const lip = Math.max(...columns[mid].lower.map((v) => live[v * 3 + 1])), top = Math.min(...columns[mid].upper.map((v) => live[v * 3 + 1])); console.log('   upper teeth end', ((edge - lip) * 1000).toFixed(1), 'mm above the lower lip; opening', ((top - lip) * 1000).toFixed(1), 'mm; nose moved', (residual[rim(2) * 3 + 1] * 1000).toFixed(1), 'teeth moved', (residual[UPPER_ROW.edge * 3 + 1] * 1000).toFixed(1), 'lower', (residual[LOWER_ROW.edge * 3 + 1] * 1000).toFixed(1))
  }
  console.log(key, `look: upper ${look.upper.toFixed(2)} lower ${look.lower.toFixed(2)}`); say('before', body.expression)
  partLips({ model, rest, residual, expression: body.expression, face, camera: body.camera, matrices, head, look }); say('parted', body.expression)
  const m = head * 16, v = rim(14), posed = body.own.posed, [u, a] = [1, 2].map((axis) => [0, 1, 2].reduce((s, c) => s + matrices[m + axis * 4 + c] * posed[v * 3 + c], 0)), tilt = Math.max(-1, Math.min(1, -u / a)); console.log('   tilt', tilt.toFixed(2))
  const next = settleMouth({ model, rest, residual, expression: body.expression, look, nose: rim(2), tilt }); say('settled', next)
  if (NAME) { const whole = deserialize(readFileSync(`${S}/lab/${FIT}shaped_${key}.bin`)) as any, live = model.express(rest.map((v, i) => v + residual[i]), next); whole.body.residual = residual; whole.body.expression = next; whole.body.own = { rest: Float32Array.from(rest, (v, i) => v + residual[i]), posed: skinPositions(live, model.skinBones, model.skinWeights, matrices) }; whole.body.points = whole.body.own.posed.slice(0, whole.body.points.length); writeFileSync(`${S}/lab/${NAME}_shaped_${key}.bin`, serialize(whole)) }
}
