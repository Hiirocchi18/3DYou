/**
 * The darkest that a photo can show. Film looks, haze and stray light lay the same faint light over the whole picture, often
 * a brown or a blue one. Skin hardly changes by it, but a dark iris or a black lash is no longer dark.
 */
import { byteToLinear, luminance, type Rgba } from '@/core/image'
import { lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'

/** So many places of the photo are looked at, each the mean of a few pixels, because noise reaches below any black. */
const PLACES = 250_000
const PIXELS = 3
/** Shares of the picture that count as its blacks: the darkest of all, and what comes next. */
const DARKEST = 0.0005
const NEXT = 0.003
/**
 * A look that lifts the black cuts everything below it off, and both are the same. Where the second share is brighter than the
 * first by the last of these factors, the darkest thing in the photo may as well be a dark thing.
 */
const CUT = [1.08, 1.5]
const TAKEN = { cut: 0.92, open: 0.45 }
/** No photo has more light than this on its blacks. */
const MOST = 0.015

/** Linear light that lies over everything in a photo. */
export function blackOf({ width, height, data }: Rgba): Vec3 {
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / PLACES)))
  const places: Vec3[] = []
  for (let y = 0; y + PIXELS <= height; y += step)
    for (let x = 0; x + PIXELS <= width; x += step) {
      const sum: Vec3 = [0, 0, 0]
      let clear = 0
      for (let j = 0; j < PIXELS; j++)
        for (let i = 0; i < PIXELS; i++) {
          const o = ((y + j) * width + x + i) * 4
          if (data[o + 3] < 255) clear++
          for (let c = 0; c < 3; c++) sum[c] += byteToLinear(data[o + c]) / PIXELS ** 2
        }
      // a cut-out person has no blacks around them
      if (!clear) places.push(sum)
    }
  if (places.length < 1000) return [0, 0, 0]
  const level = Float32Array.from(places, (p) => luminance(...p))
  const order = level.slice().sort()
  const [a, b] = [order[Math.ceil(places.length * DARKEST)], order[Math.ceil(places.length * NEXT)]]
  const mean = (from: number, to: number): Vec3 => {
    const sum: Vec3 = [0, 0, 0]
    let count = 0
    places.forEach((p, i) => {
      if (level[i] < from || level[i] > to) return
      count++
      for (let c = 0; c < 3; c++) sum[c] += p[c]
    })
    return sum.map((v) => v / Math.max(1, count)) as Vec3
  }
  const [darkest, next] = [mean(0, a), mean(a, b)]
  const dark = luminance(...darkest)
  if (dark < 1e-4) return [0, 0, 0]
  const taken = lerp(TAKEN.cut, TAKEN.open, smoothstep(CUT[0], CUT[1], luminance(...next) / dark)) * Math.min(1, MOST / dark)
  return darkest.map((v) => v * taken) as Vec3
}
