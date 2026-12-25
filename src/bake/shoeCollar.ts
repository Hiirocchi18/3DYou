/** Where a shoe ends on the leg, read from the photo with a tall boot that is laid over it. */
import { SIDES, type Rig, type Side } from '@/body/skeleton'
import { clamp } from '@/core/linalg'
import { skinPositions, vertexNormals } from '@/core/mesh'
import { projectPoints, renderDepth } from '@/core/raster'
import type { FeetFit } from '@/fit/feet'
import { facesOf, shapeShoe, usualShoe, type ShoePlan } from '@/fit/shoe'
import { lastOf, shoeSkin, toRest } from '@/fit/shoePose'
import { likeness, likenessKnown, onCuff, shareAt, type ShoePhoto, type Surroundings } from './shoeSkin'
import { SKIN, type Shot } from './shot'
import { EPS } from './texels'

export interface Collar {
  opening: ShoePlan['opening']
  /** Highest place that belongs to the shoe or to a sock in it, at rest, and whether trousers hide the rest. */
  top: number
  hidden: boolean
  /** Straps with skin between them. */
  open: boolean
  /** The hue of the shoe where a sock of other colours is seen above it, and how far the shoe strays from it. */
  sock?: { from: number; hue: number[]; limit: number }
  /** Set for a shaft that ends higher than the network says, because tights and leather are alike to it. */
  shaft?: number
  /** Where the shaft ends on the left and on the right foot, as far as each one tells. */
  ends?: Partial<Record<Side, number>>
  /** The colour of the leg above it, if that told where it ends. */
  leg?: number[]
  /** The hues of shoe and trousers when a cuff lies on the shoe, and the heights at rest at which it begins. */
  cuff?: Surroundings['cuff']
  hem?: Hem
}

/** Heights at rest of a line around the ankle. */
export type Hem = ShoePlan['opening']

interface Seen {
  y: number
  vote: number
  color: number[]
  /** A turned-up trouser leg that was taken for the shoe. */
  cuff?: boolean
  /** Trousers for sure. */
  cloth: boolean
  /** How much the photo varies within a few millimetres, as a log. Laces and folds do, and tights hardly. */
  grain: number
  /** Leather where the network may well have seen skin. */
  strap: boolean
  /** Which of the feet it is. */
  foot: number
}

type Told = Pick<Seen, 'y' | 'vote' | 'color'>

const COARSE = 4
const TALL = 0.3
const COLUMNS = 48
const ROWS = 40
/** Low shoes do not reach this far. What is shoe up to here has a sock in it. */
const SOCK = 0.1
/** From this height on it is a boot. */
export const BOOT = 0.15
/** The same when nothing else explains it. */
const ANKLE_BOOT = 0.128
/** Boots that reach beyond this height get a shaft with the folds of the photo. Up to here the shaft is a part of the shoe: a tube of its own around the leg, which ends in a clean edge where the photo shows it. */
export const SHAFT = 0.275
/** So high goes the boot itself below such a shaft. */
const UNDER = 0.2
/** The same when tights go into it. */
const LOW_BOOT = 0.12
/** Share of a shoe below the ankle that must be skin before it is open, and the least number of places that tell. */
const BARE = 0.15
const ENOUGH = 40
/** Up to here a cuff lies on a low shoe. Trousers that begin higher only fall onto a boot. */
const CUFF = 0.1
/** Tights end a little inside of a boot. */
const INTO = 0.008

