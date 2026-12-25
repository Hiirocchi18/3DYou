/** redsteps.ts [keys…]: redness of the face alone in five steps of brightness (dark to bright), and how it changes; against the lightness by eye */
import { linearToLab, luminance, byteToLinear } from '@/core/image'
import { mini, minis } from './mini'
import { readFileSync } from 'node:fs'
import { S } from './lib'
const eye = Object.fromEntries(readFileSync(`${S}/work/skin_labels.txt`, 'utf8').trim().split('\n').map((l) => l.split(' ')))
const rows: any[] = []
for (const key of process.argv.slice(2).length ? process.argv.slice(2) : minis()) {
  const { size, normals: map, classes, image, matte: mask } = mini(key), px: number[][] = []
  for (let y = 0; y < size; y += 2) for (let x = 0; x < size; x += 2) {
    const i = y * size + x
    if (mask.data[i] < 0.95 || map.data[i * 3 + 2] < 0.3 || classes.bodySkin.data[i] + classes.faceSkin.data[i] < 0.9) continue
    const [r, g, b] = [0, 1, 2].map((c) => byteToLinear(image.data[i * 4 + c]))
    if (Math.max(r, g, b) > 0.95) continue
    px.push([luminance(r, g, b), Math.log((r + 0.003) / (g + 0.003)), Math.log((g + 0.003) / (b + 0.003))])
  }
  px.sort((a, b) => a[0] - b[0])
  const mid = (l: number[]) => l.sort((a, b) => a - b)[l.length >> 1], steps = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map((q) => px.slice(Math.floor(px.length * q), Math.floor(px.length * (q + 0.12))))
  const red = steps.map((s) => mid(s.map((p) => p[1]))), warm = steps.map((s) => mid(s.map((p) => p[2]))), Y = steps.map((s) => mid(s.map((p) => p[0])))
  rows.push({ key, eye: +eye[key], red, warm, L: Y.map((v) => linearToLab(v, v, v)[0]), slope: (red[1] - red[5]) / Math.log(Y[5] / Y[1]) })
}
rows.sort((a, b) => a.eye - b.eye)
for (const r of rows) console.log(r.key, 'eye', r.eye, '| L', r.L.map((v: number) => v.toFixed(0).padStart(3)).join(''), '| red', r.red.map((v: number) => v.toFixed(2)).join(' '), '| warm', r.warm.map((v: number) => v.toFixed(2)).join(' '), '| slope', r.slope.toFixed(2))
