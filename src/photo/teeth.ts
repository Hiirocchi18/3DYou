/**
 * What the photo shows between parted lips: how far the upper teeth reach down, how far the lower ones reach up, and the
 * dark in between. An open mouth is often only a few pixels high, so every edge is blurred. Therefore the whole way from
 * one lip to the other is explained at once: lip, teeth, dark, teeth and lip, seen through a blur.
 */
import { byteToLinear, luminance } from '@/core/image'
import { clamp, solveSPD } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { Detail, FaceResult } from './types'

export interface MouthLook {
  /** Shares of the opening, in its middle, that upper and lower teeth cover. */
  upper: number
  lower: number
  /** Linear colours of the teeth and of the dark, as they are in the photo. Null when nothing of them shows. */
  teeth: Vec3 | null
  dark: Vec3 | null
  /** Height of the opening in pixels of the photo. */
  gap: number
}

/** The inner edges of both lips around the middle, one above the other. */
const UPPER = [81, 82, 13, 312, 311]
const LOWER = [178, 87, 14, 317, 402]
/** Lower openings in pixels tell nothing. */
const LEAST = 2.2
/** Samples across the opening, and how far they go beyond it, as shares of its height. */
const STEPS = 20
const BEYOND = 0.6
/** Enamel is this much less red than the lips around it, and the dark at most this bright against them, both as logs. */
const PALER = 0.3
const DARKER = -0.5
/** Each row of teeth has to explain this much of what is left open without it. */
const WORTH = 0.12
/** Differences below this share of the brightness are noise. */
const LEFT = 0.01
/** Lower teeth alone never fill more of an opening than this, and a row above the second share may be two that touch. */
const ALONE = 0.5
const FULL = 0.75
/** The line between two rows that touch is this much darker than both, as a log, and half as wide as this share of the opening. */
const SEAM = 0.14
const SLIT = 0.03

const erf = (x: number) => {
  const t = 1 / (1 + 0.3275911 * Math.abs(x))
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)
  return x < 0 ? -y : y
}
/** Share that lies between two places when it is seen through a blur, at t. */
const seen = (t: number, from: number, to: number, blur: number) => (erf((to - t) / (Math.SQRT2 * blur)) - erf((from - t) / (Math.SQRT2 * blur))) / 2

