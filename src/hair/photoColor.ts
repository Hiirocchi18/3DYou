/** Colours for strands grown from a photo: the photo itself where it shows them, its statistics elsewhere. */
import type { Strands } from '@/avatar/types'
import { samplePlane, type FloatImage } from '@/core/image'
import { percentile } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { Scene } from './fromPhoto'
import type { PhotoHair } from './photoView'
import type { Random } from './scalp'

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

export function paintFromPhoto(scene: Scene, hair: Strands, rand: Random): void {
  const { count, points, positions, colors } = hair
  const px = [0, 0]
  const rgb = new Float32Array(count * points * 3)
  const known = new Float32Array(count * points)
  const along = new Float32Array(count * points)
  const samples: number[][] = Array.from({ length: BINS }, () => [])
  const color = new Float32Array(3)
  const normal: Vec3 = [0, 0, 1]
  for (let i = 0; i < count * points; i++) {
    const [x, y, z] = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
    along[i] = i % points ? along[i - 1] + Math.hypot(x - positions[i * 3 - 3], y - positions[i * 3 - 2], z - positions[i * 3 - 1]) : 0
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
    const behind = d - samplePlane(view.depth, px[0], px[1])
    // where the hair turns away from the camera one pixel would smear over a long stretch of it
    scene.field.away(x, y, z, normal)
    const facing = -(normal[0] * x + normal[1] * y + normal[2] * z) / Math.hypot(x, y, z)
    const w = (1 - smoothstep(0.012, 0.035, behind)) * smoothstep(0.1, 0.5, mask) * smoothstep(-0.1, 0.35, facing)
    if (w <= 0) continue
    sampleColor(view.color, px[0], px[1], color)
    if (scene.input.light) unlight(scene.input.light, normal, color)
    known[i] = w
    rgb.set(color, i * 3)
    if (w > 0.8 && mask > 0.9 && i % 7 === 0) samples[Math.min(BINS - 1, Math.floor(along[i] / BIN))].push(color[0], color[1], color[2])
  }
  steadyHue(samples, rgb, known, along)
  const table = rankTable(samples)
  // between very short hairs the camera sees skin: only the darker part of the colours is hair
  const cropped = scene.head.cropped
  if (cropped) known.fill(0)
  for (let s = 0; s < count; s++) {
    // each strand keeps its place between dark and light, which keeps highlights as streaks
    const rank = clamp(rand() * 0.85 + 0.075, 0, 1) * (cropped ? 0.35 : 1) * (RANKS - 1)
    const lo = Math.min(RANKS - 2, Math.floor(rank))
    let carry = 0
    const shift = [0, 0, 0]
    for (let j = 0; j < points; j++) {
      const i = s * points + j
      const bin = Math.min(BINS - 1.001, along[i] / BIN)
      const b = Math.floor(bin)
      const w = known[i]
      carry *= 0.8
      for (let c = 0; c < 3; c++) {
        const at = (bb: number, r: number) => table[(bb * RANKS + r) * 3 + c]
        const near = at(b, lo) + (at(b, lo + 1) - at(b, lo)) * (rank - lo)
        const next = at(b + 1, lo) + (at(b + 1, lo + 1) - at(b + 1, lo)) * (rank - lo)
        const guess = near + (next - near) * (bin - b) + shift[c] * carry
        if (w > 0.5) shift[c] = rgb[i * 3 + c] - guess
        colors[i * 3 + c] = Math.round(255 * clamp((guess + (rgb[i * 3 + c] - guess) * w) * (cropped ? 0.6 : 1), 0.003, 1))
      }
      if (w > 0.5) carry = 1
    }
  }
}

const SH = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274]
const BAND = [1, 2 / 3, 2 / 3, 2 / 3, 0.25, 0.25, 0.25, 0.25, 0.25]

/** Divides the light of the photo out of a colour. Hair scatters, so it feels the direction of light less than skin. */
function unlight(light: Float32Array, [nx, ny, nz]: Vec3, color: Float32Array): void {
  const [x, y, z] = [nx * 0.7, ny * 0.7, nz * 0.7]
  const basis = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y]
  for (let c = 0; c < 3; c++) {
    let s = 0
    for (let i = 0; i < 9; i++) s += light[i * 3 + c] * basis[i] * SH[i] * BAND[i]
    color[c] = Math.min(0.9, color[c] / clamp(s, 0.3, 4))
  }
}

/** Pulls odd hues, which are reflections of the sky or of clothes, towards the usual hue at the same height. */
function steadyHue(samples: number[][], rgb: Float32Array, known: Float32Array, along: Float32Array): void {
  const usual = (list: number[]): Vec3 => [0, 1, 2].map((c) => {
    const share: number[] = []
    for (let i = 0; i < list.length; i += 3) share.push(list[i + c] / Math.max(0.004, 0.2126 * list[i] + 0.7152 * list[i + 1] + 0.0722 * list[i + 2]))
    return share.length ? percentile(share, 0.5) : 1
  }) as Vec3
  const all = usual(samples.flat())
  const hues = samples.map((list) => (list.length > 150 ? usual(list) : all))
  const pull = (list: number[] | Float32Array, o: number, hue: Vec3) => {
    const light = 0.2126 * list[o] + 0.7152 * list[o + 1] + 0.0722 * list[o + 2]
    for (let c = 0; c < 3; c++) list[o + c] = Math.max(0, light * (hue[c] + (list[o + c] / Math.max(0.004, light) - hue[c]) * 0.4))
  }
  samples.forEach((list, b) => { for (let i = 0; i < list.length; i += 3) pull(list, i, hues[b]) })
  for (let i = 0; i < known.length; i++) if (known[i] > 0) pull(rgb, i * 3, hues[Math.min(BINS - 1, Math.floor(along[i] / BIN))])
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
