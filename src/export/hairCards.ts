/**
 * Hair for programs that cannot draw a hundred thousand strands: strands that lie together become one ribbon with
 * a picture of fine hair on it. Free of three.js; runs in the export worker.
 */
import type { Strands } from '@/avatar/types'
import { hairWeights, HAIR_BONES, type HairLevels } from '@/hair/skin'
import type { Vec3 } from '@/core/vec'
import type { ModelMesh } from './model'

export type HairLayer = 'hair' | 'beard' | 'brows'

export interface HairJob {
  layer: HairLayer
  strands: Strands
  levels: HairLevels
  /** Middle of the skull at rest. */
  center: Vec3
}

interface Style {
  cards: [low: number, high: number]
  /** Limits of a ribbon's width in metres. */
  width: [number, number]
  /** Metres of hair per segment. */
  segment: number
  most: number
  /** How much light passes from hair to hair, see `glow`. */
  glow: number
}

const STYLES: Record<HairLayer, Style> = {
  hair: { cards: [2500, 8000], width: [0.0032, 0.013], segment: 0.017, most: 20, glow: 3.7 },
  beard: { cards: [1800, 3600], width: [0.0024, 0.007], segment: 0.014, most: 8, glow: 2.4 },
  brows: { cards: [160, 420], width: [0.0009, 0.0028], segment: 0.004, most: 3, glow: 1.6 },
}

/** Strands that decide where ribbons go. More than these only cost time. */
const SAMPLE = 16000
/** Kinds of hair side by side on the picture. */
export const KINDS = 8
/** The last of them show curls. */
const CURLY = 3

function randomFrom(seed: number): () => number {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Root, middle and tip say where a strand runs. The tip counts less, or curls would tear bundles apart. */
function features(strands: Strands, ids: Uint32Array): Float32Array {
  const { points, positions } = strands
  const at = [0, Math.round((points - 1) * 0.5), points - 1]
  const share = [1.3, 1, 0.6]
  const out = new Float32Array(ids.length * 9)
  ids.forEach((s, i) => {
    for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) out[i * 9 + k * 3 + c] = positions[(s * points + at[k]) * 3 + c] * share[k]
  })
  return out
}

/** Bundle of each strand: random seeds, moved once to the middle of what they caught. */
function bundles(f: Float32Array, want: number, random: () => number, check: () => void): Int32Array {
  const n = f.length / 9
  const seeds = new Float32Array(want * 9)
  const step = n / want
  for (let k = 0; k < want; k++) seeds.set(f.subarray(Math.floor((k + random() * 0.999) * step) * 9).subarray(0, 9), k * 9)
  const owner = new Int32Array(n)
  for (let round = 0; round < 2; round++) {
    // seeds sorted by the height of the root need to be searched only nearby
    const order = Array.from({ length: want }, (_, k) => k).sort((a, b) => seeds[a * 9 + 1] - seeds[b * 9 + 1])
    const heights = Float32Array.from(order, (k) => seeds[k * 9 + 1])
    for (let i = 0; i < n; i++) {
      if (i % 2000 === 0) check()
      const o = i * 9
      let lo = 0
      let hi = want
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (heights[mid] < f[o + 1]) lo = mid + 1
        else hi = mid
      }
      let best = Infinity
      const look = (j: number) => {
        const s = order[j] * 9
        let d = 0
        for (let c = 0; c < 9 && d < best; c++) d += (f[o + c] - seeds[s + c]) ** 2
        if (d < best) {
          best = d
          owner[i] = order[j]
        }
      }
      for (let a = lo - 1, b = lo; a >= 0 || b < want; a--, b++) {
        const below = a >= 0 ? (f[o + 1] - heights[a]) ** 2 : Infinity
        const above = b < want ? (heights[b] - f[o + 1]) ** 2 : Infinity
        if (below > best && above > best) break
        if (below <= best && a >= 0) look(a)
        if (above <= best && b < want) look(b)
      }
    }
    if (round) break
    const sum = new Float32Array(want * 9)
    const count = new Uint32Array(want)
    for (let i = 0; i < n; i++) {
      count[owner[i]]++
      for (let c = 0; c < 9; c++) sum[owner[i] * 9 + c] += f[i * 9 + c]
    }
    for (let k = 0; k < want; k++) if (count[k]) for (let c = 0; c < 9; c++) seeds[k * 9 + c] = sum[k * 9 + c] / count[k]
  }
  return owner
}

