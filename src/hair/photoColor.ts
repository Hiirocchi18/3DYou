/** Colours for strands grown from a photo: the photo itself where it shows them, its statistics elsewhere. */
import type { Strands } from '@/avatar/types'
import { floatImage, gaussianBlur, plane, pullPush, samplePlane, type FloatImage, type Plane } from '@/core/image'
import { percentile } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { Scene } from './fromPhoto'
import { hairShade, lightTable } from './openness'
import { signedDistance, type PhotoHair } from './photoView'
import type { BodyField } from './field'
import { carry, hairWeights, type HairLevels } from './skin'
import { WOVEN } from './bundle'
import { hash, type Random } from './scalp'
import { halfway } from './strands'

const RANKS = 9
const BINS = 24
/** Metres along the strand per bin. */
const BIN = 0.03

const light = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

function sampleColor(image: FloatImage, x: number, y: number, out: Float32Array): void {
  const { width: w, height: h, data } = image
  const fx = clamp(x - 0.5, 0, w - 1.001)
  const fy = clamp(y - 0.5, 0, h - 1.001)
  const x0 = fx | 0
  const y0 = fy | 0
  const [tx, ty] = [fx - x0, fy - y0]
  for (let c = 0; c < 3; c++) {
    const a = data[(y0 * w + x0) * 3 + c]
    const b = data[(y0 * w + x0 + 1) * 3 + c]
    const d = data[((y0 + 1) * w + x0) * 3 + c]
    const e = data[((y0 + 1) * w + x0 + 1) * 3 + c]
    out[c] = (a + (b - a) * tx) * (1 - ty) + (d + (e - d) * tx) * ty
  }
}

export interface Order {
  /** Number of the lock of each strand, and its place in it: 0 in the middle, 1 at the edge. */
  lock: Int32Array
  edge: Float32Array
  /** For braids, share of its colour that each point shows, see `Pieces`. */
  weave?: Float32Array
}

/** The strands at rest: the view looks up there how much light reaches them. */
export interface AtRest {
  positions: Float32Array
  field: BodyField
  levels: HairLevels
}

/** Metres inside the outline from which hair has its own colour alone. */
const PURE = 0.008

/**
 * Colour of the hair at a pixel. At the outline a pixel is hair mixed with the wall or the sky behind it, further in than any
 * matte tells, because the lens blurs too. What points from the colour of the hair inside to the colour outside is taken out there.
 */
function pureColor(view: PhotoHair, pixel: number): (x: number, y: number, out: Float32Array) => void {
  const { size, mask, bare, edge, color } = view
  const reach = Math.max(3, PURE / pixel)
  // hair fades into the skin at the hairline as well, but there the mixture is what makes it soft
  const away = signedDistance({ ...mask, data: mask.data.map((m, i) => Math.max(m, bare.data[i])) })
  const inside: FloatImage = { ...color, data: color.data.slice() }
  const outside = floatImage(size, size, 3)
  const [hair, other] = [plane(size, size), plane(size, size)]
  const c = new Float32Array(3)
  for (let i = 0; i < size * size; i++) {
    hair.data[i] = mask.data[i] > 0.9 && edge.data[i] > reach * 0.8 ? 1 : mask.data[i] > 0.9 && edge.data[i] > 2 ? 0.002 : 0
    if (mask.data[i] > 0.05 || away.data[i] > -2.5) continue
    other.data[i] = 1
    view.shown((i % size) + 0.5, Math.floor(i / size) + 0.5, c)
    outside.data.set(c, i * 3)
  }
  pullPush(inside, hair)
  pullPush(outside, other)
  const [f, b] = [new Float32Array(3), new Float32Array(3)]
  return (x, y, out) => {
    if (samplePlane(edge, x, y) > 2) view.shown(x, y, out)
    else sampleColor(color, x, y, out)
    const deep = samplePlane(away, x, y)
    if (deep > reach) return
    sampleColor(inside, x, y, f)
    sampleColor(outside, x, y, b)
    let [far, along] = [0, 0]
    for (let k = 0; k < 3; k++) {
      far += (b[k] - f[k]) ** 2
      along += (out[k] - f[k]) * (b[k] - f[k])
    }
    // where hair and wall look alike nothing shows
    if (far < 0.0004 || along <= 0) return
    const mixed = Math.min(1, along / far) * (1 - smoothstep(reach * 0.35, reach, deep))
    for (let k = 0; k < 3; k++) out[k] = Math.max(0, out[k] - (b[k] - f[k]) * mixed)
  }
}

/** Metres outside the outline of the photo that still take the colour of its edge. */
const BESIDE = 0.03
/** Metres over which the colour of braids is averaged. */
const BROAD = 0.006

