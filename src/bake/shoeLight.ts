/**
 * Tells the leather of a shoe from the light on it. Shine, the shadow of a trouser leg and the glow of the ground change
 * slowly over a shoe, and seams, laces and stripes quickly. The slow part goes into the light map of the shoes, so that
 * they look as in the photo in its light, and even in any other.
 */
import { gaussianBlur, luminance, pullPush, rgba, samplePlane, type Rgba } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { lightByte } from './lit'
import type { Panel } from './shoeSkin'
import { EPS } from './texels'

/** Texels over which light is told from leather. What is known nearest counts most. Laces and seams are a few millimetres wide, so nothing below two centimetres is light. */
const REACH = [28, 80]
/** What differs this much from the light around it, as a log, is a lace, a seam or a shadow gap, and belongs to the shoe. */
const LINE = [0.25, 0.6] as const
/** Brightest usual colour of a shoe. White leather is no whiter, and its laces need room above it. */
const WHITE = 0.62
/** The weakest channel that the photo shows on the better lit part of a shoe, from where on it may be white and where it is, and how much of red there has to be in blue. */
const CLEAR = [0.45, 0.65] as const
const NEUTRAL = [0.8, 0.93] as const
/** Share of the tint that the light leaves on white leather, and that is taken off. */
const TINT = 0.8
/** Side of a texel of the light map, in those of the colours. */
export const COARSE = 4
/** Most that light changes a colour, as a log, and most that it changes its hue. */
const MOST = 1.5
const HUE = 0.4

/** The light on one sheet, as logs per channel. */
export type Glow = Float32Array[]

/** Takes the light out of the colours of the same sheet of both shoes. */
export function takeLight(pair: (Panel | null)[]): (Glow | null)[] {
  const some = pair.filter((p): p is Panel => p !== null)
  const main = mainOf(some, some[0]?.id !== 'upper')
  if (!main) return pair.map(() => null)
  // on brown leather shine is less brown than the leather
  const warm = Math.log((main.color[0] + EPS) / (main.color[2] + EPS)) > 0.35
  const usual = main.color.map((v) => Math.log(v + EPS))
  const more = whiteOf(some, main.color)
  // the tint of the light goes first, or white leather in the shade would be as dark as its blue is bright
  const over = Math.max(0, Math.log(Math.max(...main.color.map((v, k) => v * Math.exp(more[k]))) / WHITE))
  return pair.map((panel) => {
    if (!panel) return null
    const { width, height, color, weight } = panel
    const own = new Float32Array(weight.length)
    const logs = [0, 1, 2].map(() => new Float32Array(weight.length))
    for (let i = 0; i < weight.length; i++) {
      if (weight[i] < 0.05) continue
      const d = usual.map((v, k) => Math.log(color[i * 3 + k] + EPS) - v)
      const mean = (d[0] + d[1] + d[2]) / 3
      // laces, stripes and patches of another colour say nothing about the light
      const shine = warm && mean > 0 && d[2] > d[0]
      const strange = shine ? 0 : Math.hypot(...d.map((v) => v - mean))
      own[i] = weight[i] * (1 - smoothstep(0.35, 0.6, strange)) * (1 - smoothstep(main.mixed ? 0.5 : 1, main.mixed ? 0.8 : 1.5, Math.abs(mean)))
      d.forEach((v, k) => (logs[k][i] = clamp(mean, -MOST, MOST) + clamp(v - mean, shine ? -1 : -HUE, shine ? 1 : HUE)))
    }
    const blur = (data: Float32Array, sigma: number) => gaussianBlur({ width, height, data }, sigma).data
    const spread = (weights: Float32Array) => {
      const amounts = REACH.map((sigma) => blur(weights, sigma))
      const known = new Float32Array(weights.length)
      const glow = logs.map((list) => {
        const sums = REACH.map((sigma) => blur(list.map((v, i) => v * weights[i]), sigma))
        return list.map((_, i) => {
          let [left, sum] = [1, 0]
          REACH.forEach((__, n) => {
            const share = left * Math.min(1, amounts[n][i] * 5)
            if (share > 0) sum += (share * sums[n][i]) / Math.max(1e-6, amounts[n][i])
            left -= share
          })
          known[i] = 1 - left
          return left < 1 ? sum / (1 - left) : 0
        })
      })
      return { glow, known, amounts }
    }
    // laces and gaps are found against a first guess of the light, and then have no say in it
    const { glow: first } = spread(own)
    const level = (of: Float32Array[], i: number) => (of[0][i] + of[1][i] + of[2][i]) / 3
    const { glow, known, amounts } = spread(own.map((w, i) => w && w * (0.03 + 0.97 * (1 - smoothstep(LINE[0], LINE[1], Math.abs(level(logs, i) - level(first, i)))))))
    // far from what is seen only half of it is left, and none of its hue
    for (let i = 0; i < weight.length; i++) {
      const near = Math.min(1, 3 * amounts[0][i])
      const mean = level(glow, i)
      for (const list of glow) list[i] = mean * (0.5 + 0.5 * near) + (list[i] - mean) * near
    }
    stepsOf(logs, glow, own, width, height)
    if (warm) shineOf(logs, glow, weight, width, height)
    for (const list of glow) pullPush({ width, height, channels: 1, data: list }, { width, height, data: known.map((v) => smoothstep(0.02, 0.2, v)) })
    glow.forEach((list, k) => {
      for (let i = 0; i < list.length; i++) list[i] += over - more[k]
    })
    for (let i = 0; i < weight.length; i++) if (weight[i]) for (let k = 0; k < 3; k++) color[i * 3 + k] = Math.max(0, Math.exp(Math.log(color[i * 3 + k] + EPS) - glow[k][i]) - EPS)
    return glow
  })
}

