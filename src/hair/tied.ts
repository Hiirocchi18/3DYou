/**
 * Hair that is tied at the back of the head. A photo from the front shows only that everything is combed away from the face,
 * and a lock or two that have come loose and hang below the ears, far longer than the hair on the head seems to be. Without
 * the knot that person would have short hair from behind.
 */
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { Growth, Scene } from './fromPhoto'
import type { Random, Roots } from './scalp'
import { POINTS } from './strands'

/** Direction of the knot on the skull: low at the back, where it stays hidden behind the head from the front. */
const KNOT: Vec3 = [0, -0.16, -0.987]
/** Square metres of loose hair below the ears that tell long hair, and how far down it hangs, in half heights of the skull. */
const LOOSE = 0.00012
const LOW = -0.68

/** Where hair is tied, as a direction on the skull, or null. Asked for hair that does not hang down as a whole, after `readComb`. */
export function tiedAt({ views: [view], head, grain }: Scene): Vec3 | null {
  if (head.cropped || head.comb.forward > -2) return null
  const { size, camera, mask, depth } = view
  const q: Vec3 = [0, 0, 0]
  let loose = 0
  let low = 0
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      if (mask.data[i] < 0.5) continue
      const d = depth.data[i]
      const l = head.place(((x + 0.5 - camera.cx) / camera.focal) * d, ((camera.cy - y - 0.5) / camera.focal) * d, -d, q)
      if (q[1] > 0 || l < 1.35) continue
      loose++
      low = Math.min(low, q[1])
    }
  return loose * grain ** 2 > LOOSE && low < LOW ? KNOT : null
}

/** Radians around the middle of the knot in which strands end below it. */
export const UNDER = 0.13

/** The knot: a rope of hair wound up like a snail, 3 cm in radius. */
const HAIRS = 4200
const TURNS = 2
const RING = 0.0235
const ROPE = 0.0092
/** Share of the rope that one hair follows, and how often it winds around it on that way. */
const PIECE = 0.42
const TWIST = 0.55

/** Adds the knot to strands in the space of the camera. */
export function addKnot({ head, field }: Scene, roots: Roots, growth: Growth, rand: Random): void {
  const at = head.knot
  if (!at) return
  const { axes, shift, skull } = head
  const middle = new Float32Array([0, 1, 2].map((c) => shift[c] + [0, 1, 2].reduce((v, k) => v + axes[k][c] * (skull.center[k] + at[k] * skull.radii[k]), 0)))
  const n: Vec3 = [0, 0, 0]
  const off = field.at(middle[0], middle[1], middle[2])
  field.away(middle[0], middle[1], middle[2], n)
  for (let c = 0; c < 3; c++) middle[c] -= n[c] * off
  // two directions along the head: to its side and up
  const side = axes[0].map((v, c) => v - n[c] * (axes[0][0] * n[0] + axes[0][1] * n[1] + axes[0][2] * n[2]))
  const long = Math.hypot(side[0], side[1], side[2])
  const u = side.map((v) => v / long)
  const w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]]
  const row = POINTS * 3
  const count = growth.radii.length
  const positions = new Float32Array((count + HAIRS) * row)
  positions.set(growth.positions)
  const usual = growth.radii.reduce((a, b) => a + b, 0) / Math.max(1, count)
  const more = <T extends Float32Array | Int32Array>(old: T, value: (k: number) => number): T => {
    const out = old instanceof Float32Array ? new Float32Array(count + HAIRS) : new Int32Array(count + HAIRS)
    out.set(old)
    for (let k = 0; k < HAIRS; k++) out[count + k] = value(k)
    return out as T
  }
  const locks = Int32Array.from({ length: HAIRS }, () => Math.floor(rand() * 90))
  const own = new Int32Array(HAIRS)
  const shade = new Float32Array(HAIRS)
  for (let k = 0; k < HAIRS; k++) {
    // hairs of one lock lie side by side around the rope, a few leave it
    const lock = locks[k]
    const from = ((lock * 0.618) % 1) * (1.25 - PIECE) - 0.2 + (rand() - 0.5) * 0.12
    const phase = lock * 2.4 + (rand() - 0.5) * 0.7
    const deep = 1 - 0.35 * rand() ** 2 + (rand() < 0.04 ? 0.12 * rand() : 0)
    const reach = PIECE * (0.75 + 0.5 * rand())
    // nobody winds it evenly
    const [aside, up] = [(((lock * 0.755) % 1) - 0.5) * 0.004, (((lock * 0.57) % 1) - 0.5) * 0.003]
    let between = 0
    for (let j = 0; j < POINTS; j++) {
      const s = clamp(from + (reach * j) / (POINTS - 1), 0, 1)
      const turn = 2 * Math.PI * TURNS * s
      const ring = RING * (1 - s) ** 0.75
      // it comes out of the hair thin and flat, not like a cut end
      const begins = smoothstep(0, 0.17, s)
      const rope = ROPE * (1 - 0.3 * s) * deep * (0.35 + 0.65 * begins)
      const around = phase + 2 * Math.PI * TWIST * ((reach * j) / (POINTS - 1) / PIECE)
      const out = ring + aside * (1 - s) + rope * Math.cos(around)
      between += Math.abs(Math.cos(around)) / POINTS
      // the inner turns of the snail lie higher, and the whole is a little wider than high
      const high = ROPE * 0.8 * begins + 0.009 * smoothstep(0, 1, s) + up + rope * Math.sin(around)
      const [x, y] = [out * Math.cos(turn) * 1.08, out * Math.sin(turn) * 0.94]
      const p = (count + k) * row + j * 3
      for (let c = 0; c < 3; c++) positions[p + c] = middle[c] + u[c] * x + w[c] * y + n[c] * Math.max(0.0008, high)
      field.push(positions, p, 0.0008)
    }
    // hair between two turns lies in their shade, which shows how the rope runs
    shade[k] = smoothstep(0.35, 0.95, between)
    own[k] = nearest(positions, (count + k) * row, roots.positions)
  }
  growth.positions = positions
  growth.radii = more(growth.radii, () => usual * (0.85 + 0.3 * rand()))
  growth.root = more(growth.root, (k) => own[k])
  growth.lock = more(growth.lock, (k) => 200000 + locks[k])
  growth.edge = more(growth.edge, (k) => shade[k])
}

/** The root that lies nearest to a point. */
function nearest(p: Float32Array, o: number, roots: Float32Array): number {
  let [best, least] = [0, Infinity]
  for (let i = 0; i < roots.length; i += 3) {
    const d = (roots[i] - p[o]) ** 2 + (roots[i + 1] - p[o + 1]) ** 2 + (roots[i + 2] - p[o + 2]) ** 2
    if (d < least) [best, least] = [i / 3, d]
  }
  return best
}
