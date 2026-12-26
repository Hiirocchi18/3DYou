/** Colours of eyes, lips and brows, freed from the light of the photo. */
import type { Scan } from '@/avatar/types'
import { luminance } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { least, shade } from '@/bake/light'
import { BROWS, LIPS } from '@/bake/rings'
import type { Shot } from '@/bake/shot'
import { PUPIL } from '@/body/eyes'
import { OPENINGS } from '@/fit/skin'
import type { Covers } from '@/photo/covers'
import type { MouthLook } from '@/photo/teeth'
import type { Detail, FaceResult } from '@/photo/types'
import { irisHue, lightEyes, unmixEye, WHITE, whiteOf, type EyeParts, type Settled } from './unmix'

/** Eyes that are too small in the photo get a middle brown, or a dark one if the brows are black or the skin is dark. */
const IRIS: Vec3 = [0.095, 0.042, 0.018]
const DARK_IRIS: Vec3 = [0.034, 0.0155, 0.0085]
const BLACK_BROWS = [0.09, 0.03]
const DARK_SKIN = [0.24, 0.1]
/** Brightness of most brown eyes, below black brows and usual ones, and how much of it is taken for one that is only a few pixels wide. */
const BROWN = { usual: 0.036, black: 0.023 }
const USUAL = 0.45
/** Blur mixes white into a dark iris, and there is always something that shines on it, so it is darker than it looks by this much. */
const DARKER = 0.72
/** The white of a small eye is mixed with skin, whose hue is not that of the light. An iris takes this share of it. */
const TINTED = { brown: 0.25, light: 0.8 }
/** Radius of an iris in pixels below which its colour is a guess, and from which it is certain. */
const BLURRED = 1.6
const SHARP = 3.6
/** From the first of these radii on a photo shows places of an iris that tell its hue, and from the second on nothing else is asked. */
const LARGE = [6.5, 11]
/** How teeth look in the photo that are not seen, against usual ones in the same light. */
const TEETH: Vec3 = [0.95, 0.92, 0.88]
/** White teeth right behind the lips are at most this much brighter than usual ones further back. */
const BRIGHTEST = 3
/** How much of the difference to usual teeth stays in another light, as exponents, and its limits. */
const KEPT = { level: 0.8, hue: 0.7, least: 0.9, most: 1.6 }
/** The dark between both rows of teeth has a colour of its own from so many pixels of the photo on. */
const GAPES = 1.4
/** Light on eyes apart from the shade of the lids, when the photo does not show enough of them. */
const OPEN: Vec3 = [0.52, 0.46, 0.42]

/** Centre of an iris, the two points at its sides, and the opening between the lids: the right eye, then the left. */
const EYES = [
  { centre: 468, sides: [469, 471], opening: OPENINGS[0] },
  { centre: 473, sides: [474, 476], opening: OPENINGS[1] },
]

type Ring = [number, number][]

export interface FaceColours {
  eyes: Scan['eyes']
  /** Light on the left and the right eye against the light on skin, and teeth against usual ones in the light between the lips. */
  shade: { eyes: [Vec3, Vec3]; mouth: Vec3; deep?: Vec3 }
  /** What shines on the left and the right eye. Undefined where the photo is too small to tell. */
  glints: [Settled['glint'] | undefined, Settled['glint'] | undefined]
  /** The parts of the left and the right eye in the photo, if it shows them, without the light that lies over all of it. */
  parts: [EyeParts | null, EyeParts | null]
  lips: Vec3 | null
  brows: Vec3 | null
  /** Radius of the irises in pixels of the detail image. */
  sharpness: number
}

const inside = (ring: Ring, x: number, y: number) => {
  let odd = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i]
    const [bx, by] = ring[j]
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd
  }
  return odd
}

const areaOf = (ring: Ring) => Math.abs(ring.reduce((sum, [x, y], i) => sum + x * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * y, 0)) / 2

/** Larger or smaller around its middle. */
function scaled(ring: Ring, k: number): Ring {
  const x = ring.reduce((sum, p) => sum + p[0], 0) / ring.length
  const y = ring.reduce((sum, p) => sum + p[1], 0) / ring.length
  return ring.map((p) => [x + (p[0] - x) * k, y + (p[1] - y) * k])
}

/** Mean of the colours whose brightness lies between two shares of the sorted list. */
function between(colours: Vec3[], from: number, to: number): Vec3 | null {
  if (colours.length < 3) return null
  const sorted = [...colours].sort((a, b) => luminance(...a) - luminance(...b))
  const part = sorted.slice(Math.floor(from * sorted.length), Math.max(Math.floor(from * sorted.length) + 1, Math.ceil(to * sorted.length)))
  return [0, 1, 2].map((c) => part.reduce((sum, rgb) => sum + rgb[c], 0) / part.length) as Vec3
}

