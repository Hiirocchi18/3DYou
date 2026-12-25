/**
 * Own colours of head and neck, within what the skin of one person can be. In hard light no measurement tells every edge
 * of a shadow, every fold and every blotch of the photo from the skin itself. But how much a face varies is known: a neutral
 * face shows it. What goes beyond is left to the light of the photo, see settle.ts. Hair, moles and freckles are spared.
 */
import { components, gaussianBlur, morph, plane, pullPush, type Plane } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { rasterTriangles } from '@/core/raster'
import type { Vec3 } from '@/core/vec'
import type { Lids } from './lids'
import type { SeenSkin, SkinMap } from './seen'
import { channelsOf, ofBytes, USUAL } from './shadows'
import { EPS, linear, lookup, toByte } from './texels'

/** How far skin goes from the neutral face, as logs: in lightness, in `warm` and in `rosy`, see shadows.ts. The same for lips. */
const SKIN: Vec3 = [0.2, 0.07, 0.05]
const LIPS: Vec3 = [0.3, 0.06, 0.04]
/**
 * Brows and beards are not much lighter than skin, and have the hues that this person's hair has at the same lightness. Down
 * to their usual darkness they are what they are. Below it, `DEEP` is the most, because the rest is their own shade.
 */
const HAIR: Vec3 = [0.2, 0.07, 0.04]
const DEEP = 0.5
/**
 * Steps of lightness in which the hue of hair is read, as logs. Against the skin hair is at most this `warm` and `rosy`, and
 * the least that hair has by itself is next to `GREY`, however blue the sky was.
 */
const BIN = 0.3
const BINS = 11
const REDDEST = [0.9, 0.22] as const
const GREY = [0.07, 0.015] as const
/** Metres: the largest mole. Dark things that are as narrow, but longer, are folds, and no fold is darker than this. */
const MOLE = 0.009
const FOLD = 0.16
/** Moles are darker than this, and may be this much cooler and greener than the skin around them. */
const DARK = 0.17
/** The skin beside a mole: from this far beyond its edge to this far. */
const BESIDES = [0.0006, 0.002]
const COOL = 0.08
const GREEN = 0.03
/** The hue of a mole against the skin, as `warm` and `rosy`: they are brown. */
const BROWN = [0.12, 0.05]

/** Light spots on calm skin, up to the size of a mole, are light that was not told from it. This much of them stays, as a log. */
const SPOT = 0.03
/** Metres: over this distance skin tells in which light the hair beside it is, and how far that light may be from the usual, as logs. */
const BESIDE = 0.0025
const SUN: Vec3 = [1, 0.25, 0.12]
/** The same towards darkness, for brows and for beards. Beside a beard it is mostly stubble. */
const SHADE = [0.5, 0.08]
/** Metres: hues of calm skin that change faster than this are mostly the noise of the photo, and this part of them goes. */
const NOISE = 0.0013
const QUIET = 0.7

/**
 * Make-up and the dark skin of lids lie around both eyes alike, and are darker than what brow and nose keep from the light
 * there. This much of it stays, in hard light and in soft light, which leaves less doubt what it is, and so much of that where
 * the photo shows one eye only. Metres over which the eyes are compared, the least darkness that counts, and the most that
 * anything is painted: in lightness, again in hard light and in soft light, and in `warm` and `rosy`, as logs.
 */
const PAINTED = [0.8, 0.95]
const ALONE = 0.7
const ALIKE = 0.0012
const FAINT = [0.12, 0.4]
const DARKEST = [1.6, 2.6]
const VIVID = [0.35, 0.25]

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
  lids?: Lids
}

