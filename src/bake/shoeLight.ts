/**
 * Tells the leather of a shoe from the light on it. Shine, the shadow of a trouser leg and the glow of the ground change
 * slowly over a shoe, and seams, laces and stripes quickly. The slow part goes into the light map of the shoes, so that
 * they look as in the photo in its light, and even in any other.
 */
import { gaussianBlur, luminance, pullPush, rgba, type Rgba } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import { lightByte } from './lit'
import type { Panel } from './shoeSkin'
import { EPS } from './texels'

/** Texels over which light is told from leather. What is known nearest counts most. */
const REACH = [10, 28, 80]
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
  const main = mainOf(some)
  if (!main) return pair.map(() => null)
  // on brown leather shine is less brown than the leather
  const warm = Math.log((main.color[0] + EPS) / (main.color[2] + EPS)) > 0.35
  const usual = main.color.map((v) => Math.log(v + EPS))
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
    const amounts = REACH.map((sigma) => blur(own, sigma))
    const known = new Float32Array(weight.length)
    const glow = logs.map((list) => {
      const sums = REACH.map((sigma) => blur(list.map((v, i) => v * own[i]), sigma))
      return list.map((_, i) => {
        let [left, sum] = [1, 0]
        REACH.forEach((__, n) => {
          const share = left * Math.min(1, amounts[n][i] * (n ? 5 : 2.5))
          if (share > 0) sum += (share * sums[n][i]) / Math.max(1e-6, amounts[n][i])
          left -= share
        })
        known[i] = 1 - left
        return left < 1 ? sum / (1 - left) : 0
      })
    })
    // far from what is seen only half of it is left, and none of its hue
    for (let i = 0; i < weight.length; i++) {
      const near = Math.min(1, 2.5 * amounts[0][i] + amounts[1][i])
      const mean = (glow[0][i] + glow[1][i] + glow[2][i]) / 3
      for (const list of glow) list[i] = mean * (0.5 + 0.5 * near) + (list[i] - mean) * near
    }
    for (const list of glow) pullPush({ width, height, channels: 1, data: list }, { width, height, data: known.map((v) => smoothstep(0.02, 0.2, v)) })
    for (let i = 0; i < weight.length; i++) if (weight[i]) for (let k = 0; k < 3; k++) color[i * 3 + k] = Math.max(0, Math.exp(Math.log(color[i * 3 + k] + EPS) - glow[k][i]) - EPS)
    return glow
  })
}

/** The colour that most of a sheet has. A median lies between the two of a shoe in black and white, and is neither. */
export function mainOf(pictures: Pick<Panel, 'color' | 'weight'>[]): { color: number[]; mixed: boolean } | null {
  const list: { color: Float32Array; i: number; tone: number }[] = []
  for (const { color, weight } of pictures) for (let i = 0; i < weight.length; i += 7) if (weight[i] > 0.5) list.push({ color, i, tone: Math.log(luminance(color[i * 3], color[i * 3 + 1], color[i * 3 + 2]) + EPS) })
  if (list.length < 20) return null
  list.sort((a, b) => a.tone - b.tone)
  let [dark, bright] = [list[Math.floor(list.length * 0.1)].tone, list[Math.floor(list.length * 0.9)].tone]
  let cut = 0
  for (let n = 0; n < 8; n++) {
    const middle = (dark + bright) / 2
    cut = list.findIndex((v) => v.tone > middle)
    if (cut <= 0) break
    dark = list.slice(0, cut).reduce((sum, v) => sum + v.tone, 0) / cut
    bright = list.slice(cut).reduce((sum, v) => sum + v.tone, 0) / (list.length - cut)
  }
  const mixed = cut > 0 && bright - dark > 1.3
  const part = !mixed ? list : cut > 0.35 * list.length ? list.slice(0, cut) : list.slice(cut)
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
    const mirror = (v: number) => {
      const at = ((v % (2 * s)) + 2 * s) % (2 * s)
      return at < s ? at : 2 * s - 1 - at
    }
    return (x, y) => {
      const i = (top + mirror(y)) * w + left + mirror(x)
      return light[i] - calm[i]
    }
  }
  return null
}