export function readCollar(fit: FeetFit, rig: Rig, matrices: ArrayLike<number>, photo: ShoePhoto, around: Surroundings): Collar {
  const { shot } = photo
  const at = new Float64Array(3)
  const rgb = [0, 0, 0]
  const kinds = new Float32Array(4)
  // what the legs hide says nothing
  const [w, h] = [Math.ceil(shot.camera.width / COARSE), Math.ceil(shot.camera.height / COARSE)]
  const camera = { width: w, height: h, focal: shot.camera.focal / COARSE, cx: shot.camera.cx / COARSE, cy: shot.camera.cy / COARSE }
  const { inverse } = renderDepth(projectPoints(camera, photo.legs.points), photo.legs.triangles, w, h)
  // front, sides and back
  const seen: Seen[][] = [[], [], []]
  const shown: { skin: number; all: number }[] = []
  // brown leather is close to skin: only where the two differ does the colour have a say
  const telling = around.skin !== null && likenessKnown(around.shoe, around.skin)
  for (const found of [fit.feet.l, fit.feet.r]) {
    if (!found) continue
    const show = { skin: 0, all: 0 }
    shown.push(show)
    const last = lastOf(rig, fit.plan, found.form)
    const { sheets } = shapeShoe({ ...fit.plan, opening: { back: TALL, side: TALL, front: TALL } }, found.form, { columns: COLUMNS, upper: ROWS })
    const [upper] = sheets
    const bound = shoeSkin(last, upper.points)
    const rest = toRest(last, upper.points, bound)
    const points = skinPositions(rest, bound.bones, bound.weights, matrices)
    const normals = vertexNormals(points, facesOf(upper, 0, found.form.side === 'l'))
    for (let i = 0; i < points.length / 3; i++) {
      const [x, y, z] = [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]
      const facing = -(normals[i * 3] * x + normals[i * 3 + 1] * y + normals[i * 3 + 2] * z) / Math.hypot(x, y, z)
      if (facing < 0.35) continue
      shot.place(x, y, z, at)
      const front = inverse.data[Math.floor(at[1] / COARSE) * w + Math.floor(at[0] / COARSE)]
      if (front > 0 && 1 / at[2] - 1 / front > 0.03) continue
      if (shot.material(at[0], at[1], kinds) < 0.5) continue
      const shoe = shareAt(photo, at[0], at[1])
      const height = rest[i * 3 + 1]
      shot.color(at[0], at[1], rgb)
      const bare = around.skin && telling && (kinds[SKIN] > 0.1 || (height > 0.055 && hasHueOf(rgb, around.skin))) ? 1 - likeness(rgb, around.shoe, around.skin) : kinds[SKIN]
      if (height < 0.075) {
        show.all++
        if (kinds[SKIN] > 0.5 && (!telling || bare > 0.4)) show.skin++
      }
      const vote = bare > 0.5 || (around.tights && shareAt({ ...photo, share: around.tights }, at[0], at[1]) > 0.5) ? -1 : shoe > 0.5 ? 1 : 0
      const cloth = shareAt({ ...photo, share: around.cloth }, at[0], at[1])
      const way = Math.abs(((i % (COLUMNS + 1)) / COLUMNS) * 2 - 1)
      seen[way < 0.3 ? 0 : way < 0.72 ? 1 : 2].push({ y: height, vote, grain: around.tights ? grainAt(shot, at[0], at[1], shot.camera.focal / Math.hypot(x, y, z)) : 0, cloth: cloth > 0.6, strap: bare < 0.4 && cloth < 0.3, foot: shown.length, color: rgb.map((v) => Math.log(v + EPS)) })
    }
  }
  const cuff = cuffOn(seen.flat())
  // networks take turned-up trousers for a part of the shoe
  if (cuff) for (const v of seen.flat()) if (v.y > 0.05 && v.vote > 0 && onCuff(cuff, v.color.map((c) => Math.exp(c) - EPS)) > 0.45) [v.vote, v.cuff] = [-1, true]
  const usual = usualShoe().opening
  const ends = seen.map((list) => {
    list.sort((a, b) => a.y - b.y)
    let [sum, best, top, after] = [0, 0, 0, 0]
    for (const { y, vote } of list) {
      sum += vote
      if (sum > best) [best, top, after] = [sum, y, 0]
      else if (vote < 0 && y < top + 0.05) after++
    }
    return { top, cut: after > 3 && best > 5, known: best > 5 }
  })
  const seenTop = Math.max(...ends.map((e) => (e.known ? e.top : 0)))
  const told = seenTop > LOW_BOOT ? shaftIn(seen.flat(), seenTop) : undefined
  const shaft = told?.top ?? (around.tights ? shaftOf(seen[0], seenTop) : undefined)
  const top = shaft ?? seenTop
  const open = showsToes(shown)
  const hidden = !ends.some((e) => e.cut)
  if (open) {
    // the highest strap ends the shoe
    const straps = seen.flat().filter((v) => v.strap && v.y < BOOT).map((v) => v.y).sort((a, b) => a - b)
    const y = clamp(straps.length ? straps[Math.floor(straps.length * 0.985)] + 0.005 : 0.115, 0.06, 0.13)
    return { opening: { back: y, side: y, front: y + 0.008 }, top, hidden, open }
  }
  const hues = huesOf(seen.flat(), cuff?.least ?? -Infinity)
  // the network may take a sock for the shaft of a boot. On crossed legs little is seen of its front, and it shows itself beside that
  const sock = hues && !told && !around.tights && top > SOCK && top < SHAFT ? sockFrom(seen[0], hues) ?? (top > ANKLE_BOOT ? sockFrom(seen.flat(), hues) : null) : null
  // where tights go in one sees the end of a boot, however low it is
  if (!sock && top > (around.tights ? LOW_BOOT : BOOT)) {
    const y = top > SHAFT ? UNDER : top + (told || (around.tights && !shaft) ? INTO : 0)
    const sides = SIDES.filter((side) => fit.feet[side])
    const ends = told && Object.fromEntries(sides.flatMap((side, i) => (told.ends.has(i + 1) ? [[side, told.ends.get(i + 1)]] : [])))
    return { opening: { back: y, side: y, front: y }, top, hidden, open, shaft, ends, leg: told?.leg }
  }
  const [front, side, back] = ends.map(({ top, cut }, i) => {
    const plain = [usual.front, usual.side, usual.back][i]
    return cut ? Math.min(plain + 0.03, Math.max(plain - 0.025, top)) : plain
  })
  // the cuff hides the collar and was taken from the trousers with the shoe: it stays a part of the shoe, in its own cloth, and reaches up into the trousers
  if (cuff && seen.flat().filter((v) => v.cuff && v.y < CUFF).length > 5 + 0.15 * seen.flat().filter((v) => v.vote > 0 && v.y > 0.05 && v.y < CUFF).length) {
    const hem = hemOn(seen[1]) ?? hemOn(seen[0]) ?? 0.07
    return { opening: { front: 0.116, side: 0.112, back: 0.12 }, top, hidden, open, cuff, hem: { front: Math.max(hem, hemOn(seen[0]) ?? 0) + 0.006, side: hem, back: hem + 0.004 } }
  }
  if (sock) {
    // the higher the tongue, the higher the sides, or the collar gets a beak
    const side = clamp(sock.from - 0.024, 0.052, usual.side + 0.014)
    return { opening: { front: Math.max(0.07, sock.from), side, back: Math.max(usual.back - 0.015, side + 0.004) }, top, hidden, open, sock }
  }
  // no low shoe goes so high without a sock in it. The front of an ankle boot shines, or trousers fall onto it, and it seems to end lower
  if (top > ANKLE_BOOT && hues && hues.strange(seen.flat().filter((v) => v.vote > 0 && v.y > 0.08)) < 0.25) return { opening: { front: top, side: top - 0.006, back: top }, top, hidden, open }
  return { opening: { front, side: Math.min(side, front - 0.01, back - 0.005), back }, top, hidden, open, cuff }
}

