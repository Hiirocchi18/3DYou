/** irisat.ts keys: how far the unmixing moves each iris from where the network saw it (pixels, and share of the radius), with the opening */
import { existsSync, readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { lightOn, shade } from '@/bake/light'
import { Shot } from '@/bake/shot'
import { skinPositions, triangulate } from '@/core/mesh'
import { OPENINGS } from '@/fit/skin'
import { unmixEye } from '@/scan/unmix'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const model = await loadBody(), triangles = triangulate(model.quads)
for (const key of process.argv.slice(2)) {
  if (!existsSync(`${S}/lab/fit_${key}.bin`)) continue
  const reading = await loadReading(key); const d: any = (reading.detail = { x: 0, y: 0, scale: 1, image: raw(key) })
  const fit = deserialize(readFileSync(`${S}/lab/fit_${key}.bin`)), rest = model.shape(fit.state.shape).slice()
  const posed = skinPositions(model.express(rest, fit.expression), model.skinBones, model.skinWeights, fit.state.matrices)
  const light = lightOn(reading.body, fit.mask).light, shot = new Shot(d, fit.camera, reading, posed.slice(0, 13380 * 3), triangles as any)
  const p = reading.face!.points, at = (i: number): [number, number] => [p[i * 3], p[i * 3 + 1]], lamp = [1, 1, 1]; shade(light, 0, 0, 1, lamp)
  const W = [0.56, 0.52, 0.49], O = [0.52, 0.46, 0.42], usual: any = { white: lamp.map((l, c) => l * O[c] * W[c]), iris: lamp.map((l, c) => l * O[c] * [0.105, 0.047, 0.02][c]), pupil: lamp.map((l, c) => l * O[c] * 0.004) }, out: string[] = []
  for (const [e, [c, a, b]] of [[468, 469, 471], [473, 474, 476]].entries()) {
    const A = at(a), B = at(b), C = at(c), r = Math.hypot(A[0] - B[0], A[1] - B[1]) / 2, t = [0, 0, 0], ring = OPENINGS[e].map(at), ys = ring.map((q) => q[1])
    const g = unmixEye((x, y) => [...(shot.color(x, y, t), t)] as any, { opening: ring, iris: C, radius: r }, usual)
    out.push(`${e ? 'l' : 'r'} r ${r.toFixed(1)} moved ${((g.at[0] - C[0]) / r).toFixed(2)} ${((g.at[1] - C[1]) / r).toFixed(2)} err ${g.error.toFixed(3)} blur ${g.blur} | iris from top of opening ${((C[1] - Math.min(...ys)) / r).toFixed(2)} from bottom ${((Math.max(...ys) - C[1]) / r).toFixed(2)}`)
  }
  console.log(key, out.join('  ||  '))
}
