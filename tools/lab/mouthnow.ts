/** mouthnow.ts keys...: how bright the teeth of finished scans would have to be (NAME, default n6): what was read, usual colours, the share against them without limits */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { settleLips } from '@/fit/lips'
import { lipGaps, teethOf } from '@/body/mouth'
import { readMouth } from '@/photo/teeth'
import { shade, least } from '@/bake/light'
import { MouthOpening } from '@/render/mouthLight'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const { NAME = 'n6' } = process.env, model = await loadBody(), f = (v: any) => '[' + Array.from(v as any, (x: number) => (+x).toFixed(3)).join(' ') + ']'
for (const key of process.argv.slice(2)) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${NAME}_${key}.bin`)) as any, image = raw(key), detail = { x: 0, y: 0, scale: 1, image } as any, r = (await loadReading(key)) as any
  const face = settleLips(r.face, detail), look = readMouth(face, detail)
  const rest = Float32Array.from(model.shape(scan.shape), (v, i) => v + (scan.residual[i] ?? 0)), live = model.express(rest.slice(), scan.expression)
  const lamp = [1, 1, 1]; shade(scan.light, 0, 0, 1, lamp); const real = lamp.map((v) => Math.max(least(scan.light), v))
  console.log(`\n${key}`, look ? `gap ${look.gap.toFixed(1)} px of the photo, upper ${look.upper.toFixed(2)} lower ${look.lower.toFixed(2)} teeth ${look.teeth && f(look.teeth)} dark ${look.dark && f(look.dark)}` : 'closed', 'lamp', f(real))
  console.log('  gaps mm', lipGaps(model, live).map((v) => (v * 1000).toFixed(1)).join(' '), 'deep', scan.shade?.deep && f(scan.shade.deep), 'mouth', f(scan.shade.mouth))
  if (!look) continue
  const rig = model.makeRig ? null : null
  const opening = new MouthOpening(model); opening.setBody(rest); opening.read(live)
  const usual = opening.colours(look); const o: any = opening, line = o.lines[o.lines.length >> 1]
  console.log('  usual teeth', f(usual.teeth), 'flesh', f(usual.flesh), 'share teeth', look.teeth && f(look.teeth.map((v, c) => v / (usual.teeth[c] * real[c]))), 'share dark', look.dark && f(look.dark.map((v, c) => v / (usual.flesh[c] * real[c]))))
  console.log('  lip edges mm: upper', ((line.top - o.rows.upper) * 1000).toFixed(1), 'above the edge of the upper teeth; lower lip', ((o.rows.upper - line.bottom) * 1000).toFixed(1), 'below it; teeth', ((line.topAt - o.rows.front) * 1000).toFixed(1), 'behind the upper lip,', ((line.bottomAt - o.rows.front) * 1000).toFixed(1), 'behind the lower one; light on teeth', opening.light([line.x, (line.top + line.bottom) / 2, o.rows.front], new Float32Array(1))[0].toFixed(2))
}
