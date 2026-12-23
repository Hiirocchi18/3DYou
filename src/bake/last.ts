/**
 * Shoes built like a shoemaker does it: around a last. The photo shows too little of so small a thing to measure its
 * folds, but the foot inside it is known. The upper is its tight outer shape with a little room, evened out between
 * the toes and under the arch, the toe is rounded and the sole flat. How wide the shoe is comes from the photo.
 */
import { clamp, smoothstep } from '@/core/linalg'
import { FOOT_L, FOOT_R } from '@/fit/shell'
import type { ClothesBake } from './clothes'

/** Thickness of a sole in metres. The avatar stands on it. */
const SOLE = 0.012
/** Leather and air between foot and outside. */
const ROOM = 0.006
/** Further room in front of the toes. */
const FRONT = 0.008
/** Height of the toe box above the ground. */
const TOE = 0.036
/** The last ends between these heights, above it the measured shape goes on. */
const UPPER = [0.06, 0.1] as const
/** How far the measured outside may widen the last. */
const WIDER = 0.014
/** Distance of the points inside from which heel and toe are drawn, from its ends. */
const HEEL = 0.035
const BALL = 0.055
const AXIS = 0.022
const RINGS = 32
const SHARP = 28

type Vec = [number, number, number]

/** Limits of a convex shape: outward directions and how far it reaches along each. */
interface Limits {
  normals: Vec[]
  reach: Float64Array
}

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** Even directions on a sphere. */
const ball = (count: number): Vec[] =>
  Array.from({ length: count }, (_, i): Vec => {
    const y = 1 - (2 * i + 1) / count
    const r = Math.sqrt(1 - y * y)
    const a = i * Math.PI * (3 - Math.sqrt(5))
    return [Math.cos(a) * r, y, Math.sin(a) * r]
  })

function limitsOf(points: Vec[], normals: Vec[]): Limits {
  return {
    normals,
    reach: Float64Array.from(normals, (n) => {
      let most = -Infinity
      for (const p of points) most = Math.max(most, dot(p, n))
      return most + ROOM + FRONT * Math.max(0, n[0]) ** 2
    }),
  }
}

/** Distance from a point inside to the outside. Corners come out slightly rounded. */
function distanceTo({ normals, reach }: Limits, from: Vec, way: Vec): number {
  let least = Infinity
  const each: number[] = []
  normals.forEach((n, i) => {
    const turn = dot(n, way)
    if (turn < 0.05) return
    const d = Math.max(1e-4, reach[i] - dot(n, from)) / turn
    each.push(d)
    least = Math.min(least, d)
  })
  if (!each.length) return 0
  let sum = 0
  for (const d of each) if (d < least * 1.3) sum += (least / d) ** SHARP
  return least / sum ** (0.35 / SHARP)
}

/** Replaces the feet of `points` (at rest) by shoes. `body` holds the feet themselves. */
export function shoesOn({ shell, body }: Pick<ClothesBake, 'shell' | 'body'>, points: Float32Array): Float32Array {
  const out = points.slice()
  for (const part of [FOOT_L, FOOT_R]) {
    const mine = new Set<number>()
    shell.partOf.forEach((p, t) => {
      if (p === part) for (let k = 0; k < 3; k++) mine.add(shell.triangles[t * 3 + k])
    })
    if (mine.size > 60) shoeOn([...mine], body, points, out)
  }
  return out
}