/**
 * The sun makes white leather brighter than any photo can show, so without that light it would be grey, and blue where the light is
 * warm. What the photo itself shows as white is white. Returns how much more there is of each channel than in the colour `main`, as logs.
 */
export function whiteOf(pictures: Pick<Panel, 'color' | 'weight' | 'seen'>[], main: number[]): number[] {
  const grey = luminance(main[0], main[1], main[2])
  const list: { weakest: number; blue: number }[] = []
  for (const { color, weight, seen } of pictures) {
    if (!seen) continue
    for (let i = 0; i < weight.length; i += 5) {
      // the other half of a shoe in two colours does not count
      if (weight[i] < 0.5 || Math.abs(Math.log((luminance(color[i * 3], color[i * 3 + 1], color[i * 3 + 2]) + EPS) / (grey + EPS))) > 0.6) continue
      const [r, g, b] = [seen[i * 3], seen[i * 3 + 1], seen[i * 3 + 2]]
      list.push({ weakest: Math.min(r, g, b), blue: b / Math.max(EPS, r) })
    }
  }
  if (list.length < 60) return [0, 0, 0]
  list.sort((a, b) => a.weakest - b.weakest)
  const { weakest } = list[Math.floor(list.length * 0.7)]
  const lit = list.slice(list.length >> 1).map((v) => v.blue).sort((a, b) => a - b)
  const sure = smoothstep(CLEAR[0], CLEAR[1], weakest)
  const plain = TINT * smoothstep(NEUTRAL[0], NEUTRAL[1], lit[lit.length >> 1])
  return main.map((v) => sure * (Math.max(0, Math.log(WHITE / Math.max(EPS, grey))) + plain * Math.log((grey + EPS) / (v + EPS))))
}

/** Texels over which the colours of a shoe, all taken together, are those of the photo. */
const TOGETHER = 7

/**
 * Both shoes get what the clearer of the two shows, and their light was told from their own picture. So it is set right once their
 * colours are known: times `own` it is what the photo has `shown` there, but for lines that lie elsewhere on the other shoe.
 */
export function settleLight(glow: Glow, shown: Float32Array, weight: Float32Array, own: Float32Array, width: number, height: number): void {
  const blur = (value: (i: number) => number) => gaussianBlur({ width, height, data: Float32Array.from(weight, (_, i) => value(i)) }, TOGETHER).data
  const seen = blur((i) => weight[i])
  glow.forEach((light, k) => {
    const [wanted, has] = [blur((i) => weight[i] * shown[i * 3 + k]), blur((i) => weight[i] * own[i * 3 + k])]
    for (let i = 0; i < light.length; i++) {
      const known = smoothstep(0.15, 0.5, seen[i])
      if (known > 0) light[i] = lerp(light[i], clamp(Math.log((wanted[i] + EPS * seen[i]) / (has[i] + EPS * seen[i])), -2.5, 2), known)
    }
  })
}