/** Changes the colours in `seen`. Returns how far each texel shows make-up, 0 to 255. */
export function evenOut({ surface, xy, size, base }: SkinMap, seen: Pick<SeenSkin, 'color' | 'shadow' | 'plain' | 'drawn' | 'lipped' | 'lips'>, { points, head, beard, lids }: HeadPoints): Uint8Array {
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
  const made = new Uint8Array(size * size)
  if (!flat) return made
  const texel = Math.sqrt(real / flat)

  // the part of the map that shows the head, and how much lighter or darker than the neutral one it is
  const from = lookup(base, size)
  let [x0, y0, x1, y1] = [size, size, -1, -1]
  const mean: Vec3 = [0, 0, 0]
  let total = 0
  const over = (each: (pixel: number, share: number, bearded: () => number, at: (of: Float32Array) => number) => void) =>
    rasterTriangles(xy, 2, picked, size, size, (pixel, t, b0, b1, b2) => {
      if (!color.data[pixel * 4 + 3]) return
      const at = (of: Float32Array) => b0 * of[pickedPoints[t * 3]] + b1 * of[pickedPoints[t * 3 + 1]] + b2 * of[pickedPoints[t * 3 + 2]]
      const share = at(head)
      if (share > 0.004) each(pixel, Math.min(1, share), () => at(beard), at)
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
  if (total < 255 * 200) return made
  const [w, h] = [x1 - x0 + 1, y1 - y0 + 1]
  const place = (pixel: number) => (((pixel / size) | 0) - y0) * w + (pixel % size) - x0
  const [level, warm, rosy, plainly, lit] = Array.from({ length: 5 }, () => plane(w, h))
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
    lit.data[i] = level.data[i] + 2 * Math.log(Math.max(4, shadow[pixel * 3]) / USUAL)
    if (share > 0.5 && drawn[pixel] < 80 && lipped[pixel] < 25) plainly.data[i] = 1
  })

  /**
   * How light the photo is beside a spot, on its darker sides. A mole has lighter skin all around, in the photo itself: what is
   * only dark once the light has been taken out, or towards one side, is the edge of a shadow.
   */
  const besideSpot = ({ minX, maxX, minY, maxY }: { minX: number; maxX: number; minY: number; maxY: number }) => {
    const [halfX, halfY] = [(maxX - minX + 1) / 2, (maxY - minY + 1) / 2]
    const sides: number[] = []
    for (let k = 0; k < 16; k++) {
      const [dx, dy] = [Math.cos((k * Math.PI) / 8), Math.sin((k * Math.PI) / 8)]
      const edge = (halfX * halfY) / Math.hypot(halfY * dx, halfX * dy)
      let [sum, count] = [0, 0]
      for (let r = edge + BESIDES[0] / texel; r <= edge + Math.max(BESIDES[1] / texel, BESIDES[0] / texel + 1); r++) {
        const [x, y] = [Math.round((minX + maxX) / 2 + r * dx), Math.round((minY + maxY) / 2 + r * dy)]
        if (x < 0 || y < 0 || x >= w || y >= h || !plainly.data[y * w + x]) continue
        sum += lit.data[y * w + x]
        count++
      }
      if (count) sides.push(sum / count)
    }
    return sides.length < 8 ? -Infinity : sides.sort((a, b) => a - b)[Math.floor(sides.length / 8)]
  }

  // dark things narrower than a mole are told apart from large ones, whose edges stay as they are
  const closed = (metres: number, of = level) => morph(morph(of, metres / 2 / texel), -metres / 2 / texel).data
  const wide = closed(MOLE)
  const found = plane(w, h)
  // small moles beside a fold are only alone when folds are not looked at
  for (const [largest, around] of [[MOLE, wide], [MOLE / 2, closed(MOLE / 2)]] as const) {
    const { labels, list } = components({ ...level, data: level.data.map((v, i) => (plainly.data[i] && v - around[i] < -DARK ? 1 : 0)) })
    const sums = new Float64Array((list.length + 1) * 4)
    for (let i = 0; i < labels.length; i++) if (labels[i]) [warm.data, rosy.data, wide, lit.data].forEach((of, k) => (sums[labels[i] * 4 + k] += of[i]))
    const spared = new Uint8Array(list.length + 1)
    for (const box of list) {
      const { id, area, minX, maxX, minY, maxY } = box
      const [long, short] = [Math.max(maxX - minX, maxY - minY) + 1, Math.min(maxX - minX, maxY - minY) + 1]
      const [w1, r1, skin, here] = [0, 1, 2, 3].map((k) => sums[id * 4 + k] / area)
      spared[id] = long * texel < largest && long < short * 2.2 && w1 > -COOL && r1 > -GREEN && skin > -0.3 && besideSpot(box) - here > DARK / 3 ? 1 : 0
    }
    for (let i = 0; i < labels.length; i++) if (spared[labels[i]]) found.data[i] = 1
  }
  const spots = morph(morph({ ...level, data: wide }, -MOLE / 2 / texel), MOLE / 2 / texel).data.map((v, i) => Math.max(0, wide[i] - v))
  const reach = Math.max(1, 0.0006 / texel)
  const marks = gaussianBlur(morph(found, reach), reach * 0.7).data
  stubble()

  /** Stubble is too short for the hair of the scan, but its texture is finer and stronger than that of the cheeks above it. */
  function stubble(): void {
    const even = plane(w, h)
    const places = new Uint8Array(w * h)
    over((pixel, share, bearded) => {
      const i = place(pixel)
      const light = shadow[pixel * 3] / USUAL
      if (!plainly.data[i] || share < 0.9 || color.data[pixel * 4 + 3] < 200 || light < 0.74 || light > 1.3) return
      even.data[i] = 1
      const here = bearded()
      places[i] = here > 0.8 ? 2 : here < 0.02 ? 1 : 0
    })
    const smooth = FINE.map((s) => {
      const [sum, count] = [{ ...level, data: level.data.map((v, i) => v * even.data[i]) }, even].map((of) => gaussianBlur(of, s / texel).data)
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

  // Hair is as dark and as red as it is against the skin beside it: a brow in a patch of sun is dark, whatever it measures
  over((pixel) => {
    if (drawn[pixel] >= 80) plainly.data[place(pixel)] = 0
  })
  const blurred = (of: Plane, sigma: number) => gaussianBlur({ ...of, data: of.data.map((v, i) => v * plainly.data[i]) }, sigma).data
  const close = gaussianBlur(plainly, BESIDE / texel).data
  const enough = { ...plainly, data: close.map((v) => (v > 0.35 ? 1 : 0)) }
  const beside = [level, warm, rosy].map((of, k) => {
    const field = { width: w, height: h, channels: 1, data: blurred(of, BESIDE / texel).map((v, i) => (enough.data[i] ? clamp(v / close[i], -SUN[k], SUN[k]) : 0)) }
    pullPush(field, enough)
    return gaussianBlur({ ...of, data: field.data }, BESIDE / texel).data
  })
  const against = (i: number, kind: number): Vec3 => [level.data[i] - Math.max(-SHADE[kind], beside[0][i]), warm.data[i] - beside[1][i], rosy.data[i] - beside[2][i]]

  // the hair of this person, as far as the photo shows it. Beards are often redder than brows
  const strands: Vec3[][] = [[], []]
  const skins = [[0, 0], [0, 0]]
  over((pixel, _, bearded) => {
    const i = place(pixel)
    if (drawn[pixel] < 150) return
    const kind = bearded() > 0.5 ? 1 : 0
    const hair = against(i, kind)
    if (hair[0] > 0) return
    strands[kind].push(hair)
    const [, warm0, rosy0] = split(expected(pixel))
    skins[kind][0] += warm0
    skins[kind][1] += rosy0
  })
  const around = gaussianBlur(plainly, NOISE / texel).data
  const [calmWarm, calmRosy] = [warm, rosy].map((of) => blurred(of, NOISE / texel).map((v, i) => v / Math.max(1e-6, around[i])))
  const tones = strands.map((seen, kind) => hairTone(seen, skins[kind].map((sum) => sum / Math.max(1, seen.length))))
  const painted = lids ? makeUp(lids) : null

  /** What make-up and dark lids take from calm skin at each place, in lightness, `warm` and `rosy`, and how surely. */
  function makeUp({ near, open, soft, twin }: Lids): Float32Array[] {
    const stays = lerp(PAINTED[0], PAINTED[1], soft)
    const most = [lerp(DARKEST[0], DARKEST[1], soft), ...VIVID]
    const known = plane(w, h)
    const seen = [level, warm, rosy].map(() => plane(w, h))
    over((pixel, _, __, at) => {
      if (at(near) < 0.01) return
      const i = place(pixel)
      known.data[i] = color.data[pixel * 4 + 3] / 255
      // all that is missing there, less what the shape of the face explains
      const taken = split(channelsOf(ofBytes(shadow[pixel * 3], shadow[pixel * 3 + 1], shadow[pixel * 3 + 2])).map(Math.log))
      ;[level, warm, rosy].forEach((of, k) => (seen[k].data[i] = of.data[i] + taken[k] - (k ? 0 : Math.log(Math.max(0.05, at(open))))))
    })
    const sigma = ALIKE / texel
    const close = gaussianBlur(known, sigma).data
    const means = seen.map((of) => gaussianBlur({ ...of, data: of.data.map((v, i) => v * known.data[i]) }, sigma).data.map((v, i) => v / Math.max(0.05, close[i])))
    const out = [...means, level].map(() => new Float32Array(w * h))
    over((pixel, _, __, at) => {
      const here = at(near)
      if (here < 0.01) return
      const i = place(pixel)
      const j = twin[pixel] < 0 ? -1 : place(twin[pixel])
      const both = known.data[j] ?? 0
      means.forEach((of, k) => {
        const there = both ? both * of[j] + (1 - both) * ALONE * of[i] : ALONE * of[i]
        const share = of[i] * there > 0 ? Math.min(1, there / of[i]) : 0
        out[k][i] = stays * share * clamp(seen[k].data[i], -most[k], most[k])
        if (!k) out[3][i] = here * smoothstep(FAINT[0], FAINT[1], -stays * share * of[i])
      })
    })
    return out
  }

  over((pixel, share, bearded) => {
    const i = place(pixel)
    const lip = lips ? lipped[pixel] / 255 : 0
    const strand = (drawn[pixel] / 255) * (1 - lip)
    const mark = Math.min(1, marks[i] * 1.4) * (1 - strand)
    const now: Vec3 = [level.data[i], warm.data[i], rosy.data[i]]
    const fold = Math.min(0, now[0] - wide[i])
    const [skin0, skin1, skin2] = [0, 1, 2].map((k) => SKIN[k] + (LIPS[k] - SKIN[k]) * lip)
    const kind = strand > 0 && bearded() > 0.5 ? 1 : 0
    const { usually, hue } = tones[kind]
    const hair = against(i, kind)
    const { usual: [warm1, rosy1], least: [warm0, rosy0] } = hue(hair[0])
    const quiet = plainly.data[i] * QUIET * smoothstep(0.2, 0.5, around[i])
    const [warm2, rosy2] = [now[1] + (calmWarm[i] - now[1]) * quiet, now[2] + (calmRosy[i] - now[2]) * quiet]
    const spot = (spots[i] - bend(spots[i], SPOT)) * plainly.data[i]
    const calm: Vec3 = [bend(now[0] - fold - spot, skin0) + bend(fold, FOLD), bend(warm2, skin1), bend(rosy2, skin2)]
    const hairy: Vec3 = [hair[0] > 0 ? bend(hair[0], HAIR[0]) : Math.max(hair[0], usually + bend(hair[0] - usually, DEEP)), Math.max(warm0, warm1 + bend(hair[1] - warm1, HAIR[1])), Math.max(rosy0, rosy1 + bend(hair[2] - rosy1, HAIR[2]))]
    const then = join([0, 1, 2].map((k) => {
      const free = calm[k] + (hairy[k] - calm[k]) * strand
      const moles = k ? bend(now[k], BROWN[k - 1]) : now[k]
      const bare = free + (moles - free) * mark
      const whole = painted ? bare + ((k ? painted[k][i] : Math.min(bare, painted[0][i])) - bare) * painted[3][i] : bare
      return now[k] + (whole - now[k]) * share
    }) as Vec3)
    const usual = expected(pixel)
    for (let k = 0; k < 3; k++) color.data[pixel * 4 + k] = toByte(Math.exp(then[k] + usual[k]) - EPS)
    if (painted) made[pixel] = Math.round(255 * share * painted[3][i])
  })
  return made
}

type Hue = [warm: number, rosy: number]

/** Hair on skin: how dark it usually is, and its hues against the skin at each lightness, the usual one and the least it can have. */
interface HairTone {
  usually: number
  hue(level: number): { usual: Hue; least: Hue }
}

/**
 * Between single hairs one sees skin, so its hue is that of skin at first, and that of the hair where it is dense. `skin` is
 * the hue of the skin itself. No mixture of the two can be less warm than one with grey hair.
 */
function hairTone(seen: Vec3[], skin: number[]): HairTone {
  const middle = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]
  const dense = seen.filter(([level]) => level < -0.35)
  dense.sort((a, b) => a[0] - b[0])
  const darkest = dense.length > 60 ? dense[dense.length >> 3][0] : -2.2
  const grey = join([darkest, GREY[0] - skin[0], GREY[1] - skin[1]]).map(Math.exp)
  const least = Array.from({ length: BINS }, (_, i) => {
    const covered = Math.min(1, (1 - Math.exp(-i * BIN)) / (1 - Math.exp(darkest)))
    const [, warm, rosy] = split(grey.map((v) => Math.log(1 + (v - 1) * covered)))
    return [warm, rosy]
  })
  const bins: Vec3[][] = Array.from({ length: BINS }, () => [])
  for (const s of seen) bins[Math.min(BINS - 1, Math.round(-s[0] / BIN))].push(s)
  const usual = least.map(() => [0, 0])
  for (const k of [0, 1])
    for (let i = 1; i < BINS; i++) {
      // a few texels say little, and go on as the lighter ones do
      const last = usual[i - 1][k]
      const { length } = bins[i]
      usual[i][k] = clamp(length ? last + ((middle(bins[i].map((s) => s[k + 1])) - last) * length) / (length + 60) : last, least[i][k], REDDEST[k])
    }
  return {
    usually: dense.length > 60 ? dense[dense.length >> 1][0] : -1.6,
    hue: (level) => {
      const at = clamp(-level / BIN, 0, BINS - 1.001)
      const i = Math.floor(at)
      const mix = (of: number[][]) => [0, 1].map((k) => of[i][k] + (of[i + 1][k] - of[i][k]) * (at - i)) as Hue
      return { usual: mix(usual), least: mix(least) }
    },
  }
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
