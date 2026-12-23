/** Where a shoe ends on the leg, read from the photo with a tall boot that is laid over it. */
import type { Rig } from '@/body/skeleton'
import { skinPositions, vertexNormals } from '@/core/mesh'
import type { FeetFit } from '@/fit/feet'
import { facesOf, shapeShoe, usualShoe, type ShoePlan } from '@/fit/shoe'
import { lastOf, shoeSkin, toRest } from '@/fit/shoePose'
import { likeness, shareAt, type ShoePhoto, type Surroundings } from './shoeSkin'
import { SKIN } from './shot'

export interface Collar {
  opening: ShoePlan['opening']
  /** Highest place that belongs to the shoe or to a sock in it, at rest, and whether trousers hide the rest. */
  top: number
  hidden: boolean
  /** Straps with skin between them. */
  open: boolean
}

const TALL = 0.3
const COLUMNS = 48
const ROWS = 40
/** From this height on it is a boot. */
export const BOOT = 0.15

export function readCollar(fit: FeetFit, rig: Rig, matrices: ArrayLike<number>, photo: ShoePhoto, around: Surroundings): Collar {
  const { shot } = photo
  const at = new Float64Array(3)
  const rgb = [0, 0, 0]
  const kinds = new Float32Array(4)
  // front, sides and back
  const seen: { y: number; vote: number }[][] = [[], [], []]
  let [skin, leather] = [0, 0]
  for (const found of [fit.feet.l, fit.feet.r]) {
    if (!found) continue
    const last = lastOf(rig, fit.plan, found.form)
    const { sheets } = shapeShoe({ ...fit.plan, opening: { back: TALL, side: TALL, front: TALL } }, found.form, { columns: COLUMNS, upper: ROWS })
    const [upper] = sheets
    const bound = shoeSkin(last, upper.points)
    const rest = toRest(last, upper.points, bound)
    const points = skinPositions(rest, bound.bones, bound.weights, matrices)
    const normals = vertexNormals(points, facesOf(upper, 0, found.form.side === 'l'))
    for (let i = 0; i < points.length / 3; i++) {
      const [x, y, z] = [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]
      const facing = -(normals[i * 3] * x + normals[i * 3 + 1] * y + normals[i * 3 + 2] * z) / Math.hypot(x, y, z)
      if (facing < 0.35) continue
      shot.place(x, y, z, at)
      if (shot.material(at[0], at[1], kinds) < 0.5) continue
      const shoe = shareAt(photo, at[0], at[1])
      shot.color(at[0], at[1], rgb)
      const bare = around.skin && kinds[SKIN] > 0.1 ? 1 - likeness(rgb, around.shoe, around.skin) : kinds[SKIN]
      const height = rest[i * 3 + 1]
      if (height < 0.075) {
        if (bare > 0.5) skin++
        else leather++
      }
      const vote = bare > 0.5 ? -1 : shoe > 0.5 ? 1 : 0
      const way = Math.abs(((i % (COLUMNS + 1)) / COLUMNS) * 2 - 1)
      seen[way < 0.3 ? 0 : way < 0.72 ? 1 : 2].push({ y: height, vote })
    }
  }
  const usual = usualShoe().opening
  const ends = seen.map((list) => {
    list.sort((a, b) => a.y - b.y)
    let [sum, best, top, after] = [0, 0, 0, 0]
    for (const { y, vote } of list) {
      sum += vote
      if (sum > best) [best, top, after] = [sum, y, 0]
      else if (vote < 0 && y < top + 0.05) after++
    }
    return { top, cut: after > 3 && best > 5, known: best > 5 }
  })
  const top = Math.max(...ends.map((e) => (e.known ? e.top : 0)))
  const open = skin > 0.22 * (skin + leather)
  const hidden = !ends.some((e) => e.cut)
  if (open) return { opening: { back: 0.115, side: 0.115, front: 0.125 }, top, hidden, open }
  if (top > BOOT) {
    const y = Math.min(top + (hidden ? 0.01 : 0), 0.2)
    return { opening: { back: y, side: y, front: y }, top, hidden, open }
  }
  const [front, side, back] = ends.map(({ top, cut }, i) => {
    const plain = [usual.front, usual.side, usual.back][i]
    return cut ? Math.min(plain + 0.03, Math.max(plain - 0.025, top)) : plain
  })
  return { opening: { front, side: Math.min(side, front - 0.01, back - 0.005), back }, top, hidden, open }
}
