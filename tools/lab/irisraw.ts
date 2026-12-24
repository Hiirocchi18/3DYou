/** irisraw.ts out.png keys...: both eyes of the photos at the same size of iris, and the colours of iris and white as the photo has them (sRGB bytes), as measured and as stored */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { lightOn, shade } from '@/bake/light'
import { Shot } from '@/bake/shot'
import { linearToSrgb } from '@/core/image'
import { skinPositions, triangulate } from '@/core/mesh'
import { OPENINGS } from '@/fit/skin'
import { unmixEye, lightEyes } from '@/scan/unmix'
import { loadBody, loadReading, S, png } from './lib'
import { raw } from './stage'
const [out, ...keys] = process.argv.slice(2), model = await loadBody(), triangles = triangulate(model.quads)
const CW = 300, CH = 170, R = 52, sheet = new Uint8ClampedArray(CW * 2 * CH * keys.length * 3)
const srgb = (v: any) => Array.from(v as number[]).map((x) => Math.round(255 * linearToSrgb(Math.max(0, Math.min(1, x))))).join(' ')
for (const [row, key] of keys.entries()) {
  if (!existsSync(`${S}/lab/fit_${key}.bin`)) { console.log(key, 'no fit'); continue }
  const reading = await loadReading(key); const d: any = (reading.detail = { x: 0, y: 0, scale: 1, image: raw(key) })
  const fit = deserialize(readFileSync(`${S}/lab/fit_${key}.bin`)), rest = model.shape(fit.state.shape).slice()
  const posed = skinPositions(model.express(rest, fit.expression), model.skinBones, model.skinWeights, fit.state.matrices)
  const light = lightOn(reading.body, fit.mask).light, shot = new Shot(d, fit.camera, reading, posed.slice(0, 13380 * 3), triangles as any)
  const p = reading.face!.points, at = (i: number): [number, number] => [p[i * 3], p[i * 3 + 1]], lamp = [1, 1, 1]; shade(light, 0, 0, 1, lamp)
  const W = [0.56, 0.52, 0.49], O = [0.52, 0.46, 0.42], usual: any = { white: lamp.map((l, c) => l * O[c] * W[c]), iris: lamp.map((l, c) => l * O[c] * [0.105, 0.047, 0.02][c]), pupil: lamp.map((l, c) => l * O[c] * 0.004) }
  const line: string[] = []
  for (const [e, [c, a, b]] of [[468, 469, 471], [473, 474, 476]].entries()) {
    const A = at(a), B = at(b), C = at(c), r = Math.hypot(A[0] - B[0], A[1] - B[1]) / 2, t = [0, 0, 0], ring = OPENINGS[e].map(at)
    const g = unmixEye((x, y) => [...(shot.color(x, y, t), t)] as any, { opening: ring, iris: C, radius: r }, usual)
    const cool = lightEyes(g.iris, g.white), s = g.settle(1 - cool)
    const inRing = (x: number, y: number) => { let odd = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [ax, ay] = ring[i], [bx, by] = ring[j]; if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd } return odd }
    const seen: number[][] = []
    for (let y = Math.floor(C[1] - r); y <= C[1] + r; y++) for (let x = Math.floor(C[0] - r); x <= C[0] + r; x++) { const q = Math.hypot(x + 0.5 - g.at[0], y + 0.5 - g.at[1]) / r; if (q > 0.45 && q < 0.8 && inRing(x + 0.5, y + 0.5)) { shot.color(x + 0.5, y + 0.5, t); seen.push([...t]) } }
    const rank = seen.sort((u, v) => u[0] + u[1] + u[2] - v[0] - v[1] - v[2]), pick = (f: number) => rank.length ? rank[Math.floor(f * (rank.length - 1))] : [0, 0, 0]
    line.push(`${e ? 'l' : 'r'} r ${r.toFixed(1)} blur ${g.blur} cool ${cool.toFixed(2)} raw10 ${srgb(pick(0.1))} raw50 ${srgb(pick(0.5))} raw90 ${srgb(pick(0.9))} | white ${srgb(g.white)} plain ${srgb(g.iris)} settled ${srgb(s.iris)}`)
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { shot.color(C[0] + ((x - CW / 2) / R) * r, C[1] + ((y - CH / 2) / R) * r, t); for (let k = 0; k < 3; k++) sheet[((row * CH + y) * CW * 2 + e * CW + x) * 3 + k] = 255 * linearToSrgb(Math.max(0, Math.min(1, t[k]))) }
  }
  const file = `${S}/lab/qa_${key}.bin`, stored = existsSync(file) ? (deserialize(readFileSync(file)) as any).scan.eyes.iris : null
  console.log(key, line.join('\n    '), '\n    stored', stored ? srgb(stored) : '-')
}
png(out, CW * 2, CH * keys.length, sheet as any, 3)
