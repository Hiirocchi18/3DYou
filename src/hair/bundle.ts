/**
 * Braids and locs. A strand has too few points for the many turns of a braid, so each braid is laid from short
 * pieces, one turn each, around a few whole strands in its core. The core also guides its movement.
 */
import type { Strands } from '@/avatar/types'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { BodyField } from './field'
import type { Random } from './scalp'
import { POINTS, strandLength } from './strands'

export interface Rope {
  kind: 'braid' | 'loc'
  /** Radius of the whole rope and length of one turn, in metres. */
  radius: number
  pitch: number
  /** Strands seen in a cross-section. */
  strands: number
  /** Stray hairs, 0 to 1. */
  fuzz: number
}

/** Radius of one drawn hair of a rope, so that few of them close it. */
export const ropeHair = (rope: Rope): number => clamp((rope.radius * 1.3) / rope.strands, 0.0001, 0.00055)

/** Strands in the middle of a rope, and hairs of the scalp that are drawn into its beginning. */
export const CORE = 4
export const BASE = 60

/** What a caller may want to know or decide about the pieces. */
export interface Pieces {
  /** Receives rope, start and end (shares of its length) of every strand. */
  from?: number[]
  /** Lengths of the ropes that decide how many turns each gets, so that the same ropes in another pose get the same pieces. */
  lengths?: ArrayLike<number>
  /** Receives for every point how much of its colour shows: the tresses of a braid are round, with dark grooves between them. */
  weave?: number[]
  /** Hairs of the scalp and the rope that each is drawn into (-1 for none). Without them hairs are made up around every rope. */
  scalp?: { places: ArrayLike<number>; of: ArrayLike<number> }
}

/** Light in the core of a rope, which only shows between its tresses, and on the hair of the scalp that is drawn into it. */
const DEEP = 0.3
const BASE_LIGHT = 0.75
/** Turns that one piece of a tress makes. The next one begins after one turn. */
const SPAN = 1.6
/** Mean of what the outside of a braid shows. */
export const WOVEN = 0.62
/** Metres around a rope from which its hair comes. Beyond them the parting shows. */
const ROOM = 0.015

