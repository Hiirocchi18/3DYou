/** Small tools for polylines from root to tip. */
import type { Strands } from '@/avatar/types'
import { hash, type Random } from './scalp'

/** Points per strand for every source, so that the view can use one layout. */
export const POINTS = 24

/**
 * Points per strand of hair from a photo. Its colours change faster than its way: with one point every two centimetres
 * neighbours would show the same highlight at different heights, which looks like noise. So there is one more between each pair.
 */
export const FINE = POINTS * 2 - 1

/** Puts a point between each pair, on the curve that the view draws. `between` holds their colours, one after each point. */
export function refine(strands: Strands, between: Uint8Array): Strands {
  const { count, positions: p, colors } = strands
  const out: Strands = { ...strands, points: FINE, positions: new Float32Array(count * FINE * 3), colors: new Uint8Array(count * FINE * 3) }
  for (let s = 0; s < count; s++)
    for (let i = 0; i < POINTS; i++) {
      const from = (s * POINTS + i) * 3
      const to = (s * FINE + i * 2) * 3
      for (let c = 0; c < 3; c++) {
        out.positions[to + c] = p[from + c]
        out.colors[to + c] = colors[from + c]
        if (i === POINTS - 1) continue
        out.positions[to + 3 + c] = halfway(p, from + c, i)
        out.colors[to + 3 + c] = between[from + c]
      }
    }
  return out
}

/** Coordinate halfway to the next point of a strand, on the curve through its neighbours. The rule of `StrandMesh`. */
export const halfway = (p: ArrayLike<number>, at: number, i: number): number => (p[at] + p[at + 3]) * 0.5625 - (p[i ? at - 3 : at] + p[i < POINTS - 2 ? at + 6 : at + 3]) * 0.0625

/** The same strands with POINTS points, and all their colours if they have more. */
export function coarse(strands: Strands): { strands: Strands; fine: Uint8Array | null } {
  if (strands.points === POINTS) return { strands, fine: null }
  if (strands.points !== FINE) throw new Error(`Hair needs ${POINTS} or ${FINE} points per strand`)
  const known = coarser.get(strands)
  if (known) return { strands: known, fine: strands.colors }
  const { count } = strands
  const out: Strands = { ...strands, points: POINTS, positions: new Float32Array(count * POINTS * 3), colors: new Uint8Array(count * POINTS * 3) }
  for (let s = 0; s < count; s++)
    for (let i = 0; i < POINTS * 3; i++) {
      const from = s * FINE * 3 + i + Math.floor(i / 3) * 3
      out.positions[s * POINTS * 3 + i] = strands.positions[from]
      out.colors[s * POINTS * 3 + i] = strands.colors[from]
    }
  coarser.set(strands, out)
  return { strands: out, fine: strands.colors }
}
const coarser = new WeakMap<Strands, Strands>()

/** Spreads `points` evenly along a path of `count` points. Writes xyz triples at `at`. */
export function resample(path: ArrayLike<number>, count: number, points: number, out: Float32Array, at: number, start = 0): void {
  let total = 0
  for (let i = 1; i < count; i++) total += gap(path, start + i * 3, start + i * 3 - 3)
  let i = 1
  let from = 0
  let length = count > 1 ? gap(path, start + 3, start) : 0
  for (let k = 0; k < points; k++) {
    const goal = (total * k) / (points - 1)
    while (i < count - 1 && from + length < goal) {
      from += length
      i++
      length = gap(path, start + i * 3, start + i * 3 - 3)
    }
    const t = length > 0 ? Math.min(1, (goal - from) / length) : 0
    for (let c = 0; c < 3; c++) {
      const a = path[start + (i - 1) * 3 + c]
      out[at + k * 3 + c] = count > 1 ? a + (path[start + i * 3 + c] - a) * t : a
    }
  }
}

const gap = (p: ArrayLike<number>, a: number, b: number) => Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2])

export function strandLength(positions: ArrayLike<number>, points: number, strand: number): number {
  let total = 0
  for (let i = 1; i < points; i++) total += gap(positions, (strand * points + i) * 3, (strand * points + i - 1) * 3)
  return total
}

