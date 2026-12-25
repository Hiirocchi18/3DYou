/**
 * Movement of a few hundred guides. The groomed shape, carried by the skeleton, is the rest state: the guides only
 * store how far they are away from it. Gravity is already part of the groom, so only its change counts when the head
 * tilts. Therefore hair that is not disturbed does not move at all.
 */
import type { ClothLayer } from './cloth'
import { BONE } from '@/body/skeleton'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { BodyField } from './field'
import { carry, HAIR_BONES, HANG, hairWeights, poseStrands, type HairLevels } from './skin'
import { POINTS } from './strands'

/** Moving points per guide. The view reads smooth curves through them. */
const NODES = 12
const STEP = 1 / 90
/** Share of gravity that a tilted head adds, in m/s2. The full value ruins a hairstyle, since strands hold on to each other. */
const GRAVITY = 9.81 * 0.35
/** Share of the pull along a strand that slows the point above it. */
const REACTION = 0.9
/** Hair may come this close to the skin, unless the groom puts it closer. */
const GAP = 0.004
/** How fast every piece turns back to its direction in the groom, per second. Without it hair crumples up on a shoulder in its way. */
const SHAPE = 30
/** Share of that turn that gives a point no speed. */
const STILL = 0.8
/** Seconds after which hair begins anew: the window was hidden, and nobody saw what the hair did meanwhile. */
const LONG = 0.4
/** Fastest swing against the groom in m/s. Faster hair is an error of the simulation, not a movement. */
const SWING = 3
/** Metres per second that no head moves. Faster means that another pose was set, which must not whip the hair either. */
const JUMP = 5

/** The two bones that hair collides with, and the change of their directions over which the pose of the photo is left behind. */
const HAIR_NEAR = [BONE.head, BONE.spine_03]
const ALIKE = [0.04, 0.35]

export class HairSim {
  readonly count: number
  /** Per guide and strand point: offset from the skinned groom in metres. */
  readonly offsets: Float32Array<ArrayBuffer>
  /** False while nothing moves and the offsets did not change. */
  awake = false
  private readonly rest: Float32Array
  private readonly along: Float32Array
  private readonly weights: Float32Array
  private readonly stiff: Float32Array
  private readonly spans: Float32Array
  private readonly clear: Float32Array
  private readonly now: Float32Array
  private readonly last: Float32Array
  private readonly goal: Float32Array
  private readonly goalBefore: Float32Array
  /** Where the vertex shader puts the points without offsets. */
  private readonly carried: Float32Array
  private readonly pull: Float32Array
  private readonly seen = new Float32Array(HAIR_BONES.length * 16)
  /** The pose of the photo, how much deeper than allowed each point lies there below head and shoulders, and what the offsets lack there. */
  private known: { skin: Float32Array; deep: Float32Array; right: Float32Array } | null = null
  /** 1 in the pose of the photo, 0 in one that has nothing to do with it. */
  private near = 0
  private fresh = true
  private calm = 0
  private readonly q = new Float32Array(3)
  private readonly n: Vec3 = [0, 0, 0]
  private readonly before: Vec3 = [0, 0, 0]

  /** `guides` are strands at rest with POINTS points each. */
  constructor(
    private readonly guides: Float32Array,
    private readonly levels: HairLevels,
    private readonly field: BodyField,
    private readonly cloth: ClothLayer | null = null,
  ) {
    this.count = guides.length / (POINTS * 3)
    const nodes = this.count * NODES
    this.offsets = new Float32Array(this.count * POINTS * 4)
    this.rest = new Float32Array(nodes * 3)
    this.along = new Float32Array(nodes)
    this.weights = new Float32Array(nodes * 3)
    this.stiff = new Float32Array(nodes)
    this.spans = new Float32Array(nodes)
    this.clear = new Float32Array(nodes)
    this.now = new Float32Array(nodes * 3)
    this.last = new Float32Array(nodes * 3)
    this.goal = new Float32Array(nodes * 3)
    this.goalBefore = new Float32Array(nodes * 3)
    this.carried = new Float32Array(nodes * 3)
    this.pull = new Float32Array(nodes * 3)
    const w = [1, 0, 0]
    for (let g = 0; g < this.count; g++) {
      let arc = 0
      for (let i = 0; i < NODES; i++) {
        const k = g * NODES + i
        const f = (i * (POINTS - 1)) / (NODES - 1)
        const j = Math.min(POINTS - 2, f | 0)
        for (let c = 0; c < 3; c++) {
          const a = guides[(g * POINTS + j) * 3 + c]
          this.rest[k * 3 + c] = a + (guides[(g * POINTS + j + 1) * 3 + c] - a) * (f - j)
        }
        const [x, y, z] = [this.rest[k * 3], this.rest[k * 3 + 1], this.rest[k * 3 + 2]]
        if (i) {
          this.spans[k] = Math.hypot(x - this.rest[k * 3 - 3], y - this.rest[k * 3 - 2], z - this.rest[k * 3 - 1])
          arc += this.spans[k]
        }
        this.along[k] = arc
        hairWeights(levels, y, arc, w)
        this.weights.set(w, k * 3)
        this.clear[k] = field.at(x, y, z)
        // the first centimetres stand by themselves, long ends swing slowly
        const omega = 60 + (8.5 - 60) * smoothstep(0, 0.2, arc) ** 0.5
        this.stiff[k] = omega * omega
      }
    }
  }

