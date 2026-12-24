/** lipfit.ts keys...: pixels between the inner edges of the lips of the mesh and the landmarks, from corner to corner, after the face fit and after the surface step. FIT=prefix_ */
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { lipsOf } from '@/body/mouth'
import { skinPositions } from '@/core/mesh'
import { projectPoints } from '@/core/raster'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const model = await loadBody(), { columns } = lipsOf(model)
const UP = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308], LOW = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308]
for (const key of process.argv.slice(2)) {
  const reading = await loadReading(key); reading.detail = { x: 0, y: 0, scale: 1, image: raw(key) } as any
  const b: any = new ScanBuilder({ model, suit: null as any, skins: [], loadSkin: null as any }, reading, { height: null, frame: null }), own = b.fit.bind(b), file = `${S}/lab/${process.env.FIT}fit_${key}.bin`
  let fit: any; b.fit = () => (fit = process.env.FRESH !== '1' && existsSync(file) ? deserialize(readFileSync(file)) : own()); const leaning = b.leaning.bind(b); b.leaning = (f: any, l: any) => (fit = leaning(f, l))
  b.shape(marksOf(reading).tapes); writeFileSync(file, serialize(fit))
  const face = b.reading.face, line = (ids: number[], x: number) => { for (let i = 1; i < ids.length; i++) { const [x0, y0, x1, y1] = [face.points[ids[i - 1] * 3], face.points[ids[i - 1] * 3 + 1], face.points[ids[i] * 3], face.points[ids[i] * 3 + 1]]; if ((x - x0) * (x - x1) <= 0 && x0 !== x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0) } return NaN }
  const say = (name: string, posed: Float32Array) => {
    const view = projectPoints(b.body.camera, posed), y = (v: number) => view[v * 3 + 1], x = (v: number) => view[v * 3]
    const up = columns.map((c) => { const v = c.upper.reduce((a, q) => (y(q) > y(a) ? q : a)); return y(v) - line(UP, x(v)) }), low = columns.map((c) => { const v = c.lower.reduce((a, q) => (y(q) < y(a) ? q : a)); return y(v) - line(LOW, x(v)) })
    const mid = columns.length >> 1, open = Math.max(...columns[mid].upper.map(y)) - Math.min(...columns[mid].lower.map(y))
    const mm = (posed[columns[mid].upper[0] * 3 + 2] * -1000) / b.body.camera.focal
    console.log(key, name, `(1 px = ${mm.toFixed(2)} mm, gap mesh ${(-open).toFixed(1)} px, marks ${(line(LOW, face.points[13 * 3]) - face.points[13 * 3 + 1]).toFixed(1)} px)`, '\n   upper', up.map((v) => v.toFixed(1)).join(' '), '\n   lower', low.map((v) => v.toFixed(1)).join(' '))
  }
  const rest = model.shape(fit.state.shape).map((v: number, i: number) => v + fit.offsets[i])
  say('fitted ', skinPositions(model.express(rest.slice(), fit.expression), model.skinBones, model.skinWeights, fit.state.matrices))
  say('surface', b.body.own.posed)
}
