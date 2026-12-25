/** The sheets of a shoe as a garment: their places in one picture, how it is painted, and how they hang on the body. */
import type { ScanGarment } from '@/avatar/types'
import { BONE, type Side } from '@/body/skeleton'
import { gaussianBlur, luminance, type Rgba } from '@/core/image'
import { lerp, smoothstep } from '@/core/linalg'
import { normalizeAll } from '@/core/mesh'
import { cross, dot, sub, type Vec3 } from '@/core/vec'
import type { FoundGarment } from '@/fit/garments'
import type { Sheet } from '@/fit/shoe'
import { intoShoe, type Last } from '@/fit/shoePose'
import type { ShoesInput } from './shoe'
import type { Panel } from './shoeSkin'
import { EPS, toByte } from './texels'

/** Size of a texel in metres, and the width of the picture of one shoe. */
export const TEXEL = 0.0007
export const WIDE = 896
export const GAP = 6
export const LINING = 40

export type Id = Sheet['id']
export interface Slot {
  x: number
  y: number
  width: number
  height: number
}

/** A sheet of one shoe at rest and in the photo. */
export interface Built {
  id: Id
  columns: number
  rows: number
  /** In the frame of the shoe, at rest, and in the photo. */
  points: Float32Array
  /** The same before it touched the foot: straps are straight on it. */
  shape: Float32Array
  rest: Float32Array
  posed: Float32Array
  normals: Float32Array
  faces: number[]
  bones: Uint16Array
  weights: Float32Array
}
export interface Made {
  last: Last
  sheets: Built[]
}

/** Both ends of a sheet that runs around the shoe meet at the heel. */
export function closeSeam(normals: Float32Array, columns: number, rows: number): void {
  for (let r = 0; r <= rows; r++)
    for (let k = 0; k < 3; k++) {
      const [a, b] = [(r * (columns + 1)) * 3 + k, (r * (columns + 1) + columns) * 3 + k]
      normals[a] = normals[b] = normals[a] + normals[b]
    }
  normalizeAll(normals)
}

/** Places of the sheets in the picture of one shoe. */
export function layout(sheets: Built[]): Record<Id, Slot> {
  const upper = sheets.find((s) => s.id === 'upper') as Built
  const block = sheets.find((s) => s.id === 'block')
  // mean length of a column of the upper
  let far = 0
  const W = upper.columns + 1
  for (let c = 0; c < W; c += 8) for (let r = 0; r < upper.rows; r++) far += Math.hypot(...[0, 1, 2].map((k) => upper.rest[((r + 1) * W + c) * 3 + k] - upper.rest[(r * W + c) * 3 + k])) / Math.ceil(W / 8)
  const tall = Math.min(640, Math.round((1.25 * far) / TEXEL))
  const full = WIDE - 2 * GAP
  let y = GAP
  const next = (x: number, width: number, height: number, stay = false): Slot => {
    const slot = { x, y, width, height }
    if (!stay) y += height + GAP
    return slot
  }
  return { lining: next(GAP, full, LINING), upper: next(GAP, full, tall), wall: next(GAP, full, 72), block: next(GAP, (full >> 1) - GAP, block ? 140 : 72, true), ground: next(GAP + (full >> 1), full >> 1, block ? 140 : 72) }
}

/** Texture place of a point of a sheet, in texels of its slot. The upper is built upwards, the others downwards. */
export const placeIn = (id: Id, columns: number, rows: number, c: number, r: number, { width, height }: Slot): [number, number] => {
  const v = r / rows
  return [0.5 + (c / columns) * (width - 1), 0.5 + (id === 'upper' ? 1 - v : v) * (height - 1)]
}

export function panelOf(s: Built & { id: Panel['id'] }, slot: Slot): Panel {
  const places = new Float32Array((s.columns + 1) * (s.rows + 1) * 2)
  for (let r = 0; r <= s.rows; r++) for (let c = 0; c <= s.columns; c++) places.set(placeIn(s.id, s.columns, s.rows, c, r, slot), (r * (s.columns + 1) + c) * 2)
  const count = slot.width * slot.height
  return { id: s.id, columns: s.columns, width: slot.width, height: slot.height, points: s.posed, normals: s.normals, rest: s.rest, places, triangles: s.faces, color: new Float32Array(count * 3), cover: new Float32Array(count), weight: new Float32Array(count), told: new Float32Array(count) }
}

/** The height at rest of every row in every column of the picture of an upper, from its top down. */
export function heightsIn({ rest, columns, rows }: Built, { width, height }: Slot): Float32Array {
  const out = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const v = (1 - y / (height - 1)) * rows
    const r = Math.min(rows - 1, Math.floor(v))
    for (let x = 0; x < width; x++) {
      const u = (x / (width - 1)) * columns
      const c = Math.min(columns - 1, Math.floor(u))
      const at = (row: number, column: number) => rest[(row * (columns + 1) + column) * 3 + 1]
      out[y * width + x] = lerp(lerp(at(r, c), at(r, c + 1), u - c), lerp(at(r + 1, c), at(r + 1, c + 1), u - c), v - r)
    }
  }
  return out
}

