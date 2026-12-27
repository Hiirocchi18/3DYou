/**
 * Long hair leaves the scalp at a slant. Where a photo shows hair high above the head, strands went straight up to that height, and
 * from the side, where no other hair lies before them, they stood there like a brush.
 */
import { smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { BodyField } from './field'
import type { PhotoHead } from './photoHead'
import { POINTS } from './strands'

/** Metres of height that a metre of hair gains at most, at its root and once it bends over. */
const SLOPE = [0.5, 0.3] as const
/** Metres after which it has bent over. */
const BENT = 0.05
/** Metres that hair may lie above the height of the photo, and the share that is left of what goes beyond that. */
const LID = 0.003
const BEYOND = 0.25

/** Also lowers whole strands that make a hump high above the hair around them. */
export function slant(positions: Float32Array, head: Pick<PhotoHead, 'place' | 'liftAt'>, field: Pick<BodyField, 'at' | 'away'>): void {
  const [q, n]: Vec3[] = [[0, 0, 0], [0, 0, 0]]
  for (let o = 0; o < positions.length; o += POINTS * 3) {
    let most = Math.max(0, field.at(positions[o], positions[o + 1], positions[o + 2]))
    let way = 0
    let [px, py, pz] = [positions[o], positions[o + 1], positions[o + 2]]
    for (let a = o + 3; a < o + POINTS * 3; a += 3) {
      const [x, y, z] = [positions[a], positions[a + 1], positions[a + 2]]
      const step = Math.hypot(x - px, y - py, z - pz)
      ;[px, py, pz] = [x, y, z]
      way += step
      most += step * (way < BENT ? SLOPE[0] : SLOPE[1])
      const h = field.at(x, y, z)
      const l = head.place(x, y, z, q) || 1
      const lid = head.liftAt(q) + LID
      const goal = Math.min(h, most, h > lid ? lid + (h - lid) * BEYOND : h)
      // hair that lies low may rise again later
      if (h < most) most = Math.max(most - step * SLOPE[1], h)
      const down = (h - goal) * smoothstep(0.1, 0.4, q[1] / l)
      if (!down) continue
      field.away(x, y, z, n)
      for (let c = 0; c < 3; c++) positions[a + c] -= n[c] * down
    }
  }
}

/** Metres before its end over which a strand goes down, and the share of its height that is left there. */
const TUCKED = 0.045
const LEFT = 0.3

/**
 * Long hair does not end on top of the head. Strands that do were cut where the photo shows no hair, or found no way on; their ends go
 * below the hair around them instead of standing out of it.
 */
export function tuck(positions: Float32Array, head: Pick<PhotoHead, 'place'>, field: Pick<BodyField, 'at' | 'away'>): void {
  const [q, n]: Vec3[] = [[0, 0, 0], [0, 0, 0]]
  for (let o = 0; o < positions.length; o += POINTS * 3) {
    const end = o + POINTS * 3 - 3
    const l = head.place(positions[end], positions[end + 1], positions[end + 2], q) || 1
    const on = smoothstep(0.15, 0.35, q[1] / l)
    if (!on) continue
    let way = 0
    let [px, py, pz] = [positions[end], positions[end + 1], positions[end + 2]]
    for (let a = end; a > o && way < TUCKED; a -= 3) {
      const [x, y, z] = [positions[a], positions[a + 1], positions[a + 2]]
      way += Math.hypot(x - px, y - py, z - pz)
      ;[px, py, pz] = [x, y, z]
      const down = Math.max(0, field.at(x, y, z)) * (1 - LEFT) * on * (1 - smoothstep(0, TUCKED, way))
      field.away(x, y, z, n)
      for (let c = 0; c < 3; c++) positions[a + c] -= n[c] * down
    }
  }
}

/** Places on the head whose heights are compared, and how far one looks around: its squared width as a chord of the unit sphere. */
const PLACES = 400
const AROUND = 0.07
/** Share of the hair at one place that lies below its height, and the fewest points that tell one. */
const BULK = 0.8
const FEW = 40
/** The share below the tallest hair of a place, metres by which the taller of two places counts more, and the most that hair is raised. */
const TALLEST = 0.97
const TALLER = 0.006
const RAISED = 1.8
/** Metres that single hairs may lie above the hair around them, and the share that is left of what goes beyond that. */
const LOOSE = 0.002
const OVER = 0.12

const places = Array.from({ length: PLACES }, (_, i): Vec3 => {
  const y = 1 - (2 * i + 1) / PLACES
  const r = Math.sqrt(1 - y * y)
  return [Math.cos(i * 2.39996) * r, y, Math.sin(i * 2.39996) * r]
})

/** The place nearest to each direction, in steps around and from bottom to top, and the places around each of them. */
const [ROUND, RISE] = [96, 48]
const nearest = Int16Array.from({ length: ROUND * RISE }, (_, i) => {
  const y = 1 - (2 * Math.floor(i / ROUND) + 1) / RISE
  const [r, turn] = [Math.sqrt(1 - y * y), (((i % ROUND) + 0.5) / ROUND) * 2 * Math.PI]
  const near = places.map((p) => p[0] * Math.cos(turn) * r + p[1] * y + p[2] * Math.sin(turn) * r)
  return near.indexOf(Math.max(...near))
})
const beside = places.map((p) => places.flatMap((o, k) => (2 - 2 * (p[0] * o[0] + p[1] * o[1] + p[2] * o[2]) < 0.3 ? [k] : [])))

/**
 * The top of long hair has one smooth surface. Where the outline of the photo crosses the crown, strands reach up to it and those
 * before and behind stay lower: from the side that is a fin on the crown, and loops that hang free above the forehead. The hair around
 * them rises to a dome as high as that, and what still stands out of it lies down. Returns the points that have moved.
 */
export function smoothTop(positions: Float32Array, head: Pick<PhotoHead, 'place'>, field: Pick<BodyField, 'at' | 'away'>): number[] {
  const [q, n]: Vec3[] = [[0, 0, 0], [0, 0, 0]]
  const count = positions.length / 3
  const high = new Float32Array(count)
  const near = new Int16Array(count).fill(-1)
  const top = new Float32Array(count)
  const heights: number[][] = places.map(() => [])
  for (let i = 0; i < count; i++) {
    const [x, y, z] = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
    const l = head.place(x, y, z, q) || 1
    const up = q[1] / l
    if (up < 0.05 || (l > 1.7 && up < 0.35)) continue
    high[i] = Math.max(0, field.at(x, y, z))
    // beside the head hair hangs, and on top it lies however high it is
    top[i] = smoothstep(0.1, 0.35, up) * Math.max(smoothstep(1.7, 1.5, l), smoothstep(0.35, 0.55, up))
    const turn = Math.floor((Math.atan2(q[2], q[0]) / (2 * Math.PI) + 1) * ROUND) % ROUND
    near[i] = nearest[Math.min(RISE - 1, Math.floor(((1 - up) / 2) * RISE)) * ROUND + turn]
    heights[near[i]].push(high[i])
  }
  const share = (list: number[], part: number) => (list.length < FEW ? -1 : list[Math.floor(list.length * part)])
  for (const list of heights) list.sort((a, b) => a - b)
  const [bulk, peak] = [BULK, TALLEST].map((part) => heights.map((list) => share(list, part)))
  /** Even height of the hair around each place, and the height of the dome there. */
  const [base, dome] = [bulk, peak].map((from, which) =>
    places.map((p) => {
      let [sum, all] = [0, 0]
      places.forEach((o, k) => {
        const far = 2 - 2 * (p[0] * o[0] + p[1] * o[1] + p[2] * o[2])
        if (from[k] < 0 || far > AROUND * 5) return
        const w = Math.exp(-far / AROUND + (which ? from[k] / TALLER : 0))
        sum += w * from[k]
        all += w
      })
      return all ? sum / all : -1
    }),
  )
  const moved: number[] = []
  for (let i = 0; i < count; i++) {
    if (near[i] < 0 || i % POINTS === 0) continue
    // both go on evenly from one place to the next
    const [x, y, z] = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
    const l = head.place(x, y, z, q) || 1
    let [low, tall, all] = [0, 0, 0]
    for (const k of beside[near[i]]) {
      if (base[k] < 0) continue
      const far = 2 - (2 * (q[0] * places[k][0] + q[1] * places[k][1] + q[2] * places[k][2])) / l
      if (far > 0.09) continue
      const w = (1 - far / 0.09) ** 2
      low += w * base[k]
      tall += w * dome[k]
      all += w
    }
    if (!all) continue
    ;[low, tall] = [low / all, tall / all]
    // over the forehead nothing rises
    const brow = smoothstep(0.45, 0.7, q[2] / l) * (1 - smoothstep(0.5, 0.75, q[1] / l))
    const more = 1 + (Math.min(RAISED, Math.max(1, tall / Math.max(0.001, low))) - 1) * (1 - brow)
    const lid = low * more + LOOSE
    const goal = Math.min(high[i] * more, lid + Math.max(0, high[i] - lid) * OVER)
    const change = (goal - high[i]) * top[i]
    if (Math.abs(change) < 1e-5) continue
    field.away(x, y, z, n)
    for (let c = 0; c < 3; c++) positions[i * 3 + c] += n[c] * change
    moved.push(i)
  }
  return moved
}