export function bundle(guides: Float32Array, triangles: Uint16Array, rope: Rope, field: BodyField, rand: Random, { from, lengths, weave, scalp }: Pieces = {}): Strands {
  const ropes = guides.length / (POINTS * 3)
  const list: Float32Array[] = []
  const roots: number[] = []
  const radii: number[] = []
  const hair = ropeHair(rope)
  const frame = new Float32Array(9)
  const drawn: number[][] | null = scalp ? Array.from({ length: ropes }, () => []) : null
  if (scalp) for (let i = 0; i < scalp.of.length; i++) drawn![scalp.of[i]]?.push(i)
  for (let g = 0; g < ropes; g++) {
    const length = lengths?.[g] ?? strandLength(guides, POINTS, g)
    const add = (piece: Float32Array, start: number, end: number, radius: number) => {
      from?.push(g, start, end)
      list.push(piece)
      radii.push(radius)
      roots.push(triangles[g * 3], triangles[g * 3 + 1], triangles[g * 3 + 2])
    }
    const path = guides.subarray(g * POINTS * 3, (g + 1) * POINTS * 3)
    // the rope lies on the skin with its side, not with its middle
    const lifted = path.slice()
    for (let i = 1; i < POINTS; i++) field[i > 6 ? 'pushBack' : 'push'](lifted, i * 3, rope.radius * Math.min(1, i / 3))
    const size = rope.radius * (0.85 + 0.3 * rand())
    for (let k = 0; k < CORE; k++) {
      const [a, r] = [rand() * 6.28, size * 0.35 * rand()]
      const core = lifted.slice()
      for (let i = 0; i < POINTS; i++) {
        core[i * 3] += Math.cos(a) * r
        core[i * 3 + 2] += Math.sin(a) * r
      }
      // wide, because it only has to stop the light between the locks
      add(core, 0, 1, size * 0.4)
      if (weave) for (let i = 0; i < POINTS; i++) weave.push(DEEP)
    }
    // hair of the scalp around the rope is drawn into it
    const own = drawn?.[g]
    for (let k = 0; k < (own?.length ?? BASE); k++) {
      const [a, far] = [rand() * 6.28, ROOM * Math.sqrt(rand())]
      const end = 0.045 + 0.05 * rand()
      const piece = new Float32Array(POINTS * 3)
      const offset = own ? [0, 1, 2].map((c) => scalp!.places[own[k] * 3 + c] - path[c]) : [Math.cos(a) * far, Math.sin(a) * far, (rand() - 0.5) * 2 * far]
      for (let i = 0; i < POINTS; i++) {
        const t = i / (POINTS - 1)
        at(lifted, t * Math.min(1, end / length), frame)
        const apart = (1 - t) ** 1.6
        for (let c = 0; c < 3; c++) piece[i * 3 + c] = frame[c] + offset[c] * apart
        settleOn(piece, i * 3, field, 0.0004 + rope.radius * 0.6 * smoothstep(0, 0.6, t))
      }
      add(piece, 0, Math.min(1, end / length), own ? 0.00024 : 0.00011)
      if (weave) for (let i = 0; i < POINTS; i++) weave.push(BASE_LIGHT)
    }
    const phase = rand() * 6.28
    const pieces = Math.max(1, Math.ceil(length / rope.pitch))
    for (let s = 0; s < rope.strands; s++) {
      const third = ((s % 3) * 2 * Math.PI) / 3
      const [u, v] = [rand() * 6.28, 0.6 + 0.4 * rand()]
      const wrap = rope.kind === 'loc' ? rand() * 6.28 : 0
      const slope = rope.kind === 'loc' ? (rand() - 0.5) * 3 : 0
      const skip = rand()
      for (let k = 0; k < pieces; k++) {
        const stray = rand() < rope.fuzz * 0.25
        const piece = new Float32Array(POINTS * 3)
        for (let i = 0; i < POINTS; i++) {
          // pieces overlap, because the view lets each end in a fine point: with less the tresses would be loose wires there
          const turn = k + skip - 0.5 + (i / (POINTS - 1)) * SPAN
          const t = Math.min(1, Math.max(0, turn / pieces))
          at(lifted, t, frame)
          const taper = size * (1 - 0.55 * smoothstep(0.8, 1, t)) * (0.55 + 0.45 * smoothstep(0, 0.05, t))
          let x: number
          let y: number
          if (rope.kind === 'braid') {
            // three tresses that weave: side to side once, in and out twice per turn
            const f = turn * 2 * Math.PI + third
            x = Math.sin(f) * 0.62 + Math.cos(u) * v * 0.4
            y = Math.sin(f * 2) * 0.36 + Math.sin(u) * v * 0.42
            // light falls on the middle of a tress where it crosses over the others
            weave?.push((1 - 0.6 * (Math.cos(u) * v) ** 2) * (0.4 + 0.6 * Math.abs(Math.sin(f * 2))))
          } else {
            const f = wrap + turn * slope
            const lump = 1 + 0.13 * Math.sin(phase + t * length * 260) + 0.08 * Math.sin(phase * 3 + t * length * 610)
            x = Math.cos(f) * lump * (0.82 + 0.18 * v)
            y = Math.sin(f) * lump * (0.82 + 0.18 * v)
            weave?.push(1)
          }
          if (stray) {
            const out = 1 + 0.9 * (i / (POINTS - 1)) ** 2
            x *= out
            y *= out
          }
          for (let c = 0; c < 3; c++) piece[i * 3 + c] = frame[c] + (frame[3 + c] * x + frame[6 + c] * y) * taper
        }
        add(piece, clamp((k + skip - 0.5) / pieces, 0, 1), clamp((k + skip - 0.5 + SPAN) / pieces, 0, 1), hair * (0.8 + 0.4 * rand()))
      }
    }
  }
  const count = list.length
  const out: Strands = { count, points: POINTS, positions: new Float32Array(count * POINTS * 3), colors: new Uint8Array(count * POINTS * 3), radii: Float32Array.from(radii), roots: Uint16Array.from(roots) }
  list.forEach((piece, i) => out.positions.set(piece, i * POINTS * 3))
  return out
}

/** Moves a point to a height above the skin. */
function settleOn(points: Float32Array, a: number, field: BodyField, height: number): void {
  const n: Vec3 = [0, 0, 0]
  const d = field.at(points[a], points[a + 1], points[a + 2]) - height
  field.away(points[a], points[a + 1], points[a + 2], n)
  for (let c = 0; c < 3; c++) points[a + c] -= n[c] * d
}

/** Point on a path and two directions across it. */
function at(path: Float32Array, t: number, out: Float32Array): void {
  const f = t * (POINTS - 1)
  const i = Math.min(POINTS - 2, f | 0)
  const s = f - i
  const [a, b, c, d] = [Math.max(0, i - 1) * 3, i * 3, i * 3 + 3, Math.min(POINTS - 1, i + 2) * 3]
  const dir: Vec3 = [0, 0, 0]
  for (let k = 0; k < 3; k++) {
    const [p, q, r, e] = [path[a + k], path[b + k], path[c + k], path[d + k]]
    out[k] = q + 0.5 * s * (r - p + s * (2 * p - 5 * q + 4 * r - e + s * (3 * (q - r) + e - p)))
    dir[k] = 0.5 * (r - p) + s * (2 * p - 5 * q + 4 * r - e) + 1.5 * s * s * (3 * (q - r) + e - p)
  }
  const l = Math.hypot(dir[0], dir[1], dir[2]) || 1
  const [tx, ty, tz] = [dir[0] / l, dir[1] / l, dir[2] / l]
  // sideways: across the strand and as level as possible
  let [ux, uy, uz] = Math.abs(ty) < 0.97 ? [tz, 0, -tx] : [1 - tx * tx, -tx * ty, -tx * tz]
  const m = Math.hypot(ux, uy, uz) || 1
  ux /= m
  uy /= m
  uz /= m
  out[3] = ux
  out[4] = uy
  out[5] = uz
  out[6] = ty * uz - tz * uy
  out[7] = tz * ux - tx * uz
  out[8] = tx * uy - ty * ux
}
