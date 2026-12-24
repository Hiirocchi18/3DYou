/**
 * A shoe built the way a shoemaker does it, from a handful of measures: the outline of the sole seen from below, its
 * thickness, the heel, the toe box and the opening. Everything is measured in the frame of a left shoe that stands on
 * the ground: x to the outside of the foot, y up, z from the back of the heel to the toe. Right shoes are mirrored.
 */
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { qBasis, qInv, rotate, sub, type Quat, type Vec3 } from '@/core/vec'
import type { Joints, Side } from '@/body/skeleton'

/** Measures in metres unless stated. */
export interface ShoePlan {
  /** Length of the foot in it against the one that the body was given, 1 when they agree. */
  size: number
  /** Room in front of the toes. */
  room: number
  /** Width of the sole at the ball. */
  width: number
  /** 0 for a round toe, 1 for a pointed one. */
  toe: number
  /** Height of the toe box above the edge of the sole. */
  box: number
  /** Height of the foot above the ground at the ball and at the heel. */
  front: number
  heel: number
  /** Whether the heel is a block of its own with air in front of it, 0 or 1. */
  block: number
  /** Height at rest of the opening at the back, at the sides and at the front. */
  opening: { back: number; side: number; front: number }
  /** How far the sole stands out around the upper. */
  welt: number
  /** Heights at heel and ball of the line where the sole ends on the outside, when it is not as high as the foot stands. */
  seam?: { heel: number; front: number }
  /** Air under the arch in front of a low heel. Without it a drop from heel to ball tells. */
  step?: number
}

export const usualShoe = (): ShoePlan => ({ size: 1, room: 0.014, width: 0.1, toe: 0.3, box: 0.031, front: 0.02, heel: 0.03, block: 0, opening: { back: 0.085, side: 0.066, front: 0.105 }, welt: 0.004 })

/** Heights at which leg and foot are measured. */
const STEP = 0.01
const LEVELS = 50

/** A bare foot at rest with the lower leg, in the frame of its shoe. */
export interface FootForm {
  side: Side
  /** Back of the heel on the ground, and the turn from the shoe's axes to those of the resting body. */
  origin: Vec3
  turn: Quat
  ankle: Vec3
  ball: Vec3
  length: number
  /** Foremost, hindmost, outermost and innermost place of the skin, one per level. */
  fore: Float32Array
  aft: Float32Array
  outer: Float32Array
  inner: Float32Array
}

const mirrored = (side: Side, [x, y, z]: Vec3): Vec3 => (side === 'l' ? [x, y, z] : [-x, y, z])
export const toShoe = (foot: Pick<FootForm, 'side' | 'origin' | 'turn'>, p: Vec3): Vec3 => mirrored(foot.side, rotate(qInv(foot.turn), sub(p, foot.origin)))

/** Measures the resting foot. `isMine` picks the vertices of foot and lower leg on this side. */
export function footForm(side: Side, rest: ArrayLike<number>, vertices: number[], joints: Joints): FootForm | null {
  const low = vertices.filter((v) => rest[v * 3 + 1] < 0.05)
  if (low.length < 20) return null
  let [mx, mz] = [0, 0]
  for (const v of low) {
    mx += rest[v * 3] / low.length
    mz += rest[v * 3 + 2] / low.length
  }
  let [xx, xz, zz] = [0, 0, 0]
  for (const v of low) {
    const [x, z] = [rest[v * 3] - mx, rest[v * 3 + 2] - mz]
    xx += x * x
    xz += x * z
    zz += z * z
  }
  const angle = 0.5 * Math.atan2(2 * xz, zz - xx)
  const along: Vec3 = [Math.sin(angle), 0, Math.cos(angle)]
  const turn = qBasis([along[2], 0, -along[0]], [0, 1, 0], along)
  const frame = { side, origin: [mx, 0, mz] as Vec3, turn }
  let [back, toe] = [Infinity, -Infinity]
  for (const v of low) {
    const z = toShoe(frame, [rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]])[2]
    back = Math.min(back, z)
    toe = Math.max(toe, z)
  }
  frame.origin = [mx + along[0] * back, 0, mz + along[2] * back]
  const foot: FootForm = {
    ...frame,
    ankle: toShoe(frame, joints[`foot_${side}`]),
    ball: toShoe(frame, joints[`ball_${side}`]),
    length: toe - back,
    fore: new Float32Array(LEVELS).fill(NaN),
    aft: new Float32Array(LEVELS).fill(NaN),
    outer: new Float32Array(LEVELS).fill(NaN),
    inner: new Float32Array(LEVELS).fill(NaN),
  }
  const widen = (list: Float32Array, at: number, v: number, way: 1 | -1) => {
    if (!(list[at] * way > v * way)) list[at] = v
  }
  for (const v of vertices) {
    const [x, y, z] = toShoe(frame, [rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]])
    // vertices lie further apart than the levels, so each one counts for its neighbours as well
    for (const at of [Math.round(y / STEP), Math.floor(y / STEP), Math.ceil(y / STEP)]) {
      if (at < 0 || at >= LEVELS) continue
      widen(foot.fore, at, z, 1)
      widen(foot.aft, at, z, -1)
      widen(foot.outer, at, x, 1)
      widen(foot.inner, at, x, -1)
    }
  }
  for (const list of [foot.fore, foot.aft, foot.outer, foot.inner]) even(list)
  return foot
}