/**
 * Colour of braided hair around a pixel. The knots of the avatar's braids do not lie where those of the photo do, so the pattern of
 * the photo would only be noise on them. They get its colours without it, and the light and dark of their own tresses.
 */
function broadColor({ size, mask, edge, color }: PhotoHair, pixel: number): (x: number, y: number, out: Float32Array) => void {
  const sure = mask.data.map((m, i) => (m > 0.8 && edge.data[i] > 1 ? 1 : 0.001))
  const weight = gaussianBlur({ width: size, height: size, data: sure }, BROAD / pixel).data
  const parts = [0, 1, 2].map((c) => gaussianBlur({ width: size, height: size, data: sure.map((w, i) => w * color.data[i * 3 + c]) }, BROAD / pixel).data)
  const broad = floatImage(size, size, 3)
  for (let i = 0; i < size * size; i++) for (let c = 0; c < 3; c++) broad.data[i * 3 + c] = parts[c][i] / Math.max(1e-6, weight[i])
  return (x, y, out) => sampleColor(broad, x, y, out)
}

/** Paints the strands and returns the colours halfway to the next point of each, see `refine`. */
export function paintFromPhoto(scene: Scene, hair: Strands, { lock, edge, weave }: Order, rand: Random, rest?: AtRest): Uint8Array {
  const { count, points, positions, colors } = hair
  const px = [0, 0]
  const rgb = new Float32Array(count * points * 3)
  /** What the photo shows at each point, and in which view: 0 for none. */
  const raw = new Float32Array(count * points * 3)
  const from = new Uint8Array(count * points)
  const looks = scene.views.map((v, k) => (weave ? broadColor : pureColor)(v, k ? -positions[2] / v.camera.focal : scene.grain))
  const known = new Float32Array(count * points)
  const along = new Float32Array(count * points)
  /** Share of a pixel's own hue that is believed. */
  const plain = new Float32Array(count * points)
  /** Share of the light that reaches a point. */
  const shades = new Float32Array(count * points).fill(1)
  /** Factors from the hue in the light of all sides together to that in the light that arrives, see `Unlit`. */
  const turns = new Float32Array(count * points * 3).fill(1)
  const samples: number[][] = Array.from({ length: BINS }, () => [])
  const color = new Float32Array(3)
  const normal: Vec3 = [0, 0, 1]
  const { light: sun } = scene.input
  const unlit = sun ? new Unlit(sun) : null
  // the light that the view will let through, so that hair in the light of the photo looks as it was photographed
  const { before, behind } = rest ? lightTable(rest.positions, count, hair.radii, rest.field, count * points) : lightTable(positions, count, hair.radii, scene.field, count * points)
  const weights = [1, 0, 0]
  const fronts = new Map(scene.views.map((v) => [v, frontOf(v, hair)]))
  for (let i = 0; i < count * points; i++) {
    const [x, y, z] = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
    along[i] = i % points ? along[i - 1] + Math.hypot(x - positions[i * 3 - 3], y - positions[i * 3 - 2], z - positions[i * 3 - 1]) : 0
    if (unlit) {
      const o = i * 4
      let open: Vec3 = [before[o] - behind[o], before[o + 1] - behind[o + 1] + 5, before[o + 2] - behind[o + 2]]
      if (rest) open = carry(scene.input.matrices, hairWeights(rest.levels, rest.positions[i * 3 + 1], along[i], weights), open)
      const l = Math.hypot(open[0], open[1], open[2]) || 1
      // hair that the photo shows in shade is not dark itself, but the deepest strands were not what it showed
      unlit.look(open[0] / l, open[1] / l, open[2] / l, Math.max(0.42, hairShade(before[o + 3] / 255)))
      turns.set(unlit.turn, i * 3)
    }
    let view: PhotoHair | null = null
    let d = 0
    for (const v of scene.views) {
      d = v.project(x, y, z, px)
      if (v.covers(px[0], px[1])) {
        view = v
        break
      }
    }
    if (!view) continue
    const mask = samplePlane(view.mask, px[0], px[1])
    const front = view.nearest(view.front, px[0], px[1])
    if (mask < 0.35 && front > 0 && front < d - 0.01) continue
    const deep = d - samplePlane(view.depth, px[0], px[1])
    // where the hair turns away from the camera one pixel would smear over a long stretch of it
    scene.field.away(x, y, z, normal)
    const facing = -(normal[0] * x + normal[1] * y + normal[2] * z) / Math.hypot(x, y, z)
    // whatever the camera sees of the avatar's hair has to look like the photo there, however deep it was expected
    const under = d - view.nearest(fronts.get(view)!, px[0], px[1])
    const seen = 1 - smoothstep(0.003, 0.012, under)
    // hair of the avatar that stands a little over the outline goes on in the colour of the hair beside it. By guess it would be a flat
    // band there, in the full light of a side that the photo does not show
    const beside = front <= 0 ? seen * (1 - smoothstep(BESIDE / 3, BESIDE, (-samplePlane(view.edge, px[0], px[1]) * d) / view.camera.focal)) : 0
    const w = Math.max(seen, 1 - smoothstep(0.012, 0.035, deep)) * Math.max(beside, smoothstep(0.1, 0.5, mask)) * Math.max(seen, smoothstep(-0.1, 0.35, facing))
    if (w <= 0) continue
    const which = scene.views.indexOf(view)
    looks[which](px[0], px[1], color)
    raw.set(color, i * 3)
    from[i] = which + 1
    if (unlit) {
      unlit.take(color)
      shades[i] = unlit.shade
    }
    // the pixels of thin locks are half skin or background
    const pure = smoothstep(1, 5, samplePlane(view.edge, px[0], px[1]))
    // other light takes the hues of the photo back, see `ownColors`
    plain[i] = 0.3 + (0.5 + 0.2 * seen) * pure
    known[i] = w * (0.75 + 0.25 * pure)
    rgb.set(color, i * 3)
    // hair elsewhere is as light as what the photo shows, not as light as that would be without any shade
    if (w > 0.8 && mask > 0.9 && i % 7 === 0) samples[Math.min(BINS - 1, Math.floor(along[i] / BIN))].push(color[0] * shades[i], color[1] * shades[i], color[2] * shades[i])
  }
  // pixels far darker or lighter than all hair at that height belong to clothes, shadows between them or the sky
  const range = samples.map((list) => {
    const l: number[] = []
    for (let i = 0; i < list.length; i += 3) l.push(light(list[i], list[i + 1], list[i + 2]))
    return l.length > 100 ? [percentile(l, 0.03) * 0.7, percentile(l, 0.995) * 1.2, percentile(l, 0.5)] : [0, 1, 0]
  })
  for (let i = 0; i < known.length; i++) {
    if (!known[i]) continue
    const [lo, hi, usual] = range[Math.min(BINS - 1, Math.floor(along[i] / BIN))]
    const l = light(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]) * shades[i]
    const k = clamp(l, lo, hi) / Math.max(l, 1e-4)
    // what is dark in light hair shows the colour of its surroundings rather than its own
    if (usual) plain[i] *= 0.4 + 0.6 * smoothstep(0.2, 0.7, l / usual)
    if (l > 1e-4 && k !== 1) for (let c = 0; c < 3; c++) rgb[i * 3 + c] *= k
  }
  steadyHue(samples, rgb, known, along, plain)
  const table = rankTable(samples)
  const blond = smoothstep(0.03, 0.25, light(table[(RANKS >> 1) * 3], table[(RANKS >> 1) * 3 + 1], table[(RANKS >> 1) * 3 + 2]))
  // between very short hairs the camera sees skin: where the photo shows them the mixture stays, elsewhere the darker colours are hair
  const cropped = scene.head.cropped
  const dim = cropped ? 0.62 : 1
  // streaks run along long hair; on short hair whole locks of one tone would be spots
  const streak = Math.min(0.6, 0.25 + (percentile(Array.from({ length: Math.min(count, 500) }, (_, s) => along[(Math.floor((s * count) / 500) + 1) * points - 1] || 0), 0.5) / 0.3) * 0.35)
  for (let s = 0; s < count; s++) {
    // a strand is as light or dark as its lock, with a little of its own; that makes streaks instead of noise
    const own = rand()
    const rank = clamp((hash(lock[s] * 7 + 3) * streak + own * (1 - streak)) * 1.1 - 0.05, 0, 1) * (cropped ? 0.55 : 1) * (RANKS - 1)
    // strands at the edge of a lock lie in the shade of the next one
    const place = 1.1 - 0.35 * edge[s] ** 2
    const lo = Math.min(RANKS - 2, Math.floor(rank))
    let carry = 0
    const shift = [0, 0, 0]
    for (let j = 0; j < points; j++) {
      const i = s * points + j
      const bin = Math.min(BINS - 1.001, along[i] / BIN)
      const b = Math.floor(bin)
      const w = known[i]
      carry *= 0.8
      const woven = weave ? weave[i] / WOVEN : 1
      // deep strands of blond hair still get light from the others, which the light of the photo does not know
      const lift = hairShade(before[i * 4 + 3] / 255) ** (-0.6 * blond)
      for (let c = 0; c < 3; c++) {
        const at = (bb: number, r: number) => table[(bb * RANKS + r) * 3 + c]
        const near = at(b, lo) + (at(b, lo + 1) - at(b, lo)) * (rank - lo)
        const next = at(b + 1, lo) + (at(b + 1, lo + 1) - at(b + 1, lo)) * (rank - lo)
        const guess = (near + (next - near) * (bin - b)) * place * lift + shift[c] * carry
        // what the photo shows is kept as it is, single hairs differ only a little
        const shown = rgb[i * 3 + c] * (0.92 + 0.16 * own)
        if (w > 0.5) shift[c] = shown - guess
        // dark hair has only a few steps of eight bits, so neighbours round differently
        colors[i * 3 + c] = Math.floor(255 * clamp((guess * dim + (shown - guess * dim) * w) * turns[i * 3 + c] * woven, 0.002, 0.995) + rand())
      }
      if (w > 0.5) carry = 1
    }
  }
  return colorsBetween()

  /** Halfway between two points that the photo shows a strand differs from their mean as the photo does. */
  function colorsBetween(): Uint8Array {
    const out = new Uint8Array(colors.length)
    for (let i = 0; i < count * points; i++) {
      const j = i % points
      if (j === points - 1) continue
      const o = i * 3
      const w = !weave && from[i] && from[i] === from[i + 1] ? Math.min(known[i], known[i + 1]) : 0
      if (w > 0) {
        const view = scene.views[from[i] - 1]
        view.project(halfway(positions, o, j), halfway(positions, o + 1, j), halfway(positions, o + 2, j), px)
        looks[from[i] - 1](px[0], px[1], color)
      }
      for (let c = 0; c < 3; c++) {
        const mean = (colors[o + c] + colors[o + 3 + c]) / 2
        const usual = (raw[o + c] + raw[o + 3 + c]) / 2 + 0.002
        out[o + c] = Math.min(253, mean * (1 + (clamp((color[c] + 0.002) / usual, 0.35, 2.5) - 1) * w) + rand())
      }
    }
    return out
  }
}

