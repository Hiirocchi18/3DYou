/** eyepix.ts key eye(0 right, 1 left): pixel values around an iris, against the light on the skin: brightness, and blue over red */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { lightOn, shade } from '@/bake/light'
import { Shot } from '@/bake/shot'
import { skinPositions, triangulate } from '@/core/mesh'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const model = await loadBody(), triangles = triangulate(model.quads), key = process.argv[2], eye = +process.argv[3]
const reading = await loadReading(key); const d: any = (reading.detail = { x: 0, y: 0, scale: 1, image: raw(key) })
const fit = deserialize(readFileSync(`${S}/lab/fit_${key}.bin`)), rest = model.shape(fit.state.shape).slice()
const posed = skinPositions(model.express(rest, fit.expression), model.skinBones, model.skinWeights, fit.state.matrices)
const light = lightOn(reading.body, fit.mask).light, shot = new Shot(d, fit.camera, reading, posed.slice(0, 13380 * 3), triangles as any)
const p = reading.face!.points, c = eye ? 473 : 468, cx = p[c * 3], cy = p[c * 3 + 1], lamp = [1, 1, 1], rgb = [0, 0, 0]; shade(light, 0, 0, 1, lamp)
console.log(key, 'iris at', cx.toFixed(1), cy.toFixed(1), 'lamp', lamp.map((v) => v.toFixed(2)).join(' '))
const rows: string[][] = [[], []]
for (let y = -6; y <= 6; y++) { const a: string[] = [], b: string[] = []
  for (let x = -8; x <= 8; x++) { shot.color(Math.floor(cx) + x + 0.5, Math.floor(cy) + y + 0.5, rgb); const q = rgb.map((v, i) => v / lamp[i]); a.push(String(Math.round(1000 * (0.2126 * q[0] + 0.7152 * q[1] + 0.0722 * q[2]))).padStart(4)); b.push((q[2] / q[0]).toFixed(2).padStart(5)) }
  rows[0].push(a.join('')); rows[1].push(b.join('')) }
for (let i = 0; i < 13; i++) console.log(rows[0][i], ' |', rows[1][i])