  /**
   * Hair that was measured in a photo lies right in the pose of that photo, however the shoulders stand there: this simulation only
   * knows shoulders that move with the upper back as one, and would push it out of raised ones. Takes the skin matrices of that pose.
   */
  know(skin: Float32Array): void {
    const deep = new Float32Array(this.count * NODES * 2)
    const right = new Float32Array(this.offsets.length)
    this.known = { skin: skin.slice(), deep: deep.slice().fill(1), right }
    this.pose(skin)
    HAIR_NEAR.forEach((bone, b) => { for (let k = 0; k < this.count * NODES; k++) deep[k * 2 + b] = Math.max(0, 1.001 - this.room(this.goal, k, bone, skin)) })
    this.known.deep = deep
    this.settle(skin)
    // a few points per guide cannot follow the bones as closely as the measurement did
    const { guides, levels, offsets } = this
    const exact = poseStrands(levels, guides, POINTS, skin)
    const w = [1, 0, 0]
    let along = 0
    for (let i = 0; i < guides.length / 3; i++) {
      const [x, y, z] = [guides[i * 3], guides[i * 3 + 1], guides[i * 3 + 2]]
      along = i % POINTS ? along + Math.hypot(x - guides[i * 3 - 3], y - guides[i * 3 - 2], z - guides[i * 3 - 1]) : 0
      const at = carry(skin, hairWeights(levels, y, along, w), [x, y, z])
      HAIR_BONES.forEach((bone, b) => { for (let c = 0; c < 3; c++) at[c] += w[b] * skin[bone * 16 + 12 + c] })
      for (let c = 0; c < 3; c++) right[i * 4 + c] = exact[i * 3 + c] - at[c] - offsets[i * 4 + c]
    }
    this.fresh = true
    this.seen.fill(NaN)
  }

  /** Puts the hair back into its groomed shape at the next update. */
  reset(): void {
    this.fresh = true
  }

  /** `skin` holds the avatar's skin matrices. Returns true when `offsets` changed. */
  update(dt: number, skin: Float32Array): boolean {
    if (!this.count) return false
    const turned = this.turned(skin)
    // a new clip, a jump of the whole avatar or a pause must not whip the hair
    if (this.fresh || turned > 0.45 || dt > LONG) {
      this.settle(skin)
      this.fresh = false
      this.calm = 0
      this.awake = true
      return true
    }
    if (turned > 1e-6) this.calm = 0
    else if (this.calm > 20) {
      const was = this.awake
      this.awake = false
      return was
    }
    if (dt <= 0) return false
    this.goalBefore.set(this.goal)
    this.pose(skin)
    if (this.moved() > JUMP * Math.max(dt, 1 / 60)) {
      this.settle(skin)
      this.calm = 0
      this.awake = true
      return true
    }
    const steps = clamp(Math.ceil(Math.min(dt, 0.1) / STEP), 1, 6)
    const h = Math.min(dt, 0.1) / steps
    let fastest = 0
    for (let s = 1; s <= steps; s++) fastest = this.step(h, s / steps, 1 / steps, skin)
    this.calm = fastest < 0.0012 ? this.calm + 1 : 0
    this.write()
    this.awake = true
    return true
  }

  /** Follows the skeleton without movement of its own, for when the physics is off. Returns true on a change. */
  hold(skin: Float32Array): boolean {
    if (!this.count || !this.turned(skin)) return false
    this.settle(skin)
    this.fresh = true
    return true
  }