/** Laplacian smoothing along each strand. Roots and tips stay. */
export function smoothStrands(positions: Float32Array, points: number, rounds: number, amount = 0.5): void {
  const n = positions.length / (points * 3)
  for (let s = 0; s < n; s++)
    for (let r = 0; r < rounds; r++) {
      const o = s * points * 3
      let [px, py, pz] = [positions[o], positions[o + 1], positions[o + 2]]
      for (let i = 1; i < points - 1; i++) {
        const k = o + i * 3
        const [x, y, z] = [positions[k], positions[k + 1], positions[k + 2]]
        positions[k] += ((px + positions[k + 3]) / 2 - x) * amount
        positions[k + 1] += ((py + positions[k + 4]) / 2 - y) * amount
        positions[k + 2] += ((pz + positions[k + 5]) / 2 - z) * amount
        px = x
        py = y
        pz = z
      }
    }
}

export interface Children {
  /** Strands per guide, the guide included. */
  each: number
  /** Radius of the tuft at root and tip, in metres. */
  root: number
  tip: number
  /** Share by which children end earlier, 0 to 1. */
  ragged: number
  /** Unevenness of single strands, in metres. */
  frizz: number
  /** Share of children that fly away from the tuft, which softens the outline of the hair. */
  loose?: number
  /** How far tufts close to a point at their tips, 0 to 1. */
  point?: number
}

/**
 * Turns every guide into a tuft. Children keep their place in the cross-section of the guide, so a tuft bends as
 * one and narrows towards its tip. Guide k becomes strands k * each to (k + 1) * each - 1.
 */
export function multiply(guides: Float32Array, points: number, c: Children, rand: Random): Float32Array {
  const n = guides.length / (points * 3)
  const out = new Float32Array(n * c.each * points * 3)
  const path = new Float32Array(points * 3)
  for (let g = 0; g < n; g++) {
    const o = g * points * 3
    const length = strandLength(guides, points, g)
    // short tufts must not be wider than they are long
    const root = c.root
    const tip = Math.min(c.tip, c.tip === c.root ? c.tip : length * 0.12)
    for (let k = 0; k < c.each; k++) {
      if (k === 0) {
        out.set(guides.subarray(o, o + points * 3), g * c.each * points * 3)
        continue
      }
      const angle = rand() * Math.PI * 2
      const radius = Math.sqrt(rand())
      const spread = 0.55 + rand() * 0.9
      const [w1, w2, w3] = [rand() * 6.28, rand() * 6.28, 1.5 + rand() * 3]
      const end = 1 - c.ragged * rand() * rand()
      const loose = c.loose && rand() < c.loose ? 3 + 3 * rand() : 1
      let [ax, ay, az] = [0, 0, 0]
      for (let i = 0; i < points; i++) {
        const a = o + Math.max(0, i - 1) * 3
        const b = o + Math.min(points - 1, i + 1) * 3
        let [tx, ty, tz] = [guides[b] - guides[a], guides[b + 1] - guides[a + 1], guides[b + 2] - guides[a + 2]]
        const l = Math.hypot(tx, ty, tz) || 1
        tx /= l
        ty /= l
        tz /= l
        if (i === 0) {
          const flat = Math.abs(ty) < 0.8
          ax = flat ? tz : 0
          ay = flat ? 0 : -tz
          az = flat ? -tx : ty
        }
        // carry the frame along: remove what now points along the strand
        const d = ax * tx + ay * ty + az * tz
        ax -= d * tx
        ay -= d * ty
        az -= d * tz
        const m = Math.hypot(ax, ay, az) || 1
        ax /= m
        ay /= m
        az /= m
        const [bx, by, bz] = [ty * az - tz * ay, tz * ax - tx * az, tx * ay - ty * ax]
        const t = i / (points - 1)
        const r = radius * (root + (tip * spread - root) * t) * (1 - (c.point ?? 0) * t ** 6)
        const wave = c.frizz * loose * t * Math.min(1, length / 0.08)
        const u = Math.cos(angle) * r + Math.sin(w1 + t * w3 * 6.28) * wave
        const v = Math.sin(angle) * r + Math.sin(w2 + t * w3 * 5.1) * wave
        path[i * 3] = guides[o + i * 3] + ax * u + bx * v
        path[i * 3 + 1] = guides[o + i * 3 + 1] + ay * u + by * v
        path[i * 3 + 2] = guides[o + i * 3 + 2] + az * u + bz * v
      }
      shorten(path, points, end)
      out.set(path, (g * c.each + k) * points * 3)
    }
  }
  return out
}

