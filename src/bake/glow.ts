/**
 * What the light of the photo does to each place of a garment, against the smooth light that the avatar is drawn in:
 * shadows of arms and bags, a lamp at the side, the glow of skin on white cotton. The own colours are free of it, and
 * in the photo's own light it is put back, so that the clothes look exactly as in the photo there.
 */
import { rgba, type Rgba } from '@/core/image'
import { rasterTriangles } from '@/core/raster'
import { atEnd, type Shown } from './asShown'
import type { ClothesBake } from './clothes'
import { lightByte } from './lit'
import { blur, type Look } from './look'
import { between } from './sample'
import { grow } from './skin'
import { plainCells, spreadLight, usualLab } from './spread'

/** Side of a texel in texels of the colours. */
const COARSE = 4
/** Radii in cells within which the difference to the photo fades out: of anything, and of plain cloth. */
const BESIDE = [2, 7]

/** What the light does to most of a garment, in logs per channel. The hidden side takes it, or it would stand out. */
export function usualGlow(looks: Look[], garment: number): [number, number, number] {
  return [0, 1, 2].map((k) => {
    const list: number[] = []
    for (const { known, label, lit, drawn } of looks) for (let i = 0; i < known.length; i += 3) if (drawn && known[i] && label[i] === garment) list.push(Math.log(lit[i * 3 + k] / Math.max(0.02, drawn[i * 3 + k])))
    return Float64Array.from(list).sort()[list.length >> 1] ?? 0
  }) as [number, number, number]
}

/** Rows from the end of a roll within which a whole cell is looked for. */
const DEEP = 8

/**
 * The factor per cell and channel, in logs. Wherever the photo shows the finished garment (`shown`), however little of
 * its cloth could be used there, it leads to the colour in the photo. Elsewhere it is the light that spread there (`wide`).
 */
export function glowOf({ roll: { columns: W, rows: H, triangle, near: beside }, known, label, lit, drawn, lab, mixed, torn }: Look, garment: number, usual: number[], shown: Shown | null, wide: Float32Array): [Float32Array, Float32Array, Float32Array] | null {
  if (!drawn || known.length < 2) return null
  const mask = Float32Array.from(known, (k, i) => (k && (label[i] === garment || torn?.[i] === garment + 1) ? 1 : 0))
  const whole = [0, 1, 2].map((k) => mask.map((m, i) => (m ? Math.log(lit[i * 3 + k] / Math.max(0.02, drawn[i * 3 + k])) : wide[i * 3 + k])))
  if (!shown) return whole.map((map) => blur(map, W, H, 1)) as [Float32Array, Float32Array, Float32Array]
  // a scarf on a jumper has light of its own, which says nothing about the jumper beside it
  const plain = plainCells({ lab, known, label, mixed }, garment, usual)
  const sides = [shown.sure, plain.map((p, i) => p * shown.sure[i])].map((cells, n) => ({ cells, radius: BESIDE[n], amount: blur(cells, W, H, BESIDE[n]) }))
  // the ragged end of a roll has cells without cloth, and between them and the last ones the light would fail
  const filled = (map: Float32Array) => map.map((v, i) => (triangle[i] < 0 && beside[i] >= 0 ? map[beside[i]] : v))
  // and the last cells themselves are cut by the mesh: they take the light of the first whole one in their column
  const whence = Int32Array.from(triangle, (t, i) => {
    if (t < 0 || shown.sure[i] || !atEnd(triangle, i, W)) return i
    for (let d = W; d <= DEEP * W; d += W) for (const j of [i - d, i + d]) if (shown.sure[j]) return j
    return i
  })
  return whole.map((map, k) => {
    const more = sides.map(({ cells, radius }) => blur(map.map((v, i) => (cells[i] ? shown.light[i * 3 + k] - v : 0)), W, H, radius))
    return filled(map.map((v, i) => {
      if (shown.sure[whence[i]]) return shown.light[whence[i] * 3 + k]
      const [near, far] = [Math.min(1, 3 * sides[0].amount[i]), Math.min(1, 2 * sides[1].amount[i])]
      return v + (near ? (near * more[0][i]) / sides[0].amount[i] : 0) + (far ? ((1 - near) * far * more[1][i]) / sides[1].amount[i] : 0)
    }))
  }) as [Float32Array, Float32Array, Float32Array]
}

/** Draws the factors on the texture of the garment. `mine` are the triangles of the shell that it uses. */
export function lightMap(input: Pick<ClothesBake, 'shell' | 'unrolled' | 'looks' | 'body'>, garment: number, mine: number[], triangles: Uint32Array, uv: Float32Array, wide: number, tall: number, shown: (Shown | null)[] = []): Rgba | null {
  const { shell, unrolled, looks } = input
  if (!looks.some(({ drawn }) => drawn)) return null
  const usual = usualGlow(looks, garment)
  const colour = usualLab(looks, garment)
  const spread = spreadLight(input, garment, usual, shown)
  const glows = looks.map((look, part) => glowOf(look, garment, colour, shown[part] ?? null, spread[part]))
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
