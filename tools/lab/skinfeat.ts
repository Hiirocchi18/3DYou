/** skinfeat.ts: colour of the skin of everybody at several steps of brightness, and of everything as bright as it; → skinfeat.json */
import { linearToLab, luminance, byteToLinear } from '@/core/image'
import { cluster, measureLight, redTint } from '@/bake/light'
import { mini, minis } from './mini'
import { readFileSync, writeFileSync } from 'node:fs'
import { S } from './lib'
const eye = Object.fromEntries(readFileSync(`${S}/work/skin_labels.txt`, 'utf8').trim().split('\n').map((l) => l.split(' ')))
const all: any = {}
for (const key of minis()) {
  const view = mini(key), { size, normals: map, classes, image, matte: mask } = view
  const normals: number[] = [], colors: number[] = [], groups: number[] = [], features: number[] = [], cloths: number[] = []
  const px: number[][] = [], rest: number[][] = []
  for (let y = 0; y < size; y += 2) for (let x = 0; x < size; x += 2) {
    const i = y * size + x
    if (!image.data[i * 4 + 3]) continue
    const rgb = [0, 1, 2].map((c) => byteToLinear(image.data[i * 4 + c])), skin = classes.bodySkin.data[i] + classes.faceSkin.data[i], cloth = classes.clothes.data[i]
    const row = [luminance(rgb[0], rgb[1], rgb[2]), ...rgb]
    rest.push([...row, skin > 0.5 && mask.data[i] > 0.5 ? 1 : 0, classes.hair.data[i] > 0.5 && mask.data[i] > 0.5 ? 1 : 0])
    if (mask.data[i] >= 0.95 && map.data[i * 3 + 2] >= 0.3 && skin >= 0.9 && Math.max(...rgb) <= 0.95) px.push(row)
    if (x % 4 || y % 4 || mask.data[i] < 0.95 || map.data[i * 3 + 2] < 0.15 || (skin < 0.85 && cloth < 0.85)) continue
    if (skin <= cloth) { const sum = rgb[0] + rgb[1] + rgb[2] + 0.02; features.push(linearToLab(rgb[0], rgb[1], rgb[2])[0] * 0.18, (rgb[0] / sum) * 120, (rgb[2] / sum) * 120); cloths.push(groups.length) }
    normals.push(map.data[i * 3], map.data[i * 3 + 1], map.data[i * 3 + 2]); colors.push(...rgb); groups.push(0)
  }
  const found = cluster(features, cloths.length, 5); cloths.forEach((i, k) => (groups[i] = 1 + found.groups[k]))
  const m = measureLight({ normals, colors, groups, groupCount: 6 }), skin = groups.flatMap((g, i) => (g ? [] : colors.slice(i * 3, i * 3 + 3)))
  px.sort((a, b) => a[0] - b[0]); rest.sort((a, b) => a[0] - b[0])
  const mid = (l: number[], q = 0.5) => { const s = l.sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * q))] : 0 }
  const rg = (p: number[]) => Math.log((p[1] + 0.003) / (p[2] + 0.003)), gb = (p: number[]) => Math.log((p[2] + 0.003) / (p[3] + 0.003))
  const steps = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((q) => px.slice(Math.floor(px.length * (q - 0.05)), Math.ceil(px.length * (q + 0.05))))
  const level = mid(px.map((p) => p[0])), low = mid(px.map((p) => p[0]), 0.3)
  const alike = (y: number) => rest.filter((p) => p[0] < y * 1.5 && p[0] > y / 1.5)
  const tints = (list: number[][]) => [0.02, 0.05, 0.08, 0.15, 0.25, 0.5].map((q) => [mid(list.map(rg), q), mid(list.map(gb), q)])
  all[key] = { eye: +eye[key], usual: linearToLab(...m.albedo[0])[0], tint: redTint(view, skin), red: steps.map((s) => mid(s.map(rg))), warm: steps.map((s) => mid(s.map(gb))), y: steps.map((s) => mid(s.map((p) => p[0]))), count: px.length,
    all: tints(alike(level)), dark: tints(alike(low)), others: tints(alike(level).filter((p) => !p[4] && !p[5])), n: alike(level).length, o: alike(level).filter((p) => !p[4] && !p[5]).length }
}
writeFileSync(`${S}/lab/skinfeat.json`, JSON.stringify(all)); console.log(Object.keys(all).length)
