/**
 * Leads single strands through the space of the photo's camera: from the scalp along the lines in the photo, the way
 * the hair is combed and its outer surface; and from hair pixels that nothing covers yet back to the scalp.
 */
import { samplePlane } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { Scene } from './fromPhoto'
import type { Cut } from './photoCut'
import type { PhotoHair } from './photoView'
import { aboveHairline, onScalp, taper, type Random, type Roots } from './scalp'
import { POINTS, shuffled } from './strands'
import { UNDER } from './tied'

/** Most steps of one way; a strand from a hair pixel has two. */
export const MAX_STEPS = 220
/** Distance from the middle of the head, in head sizes, from which on hair hangs that is tied otherwise. */
const HANGS = 1.45

/**
 * Cuts a path where it would lie in front of something that the photo shows uncovered. Returns the new number of
 * points, 0 when little would be left.
 */
export function trim(scene: Scene, line: Float32Array, count: number, long: boolean): number {
  const px = [0, 0]
  const { head, field } = scene
  const q: Vec3 = [0, 0, 0]
  const n: Vec3 = [0, 0, 0]
  let along = 0
  let bare = 0
  let last = count
  let gone = 0
  for (let i = 1; i < count; i++) {
    const [x, y, z] = [line[i * 3], line[i * 3 + 1], line[i * 3 + 2]]
    const step = Math.hypot(x - line[i * 3 - 3], y - line[i * 3 - 2], z - line[i * 3 - 1])
    along += step
    if (along < 0.008) continue
    // the photo shows the far temple only as an outline, so hair there must not run over the face
    const l = head.place(x, y, z, q)
    if (l < 1.5 && q[1] / l > -0.75 && q[2] / l > 0.12 && aboveHairline(q[0] / l, q[1] / l, q[2] / l) < -0.1) {
      field.away(x, y, z, n)
      // long hair of the hidden temple is led back to the ear later, cut here it would stay as a tuft
      if (-(n[0] * x + n[1] * y + n[2] * z) / Math.hypot(x, y, z) < 0.4) {
        const hidden = long && isHidden(scene, x, y, z, px)
        if (!(long && besideFace(scene, x, y, z, px)) && !(hidden && q[1] < 0.45)) return i > 3 && !(hidden && along < TUFT) ? i : 0
      }
    }
    for (const view of scene.views) {
      const d = view.project(x, y, z, px)
      if (!view.covers(px[0], px[1])) continue
      const front = view.nearest(view.front, px[0], px[1])
      if (samplePlane(view.mask, px[0], px[1]) < 0.2 && samplePlane(view.edge, px[0], px[1]) < (front <= 0 ? -9 : -2.5) && (front <= 0 || front > d - 0.004) && !onScalp(head, field, x, y, z, q)) {
        if (!bare) last = i
        bare += step
        gone += step
      } else if (bare < 0.012) bare = 0
      break
    }
    if (bare > 0.012) return along - bare > 0.4 * along && last > 3 ? last : 0
  }
  return gone > along * 0.3 ? 0 : count
}

/**
 * Whether hair at the edge of the face also covers the skin next to it, as hair does that hangs in front
 * of the ears, or belongs to a broad lock beside it.
 */
function besideFace({ views, input }: Scene, x: number, y: number, z: number, px: number[]): boolean {
  const [view] = views
  view.project(input.posed[881 * 3], y, z, px)
  const middle = px[0]
  view.project(x, y, z, px)
  const inwards = Math.sign(middle - px[0])
  const hair = (by: number) => !view.covers(px[0] + by * inwards, px[1]) || samplePlane(view.mask, px[0] + by * inwards, px[1]) > 0.4
  return hair(7) || (hair(-5) && hair(-10))
}

/** Metres below which what is left of a long strand is a tuft. */
const TUFT = 0.05

