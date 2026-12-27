/**
 * Turns strands from any source into what the view draws: fitted to the current body, changed by the sliders, with
 * the light that reaches every point and the guides that move it. Runs in the worker and in Node.
 */
import type { Strands } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import { percentile } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { type ClothLayer, layOnCloth } from './cloth'
import { BodyField } from './field'
import { lightTable } from './openness'
import { lightAt } from './photoColor'
import { hash, skullOf } from './scalp'
import { carry, clearance, hairLevels, Sight, type HairLevels } from './skin'
import { coarse, FINE, POINTS, shuffled, strandLength } from './strands'

/** The sliders that change the geometry, each -1 to 1. */
export interface HairShape {
  length: number
  volume: number
  curl: number
  frizz: number
}
export const PLAIN: HairShape = { length: 0, volume: 0, curl: 0, frizz: 0 }

/** Most guides that the simulation moves. */
export const GUIDES = 288
/** Strands side by side in one row of the textures: 24 points each stay below 2048 texels. */
export const PER_ROW = 85

/** Hairs that lie flat on the scalp below the hairstyle, so that no bare skin shines through. */
const COAT = { count: 14000, length: 0.024, radius: 0.0005, height: 0.0011 }

/** Metres of the patches of skin that share the undercoat evenly. */
const PATCH = 0.006

export interface Groomed {
  count: number
  /** Every so many strands one belongs to the undercoat, the last of each group. 0 when there is none. */
  every: number
  rows: number
  /** Per point: position at rest and distance from the root. */
  points: Float32Array<ArrayBuffer>
  /** Per point and halfway to the next: square root of the linear colour, and share of the length. */
  colors: Uint8Array<ArrayBuffer>
  /** Per point: light that arrives from +x, +y, +z and from anywhere; then from -x, -y, -z, and what `ownFactor` packs. */
  before: Uint8Array<ArrayBuffer>
  behind: Uint8Array<ArrayBuffer>
  /** Per strand: radius, length, random number, steps of the guides per metre. */
  info: Float32Array<ArrayBuffer>
  /** Per strand: three guides, and the weights of the first two as w0 * 1000 + w1 * 0.999. */
  links: Float32Array<ArrayBuffer>
  /** Scalp triangle of each strand. */
  roots: Uint16Array
  guides: Float32Array<ArrayBuffer>
  levels: HairLevels
  /** Mean brightness of the colours, for changes that keep the variation. */
  mean: number
  /** Mean colour at the roots. */
  tone: Vec3
  /** Usual colour of the hair at brightness 1. */
  hue: Vec3
  /** Factors that take the colours to that hue in other light than that of the photo. */
  cast: Vec3
  /** How far that hue replaces the one of each strand then, 0 to 1. */
  even: number
  center: Vec3
  reach: number
}

/**
 * How little hair can shine as a whole, 0 to 1. Strands that wind tightly turn every way, which shows when the way along them is
 * compared with the straight one, and clipped hair stands on end: neither makes the bright band of hair that lies flat.
 */
export function dullness(points: Float32Array, count: number): number {
  const REST = 6
  let [far, along, length, n] = [0, 0, 0, 0]
  for (let s = 0; s < count; s += Math.max(1, Math.floor(count / 400))) {
    length += points[(s * POINTS + POINTS - 1) * 4 + 3]
    n++
    for (let i = REST; i < POINTS; i += REST) {
      const [a, b] = [(s * POINTS + i - REST) * 4, (s * POINTS + i) * 4]
      far += Math.hypot(points[b] - points[a], points[b + 1] - points[a + 1], points[b + 2] - points[a + 2])
      along += points[b + 3] - points[a + 3]
    }
  }
  return along > 0 ? 1 - smoothstep(0.45, 0.8, far / along) * smoothstep(0.006, 0.012, length / n) : 0
}

/** Moves strands from the body they were made on to another one. */
export function fitStrands(strands: Strands, from: ArrayLike<number>, to: ArrayLike<number>): Float32Array<ArrayBuffer> {
  const { count, points, roots } = strands
  const out = Float32Array.from(strands.positions)
  let same = true
  for (let i = 0; i < 13380 * 3 && same; i++) same = Math.abs(from[i] - to[i]) < 1e-6
  if (same) return out
  const a = skullOf(from)
  const b = skullOf(to)
  const scale = a.radii.map((r, c) => b.radii[c] / r) as Vec3
  const p: Vec3 = [0, 0, 0]
  const off: Vec3 = [0, 0, 0]
  for (let s = 0; s < count; s++) {
    for (let c = 0; c < 3; c++) {
      off[c] = 0
      for (let k = 0; k < 3; k++) {
        const v = roots[s * 3 + k] * 3 + c
        off[c] += (to[v] - b.center[c] - (from[v] - a.center[c]) * scale[c]) / 3
      }
    }
    for (let i = 0; i < points; i++) {
      const o = (s * points + i) * 3
      for (let c = 0; c < 3; c++) p[c] = out[o + c] - a.center[c]
      // below the chin hair hangs as long as before, whatever the shape of the skull
      const low = smoothstep(-1, -2.2, p[1] / a.radii[1])
      for (let c = 0; c < 3; c++) {
        const edge = c === 1 ? -a.radii[1] : p[c]
        const scaled = c === 1 && p[1] < edge ? edge * scale[1] + (p[1] - edge) : p[c] * lerp(scale[c], c === 1 ? 1 : Math.max(1, scale[c]), low)
        out[o + c] = b.center[c] + scaled + off[c] * (1 - 0.6 * low)
      }
    }
  }
  return out
}

const wide = POINTS * 3