/** Fills levels without a vertex and evens out the steps between vertices. */
function even(list: Float32Array): void {
  for (let i = 1; i < list.length; i++) if (Number.isNaN(list[i])) list[i] = list[i - 1]
  for (let i = list.length - 2; i >= 0; i--) if (Number.isNaN(list[i])) list[i] = list[i + 1]
  for (let round = 0; round < 3; round++) {
    const before = list.slice()
    for (let i = 1; i < list.length - 1; i++) list[i] = (before[i - 1] + 2 * before[i] + before[i + 1]) / 4
  }
}

const level = (list: Float32Array, y: number) => {
  const at = clamp(y / STEP, 0, list.length - 1.001)
  const i = Math.floor(at)
  return list[i] + (list[i + 1] - list[i]) * (at - i)
}

/** How the resting foot stands in its shoe: the heel raised around the ball, the toes flat, the shin upright. */
export interface Stand {
  /** Angle between the soles of the heel and of the toes, radians. */
  raise: number
  /** Length of the shoe. */
  length: number
  /** Place of the ball joint line. */
  ball: number
  /** The foot in its true length, and its ankle joint. */
  form: FootForm
  ankle: Vec3
  /** Where the joint of the skeleton comes to lie around which the toes bend. */
  joint: Vec3
  foot: (p: Vec3) => Vec3
  toes: (p: Vec3) => Vec3
  shin: (p: Vec3) => Vec3
}

/** Air behind the heel. */
const BACK = 0.006

/** The same foot, longer or shorter. */
function sized(foot: FootForm, size: number): FootForm {
  if (size === 1) return foot
  const scaled = ([x, y, z]: Vec3): Vec3 => [x, y * size, z * size]
  // only the foot: the shin above it stays as thick as it was
  const [height, depth] = [foot.ankle[1], foot.ankle[2]]
  const across = (list: Float32Array) => list.map((_, i) => level(list, i * STEP < height * size ? (i * STEP) / size : i * STEP - height * (size - 1)))
  const along = (list: Float32Array) => across(list).map((z, i) => (z - depth) * lerp(size, 1, smoothstep(0.05, 0.12, i * STEP)) + depth * size)
  return { ...foot, ankle: scaled(foot.ankle), ball: scaled(foot.ball), length: foot.length * size, fore: along(foot.fore), aft: along(foot.aft), outer: across(foot.outer), inner: across(foot.inner) }
}

/**
 * How much higher the foot stands at the heel than at the ball. The small drop of a flat shoe is all in its sole: the foot stays
 * level, so that the sole rests on the ground in every pose, whose feet are flat.
 */
export const dropOf = ({ heel, front }: Pick<ShoePlan, 'heel' | 'front'>): number => (heel - front) * smoothstep(0.018, 0.036, heel - front)

