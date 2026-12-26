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

export function slant(positions: Float32Array, head: Pick<PhotoHead, 'place'>, field: Pick<BodyField, 'at' | 'away'>): void {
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
      if (h <= most) {
        // hair that lies low may rise again later
        most = Math.max(most - step * SLOPE[1], h)
        continue
      }
      const l = head.place(x, y, z, q) || 1
      const down = (h - most) * smoothstep(0.1, 0.4, q[1] / l)
      if (!down) continue
      field.away(x, y, z, n)
      for (let c = 0; c < 3; c++) positions[a + c] -= n[c] * down
    }
  }
}