  /** Largest change of a skin matrix since the last call. */
  private turned(skin: Float32Array): number {
    let most = 0
    HAIR_BONES.forEach((bone, k) => {
      for (let i = 0; i < 16; i++) {
        const v = skin[bone * 16 + i]
        most = Math.max(most, Math.abs(v - this.seen[k * 16 + i]))
        this.seen[k * 16 + i] = v
      }
    })
    return Number.isFinite(most) ? most : 1
  }

  /** Metres that the roots moved in this frame, on average. */
  private moved(): number {
    const { goal, goalBefore, count } = this
    let sum = 0
    for (let g = 0; g < count; g++) {
      const o = g * NODES * 3
      sum += Math.hypot(goal[o] - goalBefore[o], goal[o + 1] - goalBefore[o + 1], goal[o + 2] - goalBefore[o + 2])
    }
    return sum / count
  }

  /** Lays the hair where the skeleton carries it, outside the body. */
  private settle(skin: Float32Array): void {
    const { now, goal, last, goalBefore, count } = this
    this.pose(skin)
    now.set(goal)
    for (let k = 0; k < count * NODES; k++) {
      if (k % NODES === 0) continue
      this.tighten(k)
      if (k % NODES > 1) this.collide(now, k, skin)
    }
    last.set(now)
    goalBefore.set(goal)
    this.write()
  }

  /** Puts a point back at its distance from the one before. */
  private tighten(k: number): void {
    const { now, spans } = this
    const o = k * 3
    const [dx, dy, dz] = [now[o] - now[o - 3], now[o + 1] - now[o - 2], now[o + 2] - now[o - 1]]
    const s = spans[k] / (Math.hypot(dx, dy, dz) || 1)
    now[o] = now[o - 3] + dx * s
    now[o + 1] = now[o - 2] + dy * s
    now[o + 2] = now[o - 1] + dz * s
  }

  /** Carries the groom with the skeleton, and finds how much gravity has turned against it. */
  private pose(skin: Float32Array): void {
    this.near = 0
    if (this.known) {
      let off = 0
      for (const bone of HAIR_NEAR) for (let i = 0; i < 11; i++) if (i % 4 < 3) off = Math.max(off, Math.abs(skin[bone * 16 + i] - this.known.skin[bone * 16 + i]))
      this.near = 1 - smoothstep(ALIKE[0], ALIKE[1], off)
    }
    const { rest, goal, carried, spans, weights, pull, count } = this
    for (let k = 0; k < count * NODES; k++) {
      const [x, y, z] = [rest[k * 3], rest[k * 3 + 1], rest[k * 3 + 2]]
      const first = k % NODES === 0
      const [sx, sy, sz] = first ? [0, 0, 0] : [x - rest[k * 3 - 3], y - rest[k * 3 - 2], z - rest[k * 3 - 1]]
      let [px, py, pz, gx, gy, gz] = [0, 0, 0, 0, 0, 0]
      let [dx, dy, dz, ox, oz] = [0, 0, 0, 0, 0]
      for (let b = 0; b < 3; b++) {
        const w = weights[k * 3 + b]
        if (!w) continue
        const m = HAIR_BONES[b] * 16
        px += w * (skin[m] * x + skin[m + 4] * y + skin[m + 8] * z + skin[m + 12])
        py += w * (skin[m + 1] * x + skin[m + 5] * y + skin[m + 9] * z + skin[m + 13])
        pz += w * (skin[m + 2] * x + skin[m + 6] * y + skin[m + 10] * z + skin[m + 14])
        dx += w * (skin[m] * sx + skin[m + 4] * sy + skin[m + 8] * sz)
        dy += w * (skin[m + 1] * sx + skin[m + 5] * sy + skin[m + 9] * sz)
        dz += w * (skin[m + 2] * sx + skin[m + 6] * sy + skin[m + 10] * sz)
        ox += w * skin[m + 8]
        oz += w * skin[m + 10]
        gx += w * skin[m + 4]
        gy += w * skin[m + 5]
        gz += w * skin[m + 6]
      }
      carried[k * 3] = px
      carried[k * 3 + 1] = py
      carried[k * 3 + 2] = pz
      let h = 0
      if (!first) {
        // loose hair points down whichever way the body leans, and only turns with it
        h = HANG * (1 - weights[k * 3])
        const turn = Math.hypot(ox, oz) || 1
        const [ux, uy, uz] = [(oz * sx + ox * sz) / turn, sy, (oz * sz - ox * sx) / turn]
        const l = spans[k]
        let room = 0
        // on a back that leans forward it lies instead, or it would hang through the body
        if (h) {
          const s = l / (Math.hypot(ux, uy, uz) || 1)
          goal[k * 3] = goal[k * 3 - 3] + ux * s
          goal[k * 3 + 1] = goal[k * 3 - 2] + uy * s
          goal[k * 3 + 2] = goal[k * 3 - 1] + uz * s
          room = this.free(goal, k, skin)
          h *= smoothstep(-0.02, 0, room)
        }
        dx += h * (ux - dx)
        dy += h * (uy - dy)
        dz += h * (uz - dz)
        // Long hair is not fixed to the back: every piece only turns with it, and the whole length slides along.
        const s = l / (Math.hypot(dx, dy, dz) || 1)
        goal[k * 3] = goal[k * 3 - 3] + dx * s
        goal[k * 3 + 1] = goal[k * 3 - 2] + dy * s
        goal[k * 3 + 2] = goal[k * 3 - 1] + dz * s
        // a turned head carries hair into the shoulders: what it is drawn to has to be outside as well, or it never comes to rest
        if (k % NODES > 1 && room < 0.02) this.collide(goal, k, skin)
      } else {
        goal[k * 3] = px
        goal[k * 3 + 1] = py
        goal[k * 3 + 2] = pz
      }
      const g = GRAVITY * (1 - h)
      pull[k * 3] = g * gx
      pull[k * 3 + 1] = g * (gy - 1)
      pull[k * 3 + 2] = g * gz
    }
  }

