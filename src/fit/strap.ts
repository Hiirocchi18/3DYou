/**
 * The strap of a bag. The networks name the bag itself, but its strap across the chest counts as cloth and would leave a dark
 * smear there. It is one narrow line in the colour of the bag that goes up from it to the shoulder, maybe below a hand or hair.
 */
import { linearToLab, srgbToLinear } from '@/core/image'
import type { View } from '@/photo/types'

/** Widest strap, and the shortest piece of it that proves one, in metres. */
const WIDE = 0.045
const LONG = 0.1
/** How far to the side of the bag it may begin, and how far away cloth tells its own colour. */
const ASIDE = 0.1
const NEAR = 0.1
/** Share of the line on cloth that has to look like the bag, and how different from the cloth that is. */
const WHOLE = 0.75
const CLEAR = 16

const apart = (lab: Float32Array, i: number, b: ArrayLike<number>) => Math.hypot((lab[i * 3] - b[0]) * 0.5, lab[i * 3 + 1] - b[1], lab[i * 3 + 2] - b[2])

/**
 * Pixels of the strap above a thing with the pixels `bag` and the usual colour `own` (Lab). `top` is the highest row in which a strap
 * can lie, `scale` pixels per metre.
 */
export function strapAbove({ size, image, classes: { clothes, other, bodySkin, faceSkin, hair } }: Pick<View, 'size' | 'image' | 'classes'>, bag: number[], own: number[], top: number, scale: number): number[] {
  let [first, left, right] = [size, size, 0]
  for (const i of bag) {
    first = Math.min(first, (i / size) | 0)
    left = Math.min(left, i % size)
    right = Math.max(right, i % size)
  }
  const side = Math.round(ASIDE * scale)
  const rows = first - Math.max(0, Math.round(top))
  if (rows < LONG * scale) return []
  // it may lean to the middle of the body by as much as it goes up
  const [x0, x1] = [Math.max(1, left - side - (rows >> 1)), Math.min(size - 2, right + side + (rows >> 1))]
  const W = x1 - x0 + 1
  const score = new Float32Array(rows * W).fill(-1e6)
  const from = new Int8Array(rows * W)
  /** 1 like the bag on cloth, 2 cloth, 0 what may hide a strap. */
  const kind = new Uint8Array(rows * W)
  const lab = new Float32Array(W * 3)
  const wide = Math.max(2, Math.round(WIDE * scale))
  const reach = Math.round(NEAR * scale)
  let best = [0, -1]
  for (let r = 0; r < rows; r++) {
    const row = (first - 1 - r) * size + x0
    const worn = (x: number) => clothes.data[row + x] + other.data[row + x] > 0.5
    for (let x = 0; x < W; x++) {
      const [a, b, c] = [0, 1, 2].map((k) => srgbToLinear(image.data[(row + x) * 4 + k] / 255))
      lab.set(linearToLab(a, b, c), x * 3)
    }
    // the cloth beside every place, in steps, because it changes slowly
    const step = Math.max(1, reach >> 2)
    const usual: (number[] | null)[] = []
    for (let x = 0; x < W + step; x += step) {
      const some: number[] = []
      for (let q = Math.max(0, x - reach); q < Math.min(W, x + reach); q += 2) if (worn(q)) some.push(q)
      usual.push(some.length < 8 ? null : [0, 1, 2].map((k) => some.map((q) => lab[q * 3 + k]).sort((p, q) => p - q)[some.length >> 1]))
    }
    for (let x = 0; x < W; x++) {
      const i = r * W + x
      const cloth = usual[Math.round(x / step)]
      const covered = bodySkin.data[row + x] + faceSkin.data[row + x] > 0.4 || hair.data[row + x] > 0.4
      if (covered) kind[i] = 0
      else if (!worn(x) || !cloth) kind[i] = 3
      else kind[i] = apart(lab, x, own) < 0.6 * apart(lab, x, cloth) && apart(lab, x, cloth) > CLEAR * 0.6 ? 1 : 2
      const gain = [-0.15, 1, -2, -3][kind[i]]
      let most = r === 0 && x + x0 > left - side && x + x0 < right + side ? 0 : -1e6
      if (r > 0)
        for (let d = -1; d <= 1; d++) {
          const j = x + d < 0 || x + d >= W ? -1 : (r - 1) * W + x + d
          // straight lines first
          const value = j < 0 ? -1e6 : score[j] - (d ? 0.05 : 0)
          if (value > most) [most, from[i]] = [value, d]
        }
      score[i] = most + gain
      if (score[i] > best[0]) best = [score[i], i]
    }
  }
  if (best[1] < 0) return []
  const line: number[] = []
  for (let i = best[1]; ; i += from[i] - W) {
    line.push(i)
    if (i < W) break
  }
  const seen = line.filter((i) => kind[i] === 1 || kind[i] === 2)
  const like = seen.filter((i) => kind[i] === 1)
  if (like.length < LONG * scale || like.length < WHOLE * seen.length) return []
  // everything around the line that looks like it, as long as that is narrow
  const out: number[] = []
  let broad = 0
  for (const i of like) {
    const start = i - (i % W)
    let [a, b] = [i, i]
    while (a > start && kind[a - 1] === 1) a--
    while (b < start + W - 1 && kind[b + 1] === 1) b++
    if (b - a >= wide) broad++
    else for (let j = a; j <= b; j++) out.push((first - 1 - ((j / W) | 0)) * size + x0 + (j % W))
  }
  return broad > 0.3 * like.length ? [] : out
}
