/**
 * The mouth of the base mesh. Lines of vertices over the edge of either lip, from one corner to the other, tell how far
 * the lips are apart, and what moves when they close. Two rows of helper vertices tell where the teeth are.
 */
import { clamp, smoothstep } from '@/core/linalg'
import { averageShape, SKIN_VERTS, type BodyModel } from './BodyModel'

/** Lines of vertices over the edge of either lip in the middle of the face, from the red of the lip to its back. */
const OVER_UPPER = [468, 474, 520, 537, 554]
const OVER_LOWER = [494, 493, 523, 540, 557]
/**
 * First and last vertex (exclusive) of the tongue and of both rows of teeth, and one near the edge of the incisors. In the average
 * body the edge is so far `above` it, and the front of the incisors so far `ahead`.
 */
export const TONGUE = { from: 13380, to: 13606 }
export const LOWER_ROW = { from: 14998, to: 15060, edge: 15010, above: 0.0002, ahead: 0.002 }
export const UPPER_ROW = { from: 15060, to: 15128, edge: 15069, above: -0.0055, ahead: 0.005 }
/** Vertices of the upper row on both sides, and one behind the other, and how far they are apart in the average body. */
const WIDE = { a: 15077, b: 15111, size: 0.0622 }
const DEEP = { a: 15061, b: 15068, size: 0.0466 }
/** Teeth differ less in size than the jaws of the base mesh do. */
const SIZES = { least: 0.94, most: 1.08 }
/** The back of the upper lip in the middle. The incisors are this far behind it, which is where a lip rests. */
const BACK = 554
const TOUCHING = 0.0008
/** From which heights closed lips have to look closed: tangents of the angle to the horizon. */
const TILTS = [-0.45, -0.2, 0, 0.2, 0.45]
/** The lower incisors stand this far behind the upper ones. */
const OVERJET = 0.0024
/** Metres along the skin over which the lips give way when they are closed, and around the corners that hold them. */
const SOFT = 0.009
const CORNER = 0.003

export interface Column {
  upper: number[]
  lower: number[]
  /** Metres from the middle of the face, in the average body. */
  x: number
}

export interface Lips {
  /** From the right corner of the mouth to the left one. */
  columns: Column[]
  /** For each vertex of the skin: 1 near the upper lip, -1 near the lower one, 0 elsewhere. */
  side: Int8Array
  /** The nearest column, and how much a vertex goes along with it. */
  column: Uint8Array
  share: Float32Array
}

const LIPS = new WeakMap<BodyModel, Lips>()
const height = (p: ArrayLike<number>, v: number) => p[v * 3 + 1]

