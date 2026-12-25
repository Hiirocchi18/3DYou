/**
 * Hair that is tied at the back of the head. A photo from the front shows only that everything is combed away from the face,
 * and a lock or two that have come loose and hang below the ears, far longer than the hair on the head seems to be. Without
 * the knot that person would have short hair from behind.
 */
import { smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { Growth, Scene } from './fromPhoto'
import { hash, type Random, type Roots } from './scalp'
import { POINTS } from './strands'

/** Direction of the knot on the skull: low at the back, where it stays hidden behind the head from the front. */
const KNOT: Vec3 = [0, -0.16, -0.987]
/** Square metres of loose hair below the ears that tell long hair, and how far down it hangs, in half heights of the skull. */
const LOOSE = 0.00012
const LOW = -0.68

/** Square metres of hair high above the head from which on it is tied up there, where the photo shows it. */
const PILED = 0.0008

/** Where hair is tied, as a direction on the skull, or null. Asked for hair that does not hang down as a whole, after `readComb`. */
export function tiedAt({ views: [view], head, grain }: Scene): Vec3 | null {
  if (head.cropped || head.comb.forward > -2 || head.piled > PILED) return null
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

/** The knot: locks wound around each other to a ball that is flat towards the head. Half its width, height and depth in metres. */
const HAIRS = 6500
const LOCKS = 64
const SIZE: Vec3 = [0.034, 0.031, 0.023]
/** How far its middle stands off the head, and how far locks lean from the way around it: nobody winds a knot evenly. */
const OFF = 0.012
const LEAN = 1.25
/** Radians that a lock is wide on the ball, and how much of the ball's radius it stands out. */
const BAND = 0.17
const ROUND = 0.11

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
  const locks = Int32Array.from({ length: HAIRS }, () => Math.floor(rand() * LOCKS))
  const own = new Int32Array(HAIRS)
  const shade = new Float32Array(HAIRS)
  for (let k = 0; k < HAIRS; k++) {
    const lock = locks[k]
    const its = (n: number) => hash(lock * 17 + n)
    // the way around which this lock is wound: mostly outwards from the head
    const [tilt, turn] = [LEAN * its(1), 6.283 * its(2)]
    const pole: Vec3 = [Math.sin(tilt) * Math.cos(turn), Math.sin(tilt) * Math.sin(turn), Math.cos(tilt)]
    const long = Math.hypot(pole[2], pole[0])
    const e: Vec3 = [pole[2] / long, 0, -pole[0] / long]
    const f: Vec3 = [pole[1] * e[2], pole[2] * e[0] - pole[0] * e[2], -pole[1] * e[0]]
    const aside = Math.sin((rand() - 0.5) * Math.PI)
    const up = -0.25 + 1.5 * its(3) ** 1.4 + aside * BAND
    // locks that began earlier lie deeper, and each is round
    const high = 1 - 0.16 * its(4) + ROUND * (Math.sqrt(1 - aside * aside) * (1 - 0.5 * rand() ** 2) - 0.5) + (rand() < 0.03 ? 0.08 * rand() : 0)
    const from = 6.283 * its(5) + 0.5 * rand()
    const way = (1.7 + 2 * its(6)) * (0.8 + 0.4 * rand())
    for (let j = 0; j < POINTS; j++) {
      const t = j / (POINTS - 1)
      const at = from + way * t
      const lies = up + 0.12 * Math.sin(at * 2 + 6 * its(7))
      // both ends go under the other locks
      const r = high * (1 - 0.3 * (1 - smoothstep(0, 0.16, Math.min(t, 1 - t))))
      const [c1, s1, c2, s2] = [Math.cos(at), Math.sin(at), Math.cos(lies), Math.sin(lies)]
      const [x, y, z] = [0, 1, 2].map((c) => (e[c] * c1 * c2 + f[c] * s1 * c2 + pole[c] * s2) * r * SIZE[c])
      const p = (count + k) * row + j * 3
      for (let c = 0; c < 3; c++) positions[p + c] = middle[c] + u[c] * x + w[c] * y + n[c] * (OFF + z)
      field.push(positions, p, 0.0008)
    }
    // hair at the side of a lock lies in the shade of the next one
    shade[k] = Math.abs(aside)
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
