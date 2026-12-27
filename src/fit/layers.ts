/**
 * Clothes worn open over others: a shirt over a top, a long coat over trousers. Where they hang in front of the body, only their
 * colours tell that they are no jumper and no dress.
 */
import { divide, histograms } from './divide'
import { TRUNK } from './shell'

/** The first two kinds of clothes in `findGarments`. */
export const TOP = 0
export const BOTTOM = 1
/** Metres above and below the hem within which the picture decides what is skirt and what is worn below. */
export const BORDER = 0.03

/** Share of the width of the trunk in the middle of the chest, where an open shirt shows what is worn in it. */
const MIDDLE = 0.17
/** Share of the sleeves in colours that the middle hardly has: a print also has some of those. How far these are from it, in hue and in lightness alone. */
const FOREIGN = 0.4
const HUE = 10
const PALER = 24
/** How much lighter (Lab x 0.6) the inner one may be, unless it has quite another hue than the sleeves. */
const LIGHTER = 4
const OTHER_HUE = 12
/** Fewest pixels that tell the colours of each, and the least share of the trunk that the open shirt has to cover beside the arms. */
const TELLING = 200
const FLAPS = 0.04
/** Share of the middle that may have the colours of the sleeves: chains, a collar. */
const STRAY = 0.15

/** Bands of the trunk in which an open coat has to show what is worn in it, the share of their width at each side that is coat, how alike both sides are, how unlike the inside is, and its least share. */
const BANDS = 10
const SIDE = 0.08
const ALIKE = 12
const UNLIKE = 16
const INSIDE = 0.15

/** Share of the shins in colours that arms and chest hardly have, the least share of those on the thighs, and that of the bands of the thighs that show them. */
const OWN = 0.35
const SHOWS = 0.12
const ALONG = 0.7

/**
 * A long coat worn open over trousers: the colour of the shins goes on beside the coat up to the crotch, which that of tights
 * below a skirt never does. Returns 0 for the coat, 1 for the trousers and -1 for all else, or null.
 */
export function overTrousers({ best, pixels, size, lab, groups, part, high }: Opened, hem: number, crotch: number, chest: number): Int8Array | null {
  const leg = (i: number) => part[i] === 3 || part[i] === 4
  const must = pixels.map((i, k): number => (best[k] > BOTTOM ? -1 : part[i] === 1 || part[i] === 2 || high[i] > chest ? 0 : leg(i) && high[i] < hem - BORDER ? 1 : 2))
  const count = (g: number) => must.reduce((n, m) => n + (m === g ? 1 : 0), 0)
  if (count(0) < TELLING || count(1) < TELLING) return null
  const [above, below] = histograms(groups, Int8Array.from(must, (g) => (g === 2 ? -1 : g)), 2)
  const own = below.map((v, g) => (above[g] < 0.25 * v ? 1 : 0))
  if (below.reduce((sum, v, g) => sum + own[g] * v, 0) < OWN) return null
  // trousers go on from the shins, while folds of a dark skirt above black tights only look like them here and there
  const at = new Int32Array(size * size).fill(-1)
  pixels.forEach((i, k) => (at[i] = k))
  const joined = Uint8Array.from(must, (g) => (g === 1 ? 1 : 0))
  const front = must.flatMap((g, k) => (g === 1 ? [k] : []))
  for (let q = 0; q < front.length; q++)
    for (const d of [1, -1, size, -size]) {
      const k = at[pixels[front[q]] + d] ?? -1
      if (k < 0 || joined[k] || must[k] !== 2 || !leg(pixels[k]) || !own[groups[k]]) continue
      joined[k] = 1
      front.push(k)
    }
  const bands = Array.from({ length: 8 }, () => [0, 0])
  pixels.forEach((i, k) => {
    if (must[k] !== 2 || !leg(i) || high[i] < hem || high[i] > crotch - 0.02) return
    const band = bands[Math.min(7, Math.floor(((high[i] - hem) / (crotch - 0.02 - hem)) * 8))]
    band[0]++
    band[1] += joined[k]
  })
  const [all, shown] = [0, 1].map((n) => bands.reduce((sum, band) => sum + band[n], 0))
  if (shown < SHOWS * all || bands.filter(([n, yes]) => yes > 0.5 * SHOWS * n && yes > 2).length < ALONG * bands.length) return null
  const sure = must.map((g, k): number => (g !== 2 || part[pixels[k]] < 0 ? g : above[groups[k]] > 4 * below[groups[k]] ? 0 : leg(pixels[k]) && below[groups[k]] > 4 * above[groups[k]] ? 1 : 2))
  return divide(sure, 1, groups, pixels, size, lab)
}