/** How far a colour may be from the hue of skin, as a log, to be skin where the network sees none: a bright sock is further from leather than skin is. */
const HUE = 0.5
const hasHueOf = (rgb: number[], skin: number[]): boolean => {
  const off = rgb.map((v, k) => Math.log((v + EPS) / (skin[k] + EPS)))
  return Math.hypot(off[0] - off[1], off[2] - off[1]) < HUE
}

/**
 * Whether the shoes leave the foot bare. Shoes come in pairs, so both have to show skin where they are seen: a leg in front of
 * the other shoe, or a hue near that of skin, does not make a sandal. In case of doubt a shoe is closed.
 */
export function showsToes(feet: { skin: number; all: number }[]): boolean {
  const seen = feet.filter((f) => f.all >= ENOUGH)
  return seen.length > 0 && seen.every((f) => f.skin > BARE * f.all)
}

/** Variation of the photo in a square of about a centimetre. */
function grainAt(shot: Shot, x: number, y: number, perMetre: number): number {
  const step = Math.max(1, 0.002 * perMetre)
  const rgb = [0, 0, 0]
  let [sum, squares] = [0, 0]
  for (let a = -3; a <= 3; a++)
    for (let b = -3; b <= 3; b++) {
      shot.color(x + a * step, y + b * step, rgb)
      const v = Math.log(rgb[1] + EPS)
      sum += v
      squares += v * v
    }
  return Math.sqrt(Math.max(0, squares / 49 - (sum / 49) ** 2))
}