/** The lines over the edges of the lips from one corner of the mouth to the other, and what belongs to them. */
export function lipsOf(model: BodyModel): Lips {
  const known = LIPS.get(model)
  if (known) return known
  const { quads } = model
  const plain = model.shape(averageShape())
  const across = new Map<number, [number, number][]>()
  const near = new Map<number, Set<number>>()
  const key = (a: number, b: number) => Math.min(a, b) * SKIN_VERTS + Math.max(a, b)
  for (let q = 0; q < quads.length; q += 4)
    for (let k = 0; k < 4; k++) {
      const [a, b, c, d] = [0, 1, 2, 3].map((i) => quads[q + ((k + i) % 4)])
      if (a >= SKIN_VERTS || b >= SKIN_VERTS) continue
      for (const [p, q] of [[a, b], [b, a]]) {
        if (!near.has(p)) near.set(p, new Set())
        near.get(p)!.add(q)
      }
      const list = across.get(key(a, b)) ?? []
      // the vertices on the other side of the quad, those next to the smaller number first
      list.push(a < b ? [d, c] : [c, d])
      across.set(key(a, b), list)
    }
  /** Follows a line of vertices sideways, quad by quad. */
  const walk = (line: number[], sign: number): number[][] => {
    const out: number[][] = []
    let now = line
    for (let step = 0; step < 24; step++) {
      const next: number[] = []
      for (let i = 0; i + 1 < now.length; i++) {
        const [a, b] = [now[i], now[i + 1]]
        const ways = across.get(key(a, b)) ?? []
        const best = ways.reduce<[number, number] | null>((most, way) => (sign * (plain[way[0] * 3] + plain[way[1] * 3]) > sign * (plain[a * 3] + plain[b * 3]) + 1e-5 && (!most || sign * plain[way[0] * 3] > sign * plain[most[0] * 3]) ? way : most), null)
        if (!best) return out
        const [p, q] = a < b ? best : [best[1], best[0]]
        if (i && next[i] !== p) return out
        next[i] = p
        next[i + 1] = q
      }
      out.push(next)
      now = next
    }
    return out
  }
  const columns: Column[] = []
  const corners: number[] = []
  const add = (upper: number[], lower: number[]) => columns.push({ upper, lower, x: (plain[upper[2] * 3] + plain[lower[2] * 3]) / 2 })
  add(OVER_UPPER, OVER_LOWER)
  for (const sign of [-1, 1]) {
    const [up, low] = [walk(OVER_UPPER, sign), walk(OVER_LOWER, sign)]
    for (let i = 0; i < Math.min(up.length, low.length); i++) {
      const joined = up[i].filter((v) => low[i].includes(v))
      if (joined.length) {
        corners.push(joined[0])
        break
      }
      add(up[i], low[i])
    }
  }
  columns.sort((a, b) => a.x - b.x)

  // how far it is along the skin to the edge of a lip, and to which place of which
  const apart = (p: number, q: number) => Math.hypot(plain[p * 3] - plain[q * 3], plain[p * 3 + 1] - plain[q * 3 + 1], plain[p * 3 + 2] - plain[q * 3 + 2])
  const side = new Int8Array(SKIN_VERTS)
  const column = new Uint8Array(SKIN_VERTS)
  const way = new Float32Array(SKIN_VERTS).fill(Infinity)
  columns.forEach(({ upper, lower }, i) => {
    for (const [list, s] of [[upper, 1], [lower, -1]] as const) for (const v of list) [side[v], column[v], way[v]] = [s, i, 0]
  })
  for (let changed = true; changed; ) {
    changed = false
    for (let p = 0; p < SKIN_VERTS; p++) {
      if (way[p] >= SOFT) continue
      for (const q of near.get(p) ?? []) {
        const l = way[p] + apart(p, q)
        if (l > SOFT || l > way[q] - 1e-7) continue
        ;[side[q], column[q], way[q]] = [side[p], column[p], l]
        changed = true
      }
    }
  }
  // the lips grow together in the corners, which stay where they are
  const share = way.map((l, v) => (l > SOFT ? 0 : (1 - smoothstep(0, SOFT, l)) * corners.reduce((least, c) => Math.min(least, smoothstep(0, CORNER, apart(v, c))), 1)))
  const lips = { columns, side, column, share }
  LIPS.set(model, lips)
  return lips
}

/**
 * Metres between the lips, from the right corner of the mouth to the left one, as somebody sees them who looks at the face
 * from a little above or below. Negative where one covers the other from everywhere.
 */
export function lipGaps(model: BodyModel, positions: ArrayLike<number>, tilts = TILTS): number[] {
  return lipsOf(model).columns.map(({ upper, lower }) => {
    const front = positions[lower[2] * 3 + 2]
    let most = -Infinity
    for (const tilt of tilts) {
      const at = (v: number) => height(positions, v) + tilt * (positions[v * 3 + 2] - front)
      most = Math.max(most, Math.min(...upper.map(at)) - Math.max(...lower.map(at)))
    }
    return most
  })
}

/** Both rows of teeth of a body at rest, as solid pieces that only move with their jaws. */
export interface Rows {
  /** Size against the teeth of the average body. */
  size: number
  /** Middle of the face. */
  x: number
  /** Heights of the biting edges, and how far forward the incisors stand. */
  upper: { edge: number; front: number }
  lower: { edge: number; front: number }
}

/** Where the teeth are at rest. Their heights are those of the base mesh, but they always stand right behind the lips. */
export function teethOf(rest: ArrayLike<number>): Rows {
  const apart = ({ a, b, size }: typeof WIDE, c: number) => Math.abs(rest[a * 3 + c] - rest[b * 3 + c]) / size
  const size = clamp(Math.sqrt(apart(WIDE, 0) * apart(DEEP, 2)), SIZES.least, SIZES.most)
  const front = rest[BACK * 3 + 2] - TOUCHING
  return {
    size,
    x: (rest[WIDE.a * 3] + rest[WIDE.b * 3]) / 2,
    upper: { edge: height(rest, UPPER_ROW.edge) + UPPER_ROW.above * size, front },
    lower: { edge: height(rest, LOWER_ROW.edge) + LOWER_ROW.above * size, front: front - OVERJET * size },
  }
}