/**
 * Whether one cloth lies on both sides of the trunk and another one between them all the way from the hip to the chest, as an open
 * coat shows what is worn in it. On a dress the parts lie above each other. For photos that end above the knees.
 */
export function wornOpen({ best, pixels, size, lab, part, high }: Omit<Opened, 'groups'>, hip: number, chest: number, { rim, side, alike, along }: Sides = CLOSE, has = (k: number) => best[k] <= BOTTOM && part[pixels[k]] === TRUNK): boolean {
  const bands: number[][] = Array.from({ length: BANDS }, () => [])
  pixels.forEach((i, k) => {
    const band = Math.floor(((high[i] - hip) / (chest - hip)) * BANDS)
    if (band >= 0 && band < BANDS && has(k)) bands[band].push(i)
  })
  const usual = (list: number[]) => middle(list, lab)
  const apart = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot((a[0] - b[0]) * 0.6, a[1] - b[1], a[2] - b[2])
  const told = bands.filter((band) => band.length > 40)
  const open = told.filter((band) => {
    band.sort((a, b) => (a % size) - (b % size))
    const [from, end] = [Math.floor(band.length * rim), Math.ceil(band.length * side)]
    const [left, right] = [usual(band.slice(from, end)), usual(band.slice(-end, band.length - from))]
    if (apart(left, right) > alike) return false
    const inner = band.flatMap((i, at) => (Math.min(...[left, right].map((side) => apart(side, lab.subarray(i * 3, i * 3 + 3)))) > UNLIKE ? [at / band.length] : []))
    // a stripe or a row of buttons is narrower, and what reaches one side is no inside
    return inner.length > INSIDE * band.length && inner.filter((at) => (at >= rim && at < SIDE) || (at > 1 - SIDE && at <= 1 - rim)).length < 0.05 * inner.length
  })
  return told.length > BANDS / 2 && open.length > along * told.length
}

/** Which parts of the width of a band tell the colours of both sides, how alike those have to be, and the share of the bands in which they have to be so. */
interface Sides {
  rim: number
  side: number
  alike: number
  along: number
}
const CLOSE: Sides = { rim: 0, side: SIDE, alike: ALIKE, along: ALONG }
/** Below crossed arms a jacket is lit from one side only, and its rim shines. Its lowest corner may end above that of the trousers. */
const SHADED: Sides = { rim: 0.05, side: 0.2, alike: 15, along: 0.55 }

const middle = (list: number[], lab: Float32Array) => [0, 1, 2].map((c) => list.map((i) => lab[i * 3 + c]).sort((a, b) => a - b)[list.length >> 1])

/** How far the hue (Lab) of an open jacket may be from that of its own upper half, which is lighter where the arms leave the lower one in shade. */
const DYED = 7

/**
 * Whether what looks like a skirt below a top is the lower half of that top: an open jacket, darker below crossed arms, with another
 * cloth between its sides all the way down. For photos that end above the knees, where no leg tells.
 */
export function jacketGoesOn(opened: Omit<Opened, 'groups'>, hem: number): boolean {
  const { best, pixels, lab, part, high } = opened
  const lower = pixels.filter((i, k) => best[k] === BOTTOM && part[i] !== 1 && part[i] !== 2 && high[i] > hem)
  const sleeves = pixels.filter((i, k) => best[k] === TOP && (part[i] === 1 || part[i] === 2))
  if (lower.length < TELLING || sleeves.length < TELLING) return false
  const [own, above] = [middle(lower, lab), middle(sleeves, lab)]
  if (Math.hypot(own[1] - above[1], own[2] - above[2]) > DYED) return false
  const waist = lower.map((i) => high[i]).sort((a, b) => a - b)[Math.floor(lower.length * 0.97)]
  return wornOpen(opened, hem, waist, SHADED, (k) => best[k] === BOTTOM && part[pixels[k]] !== 1 && part[pixels[k]] !== 2)
}

/** Fewest pixels of a coat in front of the legs, the least share of them that has something else beside it, and how unlike that is. */
const SIDES = 150
const FLANKED = 0.7
const OTHERS = 10