export function standOf(plan: ShoePlan, bare: FootForm): Stand {
  const foot = sized(bare, plan.size)
  const zb = foot.ball[2]
  const raise = Math.asin(clamp(dropOf(plan) / Math.max(0.08, zb - 0.03), 0, 0.9))
  const [c, s] = [Math.cos(raise), Math.sin(raise)]
  const shift = BACK + zb * c - 0.025 * s
  const onFoot = ([x, y, z]: Vec3): Vec3 => [x, plan.front + y * c - (z - zb) * s, shift + (z - zb) * c + y * s]
  const toes = ([x, y, z]: Vec3): Vec3 => [x, plan.front + y, shift + (z - zb)]
  const ankle = onFoot(foot.ankle)
  const shin = ([x, y, z]: Vec3): Vec3 => [x, ankle[1] + y - foot.ankle[1], ankle[2] + z - foot.ankle[2]]
  return { raise, form: foot, ankle: foot.ankle, joint: onFoot([foot.ball[0], foot.ankle[1] + bare.ball[1] - bare.ankle[1], foot.ankle[2] + bare.ball[2] - bare.ankle[2]]), ball: shift, length: shift + foot.length - zb + plan.room, foot: onFoot, toes, shin }
}

/** Outline of a left sole as shares of its width and length: heel, outside, toe, inside. */
const OUTER: [number, number][] = [[0, 0], [0.2, 0.026], [0.315, 0.1], [0.345, 0.2], [0.35, 0.35], [0.395, 0.5], [0.46, 0.63], [0.47, 0.73], [0.42, 0.835], [0.29, 0.93], [0.1, 0.985], [-0.07, 1]]
const INNER: [number, number][] = [[0, 0], [-0.2, 0.026], [-0.305, 0.1], [-0.31, 0.2], [-0.28, 0.35], [-0.31, 0.5], [-0.44, 0.64], [-0.52, 0.745], [-0.5, 0.85], [-0.4, 0.935], [-0.24, 0.985], [-0.07, 1]]
const TIP = -0.07
const FINE = 256

/** Half width at even steps along the sole. */
function halves(points: [number, number][], toe: number): Float32Array {
  const shaped = points.map(([x, z]): [number, number] => {
    // a pointed toe is narrower, but never sharp
    return [TIP + (x - TIP) * (1 - 0.42 * toe * smoothstep(0.7, 0.93, z)), z]
  })
  const out = new Float32Array(FINE + 1)
  let [lastX, lastZ] = shaped[0]
  let at = 0
  for (let i = 0; i + 1 < shaped.length; i++) {
    const [p0, p1, p2, p3] = [shaped[Math.max(0, i - 1)], shaped[i], shaped[i + 1], shaped[Math.min(shaped.length - 1, i + 2)]]
    for (let k = 1; k <= 24; k++) {
      const t = k / 24
      const spline = (c: 0 | 1) => 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t * t * t)
      const [x, z] = [spline(0), Math.max(lastZ, spline(1))]
      while (at <= FINE && at / FINE <= z) {
        out[at] = lastX + (x - lastX) * (z > lastZ ? (at / FINE - lastZ) / (z - lastZ) : 1)
        at++
      }
      ;[lastX, lastZ] = [x, z]
    }
  }
  while (at <= FINE) out[at++] = TIP
  return out
}
const read = (list: Float32Array, t: number) => {
  const at = clamp(t, 0, 1) * FINE
  const i = Math.min(FINE - 1, Math.floor(at))
  return list[i] + (list[i + 1] - list[i]) * (at - i)
}

/** One sheet of a shoe: rows from the ground up, columns from the back of the heel around the outside, the toe and the inside. */
export interface Sheet {
  id: 'upper' | 'lining' | 'wall' | 'ground' | 'block'
  columns: number
  rows: number
  /** Whether the last column meets the first. */
  points: Float32Array
}

export interface Shape {
  stand: Stand
  sheets: Sheet[]
}

export interface Fineness {
  columns: number
  upper: number
}

type P2 = [number, number]

