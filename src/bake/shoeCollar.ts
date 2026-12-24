/** Where a shoe ends on the leg, read from the photo with a tall boot that is laid over it. */
import type { Rig } from '@/body/skeleton'
import { clamp } from '@/core/linalg'
import { skinPositions, vertexNormals } from '@/core/mesh'
import { projectPoints, renderDepth } from '@/core/raster'
import type { FeetFit } from '@/fit/feet'
import { facesOf, shapeShoe, usualShoe, type ShoePlan } from '@/fit/shoe'
import { lastOf, shoeSkin, toRest } from '@/fit/shoePose'
import { likeness, shareAt, type ShoePhoto, type Surroundings } from './shoeSkin'
import { SKIN } from './shot'
import { EPS } from './texels'

export interface Collar {
  opening: ShoePlan['opening']
  /** Highest place that belongs to the shoe or to a sock in it, at rest, and whether trousers hide the rest. */
  top: number
  hidden: boolean
  /** Straps with skin between them. */
  open: boolean
  /** The hue of the shoe where a sock of other colours is seen above it, and how far the shoe strays from it. */
  sock?: { hue: number[]; limit: number }
}

interface Seen {
  y: number
  vote: number
  color: number[]
  /** Leather where the network may well have seen skin. */
  strap: boolean
}

const COARSE = 4
const TALL = 0.3
const COLUMNS = 48
const ROWS = 40
/** Low shoes do not reach this far. What is shoe up to here has a sock in it. */
const SOCK = 0.116
/** From this height on it is a boot. */
export const BOOT = 0.15

export function readCollar(fit: FeetFit, rig: Rig, matrices: ArrayLike<number>, photo: ShoePhoto, around: Surroundings): Collar {
  const { shot } = photo
  const at = new Float64Array(3)
  const rgb = [0, 0, 0]
  const kinds = new Float32Array(4)
  // what the legs hide says nothing
  const [w, h] = [Math.ceil(shot.camera.width / COARSE), Math.ceil(shot.camera.height / COARSE)]
  const camera = { width: w, height: h, focal: shot.camera.focal / COARSE, cx: shot.camera.cx / COARSE, cy: shot.camera.cy / COARSE }
  const { inverse } = renderDepth(projectPoints(camera, photo.legs.points), photo.legs.triangles, w, h)
  // front, sides and back
  const seen: Seen[][] = [[], [], []]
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
      const front = inverse.data[Math.floor(at[1] / COARSE) * w + Math.floor(at[0] / COARSE)]
      if (front > 0 && 1 / at[2] - 1 / front > 0.03) continue
      if (shot.material(at[0], at[1], kinds) < 0.5) continue
      const shoe = shareAt(photo, at[0], at[1])
      const height = rest[i * 3 + 1]
      shot.color(at[0], at[1], rgb)
      const bare = around.skin && (kinds[SKIN] > 0.1 || height > 0.055) ? 1 - likeness(rgb, around.shoe, around.skin) : kinds[SKIN]
      if (height < 0.075) {
        if (bare > 0.5) skin++
        else leather++
      }
      const vote = bare > 0.5 ? -1 : shoe > 0.5 ? 1 : 0
      const way = Math.abs(((i % (COLUMNS + 1)) / COLUMNS) * 2 - 1)
      seen[way < 0.3 ? 0 : way < 0.72 ? 1 : 2].push({ y: height, vote, strap: bare < 0.4 && shareAt({ ...photo, share: around.cloth }, at[0], at[1]) < 0.3, color: rgb.map((v) => Math.log(v + EPS)) })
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
  if (open) {
    // the highest strap ends the shoe
    const straps = seen.flat().filter((v) => v.strap && v.y < BOOT).map((v) => v.y).sort((a, b) => a - b)
    const y = clamp(straps.length ? straps[Math.floor(straps.length * 0.985)] + 0.005 : 0.115, 0.06, 0.13)
    return { opening: { back: y, side: y, front: y + 0.008 }, top, hidden, open }
  }
  if (top > BOOT) {
    const y = Math.min(top, 0.2)
    return { opening: { back: y, side: y, front: y }, top, hidden, open }
  }
  const [front, side, back] = ends.map(({ top, cut }, i) => {
    const plain = [usual.front, usual.side, usual.back][i]
    return cut ? Math.min(plain + 0.03, Math.max(plain - 0.025, top)) : plain
  })
  const sock = top > SOCK ? sockFrom(seen) : null
  if (sock) return { opening: { front: Math.max(0.07, sock.from), side: clamp(sock.from - 0.02, 0.052, usual.side), back: usual.back - 0.015 }, top, hidden, open, sock }
  return { opening: { front, side: Math.min(side, front - 0.01, back - 0.005), back }, top, hidden, open }
}

/** Where on the instep a sock of another colour begins, if there is one. Laces and highlights differ in lightness, socks in hue. */
function sockFrom(seen: Seen[][]): { from: number; hue: number[]; limit: number } | null {
  const hues = (list: Seen[]) => list.filter((v) => v.vote > 0).map(({ y, color: [r, g, b] }) => ({ y, hue: [r - g, b - g] }))
  // the front half of the shoe is never sock
  const low = hues(seen.flat()).filter((v) => v.y < 0.05)
  if (low.length < 20) return null
  const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]
  const usual = [0, 1].map((k) => middle(low.map((v) => v.hue[k])))
  const off = ({ hue }: { hue: number[] }) => Math.hypot(hue[0] - usual[0], hue[1] - usual[1])
  const limit = Math.max(0.3, 1.7 * middle(low.map(off)))
  const list = hues(seen[0])
  let [best, at] = [0.4, 0]
  for (let y = 0.056; y < 0.112; y += 0.004) {
    const below = list.filter((v) => v.y < y)
    const above = list.filter((v) => v.y >= y)
    if (below.length < 12 || above.length < 8) continue
    const strange = (part: typeof list) => part.filter((v) => off(v) > limit).length / part.length
    const step = strange(above) - strange(below)
    if (step > best) [best, at] = [step, y]
  }
  return at ? { from: at, hue: usual, limit } : null
}