/** Heights of what a top shows in front of the legs, the lowest first, when that lies beside something else as the sides of an open coat do. */
export function coatSides({ best, pixels, size, lab, part, high }: Omit<Opened, 'groups'>, crotch: number): number[] | null {
  const legs = pixels.map((i, k) => ((part[i] === 3 || part[i] === 4) && high[i] < crotch - 0.04 && best[k] <= BOTTOM ? best[k] : -1))
  const [sides, between] = [TOP, BOTTOM].map((g) => pixels.filter((_, k) => legs[k] === g))
  if (sides.length < SIDES || between.length < SIDES) return null
  const rows = new Int32Array(size)
  for (const i of between) rows[Math.floor(i / size)]++
  // the upper and the lower half of a dress lie above each other
  if (sides.filter((i) => rows[Math.floor(i / size)] >= 8).length < FLANKED * sides.length) return null
  const [a, b] = [middle(sides, lab), middle(between, lab)]
  if (Math.hypot((a[0] - b[0]) * 0.6, a[1] - b[1], a[2] - b[2]) < OTHERS) return null
  return sides.map((i) => high[i]).sort((x, y) => x - y)
}

/** How far below the end of what spans both legs (metres) no fold of a skirt hangs, the least colourfulness (Lab) that tells cloths apart, and how far two shades of one cloth differ in hue (cosine). */
const CLEAR = 0.1
const COLOURED = 14
const ONE_HUE = 0.95

/**
 * Whether the cloth between the sides of an open coat goes on far below `hem`, where it spans both legs no more, in the same hue:
 * those are trousers. One leg may lie in the shade of the other. Black over black tells nothing.
 */
export function trousersBetween({ best, pixels, lab, part, high }: Omit<Opened, 'groups' | 'size'>, hem: number, crotch: number): boolean {
  const shown = pixels.filter((i, k) => best[k] === BOTTOM && (part[i] === 3 || part[i] === 4) && high[i] < crotch - 0.04)
  const [above, below] = [shown.filter((i) => high[i] > hem), shown.filter((i) => high[i] < hem - CLEAR)]
  if (above.length < SIDES || below.length < SIDES) return false
  const [[, a, b], [, c, d]] = [middle(above, lab), middle(below, lab)]
  const [one, two] = [Math.hypot(a, b), Math.hypot(c, d)]
  return one > COLOURED && two > COLOURED && a * c + b * d > ONE_HUE * one * two
}

/** Widest that cloth around one leg is along the shin, and the shortest piece of shin that tells it from a skirt, in metres. */
const ONE_LEG = 0.19
const SHIN = 0.1

/**
 * Whether cloth that covers both legs without a gap down to `spans` is as narrow below the `knees` as one leg alone: trousers of somebody who
 * crosses the legs or stands sideways. No skirt around two legs is. `metres` gives the size of a pixel on the legs.
 */
export function narrowAsALeg({ best, pixels, size, part, high }: Pick<Opened, 'best' | 'pixels' | 'size' | 'part' | 'high'>, spans: number, knees: number, metres: (i: number) => number): boolean {
  const rows = new Map<number, { from: number; to: number; at: number; height: number }>()
  pixels.forEach((i, k) => {
    if (best[k] !== BOTTOM || (part[i] !== 3 && part[i] !== 4) || high[i] > knees || high[i] < spans) return
    const x = i % size
    const row = rows.get((i - x) / size)
    if (!row) rows.set((i - x) / size, { from: x, to: x, at: i, height: high[i] })
    else [row.from, row.to] = [Math.min(row.from, x), Math.max(row.to, x)]
  })
  const list = [...rows.values()]
  const heights = list.map(({ height }) => height)
  if (list.length < 4 || Math.max(...heights) - Math.min(...heights) < SHIN) return false
  const wide = list.map(({ from, to, at }) => (to - from + 1) * metres(at)).sort((a, b) => a - b)
  return wide[Math.floor(wide.length * 0.75)] < ONE_LEG
}

/** Share of the pixels whose colour tells on which side of a hem they lie, how much wider a skirt is than the legs below it, the fewest pixels on either side, and how far from the hem both are looked at (metres). */
const TOLD = 0.86
const WIDER = 1.18
const BESIDE_HEM = 120
const AROUND_HEM = 0.16

/**
 * The height at which cloth between the sides of an open coat ends above something else on the legs, or null. The colours change there for
 * good and the outline jumps inwards. A shadow does only one of the two. `from` is where the cloth comes into sight.
 */