/** Leather and what goes into it differ by this much, as a log, when their colours are to tell them apart. */
const APART = 1
/** From this height on the leg is out of all boots that are read here. */
const ABOVE_BOOTS = 0.25

/**
 * Where a boot ends on tights or trousers of another colour. Networks take the upper part of a plain shaft for the leg, and what
 * they leave there would stay on the tights as a black rag. The boot covers the longer of the two shafts.
 */
export function shaftIn(seen: Pick<Seen, 'y' | 'vote' | 'color' | 'foot'>[], from: number): { top: number; ends: Map<number, number>; leg: number[] } | undefined {
  const middle = (list: typeof seen) => [0, 1, 2].map((k) => list.map((v) => v.color[k]).sort((a, b) => a - b)[list.length >> 1])
  const [low, high] = [seen.filter((v) => v.vote > 0 && v.y > 0.05 && v.y < from), seen.filter((v) => v.vote <= 0 && v.y > ABOVE_BOOTS)]
  if (low.length < 20 || high.length < 20) return undefined
  const [shoe, leg] = [middle(low), middle(high)]
  const off = (a: number[], b: number[]) => Math.hypot(...a.map((v, k) => v - b[k])) / Math.sqrt(3)
  if (off(shoe, leg) < APART) return undefined
  const ends = new Map<number, number>()
  for (const foot of new Set(seen.map((v) => v.foot))) {
    let [sum, best, top] = [0, 0, 0]
    for (const { y, color } of seen.filter((v) => v.foot === foot && v.y > from - 0.03).sort((a, b) => a.y - b.y)) {
      sum += off(color, shoe) < off(color, leg) ? 1 : -1
      if (sum > best) [best, top] = [sum, y]
    }
    if (best > 3) ends.set(foot, top)
  }
  const top = Math.max(0, ...ends.values())
  return top > from + 0.012 ? { top, ends, leg: leg.map((v) => Math.exp(v) - EPS) } : undefined
}

/** Where a black boot ends on black tights: there the picture becomes calm. */
function shaftOf(front: Seen[], from: number): number | undefined {
  const middle = (low: number, high: number) => {
    const list = front.filter((v) => v.y >= low && v.y < high).map((v) => v.grain).sort((a, b) => a - b)
    return list.length > 8 ? list[list.length >> 1] : 0
  }
  const [shoe, tights] = [middle(0.05, 0.1), middle(0.23, TALL)]
  if (!shoe || !tights || shoe < 1.8 * tights) return undefined
  const limit = Math.sqrt(shoe * tights)
  let y = from
  while (y < 0.23 && middle(y - 0.005, y + 0.015) > limit) y += 0.005
  return y > from + 0.012 ? y + 0.005 : undefined
}