export function copy(color: ArrayLike<number>, i: number, out: number[], alpha: number): void {
  for (let k = 0; k < 3; k++) out[k] = toByte(color[i * 3 + k])
  out[3] = Math.round(255 * alpha)
}

export function paste(image: Rgba, left: number, { x, y, width, height }: Slot, texel: (i: number, out: number[]) => void): void {
  const out = [0, 0, 0, 255]
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      texel(j * width + i, out)
      image.data.set(out, ((y + j) * image.width + left + x + i) * 4)
    }
}

/** Continues every sheet into the gap around it, for the small sizes of the texture. */
export function bleed(image: Rgba, slots: Record<Id, Slot>): void {
  const { width: W, height: H, data } = image
  const word = new Uint32Array(data.buffer, data.byteOffset, W * H)
  for (const left of [0, WIDE])
    for (const { x, y, width, height } of Object.values(slots)) {
      for (let j = y; j < y + height; j++)
        for (let d = 1; d <= GAP / 2; d++) {
          word[j * W + left + x - d] = word[j * W + left + x]
          word[j * W + left + x + width - 1 + d] = word[j * W + left + x + width - 1]
        }
      for (let d = 1; d <= GAP / 2; d++) {
        word.copyWithin((y - d) * W + left + x, y * W + left + x, y * W + left + x + width)
        word.copyWithin((y + height - 1 + d) * W + left + x, (y + height - 1) * W + left + x, (y + height - 1) * W + left + x + width)
      }
    }
}

/** How pale the leather is, 0..1. A photo that shows white shoes in the sun has hardly any difference left between a lace and the leather below it. */
export const paleness = (leather: number[]): number => smoothstep(0.2, 0.45, luminance(leather[0], leather[1], leather[2]))

/** How dark the leather is, 0..1. The shine of the whole room lies over black leather and is as bright as the leather itself, so its lines need more than their colour. */
export const darkness = (leather: number[]): number => 1 - smoothstep(0.025, 0.13, luminance(leather[0], leather[1], leather[2]))

/** Smaller differences than this, as a log, are the noise of the photo and the grain of the leather. The dark end of a photo has more of it. */
const noiseOf = (dark: number) => 0.03 + 0.07 * dark
/** Lets lines through and holds noise back. */
const aboveNoise = (v: number, noise: number) => (v * v * v) / (v * v + noise * noise)

/**
 * Gives the lines of white shoes back the contrast that the bright end of a photo takes away, and those of black ones what the shine
 * over them hides. `strength` and `dark` are 0..1. Texels of `width` in a row.
 */
export function clearLines(color: Float32Array, width: number, height: number, strength: number, dark = 0): void {
  if (strength <= 0) return
  const light = new Float32Array(width * height)
  for (let i = 0; i < light.length; i++) light[i] = Math.log(luminance(color[i * 3], color[i * 3 + 1], color[i * 3 + 2]) + EPS)
  const calm = gaussianBlur({ width, height, data: light }, 9).data
  const most = 0.35 + 0.3 * dark
  for (let i = 0; i < light.length; i++) {
    const gain = Math.exp(most * Math.tanh((3 * strength * aboveNoise(light[i] - calm[i], noiseOf(dark))) / most))
    for (let k = 0; k < 3; k++) color[i * 3 + k] *= gain
  }
}

/**
 * Laces, seams and holes stand out a little: small differences in lightness become small differences in height, more so on `pale` and on
 * `dark` leather. The gaps of dark leather are closed to the light of the room as well.
 */
export function relief(normal: Rgba, extra: Rgba, left: number, slot: Slot, color: Float32Array, wide: number, pale = 0, dark = 0): void {
  const [w, h] = [slot.width >> 1, slot.height >> 1]
  const light = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * 2 * wide + x * 2) * 3
      light[y * w + x] = Math.log(luminance(color[i], color[i + 1], color[i + 2]) + (4 - 3 * dark) * EPS)
    }
  const fine = gaussianBlur({ width: w, height: h, data: light }, 0.8).data
  const calm = gaussianBlur({ width: w, height: h, data: light }, 5).data
  const lines = fine.map((v, i) => aboveNoise(v - calm[i], noiseOf(dark)))
  const [tall, steep] = [0.0005 + 0.0003 * pale + 0.0004 * dark, 1.2 + 2 * pale + 1.8 * dark]
  const at = (x: number, y: number) => tall * Math.tanh(steep * lines[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))])
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const n: Vec3 = [-(at(x + 1, y) - at(x - 1, y)) / (4 * TEXEL), (at(x, y + 1) - at(x, y - 1)) / (4 * TEXEL), 1]
      const l = Math.hypot(...n)
      normal.data.set([...n.map((v) => Math.round(127.5 + (127.5 * v) / l)), 255], ((y + (slot.y >> 1)) * normal.width + (left >> 1) + (slot.x >> 1) + x) * 4)
      const gap = Math.max(0.35, Math.exp(1.7 * dark * Math.min(0, lines[y * w + x])))
      extra.data[((y + (slot.y >> 1)) * extra.width + (left >> 1) + (slot.x >> 1) + x) * 4 + 2] = Math.round(255 * gap)
    }
}