/** Applies the sliders in place and keeps the result out of the body. */
export function shapeStrands(positions: Float32Array, count: number, field: BodyField, shape: HairShape, clear: Float32Array | null): void {
  const smooth = new Float32Array(wide)
  const detail = new Float32Array(wide)
  const path = new Float32Array(wide)
  const n: Vec3 = [0, 0, 0]
  const { length, volume, curl, frizz } = shape
  const still = !length && !volume && !curl && !frizz
  for (let s = 0; s < count; s++) {
    const a = s * wide
    if (!still) {
      let total = 0
      for (let i = 1; i < POINTS; i++) total += Math.hypot(positions[a + i * 3] - positions[a + i * 3 - 3], positions[a + i * 3 + 1] - positions[a + i * 3 - 2], positions[a + i * 3 + 2] - positions[a + i * 3 - 1])
      split(positions, a, smooth, detail)
      const lock = Math.floor((positions[a] + 9) / 0.014) * 7919 + Math.floor((positions[a + 1] + 9) / 0.014) * 104729 + Math.floor((positions[a + 2] + 9) / 0.014) * 1299709
      const own = hash(s + 77)
      const share = length < 0 ? 1 + 0.82 * length * (0.94 + 0.12 * own) : 1 + 0.9 * length * (0.9 + 0.2 * own)
      if (length) stretch(smooth, share, total)
      const grown = total * share
      // helix for added curls: neighbours share turn and phase, so that they form locks
      const radius = curl > 0 ? Math.min(curl * (0.006 + 0.008 * hash(lock)), grown * 0.13) : 0
      const turns = curl > 0 ? clamp(grown / (6.28 * Math.max(0.002, radius) * 0.9), 0.6, 3.6) : 0
      const phase = hash(lock + 1) * 6.28
      const keep = (curl < 0 ? 1 + 0.92 * curl : 1) * (frizz < 0 ? 1 + 0.45 * frizz : 1)
      const fly = frizz > 0 ? frizz * (0.0015 + 0.007 * own ** 6) : 0
      const [f1, f2, f3] = [hash(s * 3 + 5) * 6.28, hash(s * 3 + 6) * 6.28, 1.5 + 2.5 * hash(s * 3 + 7)]
      for (let i = 0; i < POINTS; i++) {
        const t = i / (POINTS - 1)
        const o = i * 3
        let [x, y, z] = [smooth[o], smooth[o + 1], smooth[o + 2]]
        if (i > 0) {
          const d = field.at(x, y, z)
          field.away(x, y, z, n)
          const along = t * grown
          if (volume > 0) {
            const lift = volume * smoothstep(0, 0.035, along) * (0.012 + 0.45 * clamp(d, 0, 0.04)) * Math.min(1, grown / 0.05)
            x += n[0] * lift
            y += n[1] * lift * (n[1] > 0 ? 1 : 0.3)
            z += n[2] * lift
          } else if (volume < 0) {
            const sink = -volume * 0.7 * Math.max(0, Math.min(d, 0.05) - 0.002) * smoothstep(0, 0.02, along)
            x -= n[0] * sink
            y -= n[1] * sink * 0.5
            z -= n[2] * sink
          }
        }
        // detail comes back in the frame it was taken from
        x += detail[o] * keep
        y += detail[o + 1] * keep
        z += detail[o + 2] * keep
        if (radius && i > 0) {
          const j = Math.min(POINTS - 2, i) * 3
          const [tx, ty, tz] = [smooth[j + 3] - smooth[j - 3], smooth[j + 4] - smooth[j - 2], smooth[j + 5] - smooth[j - 1]]
          const l = Math.hypot(tx, ty, tz) || 1
          // across the strand: one direction out of the head, one along the skin
          const dot = (n[0] * tx + n[1] * ty + n[2] * tz) / l
          let [ux, uy, uz] = [n[0] - (tx / l) * dot, n[1] - (ty / l) * dot, n[2] - (tz / l) * dot]
          const m = Math.hypot(ux, uy, uz) || 1
          ux /= m
          uy /= m
          uz /= m
          const [vx, vy, vz] = [(ty * uz - tz * uy) / l, (tz * ux - tx * uz) / l, (tx * uy - ty * ux) / l]
          const w = radius * smoothstep(0, 0.35, t)
          const angle = phase + t * turns * 6.28 + own * 0.5
          const [c, q] = [Math.cos(angle) * w, Math.sin(angle) * w]
          x += ux * c + vx * q
          y += uy * c + vy * q
          z += uz * c + vz * q
        }
        if (fly) {
          x += Math.sin(f1 + t * f3 * 6.28) * fly * t
          y += Math.sin(f2 + t * f3 * 5.3) * fly * t
          z += Math.cos(f1 + f2 + t * f3 * 4.7) * fly * t
        }
        path[o] = x
        path[o + 1] = y
        path[o + 2] = z
      }
      positions.set(path, a)
    }
    for (let i = 1; i < POINTS; i++) {
      const o = a + i * 3
      const goal = clear ? clear[s * POINTS + i] : 0.0008
      if (field.at(positions[o], positions[o + 1], positions[o + 2]) < goal) field.push(positions, o, goal)
    }
  }
}

/** Separates the way a strand falls from its curls. */
function split(positions: Float32Array, a: number, smooth: Float32Array, detail: Float32Array): void {
  for (let i = 0; i < wide; i++) smooth[i] = positions[a + i]
  for (let round = 0; round < 10; round++)
    for (let c = 0; c < 3; c++) {
      let before = smooth[c]
      for (let i = 1; i < POINTS - 1; i++) {
        const k = i * 3 + c
        const now = smooth[k]
        smooth[k] = (before + 2 * now + smooth[k + 3]) / 4
        before = now
      }
    }
  for (let i = 0; i < wide; i++) detail[i] = positions[a + i] - smooth[i]
}