/** Distance to the nearest strand along the view axis of every pixel of a view, single loose hairs left out. */
function frontOf(view: PhotoHair, { positions, count, points }: Strands): Plane {
  const { size } = view
  const front: Plane = { width: size, height: size, data: new Float32Array(size * size).fill(Infinity) }
  const second = front.data.slice()
  const a = [0, 0]
  const b = [0, 0]
  for (let s = 0; s < count; s++) {
    let o = s * points * 3
    let from = view.project(positions[o], positions[o + 1], positions[o + 2], a)
    for (let i = 1; i < points; i++) {
      o += 3
      const to = view.project(positions[o], positions[o + 1], positions[o + 2], b)
      const steps = Math.min(64, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]))) || 1)
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps
        const x = (a[0] + (b[0] - a[0]) * t) | 0
        const y = (a[1] + (b[1] - a[1]) * t) | 0
        if (x < 0 || y < 0 || x >= size || y >= size) continue
        const d = from + (to - from) * t
        const j = y * size + x
        // a single hair in front hides nothing, so the second one counts
        if (d < front.data[j]) {
          second[j] = front.data[j]
          front.data[j] = d
        } else if (d < second[j]) second[j] = d
      }
      a[0] = b[0]
      a[1] = b[1]
      from = to
    }
  }
  for (let j = 0; j < second.length; j++) if (second[j] < Infinity) front.data[j] = second[j]
  return front
}