/** Darkens a sheet from its first row on. */
export function shade(extra: Rgba, left: number, slot: Slot, at: (row: number) => number): void {
  for (let y = 0; y < slot.height >> 1; y++) for (let x = 0; x < slot.width >> 1; x++) extra.data[((y + (slot.y >> 1)) * extra.width + (left >> 1) + (slot.x >> 1) + x) * 4 + 2] = Math.round(255 * at((2 * y) / slot.height))
}

/** Three places of the skin each that carry the shoe: heel and ball, and for shafts a ring around the leg. */
export function anchorsOf(last: Last, side: Side, rest: Float32Array, model: ShoesInput['model'], skinVertices: number): [number, number, number][] {
  const mine: number[] = []
  const wanted = new Set(['foot', 'ball', 'calf'].map((name) => BONE[`${name}_${side}`]))
  for (let v = 0; v < skinVertices; v++) if (wanted.has(model.skinBones[v * 4]) && rest[v * 3 + 1] < 0.2) mine.push(v)
  const own = intoShoe(last, Float32Array.from({ length: mine.length * 3 }, (_, i) => rest[mine[(i / 3) | 0] * 3 + (i % 3)]))
  const nearest = (x: number, y: number, z: number) => {
    let [best, least] = [0, Infinity]
    for (let i = 0; i < mine.length; i++) {
      const d = (own[i * 3] - x) ** 2 + (own[i * 3 + 1] - y) ** 2 + (own[i * 3 + 2] - z) ** 2
      if (d < least) [best, least] = [mine[i], d]
    }
    return best
  }
  const { length, ankle } = last.form
  return [
    [nearest(0, 0.02, 0), nearest(0.06, 0.015, 0.68 * length), nearest(-0.06, 0.015, 0.7 * length)],
    [nearest(0.05, 0.1, ankle[2] - 0.02), nearest(-0.05, 0.1, ankle[2] - 0.02), nearest(0, 0.1, ankle[2] + 0.08)],
  ]
}

export function joinParts(garment: FoundGarment, parts: { m: Made; side: Side; x: number }[], slots: Record<Id, Slot>, { rest, model, skinVertices }: Pick<ShoesInput, 'rest' | 'model' | 'skinVertices'>, height: number): Omit<ScanGarment, 'maps'> {
  const lists = { bindIds: [] as number[], bindWeights: [] as number[], offsets: [] as number[], uvs: [] as number[], indices: [] as number[], bones: [] as number[], weights: [] as number[] }
  const point = (v: number): Vec3 => [rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]]
  for (const { m, side, x: left } of parts) {
    const anchors = anchorsOf(m.last, side, rest, model, skinVertices)
    const frames = anchors.map((ids) => {
      const [a, b, c] = ids.map(point)
      const [e, f] = [sub(b, a), sub(c, a)]
      const n = cross(e, f)
      return { ids, a, e, f, n, area: dot(n, n) }
    })
    for (const s of m.sheets) {
      const first = lists.uvs.length / 2
      const slot = slots[s.id]
      for (let r = 0; r <= s.rows; r++)
        for (let c = 0; c <= s.columns; c++) {
          const i = r * (s.columns + 1) + c
          const p: Vec3 = [s.rest[i * 3], s.rest[i * 3 + 1], s.rest[i * 3 + 2]]
          const { ids, a, e, f, n, area } = frames[p[1] > 0.1 ? 1 : 0]
          const d = sub(p, a)
          const v = dot(cross(d, f), n) / area
          const w = dot(cross(e, d), n) / area
          lists.bindIds.push(...ids)
          lists.bindWeights.push(1 - v - w, v, w)
          for (let k = 0; k < 3; k++) lists.offsets.push(d[k] - v * e[k] - w * f[k])
          const [x, y] = placeIn(s.id, s.columns, s.rows, c, r, slot)
          lists.uvs.push((left + slot.x + x) / (WIDE * 2), 1 - (slot.y + y) / height)
          for (let k = 0; k < 4; k++) {
            lists.bones.push(s.bones[i * 4 + k])
            lists.weights.push(s.weights[i * 4 + k])
          }
        }
      for (const i of s.faces) lists.indices.push(first + i)
    }
  }
  return {
    id: garment.id,
    label: garment.label,
    slot: garment.slot,
    layer: garment.layer,
    bindIds: Uint16Array.from(lists.bindIds),
    bindWeights: Float32Array.from(lists.bindWeights),
    offsets: Float32Array.from(lists.offsets),
    uvs: Float32Array.from(lists.uvs),
    indices: Uint32Array.from(lists.indices),
    bones: Uint16Array.from(lists.bones),
    weights: Float32Array.from(lists.weights),
    roughness: 0.6,
  }
}