/** Makes a path shorter, or longer in the direction of its end, bending down more and more. */
function stretch(path: Float32Array, share: number, total: number): void {
  const old = path.slice()
  const last = (POINTS - 1) * 3
  const from = (POINTS - 6) * 3
  let [dx, dy, dz] = [old[last] - old[from], old[last + 1] - old[from + 1], old[last + 2] - old[from + 2]]
  const l = Math.hypot(dx, dy, dz) || 1
  dx /= l
  dy /= l
  dz /= l
  const fall = smoothstep(0.03, 0.12, total)
  for (let i = 1; i < POINTS; i++) {
    const f = (i / (POINTS - 1)) * share * (POINTS - 1)
    if (f <= POINTS - 1) {
      const k = Math.min(POINTS - 2, f | 0)
      for (let c = 0; c < 3; c++) path[i * 3 + c] = old[k * 3 + c] + (old[k * 3 + 3 + c] - old[k * 3 + c]) * (f - k)
    } else {
      const extra = (f / (POINTS - 1) - 1) * total
      const drop = fall * Math.min(1, extra / 0.12)
      path[i * 3] = old[last] + dx * extra * (1 - 0.6 * drop)
      path[i * 3 + 1] = old[last + 1] + (dy + (-1 - dy) * drop) * extra
      path[i * 3 + 2] = old[last + 2] + dz * extra * (1 - 0.6 * drop)
    }
  }
}

export interface GroomJob {
  strands: Strands
  /** Base vertices at rest of the body that the strands were made on, and of the body that wears them. */
  from: ArrayLike<number>
  to: ArrayLike<number>
  shape: HairShape
  field: BodyField
  /** Hair that never moves gets no guides. */
  moves: boolean
  /** Fills the scalp below the hair. */
  coat: boolean
  /** The colours were measured in a photo, with its highlights and shades in them. */
  photo?: boolean
  /** Clothes that long hair lies on. */
  cloth?: ClothLayer | null
  /** Where the camera of the photo stood, for hair from a photo. */
  sight?: Vec3 | null
  /** Light of the photo and the bones in its pose. */
  sun?: Sun | null
}

export interface Sun {
  light: Float32Array
  skin: Float32Array
}

/** Metres along the strands whose colours are compared with each other. */
const REACH = 0.03
/** Shares of the contrast of the photo that belong to the hair itself, from strand to strand and across the head. The rest was light. */
const OWN = 0.6
const BROAD = 0.1
/** The same for what a strand keeps over a long way: highlights cross the hair, while a dyed or sun-bleached streak runs along it. */
const STREAK = 0.9
/** Points before and behind over which a streak is measured: glints are shorter. */
const ALONG = 6
/** Largest difference between streaks and the hair around them, as a logarithm. */
const DYE = 0.34
/** Strength of the usual hue of dark hair. Its surface mirrors white light, which takes hue away in the studio; light hair hardly shows that. */
const RICH = 1.3
/** Red for each part of green up to which hair is brown. */
const REDDEST = 2
/** Share of each strand's hue that the usual hue replaces in other light: of natural hair, and of dyed hair, which has streaks of several hues. */
const EVEN = 0.75
const EVEN_DYED = 0.4
/** The least brightness of the ends of light hair, as a share of what is usual for all of it. */
const ENDS = 0.9
/** Metres over which light changes across the hair. Streaks are narrower. */
const WIDTH = 0.035

/** Factor from the colour in the photo to the hair's own colour, as the fourth byte of `behind` holds it. */
export const ownFactor = (byte: number): number => 2 ** ((byte - 128) / 32)

/**
 * A photo shows black hair with white highlights and blond hair with black gaps. In other light those would be stains, so
 * every point also gets the factor that takes it to the brightness that is usual at this distance from the roots.
 *
 * Returns the usual hue, once as the colours have it and once freed from errors of the measured light: a side without red in its
 * light makes blond hair copper when it is divided out. Divided by the colour of all light together hair keeps its hue.
 */