/** Cuts a strand to a share of its length, in place. */
export function shorten(path: Float32Array, points: number, share: number, at = 0): void {
  if (share >= 1) return
  const copy = path.slice(at, at + points * 3)
  for (let i = 1; i < points; i++) {
    const f = (i / (points - 1)) * share * (points - 1)
    const k = Math.min(points - 2, f | 0)
    for (let c = 0; c < 3; c++) path[at + i * 3 + c] = copy[k * 3 + c] + (copy[k * 3 + 3 + c] - copy[k * 3 + c]) * (f - k)
  }
}

/** Joins hair from several sources. */
export function joinStrands(parts: Strands[]): Strands {
  const points = parts[0].points
  const count = parts.reduce((n, p) => n + p.count, 0)
  const out: Strands = { count, points, positions: new Float32Array(count * points * 3), colors: new Uint8Array(count * points * 3), radii: new Float32Array(count), roots: new Uint16Array(count * 3) }
  let at = 0
  for (const p of parts) {
    if (p.points !== points) throw new Error('Strands with different point counts cannot be joined')
    out.positions.set(p.positions, at * points * 3)
    out.colors.set(p.colors, at * points * 3)
    out.radii.set(p.radii, at)
    out.roots.set(p.roots, at * 3)
    at += p.count
  }
  return out
}

/** The strands for which `keep` is true. */
export function pickStrands(s: Strands, keep: (strand: number) => boolean): Strands {
  const list: number[] = []
  for (let i = 0; i < s.count; i++) if (keep(i)) list.push(i)
  return orderStrands(s, list)
}

export function orderStrands(s: Strands, list: ArrayLike<number>): Strands {
  const row = s.points * 3
  const out: Strands = { count: list.length, points: s.points, positions: new Float32Array(list.length * row), colors: new Uint8Array(list.length * row), radii: new Float32Array(list.length), roots: new Uint16Array(list.length * 3) }
  for (let k = 0; k < list.length; k++) {
    const i = list[k]
    out.positions.set(s.positions.subarray(i * row, (i + 1) * row), k * row)
    out.colors.set(s.colors.subarray(i * row, (i + 1) * row), k * row)
    out.radii[k] = s.radii[i]
    out.roots.set(s.roots.subarray(i * 3, i * 3 + 3), k * 3)
  }
  return out
}

/** Order that spreads any first part of the list over the whole head, so that fewer strands can be drawn. */
export function shuffled(count: number, seed = 1): Uint32Array {
  const key = Float32Array.from({ length: count }, (_, i) => hash(i * 7 + seed))
  return Uint32Array.from({ length: count }, (_, i) => i).sort((a, b) => key[a] - key[b])
}

/** The first part of strands in spread order, for quick previews. Shares memory with them. */
export function firstStrands(s: Strands, share: number): Strands {
  const known = parts.get(s)
  const count = Math.round(s.count * share)
  if (known?.count === count) return known
  const row = s.points * 3
  const part = { count, points: s.points, positions: s.positions.subarray(0, count * row), colors: s.colors.subarray(0, count * row), radii: s.radii.subarray(0, count), roots: s.roots.subarray(0, count * 3) }
  parts.set(s, part)
  return part
}
const parts = new WeakMap<Strands, Strands>()

/** Puts single points that jump out of their strand back between their neighbours. */
export function despike(positions: Float32Array, points: number): void {
  for (let o = 0; o < positions.length; o += 3) {
    const i = (o / 3) % points
    if (i === 0 || i === points - 1) continue
    let [span, off] = [0, 0]
    for (let c = 0; c < 3; c++) {
      const [a, b] = [positions[o - 3 + c], positions[o + 3 + c]]
      span += (b - a) ** 2
      off += (positions[o + c] - (a + b) / 2) ** 2
    }
    if (off > 0.003 ** 2 && off > span) for (let c = 0; c < 3; c++) positions[o + c] = (positions[o - 3 + c] + positions[o + 3 + c]) / 2
  }
}
