/** mouthfit.ts name keys... : settleMouth on stored scans: gaps between the lips (mm) without and with expression, before and after; expression; teeth. SAVE=new writes <new>_<key>.pack */
import { readFileSync, writeFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { averageShape } from '@/body/BodyModel'
import { settleMouth } from '@/fit/mouth'
import { lipGaps, teethAt } from '@/body/mouth'
import { settleLips } from '@/fit/lips'
import { readMouth } from '@/photo/teeth'
import { packScan } from '@/project/scan'
import { shade, least } from '@/bake/light'
import { MouthOpening } from '@/render/mouthLight'
import { inMouth } from '@/scan/colours'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const [name, ...keys] = process.argv.slice(2), model = await loadBody()
const mm = (l: number[]) => l.map((v) => (v * 1000).toFixed(1).padStart(5)).join(''), avg = model.shape(averageShape())
const flat = (p: any) => mm(lipGaps(model, p, [0]))
console.log('average', mm(lipGaps(model, avg)), '\n  level', flat(avg))
const best = [0, 1, 2], rim = (id: number) => model.faceIds[id * 3 + best.reduce((a, k) => (model.faceWeights[id * 3 + k] > model.faceWeights[id * 3 + a] ? k : a), 0)]
const units = (e: any) => Object.entries(e).filter(([u, v]) => /mouth|jaw/.test(u) && Math.abs(v as number) > 0.03).map(([u, v]) => `${u.replace('mouth', 'm.')} ${(v as number).toFixed(2)}`).join(' ')
for (const key of keys) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)) as any, image = raw(key), detail = { x: 0, y: 0, scale: 1, image } as any, r = (await loadReading(key)) as any
  const face = settleLips(r.face, detail), look = readMouth(face, detail), rest = model.shape(scan.shape), residual = scan.residual.slice(), sum = (e: any) => { const p = rest.map((v: number, i: number) => v + residual[i]); return e ? model.express(p, e) : p }
  console.log(`\n${key}`, look ? `open ${look.gap.toFixed(1)} px, upper ${look.upper.toFixed(2)} lower ${look.lower.toFixed(2)}` : 'closed', '\n  before: neutral', mm(lipGaps(model, sum(null))), '\n          photo  ', mm(lipGaps(model, sum(scan.expression))), ' ', units(scan.expression), '\n    level ', flat(sum(scan.expression)))
  const t = Date.now(), next = settleMouth({ model, rest, residual, expression: scan.expression, look, nose: rim(2) }), took = Date.now() - t
  const photo = sum(next), teeth = teethAt(photo), g = lipGaps(model, photo), nt = teethAt(sum(null))
  console.log('  after:  neutral', mm(lipGaps(model, sum(null))), '\n    level ', flat(photo), '\n          photo  ', mm(g), ' ', units(next), `\n  teeth moved ${((residual[15069 * 3 + 1] - scan.residual[15069 * 3 + 1]) * 1000).toFixed(1)} / ${((residual[15010 * 3 + 1] - scan.residual[15010 * 3 + 1]) * 1000).toFixed(1)} mm up, ${((residual[15069 * 3 + 2] - scan.residual[15069 * 3 + 2]) * 1000).toFixed(1)} mm forward`, took, 'ms')
  const rest2 = Float32Array.from(rest, (v, i) => v + residual[i]), lamp = [1, 1, 1]; shade(scan.light, 0, 0, 1, lamp); const opening = new MouthOpening(model); opening.setBody(rest2); opening.read(model.express(rest2.slice(), next)); const usual = look ? opening.colours(look) : null
  const inside: any = inMouth(look && usual ? { look, usual } : null, lamp.map((v) => Math.max(least(scan.light), v))); console.log('  usual', usual && JSON.stringify(usual, (_, v) => typeof v === 'number' ? +v.toFixed(3) : v), 'inside', JSON.stringify(inside, (_, v) => typeof v === 'number' ? +v.toFixed(2) : v))
  if (process.env.SAVE) writeFileSync(`${S}/lab/${process.env.SAVE}_${key}.pack`, await packScan({ ...scan, residual, expression: next, shade: { ...scan.shade, ...inside } }))
}