const SH = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274]
const BAND = [1, 2 / 3, 2 / 3, 2 / 3, 0.25, 0.25, 0.25, 0.25, 0.25]

/** Light of the photo on a surface that faces a direction, per channel. */
export function lightAt(light: ArrayLike<number>, x: number, y: number, z: number): Vec3 {
  const basis = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y]
  const out: Vec3 = [0, 0, 0]
  for (let c = 0; c < 3; c++) for (let i = 0; i < 9; i++) out[c] += light[i * 3 + c] * basis[i] * SH[i] * BAND[i]
  return out
}

/**
 * Divides the light of the photo out of colours, first with the hue of the light of all sides together: divided by a side that has no
 * red in the measured light blond hair would be copper, and with it all hair that the photo does not show. `turn` takes the finished
 * colour to the hue that looks right in the light of its own side.
 */
class Unlit {
  readonly turn: Vec3 = [1, 1, 1]
  shade = 1
  private readonly parts: Vec3 = [1, 1, 1]
  private readonly even: Vec3

  constructor(private readonly light: Float32Array) {
    const all = [0, 1, 2].map((c) => Math.max(0.01, light[c]))
    const bright = 0.2126 * all[0] + 0.7152 * all[1] + 0.0722 * all[2]
    this.even = all.map((v) => v / bright) as Vec3
  }