/** Even steps along a curve through the given points. */
function resample(points: P2[], count: number): P2[] {
  const fine: P2[] = []
  for (let i = 0; i + 1 < points.length; i++) {
    const [p0, p1, p2, p3] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(points.length - 1, i + 2)]]
    for (let k = 0; k < 8; k++) {
      const t = k / 8
      fine.push([0, 1].map((c) => 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t * t * t)) as P2)
    }
  }
  fine.push(points[points.length - 1])
  const far = [0]
  for (let i = 1; i < fine.length; i++) far.push(far[i - 1] + Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]))
  let i = 0
  return Array.from({ length: count + 1 }, (_, k): P2 => {
    const want = (far[far.length - 1] * k) / count
    while (i < fine.length - 2 && far[i + 1] < want) i++
    const t = clamp((want - far[i]) / Math.max(1e-9, far[i + 1] - far[i]), 0, 1)
    return [lerp(fine[i][0], fine[i + 1][0], t), lerp(fine[i][1], fine[i + 1][1], t)]
  })
}

/** Leather and air between foot and outside. */
const AIR = 0.007
/** The toe of every shoe bends up a little. */
const SPRING = 0.006

/** Height of the edge between upper and sole. */
export const seamOf = ({ heel, front }: { heel: number; front: number }, { ball, length }: Pick<Stand, 'ball' | 'length'>, z: number): number => lerp(heel, front, smoothstep(0.045, ball - 0.015, z)) + springOf(ball, length, z)
const springOf = (ball: number, length: number, z: number) => SPRING * smoothstep(ball + 0.01, length + 0.01, z) ** 1.5

