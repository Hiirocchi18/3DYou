/**
 * Where the lips part. The face landmarks sometimes take the wet, shining part of full lips for an open mouth, and then
 * the avatar shows its teeth where the person has closed lips. The pixels know better: at the end of a lip its colour
 * changes, so an edge that the landmarks claim has to be seen. If there is none, but one nearer to the other lip, the
 * landmarks are moved there. Around closed lips the landmarks always leave a little gap. Those lips meet in the dark line
 * between them. In a smile the landmarks run over the upper teeth, although lips and teeth can be told apart. And lips that
 * are slightly parted leave less of a gap than the landmarks say.
 */
import type { Expression } from '@/body/BodyModel'
import type { FaceUnit } from '@/body/sliders'
import { byteToLinear, luminance } from '@/core/image'
import { clamp, lerp } from '@/core/linalg'
import type { Detail, FaceResult } from '@/photo/types'

/** Edges of both lips from corner to corner. */
const OUTER_UP = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291]
const INNER_UP = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308]
const INNER_LOW = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308]
const OUTER_LOW = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291]
/** Units that part the lips. */
const PARTING: FaceUnit[] = ['jawOpen', 'mouthUpperUpLeft', 'mouthUpperUpRight', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthFunnel']
/** Narrower mouths in pixels are left as they are. */
const LEAST = 14
/** Gaps between the lips below so many pixels are none. */
const THIN = 1.6
const COLUMNS = 41
/** Teeth are so much less red than the lip before them, and at most this much darker, as logs. */
const PALER = 0.25
const DARKER = 0.25
/** A gap between lips is at most so bright against them, and teeth are so much less red than lips and gap, as a log. */
const GLOOM = 0.5
const PALE = 0.2
/** Lips that end closer to their landmarks than this, in pixels, are left where they are. */
const NEAR = 0.4
/** How different colours are that count as one step: brightness, redness and warmth, each as logs. */
const STEP = [0.6, 0.3, 0.3]

type Point = [number, number]
type Feature = [number, number, number]

/** Height of a line across the mouth at a column. */
function heightAt(line: Point[], s: number): number {
  let k = 1
  while (k < line.length - 1 && line[k][0] < s) k++
  const [[s0, t0], [s1, t1]] = [line[k - 1], line[k]]
  return lerp(t0, t1, clamp((s - s0) / (s1 - s0 || 1), 0, 1))
}

/** Redness of the mixture of two colours, half and half. */
function redHalfway(...colors: number[][]): number {
  const [red, green] = colors.reduce(([r, g], [bright, redness, warmth]) => {
    const own = Math.exp(bright) / (0.2126 * Math.exp(redness) + 0.7152 + 0.0722 * Math.exp(-warmth))
    return [r + Math.sqrt(own * Math.exp(redness)), g + Math.sqrt(own)]
  }, [0, 0])
  return 2 * Math.log(red / green)
}

const apart = (a: Feature, b: Feature) => Math.hypot((a[0] - b[0]) / STEP[0], (a[1] - b[1]) / STEP[1], (a[2] - b[2]) / STEP[2])
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1]

/** Lets every value be the median of itself and its neighbours, and then smooths a little. */
function calm(list: number[]): number[] {
  const steady = list.map((_, i) => middle(list.slice(Math.max(0, i - 3), i + 4)))
  return steady.map((_, i) => {
    const part = steady.slice(Math.max(0, i - 2), i + 3)
    return part.reduce((a, b) => a + b, 0) / part.length
  })
}