/** Highlights on brown leather are paler than it and never its own, however small they are. */
function shineOf(logs: Float32Array[], glow: Glow, weight: Float32Array, width: number, height: number): void {
  const [w, h] = [Math.ceil(width / COARSE), Math.ceil(height / COARSE)]
  const more = logs.map(() => new Float32Array(w * h))
  const count = new Float32Array(w * h)
  for (let i = 0; i < weight.length; i++) {
    if (weight[i] < 0.05) continue
    const j = Math.floor(Math.floor(i / width) / COARSE) * w + Math.floor((i % width) / COARSE)
    count[j]++
    const d = logs.map((list, k) => list[i] - glow[k][i])
    const mean = (d[0] + d[1] + d[2]) / 3
    if (mean <= 0 || d[2] < d[0]) continue
    const share = smoothstep(0.05, 0.3, mean)
    d.forEach((v, k) => (more[k][j] += share * v))
  }
  const steps = more.map((data) => gaussianBlur({ width: w, height: h, data: data.map((v, j) => v / Math.max(1, count[j])) }, 0.6))
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) glow.forEach((light, k) => (light[y * width + x] += samplePlane(steps[k], (x + 0.5) / COARSE, (y + 0.5) / COARSE)))
}

/** Half the width of the window, in texels of the light map, whose median is light. Lines that are narrower than it leave no trace in a median. */
const WINDOW = 4

/** Adds the steps that broad light has not: the edge of a shadow is sharp, but what lies in it is wide, and laces are not. */
function stepsOf(logs: Float32Array[], glow: Glow, own: Float32Array, width: number, height: number): void {
  const [w, h] = [Math.ceil(width / COARSE), Math.ceil(height / COARSE)]
  const at = (x: number, y: number) => Math.min(height - 1, y * COARSE + (COARSE >> 1)) * width + Math.min(width - 1, x * COARSE + (COARSE >> 1))
  const list: number[] = []
  const share = new Float32Array(w * h)
  const steps = glow.map((light, k) => {
    const out = new Float32Array(w * h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        list.length = 0
        let all = 0
        for (let b = Math.max(0, y - WINDOW); b <= Math.min(h - 1, y + WINDOW); b++)
          for (let a = Math.max(0, x - WINDOW); a <= Math.min(w - 1, x + WINDOW); a++) {
            const i = at(a, b)
            all++
            if (own[i] > 0.3) list.push(logs[k][i] - light[i])
          }
        share[y * w + x] = smoothstep(0.2, 0.5, list.length / all)
        if (list.length) out[y * w + x] = share[y * w + x] * list.sort((p, q) => p - q)[list.length >> 1]
      }
    return gaussianBlur({ width: w, height: h, data: out }, 0.8)
  })
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) glow.forEach((light, k) => (light[y * width + x] += samplePlane(steps[k], (x + 0.5) / COARSE, (y + 0.5) / COARSE)))
}

/**
 * The colour that most of a sheet has. A median lies between the two of a shoe in black and white, and is neither. The dark
 * part of a sole is mostly the shadow on the ground, so there the `bright` one counts unless there is hardly any of it.
 */
export function mainOf(pictures: Pick<Panel, 'color' | 'weight'>[], bright = false): { color: number[]; mixed: boolean } | null {
  const list: { color: Float32Array; i: number; tone: number }[] = []
  for (const { color, weight } of pictures) for (let i = 0; i < weight.length; i += 7) if (weight[i] > 0.5) list.push({ color, i, tone: Math.log(luminance(color[i * 3], color[i * 3 + 1], color[i * 3 + 2]) + EPS) })
  if (list.length < 20) return null
  list.sort((a, b) => a.tone - b.tone)
  let [dark, light] = [list[Math.floor(list.length * 0.1)].tone, list[Math.floor(list.length * 0.9)].tone]
  let cut = 0
  for (let n = 0; n < 8; n++) {
    const middle = (dark + light) / 2
    cut = list.findIndex((v) => v.tone > middle)
    if (cut <= 0) break
    dark = list.slice(0, cut).reduce((sum, v) => sum + v.tone, 0) / cut
    light = list.slice(cut).reduce((sum, v) => sum + v.tone, 0) / (list.length - cut)
  }
  const mixed = cut > 0 && light - dark > 1.3
  const part = !mixed ? list : cut > (bright ? 0.8 : 0.35) * list.length ? list.slice(0, cut) : list.slice(cut)
  const middle = (some: typeof list) => [0, 1, 2].map((k) => some.map((v) => v.color[v.i * 3 + k]).sort((a, b) => a - b)[some.length >> 1])
  const color = middle(part)
  // shine makes brown leather grey, and its own hue is found where there is less of it
  const matt = middle(part.slice(0, Math.max(1, Math.ceil(part.length * 0.4))))
  const warm = ([r, , b]: number[]) => Math.log((r + EPS) / (b + EPS))
  if (warm(matt) > 0.35 && warm(matt) > warm(color)) {
    const gain = luminance(color[0], color[1], color[2]) / Math.max(EPS, luminance(matt[0], matt[1], matt[2]))
    return { mixed, color: matt.map((v) => v * gain) }
  }
  return { mixed, color }
}

