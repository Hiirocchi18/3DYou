/**
 * What the light of the photo does to each place of a garment, against the smooth light that the avatar is drawn in:
 * shadows of arms and bags, a lamp at the side, the glow of skin on white cotton. The own colours are free of it, and
 * in the photo's own light it is put back, so that the clothes look exactly as in the photo there.
 */
import { rgba, type Rgba } from '@/core/image'
import { rasterTriangles } from '@/core/raster'
import type { Shown } from './asShown'
import type { ClothesBake } from './clothes'
import { lightByte } from './lit'
import { blur, type Look } from './look'
import { between } from './sample'
import { grow } from './skin'

/** Side of a texel in texels of the colours. */
const COARSE = 4
/** Radii in cells within which the light of what is seen goes on. */
const REACH = [3, 12, 40]

/** Radii in cells within which the difference to the photo fades out. */
const BESIDE = [2, 9]

/** What the light does to most of a garment, in logs per channel. The hidden side takes it, or it would stand out. */
export function usualGlow(looks: Look[], garment: number): [number, number, number] {
  return [0, 1, 2].map((k) => {
    const list: number[] = []
    for (const { known, label, lit, drawn } of looks) for (let i = 0; i < known.length; i += 3) if (drawn && known[i] && label[i] === garment) list.push(Math.log(lit[i * 3 + k] / Math.max(0.02, drawn[i * 3 + k])))
    return Float64Array.from(list).sort()[list.length >> 1] ?? 0
  }) as [number, number, number]
}

/**
 * The factor per cell and channel, in logs. On the hidden side it becomes the usual one. Wherever the photo shows the
 * finished garment (`shown`), however little of its cloth could be used there, it leads to the colour in the photo.
 */
export function glowOf({ roll: { columns: W, rows: H }, known, label, lit, drawn, lab, torn }: Look, garment: number, usual: ArrayLike<number> = [0, 0, 0], shown: Shown | null = null): [Float32Array, Float32Array, Float32Array] | null {
  if (!drawn) return null
  const mask = Float32Array.from(known, (k, i) => (k && (label[i] === garment || torn?.[i] === garment + 1) ? 1 : 0))
  if (!mask.includes(1) && !shown) return null
  // a scarf on a jumper has light of its own, which says nothing about the jumper beside it
  const tone = [0, 1, 2].map((k) => Float64Array.from(lab.filter((_, o) => o % 3 === k && mask[(o - k) / 3] > 0)).sort())
  const usualLab = tone.map((list) => list[list.length >> 1])
  const plain = mask.map((m, i) => (m && Math.hypot(0.6 * (lab[i * 3] - usualLab[0]), lab[i * 3 + 1] - usualLab[1], lab[i * 3 + 2] - usualLab[2]) < 14 ? 1 : 0))
  const amounts = REACH.map((radius) => blur(plain, W, H, radius))
  const beside = shown && BESIDE.map((radius) => blur(shown.sure, W, H, radius))
  return [0, 1, 2].map((k) => {
    const own = mask.map((m, i) => (m ? Math.log(lit[i * 3 + k] / Math.max(0.02, drawn[i * 3 + k])) : 0))
    const sums = REACH.map((radius) => blur(own.map((v, i) => v * plain[i]), W, H, radius))
    const whole = own.map((v, i) => {
      if (mask[i]) return v
      let left = 1
      let sum = 0
      // what lies nearest counts most, and where nothing is near the light is the usual one
      REACH.forEach((_, n) => {
        const share = left * Math.min(1, amounts[n][i] * (n ? 6 : 3))
        if (share > 0) sum += (share * sums[n][i]) / amounts[n][i]
        left -= share
      })
      return sum + left * usual[k]
    })
    if (!shown || !beside) return blur(whole, W, H, 1)
    // the difference fades out beside the places that show it
    const off = whole.map((v, i) => (shown.sure[i] ? shown.light[i * 3 + k] - v : 0))
    const more = BESIDE.map((radius) => blur(off, W, H, radius))
    return whole.map((v, i) => {
      if (shown.sure[i]) return shown.light[i * 3 + k]
      const [near, wide] = [Math.min(1, 3 * beside[0][i]), Math.min(1, 2 * beside[1][i])]
      return v + (near ? (near * more[0][i]) / beside[0][i] : 0) + (wide ? ((1 - near) * wide * more[1][i]) / beside[1][i] : 0)
    })
  }) as [Float32Array, Float32Array, Float32Array]
}

/** Draws the factors on the texture of the garment. `mine` are the triangles of the shell that it uses. */
export function lightMap({ shell, unrolled, looks }: Pick<ClothesBake, 'shell' | 'unrolled' | 'looks'>, garment: number, mine: number[], triangles: Uint32Array, uv: Float32Array, wide: number, tall: number, shown: (Shown | null)[] = []): Rgba | null {
  const usual = usualGlow(looks, garment)
  const glows = looks.map((look, part) => glowOf(look, garment, usual, shown[part]))
  if (!glows.some(Boolean)) return null
  const [width, height] = [Math.max(4, Math.ceil(wide / COARSE)), Math.max(4, Math.ceil(tall / COARSE))]
  const { corners } = unrolled
  const out = rgba(width, height)
  out.data.fill(255)
  const plain = usual.map((v) => lightByte(Math.exp(v)))
  for (let i = 0; i < out.data.length; i += 4) for (let k = 0; k < 3; k++) out.data[i + k] = plain[k]
  const covered = new Uint8Array(width * height)
  rasterTriangles(uv.map((x, i) => (i % 2 ? (1 - x) * height : x * width)), 2, triangles, width, height, (pixel, n, b0, b1, b2) => {
    const t = mine[n]
    const part = shell.partOf[t]
    const glow = glows[part]
    covered[pixel] = 1
    if (!glow) {
      for (let k = 0; k < 3; k++) out.data[pixel * 4 + k] = plain[k]
      return
    }
    const { columns, rows } = looks[part].roll
    const c = b0 * corners[t * 6] + b1 * corners[t * 6 + 2] + b2 * corners[t * 6 + 4]
    const r = b0 * corners[t * 6 + 1] + b1 * corners[t * 6 + 3] + b2 * corners[t * 6 + 5]
    for (let k = 0; k < 3; k++) out.data[pixel * 4 + k] = lightByte(Math.exp(between(glow[k], columns, rows, c, r)))
  })
  grow(out, covered, 3)
  return out
}