  /** One step to the part `t` of the frame. A step is `share` of the frame. */
  private step(h: number, t: number, share: number, skin: Float32Array): number {
    const { now, last, goal, goalBefore, pull, stiff, count, before } = this
    const drag = Math.exp(-3.2 * h)
    const most = SWING * h
    const shape = 1 - Math.exp(-SHAPE * h)
    let fastest = 0
    for (let g = 0; g < count; g++)
      for (let i = 0; i < NODES; i++) {
        const k = g * NODES + i
        const o = k * 3
        const [rx, ry, rz] = [goalBefore[o] + (goal[o] - goalBefore[o]) * t, goalBefore[o + 1] + (goal[o + 1] - goalBefore[o + 1]) * t, goalBefore[o + 2] + (goal[o + 2] - goalBefore[o + 2]) * t]
        const [x, y, z] = [now[o], now[o + 1], now[o + 2]]
        const [ex, ey, ez] = [rx - before[0], ry - before[1], rz - before[2]]
        before[0] = rx
        before[1] = ry
        before[2] = rz
        if (i === 0) {
          now[o] = rx
          now[o + 1] = ry
          now[o + 2] = rz
          continue
        }
        // implicit spring: stable for any stiffness
        const a = h * h * stiff[k]
        const f = 1 / (1 + a)
        now[o] = (x + (x - last[o]) * drag + pull[o] * h * h + rx * a) * f
        now[o + 1] = (y + (y - last[o + 1]) * drag + pull[o + 1] * h * h + ry * a) * f
        now[o + 2] = (z + (z - last[o + 2]) * drag + pull[o + 2] * h * h + rz * a) * f
        const [sx, sy, sz] = [(now[o - 3] + ex - now[o]) * shape, (now[o - 2] + ey - now[o + 1]) * shape, (now[o - 1] + ez - now[o + 2]) * shape]
        now[o] += sx
        now[o + 1] += sy
        now[o + 2] += sz
        // hair does not stretch
        const [fx, fy, fz] = [now[o], now[o + 1], now[o + 2]]
        this.tighten(k)
        // The point before does not feel this pull, so it loses speed instead. Otherwise every point would hand
        // more energy down the strand than it got, and long hair would crack like a whip.
        if (i > 1) {
          last[o - 3] += (now[o] - fx) * REACTION
          last[o - 2] += (now[o + 1] - fy) * REACTION
          last[o - 1] += (now[o + 2] - fz) * REACTION
        }
        const [cx, cy, cz] = [now[o], now[o + 1], now[o + 2]]
        if (i > 1) this.collide(now, k, skin)
        const v = Math.abs(now[o] - x) + Math.abs(now[o + 1] - y) + Math.abs(now[o + 2] - z)
        if (v > fastest) fastest = v
        // Skin and clothes stop hair, they do not throw it back: the way out of them is no speed. The same goes for most
        // of the way back into shape, which every point would hand down the strand otherwise.
        last[o] = x + now[o] - cx + sx * STILL
        last[o + 1] = y + now[o + 1] - cy + sy * STILL
        last[o + 2] = z + now[o + 2] - cz + sz * STILL
        const [gx, gy, gz] = [(goal[o] - goalBefore[o]) * share, (goal[o + 1] - goalBefore[o + 1]) * share, (goal[o + 2] - goalBefore[o + 2]) * share]
        const [dx, dy, dz] = [now[o] - last[o] - gx, now[o + 1] - last[o + 1] - gy, now[o + 2] - last[o + 2] - gz]
        const swing = Math.hypot(dx, dy, dz)
        if (swing > most) {
          const f = 1 - most / swing
          last[o] += dx * f
          last[o + 1] += dy * f
          last[o + 2] += dz * f
        }
      }
    return fastest / h
  }