export function settleLips(face: FaceResult, { image, x: left, y: top, scale }: Detail): FaceResult {
  const { points } = face
  const at = (id: number): Point => [(points[id * 3] - left) * scale, (points[id * 3 + 1] - top) * scale]
  const [a, b] = [at(61), at(291)]
  const width = Math.hypot(b[0] - a[0], b[1] - a[1])
  if (width < LEAST) return face
  // across the mouth in shares of its width, and down in pixels
  const along: Point = [(b[0] - a[0]) / width, (b[1] - a[1]) / width]
  const sign = Math.sign(along[0] * (at(17)[1] - at(0)[1]) - along[1] * (at(17)[0] - at(0)[0])) || 1
  const down: Point = [-along[1] * sign, along[0] * sign]
  const flat = (id: number): Point => {
    const [x, y] = at(id)
    return [((x - a[0]) * along[0] + (y - a[1]) * along[1]) / width, (x - a[0]) * down[0] + (y - a[1]) * down[1]]
  }
  const lines = [OUTER_UP, INNER_UP, INNER_LOW, OUTER_LOW].map((ids) => ids.map(flat))
  const { width: w, height: h, data } = image
  const linear = (x: number, y: number, c: number) => byteToLinear(data[(clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)) * 4 + c])
  const look = (s: number, t: number): Feature => {
    const x = a[0] + along[0] * s * width + down[0] * t - 0.5
    const y = a[1] + along[1] * s * width + down[1] * t - 0.5
    const [i, j] = [Math.floor(x), Math.floor(y)]
    const [u, v] = [x - i, y - j]
    const rgb = [0, 1, 2].map((c) => (linear(i, j, c) * (1 - u) + linear(i + 1, j, c) * u) * (1 - v) + (linear(i, j + 1, c) * (1 - u) + linear(i + 1, j + 1, c) * u) * v + 0.004)
    return [Math.log(luminance(rgb[0], rgb[1], rgb[2])), Math.log(rgb[0] / rgb[1]), Math.log(rgb[1] / rgb[2])]
  }

  const step = Math.max(0.5, width / 160)
  const band = Math.max(3, Math.round(Math.max(1.5, width * 0.05) / step))
  const columns = Array.from({ length: COLUMNS }, (_, k) => {
    const s = 0.12 + (0.76 * k) / (COLUMNS - 1)
    const [from, up, low, to] = lines.map((line) => heightAt(line, s))
    const row = Array.from({ length: Math.max(2, Math.ceil((to - from) / step) + 1) }, (_, i) => look(s, from + i * step))
    return { s, from, up: (up - from) / step, low: (low - from) / step, row }
  })
  const claimed = middle(columns.map((c) => c.low - c.up)) * step

  /** The line between closed lips: the darkest way from one side to the other near a line that is roughly right. */
  const seamNear = (line: number[]) => {
    const reach = Math.max(2, Math.round((width * 0.05) / step))
    const ways = columns.map(({ row }, k) => {
      const bright = middle(row.map((f) => f[0]))
      return Array.from({ length: 2 * reach + 1 }, (_, i) => {
        const at = line[k] + i - reach
        return row[clamp(Math.round(at), 0, row.length - 1)][0] - bright + 0.5 * ((i - reach) / reach) ** 2
      })
    })
    const cost = [ways[0]]
    const from: number[][] = []
    for (let k = 1; k < ways.length; k++) {
      const before = cost[k - 1]
      from.push(ways[k].map((_, i) => [i - 2, i - 1, i + 1, i + 2].reduce((best, j) => (j >= 0 && j < before.length && before[j] + 0.12 * Math.abs(j - i) < before[best] + 0.12 * Math.abs(best - i) ? j : best), i)))
      cost.push(ways[k].map((v, i) => v + before[from[k - 1][i]] + 0.12 * Math.abs(from[k - 1][i] - i)))
    }
    let i = cost[cost.length - 1].reduce((best, v, j, all) => (v < all[best] ? j : best), 0)
    const path = [i]
    for (let k = from.length - 1; k >= 0; k--) path.unshift((i = from[k][i]))
    return calm(path.map((v, k) => line[k] + v - reach))
  }

  /** Colours of a lip between two shares of its height. */
  const lip = (upper: boolean) =>
    columns.flatMap(({ s, up, low, row }) =>
      row.flatMap((f, i) => {
        const d = upper ? 1 - i / Math.max(1, up) : (i - low) / Math.max(1, row.length - 1 - low)
        return d > 0.12 && d < 0.7 ? [{ s, f }] : []
      }),
    )
  /**
   * Finds the end of one lip in every column, going from where the landmarks see it towards the other lip: the strongest
   * edge that is reached through nothing but colours of this lip.
   */
  const ends = (upper: boolean, until: (k: number) => number) => {
    const known = lip(upper)
    return columns.map(({ s, up, low, row }, k) => {
      const start = upper ? up : low
      const way = upper ? 1 : -1
      const near = known.filter((p) => Math.abs(p.s - s) < 0.2)
      const like = (f: Feature) => near.filter((p) => apart(p.f, f) < 0.8).length > near.length * 0.04
      const mean = (from: number, to: number): Feature => {
        const part = row.slice(Math.max(0, Math.round(Math.min(from, to))), Math.max(1, Math.round(Math.max(from, to))))
        return [0, 1, 2].map((c) => (part.length ? part.reduce((sum, f) => sum + f[c], 0) / part.length : 0)) as Feature
      }
      // the change of colour from this lip to what lies beyond
      const edge = (i: number) => apart(mean(i, i - way * band), mean(i, i + way * band))
      let [best, place, strange] = [-Infinity, start, 0]
      for (let i = start - way * 2; way * (until(k) - i) > 0; i += way) {
        if (way * (i - start) > 0 && !like(row[clamp(Math.round(i), 0, row.length - 1)])) strange++
        const score = edge(i) - strange * 1.5 - (0.25 * Math.abs(i - start)) / band
        if (score > best) [best, place] = [score, i]
      }
      return place
    })
  }
  /** Edges of both lips in every column, and the height of the opening in pixels. Null where the landmarks are right. */
  const settled = (): { ups: number[]; lows: number[]; found: number } | null => {
    // a gap this thin is the shadow between closed lips
    if (claimed < Math.max(THIN, width * 0.03)) {
      const seam = seamNear(columns.map((c) => (c.up + c.low) / 2))
      return { ups: seam, lows: seam, found: 0 }
    }
    let lows = calm(ends(false, (k) => columns[k].up))
    let ups = calm(ends(true, (k) => lows[k]))
    const height = () => middle(lows.map((v, k) => Math.max(0, v - ups[k]))) * step
    // what the landmarks say stands unless it is clearly wrong
    if (claimed - height() < Math.max(1, claimed * 0.3)) return null

    // the edge that was found can be one of a highlight: between the lips it is dark, or there are teeth
    const bodies = [...lip(true), ...lip(false)]
    const gaps = columns.map(({ s, row }, k): Point => {
      const near = bodies.filter((p) => Math.abs(p.s - s) < 0.2).map((p) => p.f)
      const [bright, red] = [middle(near.map((f) => f[0])), middle(near.map((f) => f[1]))]
      const [from, to] = [clamp(Math.round(ups[k]), 0, row.length - 1), clamp(Math.round(lows[k]), 0, row.length - 1)]
      const between = row.slice(from, to + 1)
      if (between.length < 2 || between.filter((f) => f[1] < red - 0.35 && f[0] > bright - 0.7).length > between.length * 0.3) return [ups[k], lows[k]]
      const seam = between.reduce((best, f, i) => (f[0] < between[best][0] ? i : best), 0)
      let [first, last] = [seam, seam]
      while (first > 0 && between[first - 1][0] < bright - 0.6) first--
      while (last < between.length - 1 && between[last + 1][0] < bright - 0.6) last++
      return [from + first, from + last]
    })
    ups = calm(gaps.map((gap) => gap[0]))
    lows = calm(gaps.map((gap) => gap[1]))
    const found = height()
    if (found >= Math.max(THIN, width * 0.05)) return { ups, lows, found }
    const seam = seamNear(lows.map((v, k) => (v + ups[k]) / 2))
    return { ups: seam, lows: seam, found: 0 }
  }
  /**
   * How far inside its landmarks a lip ends, as a share of the opening: where the colour is half that of the lip and half that
   * of the teeth behind it, mixed as in the blur of a photo. Zero without teeth.
   */
  const beside = (upper: boolean): number => {
    const found = columns.flatMap(({ s, up, low, row }) => {
      const gap = low - up
      if (s < 0.25 || s > 0.75 || gap < 4) return []
      const at = (d: number, k: number) => {
        const x = clamp(upper ? up + d : low - d, 0, row.length - 1)
        const i = Math.min(row.length - 2, Math.floor(x))
        return lerp(row[i][k], row[i + 1][k], x - i)
      }
      const steps = (from: number, to: number) => Array.from({ length: Math.ceil((to - from) * 2) + 1 }, (_, i) => from + i / 2)
      const peak = steps(-0.3 * gap, 0.15 * gap).reduce((best, d) => (at(d, 1) > at(best, 1) ? d : best))
      const inside = steps(0.15 * gap, 0.5 * gap)
      const lip = [0, 1, 2].map((k) => at(peak, k))
      const teeth = [0, 1, 2].map((k) => middle(inside.map((d) => at(d, k))))
      if (lip[1] - teeth[1] < PALER || teeth[0] < lip[0] - DARKER) return []
      const half = redHalfway(lip, teeth)
      const end = steps(peak, 0.4 * gap).find((d) => at(d, 1) < half)
      return end === undefined ? [] : [(end - 0.25) / gap]
    })
    return found.length < 8 ? 0 : middle(found)
  }
  /** Both edges of a smile. The landmarks are right about most open mouths, but not to a pixel where teeth begin. */
  const smile = (): { ups: number[]; lows: number[]; found: number } | null => {
    if (claimed < Math.max(THIN, width * 0.03)) return null
    const [top, bottom] = [beside(true), beside(false)]
    if (Math.max(Math.abs(top), Math.abs(bottom)) * claimed < NEAR) return null
    const share = 1 - top - bottom
    return share < 0.3 ? null : { ups: columns.map((c) => Math.max(c.up * 0.3, c.up + top * (c.low - c.up))), lows: columns.map((c) => c.low - bottom * (c.low - c.up)), found: claimed * share }
  }
  /**
   * Both edges of an opening in which it is only dark. The upper lip hangs lower than the landmarks have it, and towards the
   * corners there is less between the lips. A lip ends where it is half as dark as the gap. It never ends further out than
   * its landmarks: the rims of lips that turn inwards are in the shade, too.
   */
  const shade = (): { ups: number[]; lows: number[]; found: number } | null => {
    if (claimed < Math.max(THIN, width * 0.03)) return null
    const light = (row: Feature[], at: number) => {
      const x = clamp(at, 0, row.length - 1.001)
      const i = Math.floor(x)
      return lerp(Math.exp(row[i][0]), Math.exp(row[i + 1][0]), x - i)
    }
    const red = (row: Feature[], at: number) => row[clamp(Math.round(at), 0, row.length - 1)][1]
    const range = (from: number, to: number) => Array.from({ length: Math.max(1, Math.round((to - from) * 2) + 1) }, (_, i) => from + i / 2)
    const seen = columns.map(({ up, low, row }) => {
      const gap = low - up
      if (gap < 3) return null
      const darkest = range(up, low).reduce((best, at) => (light(row, at) < light(row, best) ? at : best))
      const dark = light(row, darkest)
      const ends = [-1, 1].map((way) => {
        const start = way < 0 ? up : low
        const body = range(start + (way < 0 ? -0.35 * gap : 0), start + (way < 0 ? 0 : 0.5 * gap))
        // the lower lip is in the light, and its rim goes over into the dark
        const level = way < 0 ? middle(body.map((at) => light(row, at))) : Math.max(...body.map((at) => light(row, at)))
        if (dark > GLOOM * level) return null
        const redness = Math.min(middle(body.map((at) => red(row, at))), red(row, darkest))
        const between = way < 0 ? range(up, darkest) : range(darkest, low)
        // teeth end the lip, too, but they are for others to find
        if (between.some((at) => light(row, at) > level / 2 && red(row, at) < redness - PALE)) return null
        const inside = between.filter((at) => light(row, at) <= (level + dark) / 2)
        return inside.length ? (way < 0 ? inside[0] : inside[inside.length - 1]) : null
      })
      return ends[0] === null || ends[1] === null ? null : [Math.max(up, ends[0]), Math.min(low, ends[1])]
    })
    if (seen.filter(Boolean).length < 0.7 * COLUMNS) return null
    // columns that do not tell follow those beside them
    const share = (side: number) => {
      const known = columns.map(({ up, low }, k) => (seen[k] ? (seen[k][side] - up) / (low - up) : null))
      return calm(known.map((v, k) => v ?? known.reduce<[number, number]>((best, u, j) => (u !== null && Math.abs(j - k) < best[0] ? [Math.abs(j - k), u] : best), [Infinity, side])[1]))
    }
    const [tops, bottoms] = [share(0), share(1)]
    const ups = columns.map(({ up, low }, k) => up + tops[k] * (low - up))
    const lows = columns.map(({ up, low }, k) => up + Math.max(tops[k] + 0.05, bottoms[k]) * (low - up))
    const found = middle(lows.map((v, k) => v - ups[k])) * step
    return claimed - found < NEAR ? null : { ups, lows, found }
  }
  const lips = settled() ?? smile() ?? shade()
  if (!lips) return face
  const { ups, lows, found } = lips

  const moved = points.slice()
  const within = (line: number[], s: number) => {
    const k = clamp(((s - 0.12) / 0.76) * (COLUMNS - 1), 0, COLUMNS - 1)
    const i = Math.min(COLUMNS - 2, Math.floor(k))
    return lerp(line[i], line[i + 1], k - i)
  }
  for (let id = 0; id < points.length / 3; id++) {
    const [s, t] = flat(id)
    if (s <= 0.02 || s >= 0.98) continue
    const [from, up, low, to] = lines.map((line) => heightAt(line, s))
    if (t <= from || t >= to) continue
    // both lips stretch or shrink between their outer edge, which stays, and the inner one
    const ease = clamp(Math.min(s, 1 - s) / 0.12, 0, 1)
    const newUp = lerp(up, from + within(ups, s) * step, ease)
    const newLow = lerp(low, from + within(lows, s) * step, ease)
    const now = t <= up ? lerp(from, newUp, (t - from) / Math.max(1e-6, up - from)) : t >= low ? lerp(to, newLow, (to - t) / Math.max(1e-6, to - low)) : lerp(newUp, newLow, (t - up) / Math.max(1e-6, low - up))
    for (let c = 0; c < 2; c++) moved[id * 3 + c] += (down[c] * (now - t)) / scale
  }
  const share = found ? Math.min(1, found / claimed) : 0
  const expression: Expression = { ...face.expression }
  for (const unit of PARTING) if (expression[unit]) expression[unit] = expression[unit]! * share
  return { ...face, points: moved, expression }
}
