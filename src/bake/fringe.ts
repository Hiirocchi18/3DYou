/**
 * In a photo the edge of a person is a few pixels wide, in which they mix with what is behind them: the lens, the camera
 * and every reduction of the picture blur it a little. There the surface turns away from the camera, so that few pixels
 * cover a wide strip of the avatar: a yellow line down both sleeves of somebody in front of a yellow wall.
 */
import { byteToLinear, distanceTo, linearToLab, plane, type Plane } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import type { View } from '@/photo/types'

/** Pixels of the photo from the outline in which colours can be mixed, and where the pure ones begin: inside, and outside. */
const WIDE = 6
const PURE = 7
const OUT = 3
/** Least difference (Lab) between the person and what is behind them that anybody would notice. */
const APART = 14
/** Shares of the background between which a pixel loses its worth. */
const MIXED = [0.05, 0.18] as const

type Rgb = [number, number, number]

/** How much of each pixel's worth is lost to the background, 0 to 1. `border` is the distance of the pixels inside to the outline. */
export function fringeOf({ crop, size, image, matte }: Pick<View, 'crop' | 'size' | 'image' | 'matte'>, border: Plane): Plane {
  const out = plane(size, size)
  if (image.width !== size) return out
  const unit = size / (2 * crop.half)
  const beyond = distanceTo(matte, 0.5)
  const depth = (i: number) => Math.min(border.data[i], 1e4) - Math.min(beyond.data[i], 1e4)
  const linear = Float32Array.from({ length: 256 }, (_, v) => byteToLinear(v))
  /** Usual colour a few steps along a line, from the places that `fits` allows. */
  const along = (x: number, y: number, dx: number, dy: number, from: number, fits: (i: number) => boolean): Rgb | null => {
    const sum: Rgb = [0, 0, 0]
    let n = 0
    for (let step = 0; step < 4; step++)
      for (let side = -2; side <= 2; side += 2) {
        const d = from + step * Math.max(1, unit)
        const [u, v] = [Math.round(x + dx * d - dy * side), Math.round(y + dy * d + dx * side)]
        if (u < 0 || v < 0 || u >= size || v >= size) continue
        const i = v * size + u
        if (!fits(i)) continue
        for (let c = 0; c < 3; c++) sum[c] += linear[image.data[i * 4 + c]]
        n++
      }
    return n < 4 ? null : [sum[0] / n, sum[1] / n, sum[2] / n]
  }
  for (let y = 2; y < size - 2; y++)
    for (let x = 2; x < size - 2; x++) {
      const i = y * size + x
      if (!(border.data[i] > 0 && border.data[i] < WIDE * unit)) continue
      // straight away from the outline
      let [dx, dy] = [depth(i + 2) - depth(i - 2), depth(i + 2 * size) - depth(i - 2 * size)]
      const l = Math.hypot(dx, dy)
      if (l < 0.5) continue
      dx /= l
      dy /= l
      const here = border.data[i]
      const own = along(x, y, dx, dy, PURE * unit - here, (j) => border.data[j] > 0.7 * PURE * unit)
      const wall = own && along(x, y, -dx, -dy, here + OUT * unit, (j) => matte.data[j] < 0.1 && beyond.data[j] > 0.6 * OUT * unit)
      if (own && wall) out.data[i] = smoothstep(MIXED[0], MIXED[1], mixture([0, 1, 2].map((c) => linear[image.data[i * 4 + c]]) as Rgb, own, wall))
    }
  return out
}

/** Share of the background in a colour (linear) between the own one and that of the wall behind. */
export function mixture(seen: Rgb, own: Rgb, wall: Rgb): number {
  const [a, b] = [linearToLab(...own), linearToLab(...wall)]
  const lighter = Math.max(0, b[0] - a[0])
  if (Math.hypot(b[1] - a[1], b[2] - a[2], 0.6 * lighter) < APART) return 0
  const way = wall.map((v, c) => v - own[c])
  const t = way.reduce((sum, v, c) => sum + v * (seen[c] - own[c]), 0) / way.reduce((sum, v) => sum + v * v, 0)
  if (!(t > 0)) return 0
  const mixed = own.map((v, c) => v + Math.min(1, t) * way[c])
  // folds and shade change the lightness of the cloth, but not its hue
  const hue = (rgb: number[]) => rgb.map((v) => v / Math.max(1e-4, rgb[0] + rgb[1] + rgb[2]))
  const [h0, h1, h2] = [own, seen, mixed].map(hue)
  const expected = h2.map((v, c) => v - h0[c])
  const shift = expected.reduce((sum, v, c) => sum + v * (h1[c] - h0[c]), 0) / Math.max(1e-9, expected.reduce((sum, v) => sum + v * v, 0))
  const tinted = Math.hypot(...expected) > 0.012
  if (tinted ? shift < 0.4 : lighter < APART / 0.6) return 0
  return Math.min(1, t)
}