/** Whether the head itself hides a point from the camera. */
function isHidden({ views: [view] }: Scene, x: number, y: number, z: number, px: number[]): boolean {
  const d = view.project(x, y, z, px)
  const front = view.covers(px[0], px[1]) ? view.nearest(view.front, px[0], px[1]) : 0
  return front > 0 && front < d - 0.012
}

/** Lowers single locks that stand above the height of the hair around them. */
export function lowerPeaks(scene: Scene, positions: Float32Array, slack = 0.001): void {
  const { head, field } = scene
  const q: Vec3 = [0, 0, 0]
  const n: Vec3 = [0, 0, 0]
  for (let o = 0; o < positions.length; o += 3) {
    const [x, y, z] = [positions[o], positions[o + 1], positions[o + 2]]
    const l = head.place(x, y, z, q)
    if (q[1] / l < 0.35) continue
    const most = head.liftAt(q) + slack
    const h = field.at(x, y, z)
    if (h <= most) continue
    field.away(x, y, z, n)
    const down = Math.min(h - most, 0.015) * 0.8 * smoothstep(0.35, 0.75, q[1] / l)
    for (let c = 0; c < 3; c++) positions[o + c] -= n[c] * down
  }
}

/** Whether a path leaves the head much further than the hair in the photo does. */
export function strays(scene: Scene, line: Float32Array, count: number): boolean {
  const { head, field } = scene
  const q: Vec3 = [0, 0, 0]
  for (let i = 0; i < count; i += 3) {
    const [x, y, z] = [line[i * 3], line[i * 3 + 1], line[i * 3 + 2]]
    const l = head.place(x, y, z, q)
    if (q[1] / l > -0.1 && field.at(x, y, z) > head.liftAt(q) * 1.4 + 0.01) return true
  }
  return false
}

/** Leads single strands through space. */
export class Tracer {
  private readonly q: Vec3 = [0, 0, 0]
  private readonly n: Vec3 = [0, 0, 0]
  private readonly t: Vec3 = [0, 0, 0]
  private readonly px = [0, 0]
  private readonly scene: Scene
  readonly cut: Cut
  private readonly shoulder: number
  /** Where hair hangs that lies on the back. */
  private readonly nape: Vec3
  /** 1 for hair that stands on its own, as short curls and coils do, 0 for hair that lies the way it is combed. */
  private readonly stand: number
  /** How closely nape and the skin behind the ears are cut: 1 when the photo shows short sides, 0 when hair covers the ears. */
  private readonly faded: number

  constructor(scene: Scene, cut: Cut, stand = 0) {
    this.scene = scene
    this.cut = cut
    this.stand = cut.long ? 0 : stand
    const { head } = scene
    this.faded = cut.long || head.knot ? 0 : 1 - smoothstep(0.018, 0.03, Math.min(head.liftAt([1, 0, 0.1]), head.liftAt([-1, 0, 0.1])))
    const joints = scene.input.model.joints(scene.input.posed)
    this.shoulder = joints.neck_01[1] + 0.05
    this.nape = [joints.neck_01[0], joints.neck_01[1], joints.neck_01[2] - 0.075]
  }

  /** The view that shows a point best; writes its pixel to px. */
  private look(x: number, y: number, z: number): { view: PhotoHair; d: number } | null {
    for (const view of this.scene.views) {
      const d = view.project(x, y, z, this.px)
      if (view.covers(this.px[0], this.px[1])) return { view, d }
    }
    return null
  }

  /** Whether a point so far from the head, in head sizes, belongs to hair that hangs loose beside tied hair. */
  private hangs(l: number): boolean {
    return l > HANGS && this.q[1] < 0
  }

