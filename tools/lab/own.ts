/** own.ts name key X,Y ...: own colour, light and the photo at places of fmsheet's 700 px picture of the face map (box 0.75,0.39,0.99,0.63) */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { hueOf, ofBytes } from '@/bake/shadows'
import { linear } from '@/bake/texels'
import { luminance } from '@/core/image'
import { S } from './lib'
const [name, key, ...places] = process.argv.slice(2)
const { scan } = deserialize(readFileSync(`${S}/lab/${name}_${key}.bin`)) as any
const { color, extra, normal } = scan.body, n = color.width
const skin = scan.tones.skin
const [w0, r0] = hueOf(skin), l0 = Math.log(luminance(skin[0], skin[1], skin[2]))
for (const p of places) {
  const [X, Y] = p.split(',').map(Number)
  const x = Math.round(0.75 * n + (Y / 700) * 0.24 * n), y = Math.round(0.39 * n + (1 - X / 700) * 0.24 * n)
  const o = (y * n + x) * 4
  const c = [0, 1, 2].map((k) => linear[color.data[o + k]])
  const [w, r] = hueOf(c)
  const s = ofBytes(extra.data[o + 2], extra.data[o + 3], normal.data[o + 3])
  console.log(p, 'own', [0, 1, 2].map((k) => color.data[o + k]).join(' '), `L ${(Math.log(luminance(c[0], c[1], c[2])) - l0).toFixed(2)} warm ${(w - w0).toFixed(2)} rosy ${(r - r0).toFixed(2)} | share ${s.share.toFixed(3)} warm ${s.warm.toFixed(2)} rosy ${s.rosy.toFixed(2)} | shine ${((extra.data[o] / 255) ** 2).toFixed(3)} known ${extra.data[o + 1]} cover ${color.data[o + 3]}`)
}
