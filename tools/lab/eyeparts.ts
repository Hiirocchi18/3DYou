/** eyeparts.ts keys...: what the unmixing says about each eye, against the light on the skin: white, iris, lashes, skin above and below. */
import { existsSync, readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { lightOn, shade } from '@/bake/light'
import { Shot } from '@/bake/shot'
import { luminance } from '@/core/image'
import { skinPositions, triangulate } from '@/core/mesh'
import { OPENINGS } from '@/fit/skin'
import { unmixEye } from '@/scan/unmix'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
;(globalThis as any).EYES = true
const model = await loadBody(), triangles = triangulate(model.quads)
for (const key of process.argv.slice(2)) {
  if (!existsSync(`${S}/lab/fit_${key}.bin`)) { console.log(key, 'no fit'); continue }
  const reading = await loadReading(key); const d: any = (reading.detail = { x: 0, y: 0, scale: 1, image: raw(key) })
  const fit = deserialize(readFileSync(`${S}/lab/fit_${key}.bin`)), rest = model.shape(fit.state.shape).slice()
  const posed = skinPositions(model.express(rest, fit.expression), model.skinBones, model.skinWeights, fit.state.matrices)
  const measured = lightOn(reading.body, fit.mask), light = measured.light, shot = new Shot(d, fit.camera, reading, posed.slice(0, 13380 * 3), triangles as any)
  const p = reading.face!.points, at = (id: number): [number, number] => [(p[id * 3] - d.x) * d.scale, (p[id * 3 + 1] - d.y) * d.scale]
  const lamp = [1, 1, 1]; shade(light, 0, 0, 1, lamp)
  const L = (v: number[]) => luminance(v[0], v[1], v[2]), W = [0.56, 0.52, 0.49], rgb = [0, 0, 0], skin = L(measured.albedo.map((v: number, c: number) => v * lamp[c]))
  const usual: any = { white: lamp.map((l, c) => l * [0.72, 0.69, 0.66][c] * W[c]), iris: lamp.map((l, c) => l * 0.7 * [0.105, 0.047, 0.02][c]), pupil: lamp.map((l) => l * 0.004) }
  for (const [c, side, k] of [[468, [469, 471], 0], [473, [474, 476], 1]] as const) {
    const [a, b] = side.map(at), radius = Math.hypot(a[0] - b[0], a[1] - b[1]) / 2, opening = OPENINGS[k].map(at)
    const t0 = performance.now(), e = unmixEye((x, y) => [...(shot.color(x, y, rgb), rgb)] as any, { opening, iris: at(c), radius }, usual), ms = (performance.now() - t0).toFixed(0)
    const ys = opening.map((q) => q[1]), high = (Math.max(...ys) - Math.min(...ys)) / radius
    const f = (v: number[]) => v.map((x) => x.toFixed(2)).join('/')
    const g = e.glint ? `at ${f(e.glint.at)} power/white ${f(e.glint.power.map((v, i) => v / lamp[i] / W[i] / radius ** 2))} of r2` : 'none'
    console.log(key, k ? 'left ' : 'right', `r ${radius.toFixed(1)} open ${high.toFixed(2)} blur ${e.blur} err ${e.error.toFixed(3)} ${ms} ms | white ${f(e.white.map((v, i) => v / lamp[i] / W[i]))} | iris ${f(e.iris.map((v, i) => (10 * v) / lamp[i]))}e-1 | pupil ${e.aperture} | glint ${g} | lashes/above ${(L(e.lashes) / L(e.above)).toFixed(2)}`)
  }
}
