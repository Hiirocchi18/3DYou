/** armfit.ts prefix keys...: how far bare skin of the fitted body lies from the photo's outline, by body part, in millimetres (+ = photo reaches further out). Before and after hands were settled */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { Human, placeOf, project, skinPoints } from '@/fit/human'
import { averageShape } from '@/body/BodyModel'
import { BONES } from '@/body/skeleton'
import { projectPoints, renderDepth } from '@/core/raster'
import { samplePlane } from '@/core/image'
import { signedDistance } from '@/fit/evidence'
import { quadTriangles } from '@/fit/body'
import { loadBody, loadReading, S } from './lib'
const [prefix, ...keys] = process.argv.slice(2), model = await loadBody(), tris = quadTriangles(model.quads)
const main = (v: number) => { let b = 0, w = -1; for (let j = 0; j < 4; j++) if (model.skinWeights[v * 4 + j] > w) { w = model.skinWeights[v * 4 + j]; b = model.skinBones[v * 4 + j] } return b }
for (const key of keys) {
  const reading = await loadReading(key), fit = deserialize(readFileSync(`${S}/lab/${prefix === '-' ? '' : prefix}fit_${key}.bin`)), { camera, mask, x } = fit, state = fit.state, ppm = camera.focal / -state.world.p[0][2]
  const { crop, size, classes } = reading.body, view = { width: size, height: size, focal: (camera.focal * size) / (2 * crop.half), cx: ((camera.cx - crop.cx) / crop.half + 1) * 0.5 * size, cy: ((camera.cy - crop.cy) / crop.half + 1) * 0.5 * size }
  const metre = (size / (2 * crop.half)) * ppm, photo = signedDistance(mask)
  const states: [string, any][] = x ? [['before', new Human(model, averageShape(), {}).evaluate(x)], ['after', state]] : [['after', state]]
  for (const [name, st] of states) {
    const full = new Float32Array(13380 * 3); skinPoints(model.shape(st.shape), model.skinBones, model.skinWeights, st.matrices, full)
    const p = projectPoints(view, full), buffer = renderDepth(p, tris, size, size), own = signedDistance({ width: size, height: size, data: buffer.inverse.data.map((v: number) => (v > 0 ? 1 : 0)) })
    const parts: Record<string, number[]> = {}
    for (let v = 0; v < 13380; v++) { const [px, py] = [p[v * 3], p[v * 3 + 1]]; if (px < 8 || py < 8 || px > size - 8 || py > size - 8) continue
      const o = samplePlane(own, px, py); if (o < -1.2 || o > 1) continue
      // along the body's own outward direction to the photo's outline
      const d = (dx: number, dy: number) => samplePlane(own, px + dx, py + dy), gx = d(3, 0) - d(-3, 0), gy = d(0, 3) - d(0, -3), l = Math.hypot(gx, gy); if (l < 3) continue
      let found = NaN; const here = samplePlane(photo, px, py) > 0
      for (let s = 0; s <= 0.07 * metre; s += 0.5) { const t = here ? -s : s, now = samplePlane(photo, px + (gx / l) * t, py + (gy / l) * t) > 0; if (now !== here) { found = t; break } }
      if (Number.isNaN(found)) continue
      const ix = Math.round(px + (gx / l) * (found - 5)), iy = Math.round(py + (gy / l) * (found - 5)), i = iy * size + ix, skin = classes.bodySkin.data[i] + classes.faceSkin.data[i]; if (skin < 0.6) continue
      const px0 = crop.cx + ((px / size) * 2 - 1) * crop.half, py0 = crop.cy + ((py / size) * 2 - 1) * crop.half; if (px0 < 6 || py0 < 6 || px0 > camera.width - 6 || py0 > camera.height - 6) continue
      ;(parts[BONES[main(v)] ?? `twist${main(v)}`] ??= []).push((found / metre) * 1000) }
    const rms = (a: number[]) => Math.sqrt(a.reduce((s, d) => s + d * d, 0) / a.length)
    console.log(key, name, Object.entries(parts).filter(([, a]) => a.length > 7).map(([b, a]) => { a.sort((p, q) => p - q); return `${b} ${a[Math.floor(a.length * 0.1)].toFixed(0)}/${a[a.length >> 1].toFixed(0)}/${a[Math.floor(a.length * 0.9)].toFixed(0)} rms ${rms(a).toFixed(0)}` }).filter((s) => /arm|hand|twist|calf|thigh|foot|neck|clav/.test(s)).join(' | '))
    const marks = [[11, 'upperarm_l'], [13, 'lowerarm_l'], [15, 'hand_l'], [12, 'upperarm_r'], [14, 'lowerarm_r'], [16, 'hand_r']] as const
    console.log('   joints minus landmarks (mm right, down):', marks.map(([id, place]) => { const [u, v] = project(camera, placeOf(st as any, place)); return `${place} ${(((u - reading.pose[id].x) / ppm) * 1000).toFixed(0)},${(((v - reading.pose[id].y) / ppm) * 1000).toFixed(0)}` }).join(' | '))
  }
}