function ownColors(points: Float32Array, colors: Uint8Array, behind: Uint8Array, count: number, photo: boolean, before: Uint8Array, sun: Sun | null): { hue: Vec3; cast: Vec3; even: number } {
  const total = count * POINTS
  const light = (i: number) => 0.2126 * (colors[i * 8] / 255) ** 2 + 0.7152 * (colors[i * 8 + 1] / 255) ** 2 + 0.0722 * (colors[i * 8 + 2] / 255) ** 2
  const lists: number[][] = []
  const shares: [number[], number[], number[]] = [[], [], []]
  const lights: number[] = []
  const even: [number[], number[], number[]] = [[], [], []]
  const all = sun?.light ?? [1, 1, 1]
  const stride = Math.max(1, Math.floor(total / 40000)) | 1
  for (let i = 0; i < total; i += stride) {
    const l = Math.max(0.001, light(i))
    ;(lists[Math.floor(points[i * 4 + 3] / REACH)] ??= []).push(l)
    lights.push(l)
    for (let c = 0; c < 3; c++) shares[c].push((colors[i * 8 + c] / 255) ** 2 / l)
    if (!sun) continue
    const o = i * 4
    const open = carry(sun.skin, [1, 0, 0], [before[o] - behind[o], before[o + 1] - behind[o + 1] + 5, before[o + 2] - behind[o + 2]])
    const far = Math.hypot(...open) || 1
    const lit = lightAt(sun.light, open[0] / far, open[1] / far, open[2] / far)
    const seen = lit.map((v, c) => (((colors[i * 8 + c] / 255) ** 2) * Math.max(0.05, v)) / Math.max(0.05, all[c]))
    const sum = Math.max(1e-6, 0.2126 * seen[0] + 0.7152 * seen[1] + 0.0722 * seen[2])
    for (let c = 0; c < 3; c++) even[c].push(seen[c] / sum)
  }
  const middle = lights.length ? percentile(lights, 0.5) : 0.05
  // light hair in the shade takes the colour of what is around it, while the brightest parts of dark hair mirror the sky
  const blond = smoothstep(0.04, 0.14, middle)
  let sure = middle * 0.6 * blond
  const usualHue = (from: number[][], power: number): Vec3 => {
    const out = from.map((list) => (list.length ? Math.max(0.01, percentile(list.filter((_, i) => lights[i] >= sure), 0.5)) ** power : 1)) as Vec3
    const bright = 0.2126 * out[0] + 0.7152 * out[1] + 0.0722 * out[2]
    return out.map((v) => v / bright) as Vec3
  }
  let had = usualHue(shares, 1)
  const dyed = smoothstep(1.7, 2.6, Math.max(had[0], had[2] / 2))
  // in the shades of dyed hair a lens or a filter leaves a dull haze, its colour shows where light falls on it
  if (dyed > 0) {
    sure = Math.max(sure, percentile(lights, 0.75) * dyed)
    had = usualHue(shares, 1)
  }
  // it is vivid enough, more of it would glow
  const first = usualHue(sun ? even : shares, 1)
  // and brown hair must not turn into red hair by that
  const most = clamp(Math.log(REDDEST) / Math.log(Math.max(1.05, first[0] / first[1])), 1, RICH)
  const rich = photo ? lerp(most, 1, Math.max(blond, dyed)) : 1
  const doubt = blond * (sun ? smoothstep(1.1, 1.2, all[0] / Math.max(0.05, all[1])) : 0)
  const cast = sun ? (natural(withoutSun(usualHue(even, 1), doubt), 1 - blond).map((v, c) => clamp(v / had[c], 0.4, 2.5)) as Vec3) : ([1, 1, 1] as Vec3)
  const own = withoutSun(usualHue(sun ? even : shares, rich), doubt)
  const hue = sun ? natural(own, 1 - blond) : own
  let last = 0
  // the ends of light hair are thin, and what is behind them darkens them in the photo; they are as light as the rest
  const least = percentile(lights, 0.55) * blond * (1 - dyed) * ENDS
  // thin bins at the longest tips follow the hair before them
  const usual = Array.from(lists, (list) => (last = list && (list.length > 60 || !last) ? Math.max(least, percentile(list, 0.5 - 0.06 * blond + 0.25 * dyed)) : last))
  const goals = new Float32Array(total)
  const around = photo ? broadLight(points, total, (i) => Math.log(Math.max(0.0008, light(i)))) : goals
  for (let i = 0; i < total; i++) {
    if (!photo) {
      behind[i * 4 + 3] = 128
      continue
    }
    const at = i % POINTS
    const [from, to] = [i - Math.min(at, ALONG), i + Math.min(POINTS - 1 - at, ALONG)]
    let streak = 0
    for (let j = from; j <= to; j++) streak += (Math.log(Math.max(0.0008, light(j))) - around[j]) / (to - from + 1)
    const f = Math.min(usual.length - 1.001, Math.max(0, points[i * 4 + 3] / REACH - 0.5))
    const k = Math.floor(f)
    const goal = Math.log((usual.length > 1 ? usual[k] + (usual[k + 1] - usual[k]) * (f - k) : usual[0]) || 0.01)
    const l = Math.log(Math.max(0.0008, light(i)))
    // what differs more than a streak does lies in the shade
    const dye = clamp(streak, -DYE, DYE)
    const own = goal + clamp((around[i] - goal + streak - dye) * BROAD + dye * STREAK + (l - around[i] - streak) * OWN, -0.8, 0.9)
    behind[i * 4 + 3] = clamp(128 + (32 * (own - l)) / Math.LN2, 0, 255)
  }
  return { hue, cast, even: lerp(EVEN, EVEN_DYED, dyed) }
}

/**
 * The low sun is warmer than the measured light says, and turns blond hair pink. In such a light (`doubt` 1) light hair between
 * blond and red counts as blond. Hair that is clearly red stays red.
 */
function withoutSun(hue: Vec3, doubt: number): Vec3 {
  const red = hue[0] / hue[1]
  const pull = 0.85 * doubt * smoothstep(1.45, 1.8, red) * (1 - smoothstep(2.4, 3, red))
  if (!pull) return hue
  const out: Vec3 = [lerp(red, 1.5, pull), 1, lerp(hue[2] / hue[1], 0.52, pull)]
  const bright = 0.2126 * out[0] + 0.7152 + 0.0722 * out[2]
  return out.map((v) => v / bright) as Vec3
}

/**
 * What colours hair takes away blue and, half as strongly, green. Yellow without the red that belongs to it is what remains when a
 * warm light was measured too red: blond hair would be olive in the studio. `dark` hair (1) has more red for the same lack of blue,
 * without it brown hair under a grey sky is khaki. Green hair, which is dyed, stays green.
 */