/** Smooth curve through neighbouring points (Catmull-Rom). */
const bend = (a: number, b: number, c: number, d: number, t: number) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
/**
 * Light passes from hair to hair and leaves with the colour of all it went through. Plain materials cannot do that,
 * so ribbons are lighter than a strand by what it adds. Never reaches white.
 */
const glow = (x: number, amount: number) => 1 - Math.exp(-amount * x ** 1.1)

const lengthOf = (p: Float32Array, points: number, s: number) => {
  let l = 0
  for (let i = 1; i < points; i++) {
    const o = (s * points + i) * 3
    l += Math.hypot(p[o] - p[o - 3], p[o + 1] - p[o - 2], p[o + 2] - p[o - 1])
  }
  return l
}

export interface HairCards {
  mesh: Omit<ModelMesh, 'material'>
  /** The brightest colour of the hair in linear RGB. Vertex colours are relative to it. */
  tone: [number, number, number]
}

export function hairCards({ layer, strands, levels, center }: HairJob, check: () => void = () => undefined): HairCards | null {
  const { count, points, positions, colors } = strands
  if (!count) return null
  const style = STYLES[layer]
  const random = randomFrom(11)
  const n = Math.min(count, SAMPLE)
  const ids = Uint32Array.from({ length: n }, (_, i) => Math.floor((i * count) / n))
  let mean = 0
  for (let i = 0; i < 400; i++) mean += lengthOf(positions, points, ids[Math.floor((i * n) / 400)]) / 400
  // short hair needs more and smaller ribbons to cover the same head
  const want = Math.min(n, Math.round(style.cards[1] + (style.cards[0] - style.cards[1]) * Math.min(1, mean / 0.3)))
  const owner = bundles(features(strands, ids), want, random, check)
  const members: number[][] = Array.from({ length: want }, () => [])
  for (let i = 0; i < n; i++) members[owner[i]].push(ids[i])

  const out = { positions: [] as number[], normals: [] as number[], uvs: [] as number[], colors: [] as number[], indices: [] as number[], bones: [] as number[], weights: [] as number[] }
  const line = new Float32Array(points * 3)
  const tint = new Float32Array(points * 3)
  const w = [1, 0, 0]
  for (const [k, list] of members.entries()) {
    if (!list.length) continue
    if (k % 200 === 0) check()
    // the middle line runs along the member closest to the mean, bent halfway towards it: a plain mean would lose curls
    line.fill(0)
    tint.fill(0)
    for (const s of list)
      for (let i = 0; i < points * 3; i++) {
        line[i] += positions[s * points * 3 + i] / list.length
        tint[i] += colors[s * points * 3 + i] / 255 / list.length
      }
    let near = list[0]
    let best = Infinity
    let spread = 0
    for (const s of list) {
      let d = 0
      for (let i = 0; i < points * 3; i += 3) d += Math.hypot(positions[s * points * 3 + i] - line[i], positions[s * points * 3 + i + 1] - line[i + 1], positions[s * points * 3 + i + 2] - line[i + 2])
      spread += d / points / list.length
      if (d < best) {
        best = d
        near = s
      }
    }
    for (let i = 0; i < points * 3; i++) line[i] = line[i] * 0.35 + positions[near * points * 3 + i] * 0.65
    // means are shorter than their members, above all in curls: pull the line out to the reach of the bundle again
    const reach = (p: Float32Array, o: number) => Math.hypot(p[o + points * 3 - 3] - p[o], p[o + points * 3 - 2] - p[o + 1], p[o + points * 3 - 1] - p[o + 2])
    const own = reach(line, 0)
    const pull = Math.min(1.35, Math.max(1, list.reduce((sum, s) => sum + reach(positions, s * points * 3), 0) / list.length / (own || 1)))
    for (let i = points * 3 - 1; i >= 0; i--) line[i] = line[i % 3] + (line[i] - line[i % 3]) * pull
    const length = lengthOf(line, points, 0)
    const curl = Math.min(1, Math.max(0, lengthOf(positions, points, near) / (own * pull || 1) - 1.3))
    if (length < 1e-4) continue
    const segments = Math.min(style.most, points - 1, Math.max(layer === 'brows' || length > 0.02 ? 2 : 1, Math.ceil(length / style.segment)))
    // short hair leaves the skin between two ribbons open, long hair falls over it
    const short = Math.max(0, 1 - length / 0.06, curl)
    const curly = curl > 0.25
    // small curls are in the picture: a ribbon that followed them would crumple
    if (curly) for (let pass = 0; pass < points; pass++) for (let i = 3; i < points * 3 - 3; i++) line[i] = (line[i - 3] + 2 * line[i] + line[i + 3]) / 4
    const half = Math.min(style.width[1] * (curly ? 1.6 : 1), Math.max(style.width[0], spread * (3.1 + 3 * short))) / 2
    const kind = curly ? KINDS - CURLY + Math.floor(random() * CURLY) : Math.floor(random() * (KINDS - CURLY))
    const flip = random() < 0.5
    // short hair stands in all directions, long hair lies flat
    const roll = (random() - 0.5) * (0.7 + 0.8 * short)
    const tone = 0.8 + 0.4 * random()
    const first = out.positions.length / 3
    for (let j = 0; j <= segments; j++) {
      const x = (j / segments) * (points - 1)
      const i = Math.min(points - 2, Math.floor(x))
      const t = x - i
      const at = (c: number, a: Float32Array) => a[i * 3 + c] + (a[(i + 1) * 3 + c] - a[i * 3 + c]) * t
      const curve = (c: number) => bend(line[Math.max(0, i - 1) * 3 + c], line[i * 3 + c], line[(i + 1) * 3 + c], line[Math.min(points - 1, i + 2) * 3 + c], t)
      const p: Vec3 = [curve(0), curve(1), curve(2)]
      const [a, b] = [Math.max(0, i - 1) * 3, Math.min(points - 1, i + 2) * 3]
      let d: Vec3 = [line[b] - line[a], line[b + 1] - line[a + 1], line[b + 2] - line[a + 2]]
      let l = Math.hypot(...d) || 1
      d = [d[0] / l, d[1] / l, d[2] / l]
      // away from the skull; below it, away from the neck
      let o: Vec3 = [p[0] - center[0], Math.max(-0.02, p[1] - center[1]), p[2] - center[2]]
      const inside = o[0] * d[0] + o[1] * d[1] + o[2] * d[2]
      o = [o[0] - d[0] * inside, o[1] - d[1] * inside, o[2] - d[2] * inside]
      l = Math.hypot(...o)
      if (l < 1e-5) {
        o = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1]
        l = 1
      }
      o = [o[0] / l, o[1] / l, o[2] / l]
      const side: Vec3 = [d[1] * o[2] - d[2] * o[1], d[2] * o[0] - d[0] * o[2], d[0] * o[1] - d[1] * o[0]]
      const [c, s] = [Math.cos(roll), Math.sin(roll)]
      const across = [0, 1, 2].map((q) => side[q] * c + o[q] * s)
      // ribbons get narrower at both ends, as bundles do
      const share = j / segments
      const wide = half * (0.75 + 0.25 * Math.min(1, share * 6)) * (share > 0.6 ? 1 - ((share - 0.6) / 0.4) * 0.45 * (1 - short) : 1)
      const along = share * length
      hairWeights(levels, p[1], along, w)
      // little light gets down to the roots
      const dim = Math.min(1, tone * (0.5 + 0.5 * Math.min(1, share * 1.8 + length * share * 4)) * (1 + 0.5 * curl))
      for (const e of [-1, 1]) {
        for (let q = 0; q < 3; q++) out.positions.push(p[q] + across[q] * wide * e)
        // rounded across, so that light runs over the ribbon as over a lock of hair
        const nx = [0, 1, 2].map((q) => o[q] + side[q] * e * 0.35)
        const nl = Math.hypot(...nx)
        for (let q = 0; q < 3; q++) out.normals.push(nx[q] / nl)
        out.uvs.push((kind + (e < 0 === flip ? 0.03 : 0.97)) / KINDS, 1 - share * (1 - 0.25 * short))
        for (let q = 0; q < 3; q++) out.colors.push(glow(at(q, tint), style.glow) * dim)
        out.bones.push(...HAIR_BONES, 0)
        out.weights.push(w[0], w[1], w[2], 0)
      }
      if (j < segments) {
        const v = first + j * 2
        // both sides, but with the normal of the outer one: a flipped normal would turn the outline of the head black
        out.indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2, v, v + 2, v + 1, v + 1, v + 2, v + 3)
      }
    }
  }
  const m = out.positions.length / 3
  if (!m) return null
  const tone: [number, number, number] = [0.01, 0.01, 0.01]
  for (let i = 0; i < m; i++) for (let c = 0; c < 3; c++) tone[c] = Math.max(tone[c], out.colors[i * 3 + c])
  return {
    mesh: {
      name: { hair: 'Hair', beard: 'Beard', brows: 'Brows' }[layer],
      positions: Float32Array.from(out.positions),
      normals: Float32Array.from(out.normals),
      uvs: Float32Array.from(out.uvs),
      colors: Uint8Array.from({ length: m * 4 }, (_, i) => (i % 4 === 3 ? 255 : Math.round((out.colors[Math.floor(i / 4) * 3 + (i % 4)] / tone[i % 4]) * 255))),
      indices: Uint32Array.from(out.indices),
      bones: Uint16Array.from(out.bones),
      weights: Float32Array.from(out.weights),
      morphs: [],
      expression: [],
    },
    tone,
  }
}

