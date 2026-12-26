/** The head in the photo as a bed for hair: directions on the skull, natural fall and how far hair stands off. */
import type { PhotoHairInput } from '@/avatar/types'
import { BONE } from '@/body/skeleton'
import { percentile, plane } from '@/core/image'
import { lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { BodyField } from './field'
import type { PhotoHair } from './photoView'
import { skullOf, type Skull } from './scalp'

/** How hair is combed: the side of the parting, how strongly it falls to both sides, forwards (+) or back (-). */
export interface Comb {
  part: number
  sides: number
  forward: number
}

const AROUND = 48
const UP = 24
/** Steps around the outline of the head. */
const RIM = 72
/** Hair flatter than this is clipped, in metres, unless a share of it hangs down from the head: then it is combed flat, and lies this high at least. */
const CLIPPED = 0.006
const HANGS = 0.05
const SLEEK = 0.007
/** Metres above the head from which on hair is not a hairstyle's height any more. */
const HIGH_UP = 0.055

export class PhotoHead {
  readonly skull: Skull
  /** Axes of the head in the photo: to its left, up, forwards. */
  readonly axes: [Vec3, Vec3, Vec3]
  /** How disordered the lines on the head are: 0 for smooth hair, 1 for curls and coils. */
  mess = 0
  /** Clipped so short that skin shows between the hairs. */
  get cropped(): boolean {
    return this.height < CLIPPED
  }
  readonly shift: Vec3
  /** Height of the outer surface of the hair over the skin, by direction on the skull. */
  private readonly lift = plane(AROUND, UP)
  comb: Comb = { part: 0, sides: 1.2, forward: 0 }
  /** Direction on the skull in which the hair is tied together, see tied.ts. */
  knot: Vec3 | null = null
  /** Square metres of hair in the photo that stand high above the head: a bun or a high pony tail. */
  piled = 0
  /** Typical distance of the hair's outer surface from the skin, in metres. */
  height = 0.01

  constructor(input: PhotoHairInput) {
    this.skull = skullOf(input.rest)
    const m = BONE.head * 16
    const { matrices } = input
    this.axes = [0, 1, 2].map((c) => [matrices[m + c * 4], matrices[m + c * 4 + 1], matrices[m + c * 4 + 2]] as Vec3) as [Vec3, Vec3, Vec3]
    this.shift = [matrices[m + 12], matrices[m + 13], matrices[m + 14]]
  }

  /** Place relative to the skull: 1 on its ellipsoid, x to the left, y up, z forwards. */
  place(x: number, y: number, z: number, out: Vec3): number {
    const { axes, shift, skull } = this
    const [dx, dy, dz] = [x - shift[0], y - shift[1], z - shift[2]]
    for (let c = 0; c < 3; c++) out[c] = (axes[c][0] * dx + axes[c][1] * dy + axes[c][2] * dz - skull.center[c]) / skull.radii[c]
    return Math.hypot(out[0], out[1], out[2])
  }

  /** Direction in which combed hair runs over the head at a place, along the skin with normal n. Not normalised. */
  fall(q: Vec3, n: Vec3, comb: Comb, out: Vec3): Vec3 {
    const { axes, knot } = this
    const l = Math.hypot(q[0], q[1], q[2]) || 1
    const [x, y, z] = [q[0] / l, q[1] / l, q[2] / l]
    if (knot) {
      // the shortest way over the head to where it is tied
      const near = x * knot[0] + y * knot[1] + z * knot[2]
      const [dx, dy, dz] = [knot[0] - x * near, knot[1] - y * near, knot[2] - z * near]
      const m = Math.hypot(dx, dy, dz) || 1
      for (let c = 0; c < 3; c++) out[c] = (axes[0][c] * dx + axes[1][c] * dy + axes[2][c] * dz) / m
      const d = out[0] * n[0] + out[1] * n[1] + out[2] * n[2]
      for (let c = 0; c < 3; c++) out[c] -= d * n[c]
      return out
    }
    const top = smoothstep(0.15, 0.9, y)
    // behind the crown everything runs down and back, whatever the front does
    const front = smoothstep(-0.55, -0.1, z)
    const part = comb.part * (0.4 + 0.6 * front)
    const side = Math.max(-1, Math.min(1, (x - part) * 7)) * comb.sides * top * (0.35 + 0.65 * front)
    const along = (comb.forward * front - 1.3 * (1 - front)) * (0.25 * smoothstep(-0.45, -0.05, y) + 0.75 * top)
    for (let c = 0; c < 3; c++) out[c] = (c === 1 ? -1 : 0) + axes[0][c] * side + axes[2][c] * along
    const d = out[0] * n[0] + out[1] * n[1] + out[2] * n[2]
    for (let c = 0; c < 3; c++) out[c] -= d * n[c]
    return out
  }

  /**
   * Reads from the outline how far the hair stands off the skin. A photo shows this only along one line around the
   * head, so the same profile is carried on towards the camera and away from it, the way hair has one volume from
   * front to back.
   */
  measureLift(view: PhotoHair, field: BodyField, nearest: number): void {
    const { size, camera, mask } = view
    const { axes, shift, skull } = this
    const middle = [0, 1, 2].map((c) => shift[c] + axes[0][c] * skull.center[0] + axes[1][c] * skull.center[1] + axes[2][c] * skull.center[2])
    const q: Vec3 = [0, 0, 0]
    const near = { gap: 0 }
    const around: number[][] = Array.from({ length: RIM }, () => [])
    const high: number[] = []
    let [all, hanging, piles] = [0, 0, 0]
    for (let y = 0; y < size; y += 2)
      for (let x = 0; x < size; x += 2) {
        if (mask.data[y * size + x] < 0.5) continue
        const d = view.approach(field, x + 0.5, y + 0.5, nearest, nearest + 0.5, near)
        const p = [((x + 0.5 - camera.cx) / camera.focal) * d, ((camera.cy - y - 0.5) / camera.focal) * d]
        const l = this.place(p[0], p[1], -d, q)
        all++
        if (l > 1.6) hanging++
        if (near.gap > HIGH_UP && q[1] / l > 0.25) piles++
        if (near.gap < 0.001 || near.gap > 0.12 || q[1] / l < -0.35) continue
        const turn = Math.atan2(p[1] - middle[1], p[0] - middle[0]) / (2 * Math.PI) + 1
        around[Math.floor(turn * RIM) % RIM].push(near.gap)
        if (q[1] / l > 0) high.push(near.gap)
      }
    this.piled = piles * (2 * (shift[2] / -camera.focal)) ** 2
    // The outline covers a rim of hair, so its outer part tells the height.
    this.height = high.length > 12 ? percentile(high, 0.8) : 0.002
    if (hanging > HANGS * all) this.height = Math.max(this.height, SLEEK)
    // The outermost hairs are strays. Where no hair passes the outline of the head it lies close.
    let rim = around.map((list, i) => (list.length > 3 ? Math.min(0.07, percentile(list, 0.88)) : i / RIM > 0.5 ? Math.min(this.height * 0.6, 0.012) : 0.002))
    for (let round = 0; round < 3; round++) rim = rim.map((v, i) => (rim[(i + RIM - 1) % RIM] + 2 * v + rim[(i + 1) % RIM]) / 4)
    // Clipped sides and high hair on top belong to one shape: away from the outline each height above the ears keeps the hair that
    // the outline shows at that height, or the crown would be a crest between a low front and a low back
    const mean = (from: number, to: number) => rim.slice(Math.round(RIM * from), Math.round(RIM * to)).reduce((a, b, _, list) => a + b / list.length, 0)
    const crown = mean(0.16, 0.34)
    const sides = mean(0.07, 0.43)
    for (let y = 0; y < UP; y++)
      for (let x = 0; x < AROUND; x++) {
        const turn = ((x + 0.5) / AROUND) * 2 * Math.PI
        const rise = ((y + 0.5) / UP - 0.5) * Math.PI
        const d = [Math.sin(turn) * Math.cos(rise) * skull.radii[0], Math.sin(rise) * skull.radii[1], Math.cos(turn) * Math.cos(rise) * skull.radii[2]]
        const c = [0, 1, 2].map((k) => axes[0][k] * d[0] + axes[1][k] * d[1] + axes[2][k] * d[2])
        const flat = Math.hypot(c[0], c[1]) / (Math.hypot(c[0], c[1], c[2]) || 1)
        const at = (Math.atan2(c[1], c[0]) / (2 * Math.PI) + 1) * RIM - 0.5
        const i = Math.floor(at)
        const side = rim[i % RIM] + (rim[(i + 1) % RIM] - rim[i % RIM]) * (at - i)
        // the nape is cut closer than the crown
        const low = 1 - 0.55 * smoothstep(0.1, -0.6, Math.sin(rise))
        const pole = lerp(sides * 0.85, Math.max(crown, sides * 0.85), smoothstep(0.2, 0.75, Math.sin(rise)))
        // towards the camera it lies flatter, otherwise it would stand over the face like a visor
        const deep = c[2] > 0 ? Math.min(pole, 0.8 * pole + 0.003) * low : pole * low
        // at the hairline of the forehead every hair starts from the skin
        const s = Math.hypot(d[0], d[1], d[2]) || 1
        const brow = smoothstep(0.35, 0.7, d[2] / s) * (1 - smoothstep(0.55, 0.9, d[1] / s))
        // behind the outline the hair keeps its height for a while, or a crest would stand on the crown
        const reach = c[2] > 0 ? flat * flat : smoothstep(0.05, 0.85, flat)
        this.lift.data[y * AROUND + x] = (deep + (side - deep) * reach) * (1 - 0.5 * brow)
      }
  }

  liftAt(q: Vec3): number {
    const l = Math.hypot(q[0], q[1], q[2]) || 1
    // hair that is tied lies close where it comes together
    const flat = this.knot ? 0.45 + 0.55 * smoothstep(0.92, 0.3, (q[0] * this.knot[0] + q[1] * this.knot[1] + q[2] * this.knot[2]) / l) : 1
    const u = ((Math.atan2(q[0], q[2]) / (2 * Math.PI) + 1) % 1) * AROUND - 0.5
    const v = Math.min(UP - 1.001, Math.max(0, (0.5 + Math.asin(Math.max(-1, Math.min(1, q[1] / l))) / Math.PI) * UP - 0.5))
    const x0 = Math.floor(u)
    const y0 = Math.floor(v)
    const tx = u - x0
    const ty = v - y0
    const at = (x: number, y: number) => this.lift.data[y * AROUND + ((x + AROUND) % AROUND)]
    const least = Math.max(0.001, this.height * 0.2)
    // hair that is tied does not bulge at the nape either: it goes up from there
    const nape = this.knot ? 1 - 0.7 * smoothstep(0.15, -0.35, q[1] / l) * smoothstep(0.1, -0.35, q[2] / l) : 1
    return Math.max(least, nape * flat * ((at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty))
  }

  /** Finds the way of combing that best explains the lines in the photo, and turns it into expected directions. Braids run `back` from the hairline. */
  readComb(view: PhotoHair, field: BodyField, fringe: number, back = false): Float32Array {
    const { size, camera, depth, mask, lines } = view
    interface Spot { i: number; q: Vec3; n: Vec3; on: number }
    const spots: Spot[] = []
    const n: Vec3 = [0, 0, 0]
    for (let y = 1; y < size - 1; y++)
      for (let x = 1; x < size - 1; x++) {
        const i = y * size + x
        if (mask.data[i] < 0.3) continue
        const d = depth.data[i]
        const p = [((x + 0.5 - camera.cx) / camera.focal) * d, ((camera.cy - y - 0.5) / camera.focal) * d, -d]
        const q: Vec3 = [0, 0, 0]
        const l = this.place(p[0], p[1], p[2], q)
        field.away(p[0], p[1], p[2], n)
        spots.push({ i, q, n: [n[0], n[1], n[2]], on: (1 - smoothstep(1.35, 1.7, l)) * smoothstep(-0.75, -0.2, q[1] / l) })
      }
    const t: Vec3 = [0, 0, 0]
    let best = -Infinity
    const try1 = (comb: Comb, bonus: number) => {
      let score = 0
      let total = 0
      for (let k = 0; k < spots.length; k += 5) {
        const { i, q, n: normal, on } = spots[k]
        if (on < 0.3) continue
        this.fall(q, normal, comb, t)
        const l3 = Math.hypot(t[0], t[1], t[2]) || 1
        const l2 = Math.hypot(t[0], t[1])
        const c = lines.data[i * 2]
        const s = lines.data[i * 2 + 1]
        const clear = Math.hypot(c, s)
        if (l2 < 1e-6 || clear < 0.15) continue
        // cosine of twice the angle between line and direction
        const cos = (c * (t[0] * t[0] - t[1] * t[1]) + s * -2 * t[0] * t[1]) / (l2 * l2)
        // partings differ only on top, the sides fall down for all of them
        const w = (l2 / l3) * (0.25 + 2 * smoothstep(0.45, 0.8, q[1] / Math.hypot(q[0], q[1], q[2])))
        score += cos * w
        total += clear * w
      }
      const value = (total ? score / total : 0) + bonus
      if (value > best) {
        best = value
        this.comb = comb
      }
    }
    let clear = 0
    let sure = 0
    for (const { i, on } of spots)
      if (on > 0.5 && view.edge.data[i] > 3) {
        clear += Math.hypot(lines.data[i * 2], lines.data[i * 2 + 1])
        sure++
      }
    this.mess = sure > 50 ? 1 - smoothstep(0.35, 0.65, clear / sure) : 0
    // the parting of braids does not show in their lines
    if (back) for (const sides of [0.3, 0.8]) for (const forward of [-4, -2.5]) try1({ part: 0, sides, forward }, 0)
    const parts = back ? [] : Array.from({ length: 19 }, (_, i) => (i - 9) / 12)
    for (const part of parts) for (const forward of [-0.7, 0, 0.5]) try1({ part, sides: 1.6, forward }, -0.01 * Math.abs(part) - (forward > 0 ? 0.08 * (1 - fringe) : 0))
    if (!back) for (const part of [-3, 3]) for (const forward of [-1, 0, 1]) try1({ part, sides: 1.2, forward }, -0.06)
    try1({ part: 0, sides: 0, forward: -2 }, -0.04)
    if (!back) try1({ part: 0, sides: 0.2, forward: 2 }, fringe > 0.5 ? 0 : -0.12)
    const prior = new Float32Array(size * size * 2)
    for (const { i, q, n: normal, on } of spots) {
      this.fall(q, normal, this.comb, t)
      const l = Math.hypot(t[0], t[1], t[2]) || 1
      let x = (t[0] / l) * on
      let y = (-t[1] / l) * on + 0.7 * (1 - on)
      const m = Math.hypot(x, y)
      if (m > 1) {
        x /= m
        y /= m
      }
      prior[i * 2] = x * 0.8
      prior[i * 2 + 1] = y * 0.8
    }
    return prior
  }
}