export function natural(hue: Vec3, dark = 0): Vec3 {
  const [red, blue] = [hue[0] / hue[1], hue[2] / hue[1]]
  const least = Math.min(1.7, Math.max(0.05, blue) ** -lerp(0.5, 1.2, dark))
  // black hair mirrors the sky. Its own colour is never blue, all the less when the light was measured too warm. Blue that was dyed is far more so
  const mirror = dark * smoothstep(0.45, 0.6, red) * smoothstep(0.86, 1, blue) * (1 - smoothstep(1.5, 1.9, blue))
  if (mirror > 0) {
    const out: Vec3 = [lerp(red, Math.max(red, 1.08), mirror), 1, lerp(blue, 0.88, mirror)]
    const bright = 0.2126 * out[0] + 0.7152 + 0.0722 * out[2]
    return out.map((v) => v / bright) as Vec3
  }
  const pull = smoothstep(0.82, 0.97, red)
  if (red >= least || !pull) return hue
  const out: Vec3 = [lerp(red, least, pull), 1, blue]
  const bright = 0.2126 * out[0] + 0.7152 + 0.0722 * out[2]
  return out.map((v) => v / bright) as Vec3
}

/** Mean of a value of the points around each point, from a coarse grid. */
function broadLight(points: Float32Array, total: number, value: (i: number) => number): Float32Array {
  const [lo, hi]: [Vec3, Vec3] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
  for (let i = 0; i < total; i++)
    for (let c = 0; c < 3; c++) {
      lo[c] = Math.min(lo[c], points[i * 4 + c])
      hi[c] = Math.max(hi[c], points[i * 4 + c])
    }
  const size = lo.map((v, c) => Math.ceil((hi[c] - v) / WIDTH) + 2)
  const sums = new Float32Array(size[0] * size[1] * size[2])
  const weights = new Float32Array(sums.length)
  const out = new Float32Array(total)
  const each = (i: number, visit: (cell: number, w: number) => void) => {
    const f = lo.map((v, c) => (points[i * 4 + c] - v) / WIDTH)
    const n = f.map(Math.floor)
    for (let k = 0; k < 8; k++) {
      const at = [k & 1, (k >> 1) & 1, k >> 2]
      visit(n[0] + at[0] + size[0] * (n[1] + at[1] + size[1] * (n[2] + at[2])), at.reduce((w, a, c) => w * (a ? f[c] - n[c] : 1 - f[c] + n[c]), 1))
    }
  }
  for (let i = 0; i < total; i += 3) {
    const v = value(i)
    each(i, (cell, w) => {
      sums[cell] += v * w
      weights[cell] += w
    })
  }
  for (let i = 0; i < total; i++) {
    let [sum, all] = [0, 0]
    each(i, (cell, w) => {
      sum += sums[cell] * w
      all += weights[cell] * w
    })
    out[i] = all > 0 ? sum / all : value(i)
  }
  return out
}

/** A patch of skin: the strands that grow on it or, between the locks of a style, next to it. */
interface Patch {
  list: number[]
  bare?: Vec3
  /** Patches to the hairline, where the undercoat would show as a dark border. Left out when it is far. */
  rim?: number
}

const patchKey = (p: ArrayLike<number>, o = 0) => `${Math.floor(p[o] / PATCH)},${Math.floor(p[o + 1] / PATCH)},${Math.floor(p[o + 2] / PATCH)}`

/** Cuts the skin below a hairstyle into small patches, with those that lie bare between roots. */
function skinPatches({ positions }: Strands, rooted: number[], field: BodyField): { patches: Patch[]; inner: Set<string> } {
  const key = patchKey
  const patches = new Map<string, Patch>()
  for (const s of rooted) {
    const place = key(positions, s * wide)
    const patch = patches.get(place)
    if (patch) patch.list.push(s)
    else patches.set(place, { list: [s] })
  }
  const grown = [...patches.values()]
  const full = new Set(patches.keys())
  const n: Vec3 = [0, 0, 0]
  const side: Vec3 = [0, 0, 0]
  const near = (from: number, turn: number, far: number, at: ArrayLike<number> = positions): Vec3 => {
    const p: Vec3 = [0, 0, 0]
    field.away(at[from], at[from + 1], at[from + 2], n)
    // two directions across the skin
    const l = Math.hypot(n[2], n[0]) || 1
    side[0] = n[2] / l
    side[2] = -n[0] / l
    const up = [n[1] * side[2], n[2] * side[0] - n[0] * side[2], -n[1] * side[0]]
    for (let c = 0; c < 3; c++) p[c] = at[from + c] + (side[c] * Math.cos(turn) + up[c] * Math.sin(turn)) * far
    const d = field.at(p[0], p[1], p[2])
    field.away(p[0], p[1], p[2], n)
    for (let c = 0; c < 3; c++) p[c] -= n[c] * d
    return p
  }
  for (const patch of grown) {
    const { list } = patch
    for (let k = 0; k < 8; k++) {
      const turn = (k * Math.PI) / 4
      const from = list[0] * wide
      // bare skin is a gap when roots follow on its other side, and forehead or neck when they do not
      let end = 0
      for (let far = PATCH; far < 0.036; far += PATCH) if (full.has(key(near(from, turn, far)))) end = far
      if (end < PATCH * 2) patch.rim = 0
      for (let far = PATCH; far < end; far += PATCH) {
        const bare = near(from, turn, far)
        const place = key(bare)
        if (!patches.has(place)) patches.set(place, { list: [list[0]], bare })
      }
    }
  }
  // the undercoat begins a patch further in and is fine at first, because its hairs are wide
  let border = new Set([...patches].filter(([, patch]) => patch.rim === 0).map(([place]) => place))
  for (const ring of [1, 2, 3]) {
    const next = new Set<string>()
    for (const [place, patch] of patches) {
      if (patch.rim !== undefined) continue
      const from = patch.bare ? 0 : patch.list[0] * wide
      for (let k = 0; k < 8 && patch.rim === undefined; k++) if (border.has(key(near(from, (k * Math.PI) / 4, PATCH, patch.bare)))) patch.rim = ring
      if (patch.rim === ring) next.add(place)
    }
    border = next
  }
  const open = ({ rim = 9 }: Patch) => rim > 1
  const inner = new Set([...patches].filter(([, patch]) => open(patch)).map(([place]) => place))
  // in no order, because fewer strands are drawn from afar
  const order = [...patches.values()].filter(open)
  return { patches: Array.from(shuffled(order.length), (i) => order[i]), inner }
}