  /** From a root to the tip. Returns the number of points written to `line`. */
  down(roots: Roots, i: number, rand: Random, line: Float32Array): number {
    const { head, field } = this.scene
    const p: Vec3 = [roots.positions[i * 3], roots.positions[i * 3 + 1], roots.positions[i * 3 + 2]]
    const n: Vec3 = [roots.normals[i * 3], roots.normals[i * 3 + 1], roots.normals[i * 3 + 2]]
    head.place(p[0], p[1], p[2], this.q)
    const lift = head.liftAt(this.q)
    const layer = 0.35 + 0.65 * Math.sqrt(rand())
    const { stand } = this
    const cut = 1 - this.faded * (1 - taper(roots.places[i * 3], roots.places[i * 3 + 1], roots.places[i * 3 + 2]))
    // what stands up needs no more length than the hair is high
    const length = this.cut.long ? 1.2 : head.knot ? 0.45 : clamp(lift * lerp(2.8, 1.4, stand) + 0.002, 0.004, 0.16) * (0.7 + 0.5 * rand()) * (0.32 + 0.68 * smoothstep(-0.45, 0.55, this.q[1])) * cut
    const exit = clamp(lift / 0.03, 0.1, 1)
    head.fall(this.q, n, head.comb, this.t)
    const l = Math.hypot(this.t[0], this.t[1], this.t[2]) || 1
    const v: Vec3 = [0, 1, 2].map((c) => n[c] * lerp(exit, 1, stand) + (this.t[c] / l) * (1 - 0.7 * stand) + (rand() - 0.5) * 0.7 * stand) as Vec3
    const start = field.at(p[0], p[1], p[2])
    for (let c = 0; c < 3; c++) p[c] += n[c] * Math.max(0, 0.0004 - start)
    return this.walk(p, v, 1, layer, length, this.cut.end + rand() * rand() * this.cut.ragged - 0.015 + 0.02 * Math.sin(p[0] * 140 + roots.positions[i * 3 + 1] * 60), rand, line, roots.places[i * 3 + 2])
  }