export function endsOnLegs({ best, pixels, size, groups, part, high }: Omit<Opened, 'lab'>, from: number, knees: number): number | null {
  const on = pixels.flatMap((i, k) => (best[k] === BOTTOM && (part[i] === 3 || part[i] === 4) && high[i] < from ? [k] : []))
  const rows = new Map<number, [count: number, height: number]>()
  for (const k of on) {
    const y = Math.floor(pixels[k] / size)
    const row = rows.get(y) ?? [0, 0]
    rows.set(y, [row[0] + 1, row[1] + high[pixels[k]]])
  }
  const list = [...rows.values()].map(([count, sum]) => [count, sum / count])
  const width = (low: number, top: number) => {
    const wide = list.filter(([, h]) => h > low && h < top).map(([count]) => count).sort((a, b) => a - b)
    return wide.length > 1 ? wide[wide.length >> 1] : NaN
  }
  let [found, most]: [number | null, number] = [null, TOLD]
  for (let hem = from - AROUND_HEM / 2; hem > knees / 2; hem -= 0.01) {
    const sides = [new Map<number, number>(), new Map<number, number>()]
    const all = [0, 0]
    for (const k of on) {
      const away = high[pixels[k]] - hem
      if (Math.abs(away) > AROUND_HEM) continue
      const side = away > 0 ? 0 : 1
      sides[side].set(groups[k], (sides[side].get(groups[k]) ?? 0) + 1)
      all[side]++
    }
    if (Math.min(...all) < BESIDE_HEM) continue
    let told = 0
    for (const g of new Set([...sides[0].keys(), ...sides[1].keys()])) told += Math.max((sides[0].get(g) ?? 0) / all[0], (sides[1].get(g) ?? 0) / all[1]) / 2
    if (told > most && width(hem + 0.01, hem + 0.07) > WIDER * width(hem - 0.08, hem - 0.02)) [found, most] = [hem, told]
  }
  return found
}

/**
 * How far down a skirt reaches that shows between the sides of an open coat, or null for trousers. The cloth comes into sight at `from` and covers
 * both legs without a gap down to `spans`. Legs in tights that touch each other look like a part of it, narrow as one leg, so a hem that the
 * picture tells comes first (`told`).
 */
export function skirtBetween(opened: Opened, { from, spans }: { from: number; spans: number }, crotch: number, knees: number, metres: (i: number) => number): { hem: number; told: boolean } | null {
  const ends = endsOnLegs(opened, from, knees)
  const hem = Math.max(spans, ends ?? 0)
  return trousersBetween(opened, hem, crotch) || narrowAsALeg(opened, hem, knees, metres) ? null : { hem, told: ends !== null }
}

interface Opened {
  best: ArrayLike<number>
  pixels: number[]
  size: number
  lab: Float32Array
  groups: Uint8Array
  part: Int8Array
  high: Float32Array
}

/** Fewest columns in which clothes begin right below the neck, and the pixels that may lie between the two. */
const NECKLINE = 12
const SEAM = 3

/** The column in the middle of the neckline: where clothes begin below bare skin that hangs together with the face. Null when hair or a scarf hides it. */
export function neckOf(cloth: Uint8Array, size: number, bare: (i: number) => boolean, face: (i: number) => boolean): number | null {
  const mine = new Uint8Array(size * size)
  const front: number[] = []
  for (let i = 0; i < mine.length; i++)
    if (face(i)) {
      mine[i] = 1
      front.push(i)
    }
  for (let q = 0; q < front.length; q++)
    for (const j of [front[q] - 1, front[q] + 1, front[q] - size, front[q] + size]) {
      if (j < 0 || j >= mine.length || mine[j] || cloth[j] || !bare(j)) continue
      mine[j] = 1
      front.push(j)
    }
  const low = new Int32Array(size).fill(-1)
  for (const i of front) low[i % size] = Math.max(low[i % size], i)
  const columns = [...low.keys()].filter((c) => low[c] >= 0 && Array.from({ length: SEAM }, (_, d) => low[c] + (d + 1) * size).some((i) => cloth[i]))
  return columns.length < NECKLINE ? null : columns[columns.length >> 1]
}

/**
 * A printed shirt worn open over a plain top: sleeves and sides are of one cloth, the middle of the chest is of another from the
 * neck to the hem. Returns 0 for the open shirt, 1 for the top in it and -1 for all else, or null. The pale shirt in a dark
 * jacket is told apart later, by its light (`bake/inner.ts`), unless its `hue` tells: a brown jacket over a white shirt. `middleOf` is the
 * column in which the neck ends, for photos that cut off one shoulder.
 */