/**
 * Adds hairs that follow the first centimetres of the hairstyle flat on the skin. They take hairline, parting and
 * colour from the strands themselves, so they fit every source of hair.
 */
function undercoat(strands: Strands, body: ArrayLike<number>, field: BodyField): { strands: Strands; every: number } {
  const { count } = strands
  const starts = pieceStarts(strands.roots, strands.positions, count, body)
  const rooted: number[] = []
  for (let s = 0; s < count; s++) if (!starts[s]) rooted.push(s)
  if (rooted.length < 2500) return { strands, every: 0 }
  // skin shines through clipped hair
  const some = Array.from({ length: 200 }, (_, k) => strandLength(strands.positions, POINTS, rooted[Math.floor((k * rooted.length) / 200)])).sort((a, b) => a - b)
  if (some[100] < 0.008) return { strands, every: 0 }
  const every = Math.max(2, Math.ceil(count / COAT.count) + 1)
  const total = Math.floor(count / (every - 1)) * every + (count % (every - 1))
  const out: Strands = { count: total, points: POINTS, positions: new Float32Array(total * wide), colors: new Uint8Array(total * wide), radii: new Float32Array(total), roots: new Uint16Array(total * 3) }
  const n: Vec3 = [0, 0, 0]
  let from = 0
  let coat = 0
  // the undercoat starts a little behind its root, so that it closes partings, but never outside the hairline
  const cell = 0.004
  const key = (x: number, y: number, z: number) => (Math.floor(x / cell) + 512) * 1048576 + (Math.floor(y / cell) + 512) * 1024 + Math.floor(z / cell) + 512
  const grown = new Set<number>()
  for (const s of rooted) grown.add(key(strands.positions[s * wide], strands.positions[s * wide + 1], strands.positions[s * wide + 2]))
  const { patches, inner } = skinPatches(strands, rooted, field)
  if (!patches.length) return { strands, every: 0 }
  for (let k = 0; k < total; k++) {
    if (k % every < every - 1) {
      out.positions.set(strands.positions.subarray(from * wide, (from + 1) * wide), k * wide)
      out.colors.set(strands.colors.subarray(from * wide, (from + 1) * wide), k * wide)
      out.radii[k] = strands.radii[from]
      out.roots.set(strands.roots.subarray(from * 3, from * 3 + 3), k * 3)
      from++
      continue
    }
    // the same share for every patch of skin, however few hairs a style has there
    const { list, bare, rim = 9 } = patches[coat % patches.length]
    const turn = Math.floor(coat++ / patches.length)
    const s = list[turn % list.length]
    const own = strandLength(strands.positions, POINTS, s)
    // nothing else covers the scalp between very short hairs
    out.radii[k] = COAT.radius * (1.7 - 0.7 * smoothstep(0.01, 0.05, own)) * (rim < 4 ? 0.25 * rim - 0.2 : 1)
    out.roots.set(strands.roots.subarray(s * 3, s * 3 + 3), k * 3)
    // hair that stands up is laid down, so that it covers as much skin as hair that is combed flat
    const step = clamp(own * 0.8, 0.014, COAT.length) / (POINTS - 1)
    const at = s * wide
    const spot: Vec3 = bare ? [...bare] : [strands.positions[at], strands.positions[at + 1], strands.positions[at + 2]]
    const way: Vec3 = [0, -0.3, 0]
    const ahead = [0, 1, 2].map((c) => strands.positions[at + 12 + c] - strands.positions[at + c])
    field.away(spot[0], spot[1], spot[2], n)
    const rise = ahead[0] * n[0] + ahead[1] * n[1] + ahead[2] * n[2]
    const reach = Math.hypot(ahead[0] - n[0] * rise, ahead[1] - n[1] * rise, ahead[2] - n[2] * rise) || 1
    const flat = [0, 1, 2].map((c) => (ahead[c] - n[c] * rise) / reach)
    const across = [n[1] * flat[2] - n[2] * flat[1], n[2] * flat[0] - n[0] * flat[2], n[0] * flat[1] - n[1] * flat[0]]
    const behind = (back: number): Vec3 => {
      const b = [0, 1, 2].map((c) => spot[c] - flat[c] * back) as Vec3
      const d = field.at(b[0], b[1], b[2]) - COAT.height
      field.away(b[0], b[1], b[2], n)
      return b.map((v, c) => v - n[c] * d) as Vec3
    }
    if (bare || turn >= list.length) {
      // hairs that share a root lie side by side
      const aside = (((coat * 0.618) % 1) - 0.5) * PATCH
      for (let c = 0; c < 3; c++) spot[c] += across[c] * aside
    }
    const start = bare ? 0 : [0.006, 0.003].find((back) => grown.has(key(...behind(back))))
    if (start) behind(start).forEach((v, c) => (spot[c] = v))
    let ended = false
    for (let i = 0; i < POINTS; i++) {
      const o = (k * POINTS + i) * 3
      for (let c = 0; c < 3; c++) {
        out.positions[o + c] = spot[c]
        out.colors[o + c] = strands.colors[at + c] * 0.75
      }
      // nor does it run out of the hair
      ended ||= i > 1 && !inner.has(patchKey(spot))
      if (ended) continue
      const a = at + Math.min(POINTS - 2, i) * 3
      for (let c = 0; c < 3; c++) way[c] = way[c] * 0.6 + ((strands.positions[a + 3 + c] - strands.positions[a + c]) / step) * 0.4
      field.away(spot[0], spot[1], spot[2], n)
      const up = way[0] * n[0] + way[1] * n[1] + way[2] * n[2]
      for (let c = 0; c < 3; c++) way[c] -= n[c] * up
      const l = Math.hypot(way[0], way[1], way[2]) || 1
      for (let c = 0; c < 3; c++) {
        way[c] /= l
        spot[c] += way[c] * step
      }
      const d = clamp(field.at(spot[0], spot[1], spot[2]) - COAT.height, -step * 2, step * 2)
      for (let c = 0; c < 3; c++) spot[c] -= n[c] * d
    }
  }
  return { strands: out, every }
}

