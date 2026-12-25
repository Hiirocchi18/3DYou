/** depthparts.ts [keys…]: how the depth of each skin comes about */
import { linearToLab, luminance, byteToLinear } from '@/core/image'
import { balance, clothedDepth, cluster, depthOf, measureLight, shade } from '@/bake/light'
import { mini, minis } from './mini'
import { readFileSync, writeFileSync } from 'node:fs'
const parts: any = {}
import { S } from './lib'
const eye = Object.fromEntries(readFileSync(`${S}/work/skin_labels.txt`, 'utf8').trim().split('\n').map((l) => l.split(' ')))
for (const key of process.argv.slice(2).length ? process.argv.slice(2) : minis()) {
  const view = mini(key), { size, normals: map, classes, image, matte: mask } = view
  const normals: number[] = [], colors: number[] = [], groups: number[] = [], features: number[] = [], cloths: number[] = []
  for (let y = 0; y < size; y += 4) for (let x = 0; x < size; x += 4) {
    const i = y * size + x
    if (mask.data[i] < 0.95 || map.data[i * 3 + 2] < 0.15) continue
    const skin = classes.bodySkin.data[i] + classes.faceSkin.data[i], cloth = classes.clothes.data[i]
    if (skin < 0.85 && cloth < 0.85) continue
    const rgb = [0, 1, 2].map((c) => byteToLinear(image.data[i * 4 + c]))
    if (skin <= cloth) { const sum = rgb[0] + rgb[1] + rgb[2] + 0.02; features.push(linearToLab(rgb[0], rgb[1], rgb[2])[0] * 0.18, (rgb[0] / sum) * 120, (rgb[2] / sum) * 120); cloths.push(groups.length) }
    normals.push(map.data[i * 3], map.data[i * 3 + 1], map.data[i * 3 + 2]); colors.push(...rgb); groups.push(0)
  }
  const found = cluster(features, cloths.length, 5); cloths.forEach((i, k) => (groups[i] = 1 + found.groups[k]))
  const m = measureLight({ normals, colors, groups, groupCount: 6 }), skin = groups.flatMap((g, i) => (g ? [] : colors.slice(i * 3, i * 3 + 3)))
  const sizes = new Uint32Array(6), burnt = new Float64Array(6)
  groups.forEach((g, i) => { sizes[g]++; if (Math.min(colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]) > 0.88) burnt[g]++ })
  const share = burnt.map((n, g) => n / Math.max(1, sizes[g])), usual = linearToLab(...m.albedo[0])[0], red = depthOf(skin, 0) / 0.75, depth = depthOf(skin, usual), end = clothedDepth(m, depth, sizes, share)
  const b = balance(m, end)
  let top = 0; const cloths2 = sizes.reduce((s, v, g) => s + (g ? v : 0), 0); b.albedo.forEach((own, g) => { if (g && sizes[g] >= Math.max(60, 0.04 * cloths2)) top = Math.max(top, Math.max(...own) * (1 + 0.35 * share[g])) })
  parts[key] = { usual, red, depth, end, top }
  console.log(key, 'eye', eye[key], '| usual', usual.toFixed(0).padStart(3), 'redness', red.toFixed(0).padStart(3), '→', depth.toFixed(0), 'clothes →', end.toFixed(0), '| skin', sizes[0], 'cloths', b.albedo.slice(1).map((c, g) => `${Math.max(...c).toFixed(2)}×${sizes[g + 1]}${share[g + 1] > 0.02 ? ' burnt ' + share[g + 1].toFixed(2) : ''}`).join(', '))
  void shade; void luminance
}
writeFileSync(`${S}/lab/parts.json`, JSON.stringify(parts))
