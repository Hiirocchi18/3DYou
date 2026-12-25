/** skinrule.ts [keys…]: own colour of everybody's skin by the rules of ROOT, and what the photo said before the limits */
import { linearToLab } from '@/core/image'
import { lightOn, hueOfSkin } from '@/bake/light'
import { byteToLinear, luminance } from '@/core/image'
import { mini, minis } from './mini'
import { readFileSync } from 'node:fs'
import { S } from './lib'
import type { Vec3 } from '@/core/vec'
const eye = Object.fromEntries(readFileSync(`${S}/work/skin_labels.txt`, 'utf8').trim().split('\n').map((l) => l.split(' ')))
const enc = (v: number) => Math.round(255 * Math.max(0, Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)))
const keys = process.argv.slice(2).length ? process.argv.slice(2) : minis()
let sum = 0, n = 0
const out: any[] = []
for (const key of keys) {
  const view = mini(key), p = lightOn(view, view.matte), own = p.albedo[0], [l, a, b] = linearToLab(...own)
  const skin: number[] = []
  const { size, classes, image, normals: map } = view
  for (let y = 0; y < size; y += 4) for (let x = 0; x < size; x += 4) { const i = y * size + x; if (view.matte.data[i] < 0.95 || map.data[i * 3 + 2] < 0.15 || classes.bodySkin.data[i] + classes.faceSkin.data[i] < 0.85) continue; for (let c = 0; c < 3; c++) skin.push(byteToLinear(image.data[i * 4 + c])) }
  const h = hueOfSkin(skin)
  const level = h ? luminance(...own) / luminance(...h) : 0, raw = h ? linearToLab(h[0] * level, h[1] * level, h[2] * level) : [0, 0, 0]
  const L = p.onSkin
  out.push({ key, eye: +eye[key], l }); sum += (l - eye[key]) ** 2; n++
  console.log(key, 'eye', eye[key], 'L', l.toFixed(0), `(${(l - eye[key] > 0 ? '+' : '') + (l - eye[key]).toFixed(0)})`.padStart(5), 'a b', a.toFixed(0).padStart(3), b.toFixed(0).padStart(3), 'C', Math.hypot(a, b).toFixed(0), 'hue', ((Math.atan2(b, a) * 180) / Math.PI).toFixed(0), '| photo says C', Math.hypot(raw[1], raw[2]).toFixed(0).padStart(3), 'hue', ((Math.atan2(raw[2], raw[1]) * 180) / Math.PI).toFixed(0).padStart(4), h ? '' : '(no middle tones)', '| light on skin', [L[0], L[1], L[2]].map((v) => v.toFixed(2)).join(' '), 'on clothes', [p.light[0], p.light[1], p.light[2]].map((v) => v.toFixed(2)).join(' '), '| sRGB', own.map(enc).join(' '))
}
console.log('rms', Math.sqrt(sum / n).toFixed(1))
