/**
 * Own colours of head and neck, within what the skin of one person can be. In hard light no measurement tells every edge
 * of a shadow, every fold and every blotch of the photo from the skin itself. But how much a face varies is known: a neutral
 * face shows it. What goes beyond is left to the light of the photo, see settle.ts. Hair, moles and freckles are spared.
 */
import { components, gaussianBlur, morph, plane } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import { rasterTriangles } from '@/core/raster'
import type { Vec3 } from '@/core/vec'
import type { SeenSkin, SkinMap } from './seen'
import { USUAL } from './shadows'
import { EPS, linear, lookup, toByte } from './texels'

/** How far skin goes from the neutral face, as logs: in lightness, in `warm` and in `rosy`, see shadows.ts. The same for lips. */
const SKIN: Vec3 = [0.2, 0.07, 0.05]
const LIPS: Vec3 = [0.3, 0.06, 0.04]
/** Brows and beards may be as dark as they like, but not much lighter than skin, and only have hues between those of skin and hair. */
const HAIR: Vec3 = [0.2, 0.06, 0.035]
/** Metres: the largest mole. Dark things that are as narrow, but longer, are folds, and no fold is darker than this. */
const MOLE = 0.009
const FOLD = 0.3
/** Moles are darker than this, and may be this much cooler and greener than the skin around them. */
const DARK = 0.17
const COOL = 0.08
const GREEN = 0.03

/** Metres: sizes between which stubble has more texture than bare skin. */
const FINE = [0.0006, 0.0012, 0.0024]

/** Small values stay as they are, large ones end at the limit. */
const bend = (v: number, limit: number) => limit * Math.tanh(v / limit)

/** The three logs of a colour as lightness, `warm` and `rosy`, and back. */
const split = ([r, g, b]: ArrayLike<number> & Iterable<number>): Vec3 => [(r + 2 * g + b) / 4, (r - b) / 2, (r + b) / 4 - g / 2]
const join = ([level, warm, rosy]: Vec3): Vec3 => [level + warm + rosy, level - rosy, level - warm + rosy]

export interface HeadPoints {
  /** Metres, of all points of the surface. */
  points: Float32Array
  /** How much each of them belongs to the head, and whether a beard can grow there. */
  head: Float32Array
  beard: Float32Array
}