export function openShirt({ best, pixels, size, lab, groups, part, high }: Opened, hue = false, middleOf: number | null = null): Int8Array | null {
  const ends = Array.from({ length: size }, () => [size, -1])
  part.forEach((p, i) => {
    if (p !== TRUNK) return
    const row = ends[Math.floor(i / size)]
    row[0] = Math.min(row[0], i % size)
    row[1] = Math.max(row[1], i % size)
  })
  const must = pixels.map((i, k): number => {
    if (best[k] !== TOP) return -1
    if (part[i] === 1 || part[i] === 2) return 0
    const [left, right] = ends[Math.floor(i / size)]
    // in a portrait a hand that nobody sees may lie in front of the fitted chest
    return (part[i] === TRUNK || (middleOf !== null && part[i] < 0)) && Math.abs((i % size) - (middleOf ?? (left + right) / 2)) < MIDDLE * (right - left) ? 1 : 2
  })
  const count = (g: number) => must.reduce((n, m) => n + (m === g ? 1 : 0), 0)
  if (count(0) < TELLING || count(1) < TELLING) return null
  const [sleeve, core] = histograms(groups, Int8Array.from(must, (g) => (g === 2 ? -1 : g)), 2)
  const strange = sleeve.map((v, g) => (core[g] < 0.25 * v ? 1 : 0))
  if (sleeve.reduce((sum, v, g) => sum + strange[g] * v, 0) < FOREIGN) return null
  const mean = (g: number, some: (k: number) => boolean) => {
    const sum = [0, 0, 0, 0]
    must.forEach((m, k) => {
      if (m !== g || !some(k)) return
      sum[3]++
      for (let c = 0; c < 3; c++) sum[c] += lab[pixels[k] * 3 + c]
    })
    return sum.map((v) => v / Math.max(1, sum[3]))
  }
  const [whole, middle, odd] = [mean(0, () => true), mean(1, () => true), mean(0, (k) => strange[groups[k]] > 0)]
  if (middle[0] * 0.6 > whole[0] * 0.6 + LIGHTER && !(hue && Math.hypot(whole[1] - middle[1], whole[2] - middle[2]) > OTHER_HUE)) return null
  // other light makes cloth lighter, but gives it hardly another hue
  if (spreadOf(must, 0, pixels, lab, strange, groups) < HUE && Math.hypot(odd[1] - middle[1], odd[2] - middle[2]) < HUE && (odd[0] - middle[0]) * 0.6 < PALER) return null
  // a print on the chest ends above the hem, where the cloth of the sleeves shows again
  const heights = pixels.flatMap((i, k) => (must[k] === 1 ? [high[i]] : []))
  const [low, top] = heights.reduce(([a, b], h) => [Math.min(a, h), Math.max(b, h)], [Infinity, -Infinity])
  const bands = Array.from({ length: 8 }, () => [0, 0])
  pixels.forEach((i, k) => {
    if (must[k] !== 1) return
    const band = bands[Math.min(7, Math.floor(((high[i] - low) / Math.max(1e-6, top - low)) * 8))]
    band[core[groups[k]] > sleeve[groups[k]] ? 1 : 0]++
  })
  if (bands.some(([no, yes], n) => n < 4 && no > yes) || bands.reduce((sum, [no]) => sum + no, 0) > STRAY * count(1)) return null
  // the fitted arm covers a little of the top beside it
  const sure = must.map((g, k): number => (g === 0 && core[groups[k]] > sleeve[groups[k]] ? 2 : g === 1 && sleeve[groups[k]] > core[groups[k]] ? 2 : g))
  const side = divide(sure, 1, groups, pixels, size, lab)
  if (!side) return null
  const trunk = pixels.reduce((n, i, k) => n + (part[i] === TRUNK && best[k] === TOP ? 1 : 0), 0)
  const flaps = pixels.reduce((n, i, k) => n + (part[i] === TRUNK && side[k] === 0 ? 1 : 0), 0)
  return flaps < FLAPS * trunk ? null : side
}

/** How far the colours of some pixels lie from their mean, without lightness: a print has many hues. */
function spreadOf(must: number[], g: number, pixels: number[], lab: Float32Array, some: ArrayLike<number>, groups: Uint8Array): number {
  let [n, a, b, all] = [0, 0, 0, 0]
  must.forEach((m, k) => {
    if (m !== g || !some[groups[k]]) return
    const [x, y] = [lab[pixels[k] * 3 + 1], lab[pixels[k] * 3 + 2]]
    n++
    a += x
    b += y
    all += x * x + y * y
  })
  return n ? Math.sqrt(Math.max(0, all / n - (a / n) ** 2 - (b / n) ** 2)) : 0
}