/** Builds the shoe. */
export function shapeShoe(plan: ShoePlan, bare: FootForm, { columns: N, upper: V }: Fineness): Shape {
  const stand = standOf(plan, bare)
  const { length: L, ball, form: foot } = stand
  const outer = halves(OUTER, plan.toe)
  const inner = halves(INNER, plan.toe)
  const soleX = (z: number, side: number) => read(side > 0 ? outer : inner, z / L) * plan.width
  const middle = (z: number) => (soleX(z, 1) + soleX(z, -1)) / 2
  /** The edge between upper and sole. */
  const spring = (z: number) => springOf(ball, L, z)
  const edge = (z: number) => seamOf(plan.seam ?? plan, stand, z)

  // columns, close together where the outline turns
  const way: { side: number; t: number }[] = []
  {
    const line: { side: number; t: number; far: number }[] = []
    let [px, pz, far] = [0, 0, 0]
    for (const side of [1, -1]) for (let k = 0; k <= FINE; k++) {
      const t = side > 0 ? k / FINE : 1 - k / FINE
      const [x, z] = [soleX(t * L, side), t * L]
      far += Math.hypot(x - px, z - pz)
      line.push({ side, t, far })
      ;[px, pz] = [x, z]
    }
    let i = 0
    for (let c = 0; c <= N; c++) {
      while (i < line.length - 2 && line[i + 1].far < (far * c) / N) i++
      const [a, b] = [line[i], line[i + 1]]
      const s = clamp(((far * c) / N - a.far) / Math.max(1e-9, b.far - a.far), 0, 1)
      way.push(a.side === b.side ? { side: a.side, t: lerp(a.t, b.t, s) } : a)
    }
    way[0] = { side: 1, t: 0 }
    way[N] = { side: -1, t: 0 }
  }

  // the side view: over the toes and the instep in front, up the heel at the back
  const { opening } = plan
  /** What lies above the ankle belongs to the shin. */
  const standing = (p: Vec3): Vec3 => {
    const w = smoothstep(foot.ankle[1] - 0.015, foot.ankle[1] + 0.035, p[1])
    const [a, b] = [stand.foot(p), stand.shin(p)]
    return [p[0], lerp(a[1], b[1], w), lerp(a[2], b[2], w)]
  }
  const toe = seamOf(plan, stand, L)
  const front: P2[] = [[L, toe], [L + 0.001, toe + plan.box * 0.35], [L - 0.005, toe + plan.box * 0.7], [L - 0.018, toe + plan.box * 0.93], [L - 0.036, toe + plan.box * 1.04]]
  for (let y = 0.035; y < opening.front + 1e-4; y += y < 0.12 ? 0.0125 : 0.03) {
    const at = Math.min(y, opening.front)
    const p = standing([0, at, level(foot.fore, at)])
    const last = front[front.length - 1]
    if (p[2] + AIR < last[0] - 0.012 || (at > 0.1 && p[1] > last[1] + 0.008)) front.push([Math.min(last[0], p[2] + AIR), Math.max(last[1] + 0.002, p[1] + AIR * 0.8)])
  }
  // tongue and laces bridge the hollow of the instep
  {
    const from = front[4]
    const to = standing([0, Math.min(0.1, opening.front), level(foot.fore, Math.min(0.1, opening.front))])
    for (const p of front.slice(5)) {
      const t = (from[0] - p[0]) / Math.max(1e-3, from[0] - to[2] - AIR)
      if (t < 1) p[1] = Math.max(p[1], lerp(p[1], lerp(from[1], to[1], t), 0.6))
    }
  }
  const top = standing([0, opening.front, level(foot.fore, opening.front)])
  front.push([top[2] + AIR, Math.max(front[front.length - 1][1] + 0.004, top[1])])
  const back: P2[] = [[0, plan.heel], [-0.002, plan.heel + 0.018], [0, plan.heel + 0.04]]
  // boots do not follow the hollows around the ankle
  const boot = smoothstep(0.12, 0.16, opening.back)
  const heelTop = standing([0, opening.back, level(foot.aft, opening.back)])
  heelTop[2] -= 0.006 * boot
  for (let y = 0.055; y < opening.back - 0.004; y += 0.02) {
    const p = standing([0, y, level(foot.aft, y)])
    const straight = lerp(0, heelTop[2], (p[1] - plan.heel - 0.04) / Math.max(0.01, heelTop[1] - plan.heel - 0.04))
    back.push([lerp(p[2], Math.min(p[2], straight), 0.75 * boot) - AIR, p[1]])
  }
  back.push([heelTop[2] - AIR, heelTop[1]])
  const fronts = resample(front, V)
  const backs = resample(back, V)

  const upper = new Float32Array((V + 1) * (N + 1) * 3)
  const sides = standing([0, opening.side, (level(foot.fore, opening.side) + level(foot.aft, opening.side)) / 2])[1]
  for (let r = 0; r <= V; r++) {
    const v = r / V
    const [zf, yf] = fronts[r]
    const [zb, yb] = backs[r]
    const rest = lerp(lerp(plan.heel, opening.back, v), lerp(plan.front, opening.front, v), 0.5)
    // the hollow of the opening below the ankles
    const mean = (yf + yb) / 2
    const dip = (mean - Math.min(mean, sides)) * smoothstep(0.35, 1, v)
    const ankle = smoothstep(0.045, 0.095, rest)
    const [out, into] = [foot.outer, foot.inner].map((side, k) => {
      const [low, here] = [level(side, 0.07), level(side, Math.max(0.07, rest))]
      const way = k ? -1 : 1
      return here + way * (AIR + boot * Math.max(0.004, 0.85 * way * (low - here)))
    })
    const shut = smoothstep(0, 0.12, v)
    for (let c = 0; c <= N; c++) {
      const { side, t } = way[c]
      const z = lerp(zb, zf, t)
      const m = middle(t * zf)
      const bend = clamp((t - 0.62) / 0.38, 0, 1)
      const shutting = lerp(1, (1 - bend ** 2.4) ** (1 / 2.2), shut)
      // the last stands out over the edge of the sole a little
      const belly = 1 + 0.045 * Math.sin(Math.PI * clamp(v / 0.45, 0, 1))
      const low = m + (soleX(t * zf, side) - m) * shutting * belly
      const round = Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2))
      const high = side > 0 ? lerp((out + into) / 2, out, round) : lerp((out + into) / 2, into, round)
      const o = (r * (N + 1) + c) * 3
      upper[o] = lerp(low, high, ankle)
      const rise = v < 1e-6 ? 0 : t ** 1.25
      const y = lerp(yb, yf, rise) - dip * Math.sin(Math.PI * clamp(t * 1.02, 0, 1)) ** 1.3
      // the first rows follow the edge of the sole and rise from it as steeply as the side view does, or the toe gets a lip
      const low0 = lerp(backs[0][1], fronts[0][1], t ** 1.25)
      upper[o + 1] = v < 1e-6 ? edge(z) : y + (edge(z) - low0) * (1 - smoothstep(0, 0.3, v))
      upper[o + 2] = z
    }
  }

  smooth(upper, N, V)

  const sheets: Sheet[] = [{ id: 'upper', columns: N, rows: V, points: upper }]
  sheets.push(...soleOf(plan, { L, N, ball, way, soleX, middle, edge, spring }, upper.subarray(0, (N + 1) * 3)))
  return { stand, sheets }
}