/** Changes the colours in `seen`. */
export function evenOut({ surface, xy, size, base }: SkinMap, seen: Pick<SeenSkin, 'color' | 'shadow' | 'plain' | 'drawn' | 'lipped' | 'lips'>, { points, head, beard }: HeadPoints): void {
  const { color, shadow, plain, drawn, lipped, lips } = seen
  const { tris, pointTris } = surface
  const picked: number[] = []
  const pickedPoints: number[] = []
  let [real, flat] = [0, 0]
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [pointTris[t], pointTris[t + 1], pointTris[t + 2]]
    if (!(head[a] || head[b] || head[c])) continue
    for (let k = 0; k < 3; k++) {
      picked.push(tris[t + k])
      pickedPoints.push(pointTris[t + k])
    }
    real += area(points, 3, a, b, c)
    flat += area(xy, 2, tris[t], tris[t + 1], tris[t + 2])
  }
  if (!flat) return
  const texel = Math.sqrt(real / flat)

  // the part of the map that shows the head, and how much lighter or darker than the neutral one it is
  const from = lookup(base, size)
  let [x0, y0, x1, y1] = [size, size, -1, -1]
  const mean: Vec3 = [0, 0, 0]
  let total = 0
  const over = (each: (pixel: number, share: number, bearded: () => number) => void) =>
    rasterTriangles(xy, 2, picked, size, size, (pixel, t, b0, b1, b2) => {
      if (!color.data[pixel * 4 + 3]) return
      const at = (of: Float32Array) => b0 * of[pickedPoints[t * 3]] + b1 * of[pickedPoints[t * 3 + 1]] + b2 * of[pickedPoints[t * 3 + 2]]
      const share = at(head)
      if (share > 0.004) each(pixel, Math.min(1, share), () => at(beard))
    })
  over((pixel, share) => {
    const [x, y] = [pixel % size, (pixel / size) | 0]
    ;[x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)]
    const w = share * plain[pixel]
    if (!w) return
    const q = from(pixel)
    total += w
    for (let k = 0; k < 3; k++) mean[k] += w * Math.log((linear[color.data[pixel * 4 + k]] + EPS) / (linear[base.data[q + k]] + EPS))
  })
  if (total < 255 * 200) return
  const [w, h] = [x1 - x0 + 1, y1 - y0 + 1]
  const place = (pixel: number) => (((pixel / size) | 0) - y0) * w + (pixel % size) - x0
  const [level, warm, rosy, plainly] = Array.from({ length: 4 }, () => plane(w, h))
  const own = [0, 0, 0]
  /** What is expected at a texel, as logs. */
  const expected = (pixel: number): Vec3 => {
    const q = from(pixel)
    const lip = lips ? lipped[pixel] / 255 : 0
    return [0, 1, 2].map((k) => (Math.log(linear[base.data[q + k]] + EPS) + mean[k] / total) * (1 - lip) + (lip ? Math.log(lips![k] + EPS) * lip : 0)) as Vec3
  }
  over((pixel, share) => {
    const usual = expected(pixel)
    for (let k = 0; k < 3; k++) own[k] = Math.log(linear[color.data[pixel * 4 + k]] + EPS) - usual[k]
    const i = place(pixel)
    ;[level.data[i], warm.data[i], rosy.data[i]] = split(own)
    if (share > 0.5 && drawn[pixel] < 80 && lipped[pixel] < 25) plainly.data[i] = 1
  })

  // dark things narrower than a mole are told apart from large ones, whose edges stay as they are
  const closed = (metres: number) => morph(morph(level, metres / 2 / texel), -metres / 2 / texel).data
  const wide = closed(MOLE)
  const found = plane(w, h)
  // small moles beside a fold are only alone when folds are not looked at
  for (const [largest, around] of [[MOLE, wide], [MOLE / 2, closed(MOLE / 2)]] as const) {
    const { labels, list } = components({ ...level, data: level.data.map((v, i) => (plainly.data[i] && v - around[i] < -DARK ? 1 : 0)) })
    const sums = new Float64Array((list.length + 1) * 3)
    for (let i = 0; i < labels.length; i++) if (labels[i]) [warm.data, rosy.data, wide].forEach((of, k) => (sums[labels[i] * 3 + k] += of[i]))
    const spared = new Uint8Array(list.length + 1)
    for (const { id, area, minX, maxX, minY, maxY } of list) {
      const [long, short] = [Math.max(maxX - minX, maxY - minY) + 1, Math.min(maxX - minX, maxY - minY) + 1]
      const [w1, r1, skin] = [0, 1, 2].map((k) => sums[id * 3 + k] / area)
      spared[id] = long * texel < largest && long < short * 2.2 && w1 > -COOL && r1 > -GREEN && skin > -0.3 ? 1 : 0
    }
    for (let i = 0; i < labels.length; i++) if (spared[labels[i]]) found.data[i] = 1
  }
  const reach = Math.max(1, 0.0006 / texel)
  const marks = gaussianBlur(morph(found, reach), reach * 0.7).data
  stubble()

  /** Stubble is too short for the hair of the scan, but its texture is finer and stronger than that of the cheeks above it. */
  function stubble(): void {
    const lit = plane(w, h)
    const places = new Uint8Array(w * h)
    over((pixel, share, bearded) => {
      const i = place(pixel)
      const light = shadow[pixel * 3] / USUAL
      if (!plainly.data[i] || share < 0.9 || color.data[pixel * 4 + 3] < 200 || light < 0.74 || light > 1.3) return
      lit.data[i] = 1
      const here = bearded()
      places[i] = here > 0.8 ? 2 : here < 0.02 ? 1 : 0
    })
    const smooth = FINE.map((s) => {
      const [sum, count] = [{ ...level, data: level.data.map((v, i) => v * lit.data[i]) }, lit].map((of) => gaussianBlur(of, s / texel).data)
      return { mean: sum.map((v, i) => v / Math.max(0.01, count[i])), count }
    })
    const energy = [0, 1].map((k) => {
      const sums = [0, 0, 0]
      const counts = [0, 0, 0]
      for (let i = 0; i < places.length; i++) {
        if (!places[i] || smooth[k + 1].count[i] < 0.9) continue
        sums[places[i]] += Math.min(0.09, (smooth[k].mean[i] - smooth[k + 1].mean[i]) ** 2)
        counts[places[i]]++
      }
      return counts[1] > 300 && counts[2] > 300 ? { bare: Math.sqrt(sums[1] / counts[1]), here: Math.sqrt(sums[2] / counts[2]) } : { bare: 1, here: 0 }
    })
    const more = energy.reduce((product, { bare, here }) => product * (here / Math.max(1e-4, bare)), 1)
    const amount = 0.85 * smoothstep(1.6, 2.2, more) * smoothstep(0.013, 0.018, energy[0].here)
    if (amount > 0.02) over((pixel, _, bearded) => (drawn[pixel] = Math.max(drawn[pixel], Math.round(255 * amount * Math.min(1, bearded())))))
  }

  // the hair of brows and beard, as far as this photo shows it
  const strands: number[][] = []
  over((pixel) => {
    const i = place(pixel)
    if (drawn[pixel] > 150 && level.data[i] < -0.35) strands.push([level.data[i], warm.data[i], rosy.data[i]])
  })
  strands.sort((a, b) => a[0] - b[0])
  const darkest = strands.slice(0, Math.ceil(strands.length / 4))
  const [hairLevel, hairWarm, hairRosy] = [0, 1, 2].map((k) => darkest.reduce((sum, s) => sum + s[k], 0) / Math.max(1, darkest.length))
  const hair = darkest.length ? join([hairLevel, clamp(hairWarm, -0.6, 0.4), clamp(hairRosy, -0.03, 0.08)]).map(Math.exp) : [0.2, 0.2, 0.2]
  const most = 1 - Math.exp(Math.min(-0.3, hairLevel))

  over((pixel, share) => {
    const i = place(pixel)
    const lip = lips ? lipped[pixel] / 255 : 0
    const strand = (drawn[pixel] / 255) * (1 - lip)
    const mark = Math.min(1, marks[i] * 1.4) * (1 - strand)
    const now: Vec3 = [level.data[i], warm.data[i], rosy.data[i]]
    const fold = Math.min(0, now[0] - wide[i])
    const [skin0, skin1, skin2] = [0, 1, 2].map((k) => SKIN[k] + (LIPS[k] - SKIN[k]) * lip)
    // the colours between skin and hair
    const covered = clamp((1 - Math.exp(now[0])) / most, 0, 1)
    const [, warm1, rosy1] = split(hair.map((v) => Math.log(1 + (v - 1) * covered)))
    const calm: Vec3 = [bend(now[0] - fold, skin0) + bend(fold, FOLD), bend(now[1], skin1), bend(now[2], skin2)]
    const hairy: Vec3 = [now[0] > 0 ? bend(now[0], HAIR[0]) : now[0], warm1 + bend(now[1] - warm1, HAIR[1]), rosy1 + bend(now[2] - rosy1, HAIR[2])]
    const then = join([0, 1, 2].map((k) => {
      const free = calm[k] + (hairy[k] - calm[k]) * strand
      return now[k] + (free + (now[k] - free) * mark - now[k]) * share
    }) as Vec3)
    const usual = expected(pixel)
    for (let k = 0; k < 3; k++) color.data[pixel * 4 + k] = toByte(Math.exp(then[k] + usual[k]) - EPS)
  })
}

/** 1 on head and neck, fading out towards the shoulders. `weights` are those of the bones per point. */
export const headShare = (weight: number) => smoothstep(0.15, 0.6, weight)

function area(p: ArrayLike<number>, n: number, a: number, b: number, c: number): number {
  const [u, v] = [[0, 0, 0], [0, 0, 0]]
  for (let k = 0; k < n; k++) {
    u[k] = p[b * n + k] - p[a * n + k]
    v[k] = p[c * n + k] - p[a * n + k]
  }
  return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
}