function shoeOn(mine: number[], body: Float32Array, points: Float32Array, out: Float32Array): void {
  // along the foot: the longest direction of what stands on the ground
  const low = mine.filter((v) => body[v * 3 + 1] < 0.06)
  if (low.length < 30) return
  let [mx, mz] = [0, 0]
  for (const v of low) {
    mx += body[v * 3] / low.length
    mz += body[v * 3 + 2] / low.length
  }
  let [xx, xz, zz] = [0, 0, 0]
  for (const v of low) {
    const [x, z] = [body[v * 3] - mx, body[v * 3 + 2] - mz]
    xx += x * x
    xz += x * z
    zz += z * z
  }
  const turn = 0.5 * Math.atan2(2 * xz, zz - xx)
  const [fx, fz] = [Math.sin(turn), Math.cos(turn)]
  // own coordinates: along the foot, up, across
  const local = (p: Float32Array, v: number): Vec => {
    const [x, z] = [p[v * 3] - mx, p[v * 3 + 2] - mz]
    return [x * fx + z * fz, p[v * 3 + 1], x * fz - z * fx]
  }
  const foot = mine.map((v) => local(body, v))
  const heel = foot.reduce((m, p) => (p[1] < 0.06 ? Math.min(m, p[0]) : m), Infinity)
  const toe = foot.reduce((m, p) => (p[1] < 0.06 ? Math.max(m, p[0]) : m), -Infinity)
  if (toe - heel < 0.12) return

  const shape: Vec[] = []
  mine.forEach((v, i) => {
    const p = foot[i]
    if (p[1] > 0.12) return
    // as wide as measured, within reason
    const q = local(points, v)
    const wide = clamp((q[2] - p[2]) * Math.sign(p[2]) - ROOM, 0, WIDER) * smoothstep(toe - 0.02, toe - 0.07, p[0])
    const s: Vec = [p[0], Math.max(-SOLE, p[1]), p[2] + Math.sign(p[2]) * wide]
    shape.push(s)
    if (p[1] > 0.035) return
    // walls go straight down to the sole, and the toes have air above them
    shape.push([s[0], -SOLE, s[2]])
    if (p[0] > toe - 0.09) shape.push([s[0] - 0.006, TOE + 0.12 * Math.max(0, toe - 0.03 - s[0]), s[2] * 0.8])
  })

  const all = ball(700)
  const sideways = Array.from({ length: 64 }, (_, i): Vec => [0, Math.sin((i / 32) * Math.PI), Math.cos((i / 32) * Math.PI)])
  // what faces the ground is a plane of its own
  const up = (n: Vec) => n[1] > -0.35
  const [back, front] = [heel + HEEL, toe - BALL]
  const heelShape = limitsOf(shape.filter((p) => p[0] < back + 0.012), all.filter((n) => up(n) && n[0] <= 0.05))
  const toeShape = limitsOf(shape.filter((p) => p[0] > front - 0.012), all.filter((n) => up(n) && n[0] >= -0.05))
  const rings = Array.from({ length: RINGS + 1 }, (_, r) => {
    const s = back + ((front - back) * r) / RINGS
    const near = shape.filter((p) => Math.abs(p[0] - s) < 0.013)
    const across = near.map((p) => p[2])
    return { limits: limitsOf(near, sideways.filter(up)), middle: across.length ? (Math.min(...across) + Math.max(...across)) / 2 : 0 }
  })
  const middleAt = (s: number) => {
    const r = clamp(((s - back) / (front - back)) * RINGS, 0, RINGS - 1e-6)
    const k = Math.floor(r)
    return rings[k].middle + (rings[k + 1].middle - rings[k].middle) * (r - k)
  }

  mine.forEach((v, i) => {
    const p = foot[i]
    const share = 1 - smoothstep(UPPER[0], UPPER[1], p[1])
    if (share <= 0) return
    const s = clamp(p[0], back, front)
    const from: Vec = [s, AXIS, middleAt(s)]
    const way: Vec = [p[0] - from[0], p[1] - from[1], p[2] - from[2]]
    const l = Math.hypot(...way)
    if (l < 1e-5) return
    for (let c = 0; c < 3; c++) way[c] /= l
    let d: number
    if (p[0] <= back) d = distanceTo(heelShape, from, way)
    else if (p[0] >= front) d = distanceTo(toeShape, from, way)
    else {
      const r = ((s - back) / (front - back)) * RINGS
      const k = Math.min(RINGS - 1, Math.floor(r))
      d = distanceTo(rings[k].limits, from, way) * (1 - r + k) + distanceTo(rings[k + 1].limits, from, way) * (r - k)
    }
    if (way[1] < 0) d = Math.min(d, (-SOLE - AXIS) / way[1])
    const [a, y, b] = from.map((x, c) => x + way[c] * d)
    const target = [mx + a * fx + b * fz, y, mz + a * fz - b * fx]
    // the edge of the sole is one line
    if (y < 0.007 - SOLE) target[1] = -SOLE
    for (let c = 0; c < 3; c++) out[v * 3 + c] = points[v * 3 + c] + (target[c] - points[v * 3 + c]) * share
  })
}
