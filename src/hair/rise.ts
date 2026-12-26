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
