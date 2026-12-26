/** skinraw.ts keys...: skin in the photo: percentiles of its brightness (linear), colour of the middle, redness, tint, light on it, and what each step says about its depth */
import { byteToLinear, linearToLab } from '@/core/image'
import { depthOf, lightOn, redTint, shade } from '@/bake/light'
import { loadReading } from './lib'
for (const key of process.argv.slice(2)) try {
  const r = (await loadReading(key)) as any, view = r.body, mask = view.matte, m = lightOn(view, mask, null), L = (c: any) => linearToLab(c[0], c[1], c[2])[0], { size, normals: map, classes, image } = view, skin: number[] = [], lit = [0, 0, 0], lights: number[] = [], face: number[][] = []
  for (let y = 0; y < size; y += 4) for (let x = 0; x < size; x += 4) { const i = y * size + x; if (mask.data[i] < 0.95 || map.data[i * 3 + 2] < 0.15 || classes.bodySkin.data[i] + classes.faceSkin.data[i] < 0.85) continue
    const rgb = [0, 1, 2].map((c) => byteToLinear(image.data[i * 4 + c])); skin.push(...rgb); shade(m.onSkin, map.data[i * 3], map.data[i * 3 + 1], map.data[i * 3 + 2], lit); lights.push(lit[1]); if (classes.faceSkin.data[i] > 0.7) face.push(rgb) }
  const lum = Array.from({ length: skin.length / 3 }, (_, i) => 0.2126 * skin[i * 3] + 0.7152 * skin[i * 3 + 1] + 0.0722 * skin[i * 3 + 2]).sort((a, b) => a - b), at = (q: number) => lum[Math.floor(q * (lum.length - 1))].toFixed(3)
  const byte = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)), mid = [0, 1, 2].map((c) => byte(face.map((f) => f[c]).sort((a, b) => a - b)[face.length >> 1] ?? 0))
  const tint = redTint(view, skin); lights.sort((a, b) => a - b)
  console.log(key, 'skin samples', lum.length, 'brightness p20/50/80', at(0.2), at(0.5), at(0.8), 'face sRGB', mid.join(','), '| tint', tint.toFixed(2), 'by redness alone', depthOf(skin, 50, tint).toFixed(0), '(usual 50)', 'end L', L(m.albedo[0]).toFixed(0), 'light p50', lights[lights.length >> 1]?.toFixed(2))
} catch (e: any) { console.log(key, String(e.message).slice(0, 80)) }