/** Evens out a closed sheet. The edge at the sole and the opening stay. */
function smooth(points: Float32Array, N: number, V: number): void {
  const W = N + 1
  for (let round = 0; round < 6; round++) {
    const before = points.slice()
    for (let r = 1; r <= V; r++)
      for (let c = 0; c <= N; c++) {
        const [left, right] = [c > 0 ? c - 1 : N - 1, c < N ? c + 1 : 1]
        for (let k = 0; k < 3; k++) {
          const at = (row: number, column: number) => before[(row * W + column) * 3 + k]
          const across = (at(r, left) + at(r, right)) / 2
          points[(r * W + c) * 3 + k] = 0.5 * at(r, c) + 0.5 * (r === V || r === 1 ? across : (across + (at(r - 1, c) + at(r + 1, c)) / 2) / 2)
        }
      }
  }
}

interface SoleInput {
  L: number
  N: number
  ball: number
  way: { side: number; t: number }[]
  soleX: (z: number, side: number) => number
  middle: (z: number) => number
  edge: (z: number) => number
  spring: (z: number) => number
}

/** Where the block of a heel ends, as a share of the length. */
const BREAST = 0.27

/** `seam` is the lowest row of the upper. All sheets meet exactly, so that the shoe has no open edge but its collar. */
function soleOf(plan: ShoePlan, { L, N, ball, way, soleX, middle, edge, spring }: SoleInput, seam: Float32Array): Sheet[] {
  const e = 0.7 * plan.welt
  const high = plan.block > 0.5
  // a low heel is a step in the sole, as high as the foot drops
  const breast = BREAST * L + 0.004
  const notch = plan.step ?? Math.min(0.013, smoothstep(0.005, 0.009, plan.heel - plan.front) * 1.2 * (plan.heel - plan.front))
  const arch = (z: number) => notch * smoothstep(breast - 0.002, breast + 0.002, z) * (1 - smoothstep(ball - 0.065, ball - 0.015, z))
  /** Lower face: on the ground, except at the toe and below the arch. */
  const under = (z: number) => (high ? Math.max(0, edge(z) - Math.min(plan.front, 0.016 + 0.25 * plan.front) - (plan.front - Math.min(plan.front, 0.016 + 0.25 * plan.front)) * smoothstep(ball - 0.075, ball - 0.03, z)) : Math.min(spring(z) + arch(z), edge(z) - 0.006))
  const place = (out: Float32Array, o: number, c: number, wide: number, y: (z: number) => number) => {
    const { side, t } = way[c]
    const z = t * L
    // outwards from the middle line, and beyond both ends
    const end = Math.sqrt(Math.max(0, 1 - Math.min(1, Math.min(t / 0.1, (1 - t) / 0.1)) ** 2))
    const m = middle(z)
    out[o] = m + (soleX(z, side) - m) + side * wide * Math.sqrt(1 - end * end)
    out[o + 1] = y(z)
    out[o + 2] = z + (t < 0.5 ? -1 : 1) * wide * end
  }
  // a small step where the upper meets the sole, a crisp edge, the wall, and the edge on the ground
  const rows: [wide: number, y: (z: number) => number][] = [
    [0, edge],
    [e - 0.001, (z) => edge(z) + 0.0015],
    [e, (z) => edge(z) + 0.0002],
    [e + 0.0006, (z) => lerp(edge(z), under(z), 0.33)],
    [e + 0.0006, (z) => lerp(edge(z), under(z), 0.67)],
    [e - 0.0006, (z) => lerp(edge(z), under(z), 0.93)],
    [e - 0.003, under],
  ]
  const wall = new Float32Array(rows.length * (N + 1) * 3)
  rows.forEach(([wide, y], r) => {
    for (let c = 0; c <= N; c++) place(wall, (r * (N + 1) + c) * 3, c, wide, y)
  })
  wall.set(seam)
  const rim = wall.subarray((rows.length - 1) * (N + 1) * 3)
  const ground = closing(rim, N, 3, (t) => [middle(t * L), under(t * L), t * L], under)
  const sheets: Sheet[] = [
    { id: 'wall', columns: N, rows: rows.length - 1, points: wall },
    { id: 'ground', columns: N, rows: 3, points: ground },
  ]
  if (high) sheets.push(...blockOf(plan, N < 50 ? 16 : 40, L, e, soleX, middle, edge, under))
  return sheets
}