  /** From a visible hair pixel both ways. Returns the number of points, first the scalp end. */
  through(seed: Vec3, roots: Roots, rand: Random, line: Float32Array): { count: number; root: number } {
    const { head } = this.scene
    const up = new Float32Array(MAX_STEPS * 3)
    // a lock that has come loose from tied hair is as long as the photo shows it
    const long = this.cut.long || (!!head.knot && this.hangs(head.place(seed[0], seed[1], seed[2], this.q)))
    let back = this.walk([...seed], [0, 0, 0], -1, 1, long ? 1 : 0.12, -Infinity, rand, up, 1)
    // a way back that turns down again would make a loop
    if (long) {
      let top = 0
      for (let j = 1; j < back; j++) if (up[j * 3 + 1] > up[top * 3 + 1]) top = j
      back = top + 1
    }
    // nearest root to where the way back ends, preferably above it so that the strand comes out from under others
    const e = (back - 1) * 3
    let root = 0
    let least = Infinity
    // a strand that rises to a root beside it would stand off like a handle
    const rise = long ? 0.02 : 0
    for (let k = 0; k < roots.count; k++) {
      const [dx, dy, dz] = [roots.positions[k * 3] - up[e], roots.positions[k * 3 + 1] - up[e + 1], roots.positions[k * 3 + 2] - up[e + 2]]
      const d = dx * dx + dy * dy + dz * dz + (dy < rise ? 6 * (rise - dy) ** 2 : 0)
      if (d < least) {
        least = d
        root = k
      }
    }
    const from: Vec3 = [roots.positions[root * 3], roots.positions[root * 3 + 1], roots.positions[root * 3 + 2]]
    const to: Vec3 = [up[e], up[e + 1], up[e + 2]]
    const reach = Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2])
    // a way back that got lost would need a long detour to the scalp
    if (reach > Math.max(long ? 0.055 : 0.03, head.height * 2.2)) return { count: 0, root }
    let n = 0
    const put = (x: number, y: number, z: number) => {
      line[n * 3] = x
      line[n * 3 + 1] = y
      line[n * 3 + 2] = z
      n++
    }
    // a bow from the root to the strand, leaving along the way hair falls there
    head.place(from[0], from[1], from[2], this.q)
    const normal: Vec3 = [roots.normals[root * 3], roots.normals[root * 3 + 1], roots.normals[root * 3 + 2]]
    head.fall(this.q, normal, head.comb, this.t)
    const l = Math.hypot(this.t[0], this.t[1], this.t[2]) || 1
    const leave = [0, 1, 2].map((c) => (this.t[c] / l) * 0.35 + normal[c] * 0.3)
    const k = Math.max(0, back - 4) * 3
    const arrive = [0, 1, 2].map((c) => to[c] - up[k + c])
    const m = Math.hypot(arrive[0], arrive[1], arrive[2]) || 1
    const steps = Math.min(40, Math.max(2, Math.ceil(reach / 0.004)))
    for (let s = 0; s < steps; s++) {
      const t = s / steps
      const [a, b, c, d] = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3]
      const at = [0, 1, 2].map((j) => a * from[j] + b * (from[j] + leave[j] * reach) + c * (to[j] + (arrive[j] / m) * reach * 0.2) + d * to[j])
      put(at[0], at[1], at[2])
    }
    for (let j = back - 1; j > 0; j--) put(up[j * 3], up[j * 3 + 1], up[j * 3 + 2])
    const rest = new Float32Array(MAX_STEPS * 3)
    const down = this.walk([...seed], [0, 0, 0], 1, 1, long ? 1 : head.knot ? 0.35 : 0.05, Math.min(this.cut.end, seed[1] - 0.02) + rand() * rand() * this.cut.ragged * 0.7 - 0.015, rand, rest, 1)
    // beside the face hair only falls; where the lines in the photo were read upside down it would make a loop
    if (this.cut.long && head.place(seed[0], seed[1], seed[2], this.q) && this.q[1] < 0.2) for (let j = 1; j < down; j++) if (rest[j * 3 + 1] > seed[1] + 0.004) return { count: 0, root }
    for (let j = 0; j < down && n < MAX_STEPS * 2; j++) put(rest[j * 3], rest[j * 3 + 1], rest[j * 3 + 2])
    return { count: n, root }
  }

  /**
   * Follows the hair from p. `way` is 1 towards the tip and -1 towards the root. `layer` is the share of the
   * hair's height this strand likes to keep, `end` the height at which a hidden strand stops, `front` tells
   * whether the root lies on the front half of the head.
   */
  private walk(p: Vec3, v: Vec3, way: 1 | -1, layer: number, length: number, end: number, rand: Random, line: Float32Array, front: number): number {
    const { scene, q, n, t, px, cut } = this
    const { head, field } = scene
    const step = cut.long ? 0.006 : clamp(length / 26, 0.0004, 0.004)
    const drift = rand() * 6.28
    let count = 0
    let inside = 1
    let travelled = 0
    let low = Infinity
    const point = new Float32Array(3)
    while (count < MAX_STEPS) {
      line[count * 3] = p[0]
      line[count * 3 + 1] = p[1]
      line[count * 3 + 2] = p[2]
      count++
      if (travelled >= length) break
      const h = field.at(p[0], p[1], p[2])
      field.away(p[0], p[1], p[2], n)
      const l = head.place(p[0], p[1], p[2], q)
      const lift = head.liftAt(q)
      // hair that is tied goes up from the nape as well, only what has come loose hangs
      const onHead = head.knot ? Math.max(1 - smoothstep(HANGS - 0.2, HANGS, l), smoothstep(0.02, 0.012, h) * smoothstep(-1.5, -1.2, q[1])) : smoothstep(-0.75, -0.25, q[1] / l) * (1 - smoothstep(1.5, 2, l))
      if (way < 0 && h < 0.004 && l < 1.35 && q[1] > -0.5) break
      if (way > 0 && head.knot && l < 1.6 && (q[0] * head.knot[0] + q[1] * head.knot[1] + q[2] * head.knot[2]) / l > Math.cos(UNDER)) break

      // 1. the way hair falls when nothing else is known
      if (onHead > 0) {
        head.fall(q, n, head.comb, t)
        const m = Math.hypot(t[0], t[1], t[2]) || 1
        for (let c = 0; c < 3; c++) t[c] = (t[c] / m) * onHead * way * (1 - 0.75 * this.stand)
      } else t[0] = t[1] = t[2] = 0
      t[1] -= (1 - onHead) * way
      if (onHead < 0.5 && p[1] < this.shoulder + 0.06) {
        // hair that reaches the shoulders goes to the front or to the back, not onto them
        const side = p[0] > this.shoulderX() ? cut.ahead.left : cut.ahead.right
        // once past them it hangs free
        const over = smoothstep(this.shoulder - 0.09, this.shoulder - 0.03, p[1]) * smoothstep(0.06, 0.03, h)
        t[2] += (side && front > 0.1 ? 0.35 : -0.5) * way * (1 - onHead) * over
      }

      // on the way back from a lock beside the waist the roots are up at the nape, not straight above
      if (way < 0 && cut.long && onHead < 0.5 && p[1] < this.shoulder + 0.05) {
        const { nape } = this
        const rise = Math.max(0.05, this.shoulder + 0.09 - p[1])
        const side = nape[0] + Math.sign(p[0] - nape[0]) * Math.min(0.045, Math.abs(p[0] - nape[0]))
        t[0] += clamp((side - p[0]) / rise, -1, 1)
        // first of all out from under the arm
        t[2] += clamp((nape[2] - p[2]) / Math.min(rise, 0.05), -1.5, 1)
      }

      // 2. what the photo shows
      let shown = false
      const seen = this.look(p[0], p[1], p[2])
      if (seen) {
        const { view, d } = seen
        const [u, w] = px
        const mask = samplePlane(view.mask, u, w)
        const surface = view.nearest(view.front, u, w)
        const covered = surface > 0 && surface < d - 0.008 && mask < 0.4
        if (way > 0 && cut.long && mask < 0.4 && p[1] < this.shoulder && (covered || surface <= 0)) this.keepBehind(view, u, w, t)
        shown = !covered && mask > 0.5 && d < surface + 0.04
        if (!covered) {
          const depth = samplePlane(view.depth, u, w)
          const behind = d - depth
          const s = 1 / view.size
          const trust = Math.exp(-((Math.max(0, behind) / 0.018) ** 2)) * smoothstep(0.2, 0.6, mask)
          if (trust > 0.02) {
            const i = Math.min(view.size - 1, w | 0) * view.size + Math.min(view.size - 1, u | 0)
            const fx = view.flow.data[i * 2]
            const fy = view.flow.data[i * 2 + 1]
            const m = Math.hypot(fx, fy)
            if (m > 0.1) {
              const [ax, ay] = [fx / m, fy / m]
              // slope of the measured surface along the line, limited because depth jumps at edges
              const slope = clamp(((samplePlane(view.depth, u + ax * 3, w + ay * 3) - samplePlane(view.depth, u - ax * 3, w - ay * 3)) / 6) * (view.camera.focal / depth), -0.7, 0.7)
              const k = trust * 1.6 * way * Math.min(1, m * 1.5)
              for (let c = 0; c < 3; c++) t[c] *= 1 - 0.75 * trust
              t[0] += ax * k
              t[1] -= ay * k
              t[2] -= slope * k
            }
          }
          // stay behind the visible surface, and near it on the outside
          const deep = behind - (1 - layer) * 0.02
          if (deep < 0) t[2] -= clamp(-deep / 0.006, 0, 2.5)
          else if (trust > 0.3 && layer > 0.8) t[2] += clamp(deep / 0.02, 0, 0.6)
          // come back when leaving the outline
          const e = samplePlane(view.edge, u, w) * s * 384
          inside = e
          if (e < 1.5 && mask < 0.95) {
            const gx = samplePlane(view.edge, u + 2, w) - samplePlane(view.edge, u - 2, w)
            const gy = samplePlane(view.edge, u, w + 2) - samplePlane(view.edge, u, w - 2)
            const g = Math.hypot(gx, gy) || 1
            const k = clamp((1.5 - e) / 4, 0, 1.6)
            t[0] += (gx / g) * k
            t[1] -= (gy / g) * k
          }
          if (way > 0 && e < -1 && cut.long && p[1] < this.shoulder + 0.12) {
            // at the edge of a shoulder the hair goes on behind it, over the background it ends
            const past = d - surface
            if (surface > 0 && past > -0.07 && mask < 0.4) {
              if (past < 0.006) v[2] -= 0.5
              const back = clamp(0.006 - past, 0, 0.0035)
              p[0] += (p[0] / d) * back
              p[1] += (p[1] / d) * back
              p[2] -= back
            } else if (e < -3) break
          }
          if (way > 0 && e < -4 && !cut.long && (travelled > length * 0.3 || (head.knot && this.hangs(l)))) break
          if (way < 0 && e < -5 && !(cut.long && p[1] < this.shoulder && samplePlane(view.screen, u, w) * s * 384 > -14)) break
        } else inside = 1
      }

      // 3. the outer surface of the hair
      if (onHead > 0) {
        const goal = way > 0 ? lift * layer * (1 - Math.exp(-(travelled + 0.004) / clamp(lift, 0.004, 0.03))) : Math.max(0, h - 0.004)
        const k = clamp((goal - h) / Math.max(0.003, lift * 0.3), -1.2, 1.2) * onHead
        for (let c = 0; c < 3; c++) t[c] += n[c] * k
      }
      // 4. a little life of its own
      const wander = 0.06
      t[0] += Math.sin(drift + travelled * 55) * wander
      t[2] += Math.cos(drift * 1.7 + travelled * 43) * wander

      const keep = count === 1 && way < 0 ? 0 : cut.long ? 1.5 : 2.2
      let size = 0
      for (let c = 0; c < 3; c++) {
        v[c] = v[c] * keep + t[c]
        size += v[c] * v[c]
      }
      size = Math.sqrt(size) || 1
      for (let c = 0; c < 3; c++) {
        v[c] /= size
        point[c] = p[c] + v[c] * step
      }
      // below the neck there are clothes between the skin and the hair
      const margin = 0.0015 + (cut.long ? 0.022 * (1 - smoothstep(this.shoulder, this.shoulder + 0.09, point[1])) : 0)
      if (onHead > 0.5 && way > 0) {
        // hair keeps its height by itself: it is stiff, and what lies below holds it up
        const goal = lift * layer * (1 - Math.exp(-(travelled + step) / clamp(lift * (0.6 + 0.6 * smoothstep(0.018, 0.035, lift)), 0.003, 0.06)))
        const off = clamp((goal - field.at(point[0], point[1], point[2])) * 0.3, -step, step * 1.5) * onHead
        for (let c = 0; c < 3; c++) point[c] += n[c] * off
      }
      // room for clothes opens step by step, a strand that jumps aside would fold
      const room = Math.max(0.0015, field.at(point[0], point[1], point[2]) + step * 0.6)
      field[way < 0 && cut.long && point[1] < this.shoulder ? 'pushBack' : 'push'](point, 0, Math.min(margin, room, 0.0004 + travelled * 0.2))
      for (let c = 0; c < 3; c++) p[c] = point[c]
      travelled += step
      // the ends lie down on the shoulders, they do not climb over them
      low = Math.min(low, p[1])
      if (way > 0 && cut.long && onHead < 0.2 && p[1] > low + 0.02) break
      // a natural edge is a shallow bow, lower in the middle; where the photo shows more hair it goes on
      if (!shown && cut.long && travelled > 0.03 && p[1] < end + 0.8 * (p[0] - this.shoulderX()) ** 2) break
    }
    void inside
    return count
  }

  /** Hair behind the back does not show beside it unless the photo shows it there, so it turns inwards at the outline. */
  private keepBehind(view: PhotoHair, u: number, w: number, t: Vec3): void {
    const { screen } = view
    const s = 512 / view.size
    const e = samplePlane(screen, u, w) * s
    if (e > 4) return
    const r = 3 / s
    const gx = samplePlane(screen, u + r, w) - samplePlane(screen, u - r, w)
    const gy = samplePlane(screen, u, w + r) - samplePlane(screen, u, w - r)
    const g = Math.hypot(gx, gy) || 1
    const k = clamp((4 - e) / 3, 0, 1.5)
    t[0] += (gx / g) * k
    // it never climbs, it only moves aside
    t[1] -= Math.max(0, gy / g) * k
  }

  private shoulderX(): number {
    return this.scene.head.skull.center[0] + this.neckX
  }
  private get neckX(): number {
    return this.neck ??= this.scene.input.model.joints(this.scene.input.posed).neck_01[0]
  }
  private neck: number | undefined
}