/**
 * Keeps an iris within the narrow range of hues that irises have, from brown (`cool` 0) over green to blue (1). The hue of a
 * light one is that of a grey-blue eye unless its `radius` in pixels is large enough to know better. `black` tells of the brows.
 * `known` is the hue that a large iris shows, and how surely.
 */
function natural([red, green, blue]: Vec3, cool: number, radius: number, black: number, known: { red: number; blue: number; sure: number }): Vec3 {
  const g = Math.max(1e-4, green)
  const trust = lerp(0.35, 1, smoothstep(3, 10, radius))
  const warmth = lerp(lerp(clamp(red / g, 1.8, 2.6), lerp(0.84, clamp(red / g, 0.58, 1.1), trust), cool), known.red, known.sure)
  const depth = lerp(lerp(clamp(blue / g, 0.3, 0.58), lerp(1.08, clamp(blue / g, 0.55, 1.4), trust), cool), known.blue, known.sure)
  const seen = luminance(red, green, blue)
  const usual = Math.max(1e-4, seen) * (lerp(BROWN.usual, BROWN.black, black) / Math.max(1e-4, seen)) ** (USUAL * (1 - smoothstep(3, 10, radius)) * (1 - cool))
  const level = clamp(usual, lerp(0.01, 0.06, cool), lerp(0.08, 0.13, cool))
  const k = level / luminance(warmth, 1, depth)
  return [warmth * k, k, depth * k]
}

/** Red and blue against green in a brown iris. How cool an iris has to look to be blue or green below black brows, and how black those have to be to count. */
const BROWNISH = [2.25, 0.36] as const
const CLEARLY = [0.55, 0.85]
const TELLS = [0.6, 0.95]

/**
 * Black brows mostly go with brown eyes. An iris below them that is only half cool mirrors something, such as the lenses of glasses, but
 * one that is clearly blue or green is that. Returns `cool`, and red and blue against green.
 */
export function brownBelow(black: number, cool: number, red: number, blue: number): [cool: number, red: number, blue: number] {
  const brown = smoothstep(TELLS[0], TELLS[1], black) * (1 - smoothstep(CLEARLY[0], CLEARLY[1], cool))
  return [cool * (1 - brown), red * (BROWNISH[0] / red) ** brown, blue * (BROWNISH[1] / blue) ** brown]
}

const mix = (a: Vec3, b: Vec3, t: number) => a.map((v, c) => v + (b[c] - v) * t) as Vec3
/** The same in steps that look even, so that little of something light does not make a dark colour light. */
const blend = (a: Vec3, b: Vec3, t: number) => a.map((v, c) => v * (b[c] / v) ** t) as Vec3

/** What the photo shows between the lips, the colours that teeth and tongue would have there in white light, and the light that falls on them. */
export interface MouthShot {
  look: MouthLook
  usual: { teeth: Vec3; flesh: Vec3 }
  lamp: ArrayLike<number>
}

/**
 * Teeth and tongue against usual ones in the same light. What the photo leaves dark is dark, whether it is teeth or not.
 * `enamel` is the part of it that teeth keep in any other light: between the same lips much the same share of it gets to
 * them, and some of their hue is their own.
 */
export function inMouth(shot: MouthShot | null): { mouth: Vec3; deep?: Vec3; enamel?: Vec3 } {
  if (!shot) return { mouth: TEETH }
  const { look, usual, lamp } = shot
  const dark = (1 - look.upper - look.lower) * look.gap > GAPES ? look.dark : null
  const against = (seen: Vec3, own: Vec3, most: number) => seen.map((v, c) => clamp(v / (own[c] * lamp[c]), 0.03, most)) as Vec3
  // the hue of almost nothing is noise
  const level = dark && luminance(...against(dark, usual.flesh, 1.6))
  const deep = level && { deep: against(dark, usual.flesh, 1.6).map((v) => clamp(v, 0.65 * level, 1.35 * level)) as Vec3 }
  if (!look.teeth) return { mouth: dark ? against(dark, usual.teeth, 1.6) : TEETH, ...deep }
  const mouth = against(look.teeth, usual.teeth, BRIGHTEST)
  const bright = luminance(...mouth)
  const enamel = mouth.map((v) => clamp(bright ** KEPT.level, KEPT.least, KEPT.most) * clamp(v / bright, 0.75, 1.3) ** KEPT.hue) as Vec3
  return { mouth, enamel, ...deep }
}