/** Rows from a ring around the foot to a line along its middle, where both sides meet. */
export function closing(ring: ArrayLike<number>, N: number, rows: number, line: (t: number) => Vec3, height: (z: number) => number): Float32Array {
  const out = new Float32Array((rows + 1) * (N + 1) * 3)
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= N; c++) {
      const to = line(Math.min(c, N - c) / (N / 2))
      const o = (r * (N + 1) + c) * 3
      for (let k = 0; k < 3; k++) out[o + k] = r ? lerp(ring[c * 3 + k], to[k], r / rows) : ring[c * 3 + k]
      if (r) out[o + 1] = height(out[o + 2])
    }
  return out
}

/** The heel: its outline is the back of the sole, cut off straight. */
function blockOf(plan: ShoePlan, M: number, L: number, e: number, soleX: SoleInput['soleX'], middle: SoleInput['middle'], edge: SoleInput['edge'], under: SoleInput['edge']): Sheet[] {
  const end = BREAST * L
  const outline: P2[] = []
  for (let k = 0; k <= M; k++) {
    const s = (2 * k) / M - 1
    const t = Math.abs(s) < 0.86 ? (Math.abs(s) / 0.86) ** 1.6 : 1
    const z = t * end
    outline.push([Math.abs(s) < 0.86 ? soleX(z, s > 0 ? 1 : -1) : lerp(soleX(end, s > 0 ? 1 : -1), middle(end), (Math.abs(s) - 0.86) / 0.14), z])
  }
  const rows = M < 40 ? 1 : 6
  // a lid on both ends
  const points = new Float32Array((rows + 3) * (M + 1) * 3)
  for (let r = -1; r <= rows + 1; r++) {
    const v = clamp(r / rows, 0, 1)
    const lid = r < 0 || r > rows
    // blocks taper towards the ground, and the higher they are the more
    const taper = 1 - (0.05 + 1.2 * Math.min(0.1, plan.heel)) * v
    outline.forEach(([x, z], c) => {
      const o = ((r + 1) * (M + 1) + c) * 3
      const m = middle(z)
      const from = under(z) + 0.001
      points[o] = lid ? m : m + (x - m) * taper + Math.sign(x - m) * e * 0.6
      points[o + 1] = lerp(Math.min(from, edge(z)), 0, v)
      points[o + 2] = end * 0.5 + (z - end * 0.5) * taper - (z < 0.002 ? e * 0.6 : 0)
    })
  }
  return [{ id: 'block', columns: M, rows: rows + 2, points }]
}

/** Two triangles per cell of a sheet, seen from outside counter-clockwise for a left shoe. */
export function facesOf({ columns, rows }: Pick<Sheet, 'columns' | 'rows'>, first = 0, flip = false): number[] {
  const out: number[] = []
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++) {
      const a = first + r * (columns + 1) + c
      const [b, d, e] = [a + 1, a + columns + 1, a + columns + 2]
      out.push(...(flip ? [a, d, b, b, d, e] : [a, b, d, b, e, d]))
    }
  return out
}