  /** Metres that a point is further out than it has to be, or less, seen from one of the bones. Leaves the place at rest in `q`. */
  private room(p: Float32Array, k: number, bone: number, skin: Float32Array): number {
    const { q, field, near, known } = this
    const [o, m] = [k * 3, bone * 16]
    const spare = near && known ? near * known.deep[k * 2 + (bone === BONE.head ? 0 : 1)] : 0
    const [x, y, z] = [p[o] - skin[m + 12], p[o + 1] - skin[m + 13], p[o + 2] - skin[m + 14]]
    q[0] = skin[m] * x + skin[m + 1] * y + skin[m + 2] * z
    q[1] = skin[m + 4] * x + skin[m + 5] * y + skin[m + 6] * z
    q[2] = skin[m + 8] * x + skin[m + 9] * y + skin[m + 10] * z
    const d = field.at(q[0], q[1], q[2])
    if (d > this.clear[k]) return d - this.clear[k] + spare
    const worn = bone === BONE.head || !this.cloth ? 0 : this.cloth.at(q[0], q[1], q[2])
    return d - Math.min(GAP + worn, this.clear[k]) + spare
  }

  /** The same for all bones that count for this point: near the neck they would disagree about where the skin is. */
  private free(p: Float32Array, k: number, skin: Float32Array): number {
    const w = this.weights[k * 3]
    return Math.min(w < 0.35 ? 1 : this.room(p, k, BONE.head, skin), w > 0.75 ? 1 : this.room(p, k, BONE.spine_03, skin))
  }

  /** Keeps a point outside the head, and outside neck and shoulders, each where its own bone has carried it. */
  private collide(p: Float32Array, k: number, skin: Float32Array): void {
    const w = this.weights[k * 3]
    if (w >= 0.35) this.pushOut(p, k, BONE.head, skin)
    if (w <= 0.75) this.pushOut(p, k, BONE.spine_03, skin)
  }

  private pushOut(p: Float32Array, k: number, bone: number, skin: Float32Array): void {
    const { q, n } = this
    const room = this.room(p, k, bone, skin)
    if (room >= 0) return
    this.field.away(q[0], q[1], q[2], n)
    const s = Math.min(0.02, -room)
    const [o, m] = [k * 3, bone * 16]
    p[o] += (skin[m] * n[0] + skin[m + 4] * n[1] + skin[m + 8] * n[2]) * s
    p[o + 1] += (skin[m + 1] * n[0] + skin[m + 5] * n[1] + skin[m + 9] * n[2]) * s
    p[o + 2] += (skin[m + 2] * n[0] + skin[m + 6] * n[1] + skin[m + 10] * n[2]) * s
  }

  /** Offsets at the strand points, on a smooth curve through the moving points. */
  private write(): void {
    const { now, carried, offsets, count, near } = this
    const right = near && this.known?.right
    for (let g = 0; g < count; g++)
      for (let j = 0; j < POINTS; j++) {
        const f = (j * (NODES - 1)) / (POINTS - 1)
        const i = Math.min(NODES - 2, f | 0)
        const t = f - i
        const b = (g * NODES + i) * 3
        const a = i > 0 ? b - 3 : b
        const c = b + 3
        const d = i < NODES - 2 ? c + 3 : c
        const o = (g * POINTS + j) * 4
        for (let k = 0; k < 3; k++) {
          const [p, q, r, s] = [now[a + k] - carried[a + k], now[b + k] - carried[b + k], now[c + k] - carried[c + k], now[d + k] - carried[d + k]]
          const v = q + 0.5 * t * (r - p + t * (2 * p - 5 * q + 4 * r - s + t * (3 * (q - r) + s - p)))
          offsets[o + k] = (Math.abs(v) < 1e-6 ? 0 : v) + (right ? near * right[o + k] : 0)
        }
      }
  }
}