export function readMouth({ points }: FaceResult, { image, x: left, y: top, scale }: Detail): MouthLook | null {
  const at = (id: number) => [(points[id * 3] - left) * scale, (points[id * 3 + 1] - top) * scale]
  const gap = Math.hypot(at(13)[0] - at(14)[0], at(13)[1] - at(14)[1])
  if (gap < LEAST) return null
  const { width: w, height: h, data } = image
  const linear = (x: number, y: number, c: number) => byteToLinear(data[(clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)) * 4 + c])
  const look = (x: number, y: number): Vec3 => {
    const [i, j] = [Math.floor(x - 0.5), Math.floor(y - 0.5)]
    const [u, v] = [x - 0.5 - i, y - 0.5 - j]
    return [0, 1, 2].map((c) => (linear(i, j, c) * (1 - u) + linear(i + 1, j, c) * u) * (1 - v) + (linear(i, j + 1, c) * (1 - u) + linear(i + 1, j + 1, c) * u) * v) as Vec3
  }
  // the usual colour at each height, whatever gaps between teeth or highlights there are
  const columns = Array.from({ length: 17 }, (_, i) => (i / 16) * (UPPER.length - 1))
  const between = (ids: number[], s: number) => {
    const k = Math.min(ids.length - 2, Math.floor(s))
    const [a, b] = [at(ids[k]), at(ids[k + 1])]
    return [0, 1].map((c) => a[c] + (b[c] - a[c]) * (s - k))
  }
  const samples = Array.from({ length: STEPS * (1 + 2 * BEYOND) + 1 }, (_, i) => {
    const t = i / STEPS - BEYOND
    const row = columns.map((s) => {
      const [a, b] = [between(UPPER, s), between(LOWER, s)]
      return look(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
    })
    row.sort((a, b) => luminance(...a) - luminance(...b))
    const part = row.slice(4, 13)
    return { t, color: [0, 1, 2].map((c) => part.reduce((sum, rgb) => sum + rgb[c], 0) / part.length) as Vec3, weight: t < -0.3 || t > 1.3 ? 0.5 : 1 }
  })
  const level = samples.reduce((sum, s) => sum + luminance(...s.color), 0) / samples.length

  /** Explains the samples by lips that get lighter or darker towards their edge, teeth and the dark. */
  const explain = (from: number, to: number, upper: number, lower: number, blur: number) => {
    const height = to - from
    const parts = [
      (t: number) => seen(t, -9, from, blur),
      (t: number) => seen(t, -9, from, blur) * (t - from),
      (t: number) => seen(t, to, 9, blur),
      (t: number) => seen(t, to, 9, blur) * (t - to),
      (t: number) => seen(t, from + height * upper, to - height * lower, blur),
      ...(upper ? [(t: number) => seen(t, from, from + height * upper, blur)] : []),
      ...(lower ? [(t: number) => seen(t, to - height * lower, to, blur)] : []),
    ]
    const n = parts.length
    const base = samples.map((s) => parts.map((part) => part(s.t)))
    const a = new Float64Array(n * n)
    samples.forEach((s, i) => {
      for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) a[r * n + k] += s.weight * base[i][r] * base[i][k]
    })
    // slopes are small, and what hardly shows stays dark
    for (let r = 0; r < n; r++) a[r * n + r] += r === 1 || r === 3 ? 0.5 : 0.02
    const colors = [0, 1, 2].map((c) => {
      const b = new Float64Array(n)
      samples.forEach((s, i) => {
        for (let r = 0; r < n; r++) b[r] += s.weight * base[i][r] * s.color[c]
      })
      return solveSPD(a, b) ?? b
    })
    const of = (k: number) => [0, 1, 2].map((c) => Math.max(0.0005, colors[c][k])) as Vec3
    let error = 0
    samples.forEach((s, i) => {
      for (let c = 0; c < 3; c++) error += s.weight * (base[i].reduce((sum, v, k) => sum + v * colors[c][k], 0) - s.color[c]) ** 2
    })
    return { error: Math.sqrt(error / samples.length / 3) / level, lips: [of(0), of(2)], dark: of(4), rows: [upper ? of(5) : null, lower ? of(upper ? 6 : 5) : null], upper, lower, from, to, blur }
  }
  type Way = ReturnType<typeof explain>
  const redness = ([r, g]: Vec3) => Math.log(r / g)
  const light = (rgb: Vec3) => Math.log(luminance(...rgb))
  const plausible = ({ lips, dark, rows }: Way) => {
    const [red, bright] = [(redness(lips[0]) + redness(lips[1])) / 2, Math.log((luminance(...lips[0]) + luminance(...lips[1])) / 2)]
    return light(dark) < bright + DARKER && rows.every((row) => !row || (redness(row) < red - PALER && light(row) > light(dark) + 0.25))
  }

  const blurs = [0.7, 1.2].map((px) => px / gap)
  const shares = Array.from({ length: 11 }, (_, i) => i / 10)
  /** The best explanations with no, one and two rows of teeth. */
  const best: (Way | null)[] = [null, null, null]
  for (const blur of blurs)
    for (const from of [-0.12, 0, 0.12])
      for (const to of [0.88, 1, 1.12])
        for (const upper of shares)
          for (const lower of shares) {
            if (upper + lower > (upper && lower ? 0.91 : 1)) continue
            const rows = (upper ? 1 : 0) + (lower ? 1 : 0)
            const way = explain(from, to, upper, lower, blur)
            const known = best[rows]
            if ((!known || way.error < known.error) && (!rows || plausible(way))) best[rows] = way
          }
  // each row has to be worth it
  const found = best.reduce((kept, way) => (!kept || (way && way.error < kept.error - Math.max(LEFT, WORTH * kept.error)) ? way : kept), null)
  if (!found) return null
  const [a, b] = found.rows
  const teeth = a && b ? (a.map((v, c) => (v * found.upper + b[c] * found.lower) / (found.upper + found.lower)) as Vec3) : (a ?? b)
  // the lips end where they were found, not where the landmarks say
  const height = found.to - found.from
  let upper = found.upper ? clamp(found.from + height * found.upper, 0, 1) : 0
  let lower = found.lower ? clamp(1 - found.to + height * found.lower, 0, 1) : 0
  // an opening that is as bright and pale all over holds nothing but teeth
  const pale = !found.upper && !found.lower && plausible({ ...found, dark: [0.0005, 0.0005, 0.0005], rows: [found.dark, null] })
  if (pale || (!(found.upper && found.lower) && found.upper + found.lower > FULL)) {
    // teeth everywhere: whether these are one row or two tells the line between them
    const seam = seamIn(samples.filter(({ t }) => t > found.from + 0.1 * height && t < found.to - 0.1 * height))
    if (seam === null) [upper, lower] = [found.upper && !found.lower ? upper : 1, 0]
    else [upper, lower] = [clamp(seam - SLIT, 0, 1), clamp(1 - seam - SLIT, 0, 1)]
  }
  // a single row that fills most of the opening from below is the upper one, whose top lies in the shadow of the lip
  else if (!found.upper && found.lower > ALONE) [upper, lower] = [1, 0]
  return { upper, lower, teeth: pale ? found.dark : teeth, dark: pale ? null : found.dark, gap: gap / scale }
}

/** Where a dark line runs between brighter parts, or null. */
function seamIn(samples: { t: number; color: Vec3 }[]): number | null {
  const light = samples.map(({ color }) => Math.log(luminance(...color)))
  let [most, place]: [number, number | null] = [SEAM, null]
  light.forEach((l, i) => {
    const depth = Math.min(Math.max(-Infinity, ...light.slice(0, i)), Math.max(-Infinity, ...light.slice(i + 1))) - l
    if (depth > most) [most, place] = [depth, samples[i].t]
  })
  return place
}