/** An even light map for a picture of the given size. */
export function evenLight(width: number, height: number): Rgba {
  const out = rgba(Math.ceil(width / COARSE), Math.ceil(height / COARSE))
  out.data.fill(255)
  const one = lightByte(1)
  for (let i = 0; i < out.data.length; i++) if (i % 4 < 3) out.data[i] = one
  return out
}

/** Draws the light on a sheet whose picture begins at `left`, `top` in the colours. */
export function drawLight(out: Rgba, glow: Glow, { width, height }: { width: number; height: number }, left: number, top: number): void {
  // one texel more on every side, for the filter
  for (let y = Math.floor(top / COARSE) - 1; y <= Math.ceil((top + height) / COARSE); y++)
    for (let x = Math.floor(left / COARSE) - 1; x <= Math.ceil((left + width) / COARSE); x++) {
      if (x < 0 || y < 0 || x >= out.width || y >= out.height) continue
      const u = clamp(Math.round((x + 0.5) * COARSE - left), 0, width - 1)
      const v = clamp(Math.round((y + 0.5) * COARSE - top), 0, height - 1)
      for (let k = 0; k < 3; k++) out.data[(y * out.width + x) * 4 + k] = lightByte(Math.exp(glow[k][v * width + u]))
    }
}

/** A square of what is seen of a sheet, whose grain can go on where nothing is seen. */
export function grainOf({ width: w, height: h, color, weight }: Pick<Panel, 'width' | 'height' | 'color' | 'weight'>): ((x: number, y: number) => number) | null {
  const light = new Float32Array(w * h)
  for (let i = 0; i < light.length; i++) light[i] = Math.log(luminance(color[i * 3], color[i * 3 + 1], color[i * 3 + 2]) + EPS)
  const calm = gaussianBlur({ width: w, height: h, data: light }, 5).data
  const sum = (value: (i: number) => number) => {
    const out = new Float64Array((w + 1) * (h + 1))
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[(y + 1) * (w + 1) + x + 1] = value(y * w + x) + out[y * (w + 1) + x + 1] + out[(y + 1) * (w + 1) + x] - out[y * (w + 1) + x]
    return (x: number, y: number, s: number) => out[(y + s) * (w + 1) + x + s] - out[y * (w + 1) + x + s] - out[(y + s) * (w + 1) + x] + out[y * (w + 1) + x]
  }
  const known = sum((i) => (weight[i] > 0.5 ? 1 : 0))
  const energy = sum((i) => (light[i] - calm[i]) ** 2)
  for (const s of [96, 64, 40, 24]) {
    const found: { x: number; y: number; e: number }[] = []
    for (let y = 0; y + s <= h; y += 6) for (let x = 0; x + s <= w; x += 6) if (known(x, y, s) > 0.995 * s * s) found.push({ x, y, e: energy(x, y, s) })
    if (found.length < 3) continue
    // plain leather rather than laces and seams
    const { x: left, y: top } = found.sort((a, b) => a.e - b.e)[Math.floor(found.length * 0.3)]
    // pieces from all over the square lie across each other: the same piece again and again, or mirrored, is an ornament
    const cell = s >> 2
    const random = (a: number, b: number, n: number) => {
      const v = Math.sin(a * 127.1 + b * 311.7 + n * 74.7) * 43758.5453
      return Math.floor((v - Math.floor(v)) * (s - 2 * cell))
    }
    return (x, y) => {
      const [a, b] = [Math.floor(x / cell), Math.floor(y / cell)]
      let [value, power] = [0, 0]
      for (let q = 0; q < 4; q++) {
        const [c, d] = [a + (q & 1), b + (q >> 1)]
        const [u, v] = [x - (c - 1) * cell, y - (d - 1) * cell]
        const share = (1 - Math.abs(u / cell - 1)) * (1 - Math.abs(v / cell - 1))
        const i = (top + random(c, d, 1) + Math.min(2 * cell - 1, v)) * w + left + random(c, d, 2) + Math.min(2 * cell - 1, u)
        value += share * (light[i] - calm[i])
        power += share * share
      }
      return value / Math.sqrt(power)
    }
  }
  return null
}
