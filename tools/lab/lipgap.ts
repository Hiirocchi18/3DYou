/** lipgap.ts name keys... : millimetres between the lips across the mouth, without and with the expression of the photo */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { averageShape } from '@/body/BodyModel'
import { loadBody, S } from './lib'
const [name, ...keys] = process.argv.slice(2), model = await loadBody()
const UP = [191, 80, 81, 82, 13, 312, 311, 310, 415], LOW = [95, 88, 178, 87, 14, 317, 402, 318, 324]
const y = (p: Float32Array, id: number, c = 1) => [0, 1, 2].reduce((s, k) => s + model.faceWeights[id * 3 + k] * p[model.faceIds[id * 3 + k] * 3 + c], 0)
const line = (p: Float32Array) => UP.map((u, i) => ((y(p, u) - y(p, LOW[i])) * 1000).toFixed(1).padStart(5)).join('')
const avg = model.shape(averageShape()); console.log('average  ', line(avg), ' depth', ((y(avg, 13, 2) - y(avg, 14, 2)) * 1000).toFixed(1))
for (const key of keys) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)) as any
  const rest = model.shape(scan.shape).map((v, i) => v + (scan.residual[i] ?? 0)), posed = model.express(rest.slice(), scan.expression)
  const e = Object.entries(scan.expression).filter(([u, v]) => /mouth|jaw/.test(u) && Math.abs(v as number) > 0.05).map(([u, v]) => `${u.replace('mouth', 'm.')} ${(v as number).toFixed(2)}`).join(' ')
  console.log(key, 'neutral', line(rest), '\n    photo  ', line(posed), '  ', e)
}