const packed = (value: number, seed: number) => clamp(Math.sqrt(value / 255) * 255 + hash(seed) - 0.5, 0, 255) + 0.5

export function groom(model: BodyModel, job: GroomJob): Groomed {
  const { field } = job
  const { strands: given, fine } = coarse(job.strands)
  const fitted = fitStrands(given, job.from, job.to)
  // hair that lay closer than the margin at first may stay there, otherwise short hair would be lifted
  const clear = new Float32Array(given.count * POINTS)
  const heights = hairLevels(model, job.to)
  for (let s = 0; s < given.count; s++) {
    let along = 0
    for (let i = 0; i < POINTS; i++) {
      const o = (s * POINTS + i) * 3
      if (i) along += Math.hypot(fitted[o] - fitted[o - 3], fitted[o + 1] - fitted[o - 2], fitted[o + 2] - fitted[o - 1])
      clear[s * POINTS + i] = clearance(heights, fitted[o + 1], along, Math.min(0.0015, 0.0002 + i * 0.0003))
    }
  }
  shapeStrands(fitted, given.count, field, job.shape, clear)
  // Clothes lift hair by a few centimetres. It still gets the light that it had in the photo: its colours were measured in that,
  // and nobody knows of any clothes then
  const bare = job.cloth ? fitted.slice() : fitted
  if (job.cloth) {
    const pieces = pieceStarts(given.roots, fitted, given.count, job.to)
    layOnCloth(fitted, given.count, job.cloth, field, heights.neck, pieces.some((v) => v > 0) ? { roots: given.roots, starts: pieces } : null, heights.ridge, job.sight && job.sun ? new Sight(heights, job.sun.skin, job.sight) : null)
  }
  const { strands, every } = job.coat ? undercoat({ ...given, positions: fitted }, job.to, field) : { strands: { ...given, positions: fitted }, every: 0 }
  const { count } = strands
  const positions = strands.positions as Float32Array<ArrayBuffer>
  const lit = job.cloth ? positions.slice() : positions

  const rows = Math.max(1, Math.ceil(count / PER_ROW))
  const texels = rows * PER_ROW * POINTS
  const points = new Float32Array(texels * 4)
  const colors = new Uint8Array(texels * 8)
  const info = new Float32Array(rows * PER_ROW * 4)
  const lengths = new Float32Array(count)
  const tone: Vec3 = [0, 0, 0]
  let mean = 0
  const lo: Vec3 = [Infinity, Infinity, Infinity]
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity]
  const starts = pieceStarts(strands.roots, positions, count, job.to)
  for (let s = 0; s < count; s++) {
    let along = starts[s]
    // the undercoat has been put between the strands
    const source = !every ? s : s % every === every - 1 ? -1 : s - Math.floor(s / every)
    if (job.cloth && source >= 0) lit.set(bare.subarray(source * wide, source * wide + wide), s * wide)
    for (let i = 0; i < POINTS; i++) {
      const k = s * POINTS + i
      const o = k * 3
      if (i) along += Math.hypot(positions[o] - positions[o - 3], positions[o + 1] - positions[o - 2], positions[o + 2] - positions[o - 1])
      for (let c = 0; c < 3; c++) {
        const v = positions[o + c]
        points[k * 4 + c] = v
        if (v < lo[c]) lo[c] = v
        if (v > hi[c]) hi[c] = v
        // eight bits are few for dark hair: neighbouring strands round differently
        const own = strands.colors[o + c]
        colors[k * 8 + c] = packed(own, o + c)
        colors[k * 8 + 4 + c] = packed(i === POINTS - 1 ? own : fine && source >= 0 ? fine[(source * FINE + i * 2 + 1) * 3 + c] : (own + strands.colors[o + 3 + c]) / 2, o + c + 7)
      }
      points[k * 4 + 3] = along
      colors[k * 8 + 3] = (255 * i) / (POINTS - 1)
      colors[k * 8 + 7] = (255 * Math.min(POINTS - 1, i + 0.5)) / (POINTS - 1)
      mean += 0.2126 * strands.colors[o] + 0.7152 * strands.colors[o + 1] + 0.0722 * strands.colors[o + 2]
    }
    for (let c = 0; c < 3; c++) tone[c] += strands.colors[(s * POINTS + 1) * 3 + c] / 255 / Math.max(1, count)
    lengths[s] = along
    info[s * 4] = strands.radii[s]
    info[s * 4 + 1] = along
    info[s * 4 + 2] = hash(s * 13 + 3)
  }
  // the undercoat lies in the shade of the hair and throws none itself
  const thick = every ? strands.radii.map((r, s) => (s % every < every - 1 ? r : 0)) : strands.radii
  const { before, behind } = lightTable(lit, count, thick, field, texels)
  const { hue, cast, even } = ownColors(points, colors, behind, count, job.photo ?? false, before, (job.photo && job.sun) || null)
  // neighbours stay neighbours while volume, curl or the body change, so the search is done once
  const known = plans.get(given)
  const plan = known?.length === job.shape.length ? known : { length: job.shape.length, ...linkGuides(positions, lengths, starts, count, rows, job.moves) }
  plans.set(given, plan)
  const links = plan.links.slice()
  const guides = new Float32Array(plan.chosen.length * wide)
  plan.chosen.forEach((s, g) => guides.set(positions.subarray(s * wide, s * wide + wide), g * wide))
  if (guides.length)
    for (let s = 0; s < count; s++) {
      const guide = lengths[plan.chosen[links[s * 4]]]
      info[s * 4 + 3] = (POINTS - 1) / Math.max(0.01, starts[s] ? guide : Math.max(lengths[s], guide))
    }
  const center = lo.map((v, c) => (count ? (v + hi[c]) / 2 : 0)) as Vec3
  return {
    count, every, rows, points, colors, before, behind, info, links, guides, tone, center, roots: strands.roots,
    levels: hairLevels(model, job.to),
    mean: mean / 255 / Math.max(1, count * POINTS),
    hue, cast, even,
    reach: count ? Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 : 0.01,
  }
}