/** From this much on, as a log, a shoe is so dark that its lightness tells it from the trousers better than its hue. */
const DARKER = 0.9

/** Hues of shoe and trousers, when the trousers are the more colourful of the two. Shine and shadows only ever make a hue weaker. */
function cuffOn(seen: Seen[]): Surroundings['cuff'] {
  const hue = (list: Seen[]) => [0, 2].map((k) => list.map(({ color }) => color[k] - color[1]).sort((a, b) => a - b)[list.length >> 1])
  const [low, high] = [seen.filter((v) => v.vote > 0 && v.y < 0.05), seen.filter((v) => v.cloth && v.y > 0.08)]
  if (low.length < 20 || high.length < 20) return undefined
  const [shoe, cloth] = [hue(low), hue(high)]
  if (Math.hypot(...cloth) <= Math.hypot(...shoe) + 0.25) return undefined
  // black leather takes on the hue of the trousers above it, but never their lightness
  const level = (list: Seen[]) => list.map(({ color }) => (color[0] + color[1] + color[2]) / 3).sort((a, b) => a - b)[list.length >> 1]
  const [dark, light] = [level(low), level(high)]
  return { shoe, cloth, least: light - dark > DARKER ? (light + dark) / 2 : -Infinity }
}

/** The height above which the cuff lies on the shoe. */
function hemOn(seen: Seen[]): number | null {
  const list = seen.filter((v) => v.y > 0.045 && v.y < 0.11 && (v.cuff || v.vote > 0))
  const cloth = list.filter((v) => v.cuff).length
  if (cloth < 5 || list.length - cloth < 5) return null
  // the list goes upwards
  let [right, best, at] = [cloth, cloth, list[0].y]
  for (const { y, cuff } of list) {
    right += cuff ? -1 : 1
    if (right > best) [best, at] = [right, y]
  }
  return clamp(at, 0.055, 0.085)
}

/** Where on the instep a sock of another colour begins, if there is one. Laces and highlights differ in lightness, socks in hue. */
export function sockFrom(where: Told[], hues: Hues): { from: number; hue: number[]; limit: number } | null {
  const list = where.filter((v) => v.vote > 0)
  let [best, at] = [0.4, 0]
  for (let y = 0.056; y < 0.112; y += 0.004) {
    const below = list.filter((v) => v.y < y)
    const above = list.filter((v) => v.y >= y)
    if (below.length < 12 || above.length < 8) continue
    const step = hues.strange(above) - hues.strange(below)
    if (step > best) [best, at] = [step, y]
  }
  return at ? { from: at, hue: hues.usual, limit: hues.limit } : null
}

/** The hue of the leather, how far places of the shoe itself are from it, and the share of a list that is further away. */
interface Hues {
  usual: number[]
  limit: number
  strange: (list: Told[]) => number
}

/** What is darker than `least` is black leather, whose hue tells nothing. */
export function huesOf(seen: Told[], least: number): Hues | null {
  const hue = ({ color: [r, g, b] }: Told) => [r - g, b - g]
  // the front half of the shoe is never sock
  const low = seen.filter((v) => v.vote > 0 && v.y < 0.05).map(hue)
  if (low.length < 20) return null
  const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]
  const usual = [0, 1].map((k) => middle(low.map((v) => v[k])))
  const off = (v: number[]) => Math.hypot(v[0] - usual[0], v[1] - usual[1])
  const limit = Math.max(0.3, 1.7 * middle(low.map(off)))
  return { usual, limit, strange: (list) => list.filter((v) => v.color[0] + v.color[1] + v.color[2] >= 3 * least && off(hue(v)) > limit).length / Math.max(1, list.length) }
}