/**
 * `tone` is the own colour of the skin, and `veil` the light that lies over everything in the photo, see black.ts. Nothing is read
 * from eyes behind dark glasses, nor from lips under a mask.
 */
export function faceColours(face: FaceResult, detail: Detail, shot: Shot, light: Float32Array, tone: Vec3, browAt: (x: number, y: number) => number, mouth: MouthShot | null, veil: Vec3, hidden: Pick<Covers, 'mask' | 'dark'> = { mask: null, dark: false }): FaceColours {
  const at = (id: number): [number, number] => [(face.points[id * 3] - detail.x) * detail.scale, (face.points[id * 3 + 1] - detail.y) * detail.scale]
  const rgb = [0, 0, 0]
  const colour = (x: number, y: number): Vec3 => {
    shot.color(x, y, rgb)
    return rgb.map((v, c) => Math.max(0, v - veil[c])) as Vec3
  }
  const each = (ring: Ring, visit: (rgb: Vec3, x: number, y: number) => void) => {
    const xs = ring.map((p) => p[0])
    const ys = ring.map((p) => p[1])
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(detail.image.height - 1, Math.max(...ys)); y++)
      for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(detail.image.width - 1, Math.max(...xs)); x++) {
        if (!inside(ring, x + 0.5, y + 0.5)) continue
        visit(colour(x + 0.5, y + 0.5), x + 0.5, y + 0.5)
      }
  }
  const normal = new Float64Array(3)
  const lit = [1, 1, 1]
  const weakest = least(light)
  /** Own colour of a place on the skin. */
  const own = (rgb: Vec3, x: number, y: number): Vec3 => {
    if (!shot.normal(x, y, normal)) normal.set([0, 0, 1])
    shade(light, normal[0], normal[1], normal[2], lit)
    return rgb.map((v, c) => v / Math.max(weakest, lit[c])) as Vec3
  }

  shade(light, 0, 0, 1, lit)
  const lamp = lit.map((l) => Math.max(weakest, l)) as Vec3
  const usual = lamp.map((l, c) => l * OPEN[c] * WHITE[c]) as Vec3
  const times = (rgb: Vec3, k: number) => rgb.map((v, c) => v * k * lamp[c] * OPEN[c]) as Vec3
  // eyes: both together, unless the head hides one of them
  const places = EYES.map(({ centre, sides, opening }) => {
    const [a, b] = sides.map(at)
    return { opening: opening.map(at), iris: at(centre), radius: Math.hypot(a[0] - b[0], a[1] - b[1]) / 2 }
  })
  const areas = places.map((e) => areaOf(e.opening))
  const looked = places.map((place, k) => {
    if (hidden.dark || areas[k] < 0.5 * Math.max(...areas) || place.radius < BLURRED) return null
    // eyes that lie deep in the shade have skin around them that does too
    const around: number[] = []
    const [near, far] = [1.3, 1.8].map((size) => scaled(place.opening, size))
    each(far, (skin, x, y) => {
      if (!inside(near, x, y)) around.push(luminance(...skin) / luminance(...(tone.map((v, c) => v * lamp[c]) as Vec3)))
    })
    const reached = around.length ? clamp(around.sort((a, b) => a - b)[around.length >> 1] * 1.15, 0.05, 1.2) : 1
    const white = usual.map((v) => v * reached) as Vec3
    const parts = unmixEye(colour, place, { white, iris: times(IRIS, reached), pupil: times([1, 1, 1], 0.004) })
    return { ...parts, white: whiteOf(parts.white, white, tone), weight: areas[k] / (0.1 + parts.error) }
  })
  const seen = looked.flatMap((e) => e ?? [])
  const total = seen.reduce((sum, e) => sum + e.weight, 0)
  const mean = (of: Vec3[], usually: Vec3) => (total ? ([0, 1, 2].map((c) => seen.reduce((sum, e, i) => sum + e.weight * of[i][c], 0) / total) as Vec3) : usually)
  const radius = Math.max(...places.map((e) => e.radius))
  const known = smoothstep(BLURRED, SHARP, radius)
  // how much of the light gets to an eye; the skin around tints it, but part of that hue is only mixed in by the blur
  const lightOn = (white: Vec3, tinted: number) => lamp.map((l, c) => {
    const level = clamp(luminance(...white) / luminance(...(lamp.map((v, i) => v * WHITE[i]) as Vec3)), 0.03, 1.1)
    const hue = white[c] / (l * WHITE[c]) / Math.max(1e-4, luminance(...(white.map((v, i) => v / (lamp[i] * WHITE[i])) as Vec3)))
    return lerp(OPEN[c], level * clamp(hue, 0.6, 1.6) ** tinted, known)
  }) as Vec3
  const both = mean(seen.map((e) => e.white), usual)
  const onBoth = lightOn(both, TINTED.light)
  // the nose can keep the light from one of them, if they are large enough to see the difference
  const onEyes = [1, 0].map((k) => (looked[k] ? lightOn(mix(both, looked[k].white, smoothstep(1.2 * BLURRED, 1.5 * SHARP, places[k].radius)), TINTED.light) : onBoth)) as [Vec3, Vec3]
  // both eyes tell together whether they are dark, and only then what shines on them; dark eyes that mirror the sky look
  // grey, and with dark skin they hardly ever are
  const dusky = smoothstep(DARK_SKIN[0], DARK_SKIN[1], luminance(...tone))
  // a white wall that a hazel eye mirrors makes all of it look grey, but not its calm places
  const hues = seen.flatMap((e) => (e.calm ? [{ ...irisHue(e.calm, e.white), weight: e.weight }] : []))
  const told = (of: (hue: (typeof hues)[number]) => number) => hues.reduce((sum, hue) => sum + hue.weight * of(hue), 0) / hues.reduce((sum, hue) => sum + hue.weight, 1e-6)
  const brows: Vec3[] = []
  for (const ring of BROWS) each(scaled(ring.map(at), 2), (rgb, x, y) => browAt(x, y) > 0.7 && brows.push(own(rgb, x, y)))
  const brow = between(brows, 0.05, 0.55)
  const black = Math.max(brow ? smoothstep(BLACK_BROWS[0], BLACK_BROWS[1], luminance(...brow)) : 0.5, dusky)
  const sure = hues.length ? smoothstep(LARGE[0], LARGE[1], radius) : 0
  const [cool, red, blue] = total ? brownBelow(black, lerp(lightEyes(mean(seen.map((e) => e.iris), IRIS), both), told((hue) => hue.cool), sure) * (1 - 0.95 * dusky), hues.length ? told((hue) => hue.red) : BROWNISH[0], hues.length ? told((hue) => hue.blue) : BROWNISH[1]) : [0, ...BROWNISH]
  const large = { red, blue, sure }
  const settled = looked.map((e) => e?.settle(1 - cool) ?? null)
  const glints = [1, 0].map((k) => (settled[k] && places[k].radius > 1.3 * BLURRED ? settled[k].glint : undefined)) as FaceColours['glints']
  const onIris = lightOn(both, lerp(TINTED.brown, TINTED.light, cool))
  const shown = mean(settled.flatMap((e) => (e ? [e.iris] : [])), times(IRIS, 1)).map((v, c) => (v * lerp(DARKER, 1, cool)) / (lamp[c] * onIris[c])) as Vec3
  const iris = blend(blend(IRIS, DARK_IRIS, black), natural(shown, cool, radius, black, large), known)
  const rim = iris.map((v) => Math.max(0.002, v * 0.45)) as Vec3
  // both pupils are always equally wide
  const pupil = total ? seen.reduce((sum, e) => sum + e.weight * e.aperture, 0) / total : PUPIL
  // next to the skin above, light lashes are half as bright, and dense dark ones next to black. Painted lids are dark
  // themselves, but nothing as black as this can be light lashes
  const averaged = (of: (e: (typeof seen)[number]) => number) => seen.reduce((sum, e) => sum + e.weight * of(e), 0) / total
  const besideLid = total ? averaged((e) => luminance(...e.lashes) / Math.max(1e-4, luminance(...e.above))) : 0.27
  const blackness = total ? averaged((e) => luminance(...e.lashes)) / luminance(...lamp) : 0.13
  const lashes = lerp(0.5, Math.max(clamp((0.45 - besideLid) / 0.35, 0, 1), 0.6 * clamp((0.13 - blackness) / 0.1, 0, 1)), known)

  const lips: Vec3[] = []
  const outer = LIPS.map(at)
  const opened = scaled(OPENINGS[2].map(at), 1.12)
  if (!hidden.mask) each(scaled(outer, 0.92), (rgb, x, y) => {
    if (!inside(opened, x, y)) lips.push(own(rgb, x, y))
  })

  return { eyes: { iris, rim, white: [...WHITE], lashes, pupil }, shade: { eyes: onEyes, ...inMouth(mouth) }, glints, parts: [looked[1], looked[0]], lips: between(lips, 0.2, 0.8), brows: between(brows, 0.02, 0.3), sharpness: radius }
}