/**
 * Braids are laid from pieces that start far from the scalp. Returns how far along its braid each strand begins, 0
 * for strands with a root.
 */
function pieceStarts(roots: Uint16Array, positions: Float32Array, count: number, body: ArrayLike<number>): Float32Array {
  const starts = new Float32Array(count)
  let pieces = 0
  for (let s = 0; s < count; s++) {
    let sum = 0
    for (let c = 0; c < 3; c++) sum += (positions[s * wide + c] - (body[roots[s * 3] * 3 + c] + body[roots[s * 3 + 1] * 3 + c] + body[roots[s * 3 + 2] * 3 + c]) / 3) ** 2
    // triangles of the scalp are up to two centimetres wide
    if (sum <= 0.022 ** 2) continue
    starts[s] = Math.sqrt(sum)
    pieces++
  }
  // a few roots at the rim of a wide triangle do not make braids
  return pieces > count * 0.05 ? starts : starts.fill(0)
}

/** Which guides move which strands, by the strands they were found for. */
const plans = new WeakMap<Strands, { length: number; chosen: number[]; links: Float32Array<ArrayBuffer> }>()

/** Chooses guides spread over the hair, and the three that move each strand. */
function linkGuides(positions: Float32Array, lengths: Float32Array, starts: Float32Array, count: number, rows: number, moves: boolean) {
  const links = new Float32Array(rows * PER_ROW * 4)
  const chosen: number[] = []
  if (moves) {
    // strands are stored in a spread order, so the first long ones cover the head
    const limit = starts.some((v) => v > 0) ? count : Math.min(count, GUIDES * 12)
    for (let s = 0; s < limit && chosen.length < GUIDES; s++) if (lengths[s] > 0.045 && !starts[s]) chosen.push(s)
  }
  const guides = new Float32Array(chosen.length * wide)
  chosen.forEach((s, g) => guides.set(positions.subarray(s * wide, s * wide + wide), g * wide))
  if (!chosen.length) return { chosen, links }
  const G = chosen.length
  const marks = [0, 12, POINTS - 1]
  const spots = new Float32Array(G * 9)
  for (let g = 0; g < G; g++) marks.forEach((m, k) => { for (let c = 0; c < 3; c++) spots[g * 9 + k * 3 + c] = guides[g * wide + m * 3 + c] })
  const own = new Float32Array(9)
  for (let s = 0; s < count; s++) {
    marks.forEach((m, k) => { for (let c = 0; c < 3; c++) own[k * 3 + c] = positions[s * wide + m * 3 + c] })
    if (starts[s]) {
      // a piece belongs to the core it lies on
      let [best, near] = [0, Infinity]
      for (let g = 0; g < G; g++)
        for (let i = 0; i < wide; i += 6) {
          const d = (guides[g * wide + i] - own[3]) ** 2 + (guides[g * wide + i + 1] - own[4]) ** 2 + (guides[g * wide + i + 2] - own[5]) ** 2
          if (d < near) [best, near] = [g, d]
        }
      links.set([best, best, best, 1000], s * 4)
      continue
    }
    let [a, b, c] = [0, 0, 0]
    let [da, db, dc] = [Infinity, Infinity, Infinity]
    for (let g = 0; g < G; g++) {
      let d = 0
      for (let k = 0; k < 9 && d < dc; k++) d += (spots[g * 9 + k] - own[k]) ** 2
      if (d < da) [a, b, c, da, db, dc] = [g, a, b, d, da, db]
      else if (d < db) [b, c, db, dc] = [g, b, d, db]
      else if (d < dc) [c, dc] = [g, d]
    }
    const [wa, wb, wc] = [1 / (da + 2e-5), 1 / (db + 2e-5), dc < Infinity ? 1 / (dc + 2e-5) : 0]
    const sum = wa + wb + wc
    links.set([a, b, c, Math.round((wa / sum) * 1000) + Math.min(0.999, (wb / sum) * 0.999)], s * 4)
  }
  return { chosen, links }
}