/** Finds hair pixels that no strand covers and grows strands through them. */
export function fillGaps(scene: Scene, tracer: Tracer, roots: Roots, guides: number[], line: Float32Array, keep: (count: number, root: number) => void, rand: Random, most: number, goals: readonly number[], width = 0.0028): void {
  const px = [0, 0]
  let budget = most
  for (const [k, view] of scene.views.entries()) {
    const { size, mask, depth, camera } = view
    const paint = new Float32Array(size * size)
    // one tuft paints a disc of about its own width, or with width 0 only the pixels it certainly covers
    const brush = width ? Math.max(1, Math.round(((width / 2) * camera.focal) / depthOf(scene))) : 0
    const draw = (from: number) => {
      for (let s = from; s < guides.length / (POINTS * 3); s++)
        for (let j = 1; j < POINTS; j++) {
          const a = (s * POINTS + j) * 3
          const da = view.project(guides[a], guides[a + 1], guides[a + 2], px)
          const [ax, ay] = px
          view.project(guides[a - 3], guides[a - 2], guides[a - 1], px)
          if (!view.covers(ax, ay, 1) || da > samplePlane(depth, ax, ay) + 0.03) continue
          const m = Math.max(1, Math.ceil(Math.hypot(px[0] - ax, px[1] - ay)))
          for (let e = 0; e < m; e++) {
            const x = Math.round(ax + ((px[0] - ax) * e) / m)
            const y = Math.round(ay + ((px[1] - ay) * e) / m)
            for (let dy = -brush; dy <= brush; dy++) for (let dx = -brush; dx <= brush; dx++) if (view.covers(x + dx, y + dy, 0)) paint[(y + dy) * size + x + dx] += 1
          }
        }
    }
    draw(0)
    const order = shuffled(size * size, 5)
    for (const goal of goals) {
      for (const i of order) {
        if (budget <= 0) return
        if (mask.data[i] < 0.5 || paint[i] >= goal) continue
        const x = i % size
        const y = (i - x) / size
        const d = depth.data[i]
        const seed: Vec3 = [((x + 0.5 - camera.cx) / camera.focal) * d, ((camera.cy - y - 0.5) / camera.focal) * d, -d - 0.002 * rand()]
        if (k === 1) {
          scene.views[0].project(seed[0], seed[1], seed[2], px)
          if (scene.views[0].covers(px[0], px[1])) continue
        }
        const before = guides.length / (POINTS * 3)
        const { count, root } = tracer.through(seed, roots, rand, line)
        keep(trim(scene, line, count, tracer.cut.long), root)
        draw(before)
        budget--
      }
    }
  }
}

const depthOf = (scene: Scene) => -scene.input.posed[881 * 3 + 2]