/** Fine hairs from root (top) to tip on a transparent ground, KINDS side by side. */
export function hairPicture(width = 2048): { width: number; height: number; data: Uint8Array<ArrayBuffer> } {
  const height = width / 4
  const random = randomFrom(5)
  const light = new Float32Array(width * height).fill(0.5)
  const cover = new Float32Array(width * height)
  const column = width / KINDS
  /** One row of a hair, or one dot of a curl. */
  const row = (kind: number, y: number, x: number, wide: number, shade: number) => {
    if (y < 0 || y >= height) return
    for (let i = Math.floor(x - wide - 1); i <= x + wide + 1; i++) {
      if (i < kind * column + 1 || i >= (kind + 1) * column - 1) continue
      const d = Math.abs(i + 0.5 - x)
      const a = Math.min(1, Math.max(0, wide + 0.5 - d))
      const o = y * width + i
      // round hairs are lighter along their middle
      const tone = shade * (0.72 + 0.28 * Math.sqrt(Math.max(0, 1 - (d / (wide + 0.5)) ** 2)))
      light[o] = cover[o] > 0 ? light[o] * (1 - a) + tone * a : tone
      cover[o] = Math.max(cover[o], a)
    }
  }
  for (let kind = 0; kind < KINDS; kind++) {
    const curly = kind >= KINDS - CURLY
    const hairs = curly ? 46 : 54 + kind * 8
    for (let h = 0; h < hairs; h++) {
      // the last hairs drawn lie on top
      const place = random()
      const middle = kind * column + column * (0.06 + place * 0.88)
      const thick = column * (0.0045 + random() * 0.007)
      const end = 0.4 + 0.62 * Math.sqrt(random()) - Math.abs(place - 0.5) * 0.3
      const start = random() < 0.55 ? random() * 0.07 : 0
      const shade = 0.42 + 0.58 * random() * (0.35 + 0.65 * (h / hairs))
      const [wave, phase, drift] = [column * 0.012 * (0.5 + random()), random() * 6.28, (0.5 - place) * column * 0.12]
      if (curly) {
        const loop = column * (0.05 + 0.09 * random())
        const turns = 5 + random() * 6
        const steps = Math.ceil((loop * 6.28 * turns + height) * 1.6)
        for (let k = 0; k <= steps; k++) {
          const t = start + (end - start) * (k / steps)
          const angle = phase + t * turns * 6.28
          row(kind, Math.round(t * height + Math.cos(angle) * loop * 0.9), middle * 0.8 + (kind + 0.5) * column * 0.2 + Math.sin(angle) * loop, thick, shade * (0.8 + 0.2 * Math.sin(angle + 0.8)))
        }
        continue
      }
      for (let y = Math.floor(start * height); y < Math.min(height, end * height); y++) {
        const t = y / height
        row(kind, y, middle + Math.sin(t * 5 + phase) * wave + drift * t * t, thick * (t > end - 0.25 ? Math.max(0.35, (end - t) / 0.25) : 1), shade)
      }
    }
  }
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < light.length; i++) {
    // stored as sRGB
    const v = Math.round(255 * light[i] ** (1 / 2.2))
    data.set([v, v, v, Math.round(cover[i] * 255)], i * 4)
  }
  return { width, height, data }
}