  /** Turns to a direction. The normal and the shade are those of the hair material. */
  look(x: number, y: number, z: number, shade: number): void {
    const s = lightAt(this.light, x, y, z)
    // a very dark side of the light is brightened as a whole, or its weakest colour would be missing in the hair
    const bright = Math.max(1e-3, 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2])
    const raise = (clamp(bright * shade, 0.16, 4) / (bright * shade)) * shade
    this.shade = shade
    for (let c = 0; c < 3; c++) {
      this.parts[c] = Math.max(0.05, bright * raise * this.even[c])
      this.turn[c] = clamp(this.parts[c] / Math.max(0.05, s[c] * raise), 0.25, 4)
    }
  }

  take(color: Float32Array): void {
    for (let c = 0; c < 3; c++) color[c] /= this.parts[c]
    // a highlight that no hair colour can explain gets darker, but keeps its gold
    const most = Math.max(color[0] * this.turn[0], color[1] * this.turn[1], color[2] * this.turn[2])
    if (most > 0.95) for (let c = 0; c < 3; c++) color[c] *= 0.95 / most
  }
}

/** Pulls odd hues, which are reflections of the sky or of clothes, towards the usual hue at the same height. */
function steadyHue(samples: number[][], rgb: Float32Array, known: Float32Array, along: Float32Array, plain: Float32Array): void {
  const usual = (list: number[]): Vec3 => [0, 1, 2].map((c) => {
    const share: number[] = []
    for (let i = 0; i < list.length; i += 3) share.push(list[i + c] / Math.max(0.004, 0.2126 * list[i] + 0.7152 * list[i + 1] + 0.0722 * list[i + 2]))
    return share.length ? percentile(share, 0.5) : 1
  }) as Vec3
  const all = usual(samples.flat())
  // few pixels at one height may all be a hand or a tree
  const hues = samples.map((list) => {
    const own = usual(list)
    const sure = 0.75 * smoothstep(150, 3000, list.length)
    return all.map((v, c) => v + (own[c] - v) * sure) as Vec3
  })
  const pull = (list: number[] | Float32Array, o: number, hue: Vec3, keep: number) => {
    const light = 0.2126 * list[o] + 0.7152 * list[o + 1] + 0.0722 * list[o + 2]
    for (let c = 0; c < 3; c++) list[o + c] = Math.max(0, light * (hue[c] + (list[o + c] / Math.max(0.004, light) - hue[c]) * keep))
  }
  samples.forEach((list, b) => { for (let i = 0; i < list.length; i += 3) pull(list, i, hues[b], 0.7) })
  for (let i = 0; i < known.length; i++) if (known[i] > 0) pull(rgb, i * 3, hues[Math.min(BINS - 1, Math.floor(along[i] / BIN))], plain[i])
}

/** Mean colour by distance from the root and by rank between the darkest and the lightest strands. */
function rankTable(samples: number[][]): Float32Array {
  const table = new Float32Array(BINS * RANKS * 3)
  const all = samples.flat()
  const fill = (list: number[], out: Float32Array, at: number) => {
    const n = list.length / 3
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => light(list[a * 3], list[a * 3 + 1], list[a * 3 + 2]) - light(list[b * 3], list[b * 3 + 1], list[b * 3 + 2]))
    for (let r = 0; r < RANKS; r++) {
      // the darkest pixels are gaps between strands and the lightest are glints, neither is colour
      const from = Math.floor((0.24 + (0.73 * r) / RANKS) * n)
      const to = Math.max(from + 1, Math.floor((0.24 + (0.73 * (r + 1)) / RANKS) * n))
      for (let k = from; k < to; k++) for (let c = 0; c < 3; c++) out[at + r * 3 + c] += list[order[Math.min(n - 1, k)] * 3 + c] / (to - from)
    }
  }
  const whole = new Float32Array(RANKS * 3)
  if (all.length) fill(all, whole, 0)
  else whole.fill(0.05)
  let last: Float32Array = whole
  for (let b = 0; b < BINS; b++) {
    const list = [samples[b - 1] ?? [], samples[b], samples[b + 1] ?? []].flat()
    const row = new Float32Array(RANKS * 3)
    if (list.length > 300) {
      fill(list, row, 0)
      last = row
    } else row.set(last)
    table.set(row, b * RANKS * 3)
  }
  return table
}
