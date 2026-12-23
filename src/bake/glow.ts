/**
 * What the light of the photo does to each place of a garment, against the smooth light that the avatar is drawn in:
 * shadows of arms and bags, a lamp at the side, the glow of skin on white cotton. The own colours are free of it, and
 * in the photo's own light it is put back, so that the clothes look exactly as in the photo there.
 */
import { rgba, type Rgba } from '@/core/image'
import { rasterTriangles } from '@/core/raster'
import type { ClothesBake } from './clothes'
import { lightByte } from './lit'
import { blur, type Look } from './look'
import { between } from './sample'
import { grow } from './skin'

/** Side of a texel in texels of the colours. */
const COARSE = 4
/** Radii in cells within which the light of what is seen goes on. */
const REACH = [3, 12, 40]

/** The factor per cell and channel, in logs. On the hidden side it fades out, because nothing is known there. */
export function glowOf({ roll: { columns: W, rows: H }, known, label, lit, drawn }: Look, garment: number): [Float32Array, Float32Array, Float32Array] | null {
  if (!drawn) return null
  const mask = Float32Array.from(known, (k, i) => (k && label[i] === garment ? 1 : 0))
  if (!mask.includes(1)) return null
  const amounts = REACH.map((radius) => blur(mask, W, H, radius))
  return [0, 1, 2].map((k) => {
    const own = mask.map((m, i) => (m ? Math.log(lit[i * 3 + k] / Math.max(0.02, drawn[i * 3 + k])) : 0))
    const sums = REACH.map((radius) => blur(own, W, H, radius))
    const whole = own.map((v, i) => {
      if (mask[i]) return v
      let left = 1
      let sum = 0
      // what lies nearest counts most, and where nothing is near the light is as usual
      REACH.forEach((_, n) => {
        const share = left * Math.min(1, amounts[n][i] * (n ? 6 : 3))
        if (share > 0) sum += (share * sums[n][i]) / amounts[n][i]
        left -= share
      })
      return sum
    })
    return blur(whole, W, H, 1)
  }) as [Float32Array, Float32Array, Float32Array]
}

/** Draws the factors on the texture of the garment. `mine` are the triangles of the shell that it uses. */
export function lightMap({ shell, unrolled, looks }: Pick<ClothesBake, 'shell' | 'unrolled' | 'looks'>, garment: number, mine: number[], triangles: Uint32Array, uv: Float32Array, wide: number, tall: number): Rgba | null {
  const glows = looks.map((look) => glowOf(look, garment))
  if (!glows.some(Boolean)) return null
  const [width, height] = [Math.max(4, Math.ceil(wide / COARSE)), Math.max(4, Math.ceil(tall / COARSE))]
  const { corners } = unrolled
  const out = rgba(width, height)
  out.data.fill(255)
  const plain = lightByte(1)
  for (let i = 0; i < out.data.length; i += 4) out.data[i] = out.data[i + 1] = out.data[i + 2] = plain
  const covered = new Uint8Array(width * height)
  rasterTriangles(uv.map((x, i) => (i % 2 ? (1 - x) * height : x * width)), 2, triangles, width, height, (pixel, n, b0, b1, b2) => {
    const t = mine[n]
    const part = shell.partOf[t]
    const glow = glows[part]
    covered[pixel] = 1
    if (!glow) return
    const { columns, rows } = looks[part].roll
    const c = b0 * corners[t * 6] + b1 * corners[t * 6 + 2] + b2 * corners[t * 6 + 4]
    const r = b0 * corners[t * 6 + 1] + b1 * corners[t * 6 + 3] + b2 * corners[t * 6 + 5]
    for (let k = 0; k < 3; k++) out.data[pixel * 4 + k] = lightByte(Math.exp(between(glow[k], columns, rows, c, r)))
  })
  grow(out, covered, 3)
  return out
}
