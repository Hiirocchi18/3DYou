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
import { HAIR_BONES, HANG, hairWeights, type HairLevels } from './skin'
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
  private fresh = true
  private calm = 0
  private readonly q = new Float32Array(3)
  private readonly n: Vec3 = [0, 0, 0]

  /** `guides` are strands at rest with POINTS points each. */
  constructor(
    guides: Float32Array,
    levels: HairLevels,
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

  /** Puts the hair back into its groomed shape at the next update. */
  reset(): void {
    this.fresh = true
  }

  /** `skin` holds the avatar's skin matrices. Returns true when `offsets` changed. */
  update(dt: number, skin: Float32Array): boolean {
    if (!this.count) return false
    const turned = this.turned(skin)
    // a new clip or a jump of the whole avatar must not whip the hair
    if (this.fresh || turned > 0.45) {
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
    const steps = clamp(Math.ceil(Math.min(dt, 0.1) / STEP), 1, 6)
    const h = Math.min(dt, 0.1) / steps
    let fastest = 0
    for (let s = 1; s <= steps; s++) fastest = this.step(h, s / steps, skin)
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

  /** Lays the hair where the skeleton carries it, outside the body. */
  private settle(skin: Float32Array): void {
    const { now, goal, last, goalBefore, count } = this
    this.pose(skin)
    now.set(goal)
    for (let k = 0; k < count * NODES; k++) {
      if (k % NODES === 0) continue
      this.tighten(k)
      if (k % NODES > 1) this.collide(k, skin)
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
      // loose hair points down whichever way the body leans, and only turns with it
      const h = first ? 0 : HANG * (1 - weights[k * 3])
      if (h) {
        const l = Math.hypot(ox, oz) || 1
        dx += h * ((oz * sx + ox * sz) / l - dx)
        dy += h * (sy - dy)
        dz += h * ((oz * sz - ox * sx) / l - dz)
      }
      // Long hair is not fixed to the back: every piece only turns with it, and the whole length slides along.
      const l = first ? 0 : spans[k] / (Math.hypot(dx, dy, dz) || 1)
      goal[k * 3] = first ? px : goal[k * 3 - 3] + dx * l
      goal[k * 3 + 1] = first ? py : goal[k * 3 - 2] + dy * l
      goal[k * 3 + 2] = first ? pz : goal[k * 3 - 1] + dz * l
      const g = GRAVITY * (1 - h)
      pull[k * 3] = g * gx
      pull[k * 3 + 1] = g * (gy - 1)
      pull[k * 3 + 2] = g * gz
    }
  }

  private step(h: number, t: number, skin: Float32Array): number {
    const { now, last, goal, goalBefore, pull, stiff, count } = this
    const drag = Math.exp(-3.2 * h)
    let fastest = 0
    for (let g = 0; g < count; g++)
      for (let i = 0; i < NODES; i++) {
        const k = g * NODES + i
        const o = k * 3
        const [rx, ry, rz] = [goalBefore[o] + (goal[o] - goalBefore[o]) * t, goalBefore[o + 1] + (goal[o + 1] - goalBefore[o + 1]) * t, goalBefore[o + 2] + (goal[o + 2] - goalBefore[o + 2]) * t]
        const [x, y, z] = [now[o], now[o + 1], now[o + 2]]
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
        if (i > 1) this.collide(k, skin)
        last[o] = x
        last[o + 1] = y
        last[o + 2] = z
        const v = Math.abs(now[o] - x) + Math.abs(now[o + 1] - y) + Math.abs(now[o + 2] - z)
        if (v > fastest) fastest = v
      }
    return fastest / h
  }

  /** Keeps a point outside the head, and outside neck and shoulders, each where its own bone has carried it. */
  private collide(k: number, skin: Float32Array): void {
    const { now, q, n, field, weights } = this
    const o = k * 3
    for (const bone of [BONE.head, BONE.spine_03]) {
      const upper = bone === BONE.head
      // near the neck the two parts would disagree about where the skin is
      if (upper ? weights[o] < 0.35 : weights[o] > 0.75) continue
      const m = bone * 16
      const [x, y, z] = [now[o] - skin[m + 12], now[o + 1] - skin[m + 13], now[o + 2] - skin[m + 14]]
      q[0] = skin[m] * x + skin[m + 1] * y + skin[m + 2] * z
      q[1] = skin[m + 4] * x + skin[m + 5] * y + skin[m + 6] * z
      q[2] = skin[m + 8] * x + skin[m + 9] * y + skin[m + 10] * z
      const d = field.at(q[0], q[1], q[2])
      const worn = upper || !this.cloth ? 0 : this.cloth.at(q[0], q[1], q[2])
      const goal = Math.min(GAP + worn, this.clear[k])
      if (d >= goal) continue
      field.away(q[0], q[1], q[2], n)
      const s = Math.min(0.02, goal - d)
      now[o] += (skin[m] * n[0] + skin[m + 4] * n[1] + skin[m + 8] * n[2]) * s
      now[o + 1] += (skin[m + 1] * n[0] + skin[m + 5] * n[1] + skin[m + 9] * n[2]) * s
      now[o + 2] += (skin[m + 2] * n[0] + skin[m + 6] * n[1] + skin[m + 10] * n[2]) * s
    }
  }

  /** Offsets at the strand points, on a smooth curve through the moving points. */
  private write(): void {
    const { now, carried, offsets, count } = this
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
          offsets[o + k] = Math.abs(v) < 1e-6 ? 0 : v
        }
      }
  }
}
