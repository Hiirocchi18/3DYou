/**
 * Where hair grows on one person. The usual hairline is moved, direction by direction, to where the photo separates
 * hair from skin; sides that the photo does not show follow the side that it does.
 */
import { samplePlane } from '@/core/image'
import { lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { Scene } from './fromPhoto'
import { aboveHairline, type RootMask } from './scalp'

/** Directions around the head, from the back over the avatar's right side, the face and the left side. */
const BINS = 48
/** Furthest move of the line up and down, as a share of the skull's half height. */
const UP = 0.42
const DOWN = 0.3
const STEP = 0.02

/** Below this share of facing the camera the other side of the head is asked. */
const TURNED = 0.45

export class Hairline {
  /** Height of this person's hairline over the usual one, by direction. */
  private readonly offsets = new Float32Array(BINS)
  private readonly scene: Scene
  private readonly close: boolean
  private readonly px = [0, 0]
  private readonly n: Vec3 = [0, 0, 0]
  private facing = 1
  /** Metres below the measured line where hair in the photo still counts as growing there: long hair has only fallen there. */
  private readonly trust: number

  constructor(scene: Scene) {
    this.scene = scene
    // hair of a few millimetres shows exactly where it grows; longer hair also falls over the skin beside it
    this.close = scene.head.height < 0.008
    this.trust = lerp(0.025, 0.008, smoothstep(0.022, 0.04, scene.head.height))
    this.measure()
  }

  /**
   * How far inside the hair that the photo shows a point of the skin lies, in metres along the skin, negative outside;
   * NaN where the photo does not show that place.
   */
  private depth(p: Vec3): number {
    const m = this.seen(p)
    if (m < 0) return NaN
    const { views, grain } = this.scene
    // what turns away from the camera is wider than it looks
    return (samplePlane(m < 0.5 ? views[0].edge : views[0].skinEdge, this.px[0], this.px[1]) * grain) / Math.min(1, this.facing + 0.25)
  }

  /** True where the photo does not show whether hair grows. */
  unknown(p: Vec3): boolean {
    return this.seen(p) < 0
  }

  /** Share of hair that the photo shows at a point of the skin, or -1 where it does not show that place. */
  private seen(p: Vec3): number {
    const { views, field } = this.scene
    const { px, n } = this
    const [view] = views
    const [x, y, z] = p
    const d = view.project(x, y, z, px)
    if (!view.covers(px[0], px[1])) return -1
    field.away(x, y, z, n)
    const facing = (this.facing = -(n[0] * x + n[1] * y + n[2] * z) / Math.hypot(x, y, z))
    const front = view.nearest(view.front, px[0], px[1])
    if (facing < 0.22 || front <= 0 || front < d - 0.06) return -1
    const m = samplePlane(view.mask, px[0], px[1])
    // at the outline of the head a pixel beside the person says nothing, nor does one on a collar
    if (m < 0.5 && samplePlane(view.bare, px[0], px[1]) < 0.5) return -1
    // an ear hides the scalp behind it
    return m < 0.5 && front < d - 0.012 ? -1 : m
  }

  /**
   * On the far side of a turned head, where the face curves away, a pixel more or less decides between hair and skin, and sideburns
   * vanish. There the same place on the near side tells more: this returns it, or the point itself.
   */
  private clearer(p: Vec3): Vec3 {
    const { field, head: { axes, shift } } = this.scene
    const n: Vec3 = [0, 0, 0]
    const facing = ([x, y, z]: Vec3) => {
      field.away(x, y, z, n)
      return -(n[0] * x + n[1] * y + n[2] * z) / Math.hypot(x, y, z)
    }
    const own = facing(p)
    if (own > TURNED) return p
    // mirrored through the middle of the head
    const x = axes[0][0] * (p[0] - shift[0]) + axes[0][1] * (p[1] - shift[1]) + axes[0][2] * (p[2] - shift[2])
    const other = p.map((v, c) => v - 2 * x * axes[0][c]) as Vec3
    return facing(other) > own + 0.2 ? other : p
  }

  private measure(): void {
    const { scalp, input } = this.scene
    const { offsets, close } = this
    const steps = Math.round((UP + DOWN) / STEP) + 1
    const hair = Array.from({ length: BINS }, () => new Float32Array(steps + 1))
    const skin = Array.from({ length: BINS }, () => new Float32Array(steps + 1))
    const band: RootMask = ([x, y, z]) => (Math.abs(aboveHairline(x, y, z)) < 0.5 ? 1 : 0)
    const spots = scalp.sample(input.posed, 9000, 77, band)
    const p: Vec3 = [0, 0, 0]
    for (let i = 0; i < spots.count; i++) {
      for (let c = 0; c < 3; c++) p[c] = spots.positions[i * 3 + c]
      if (this.clearer(p) !== p) continue
      const m = this.seen(p)
      if (m < 0) continue
      const [x, y, z] = [spots.places[i * 3], spots.places[i * 3 + 1], spots.places[i * 3 + 2]]
      const above = Math.min(steps, Math.max(0, Math.floor((aboveHairline(x, y, z) + DOWN) / STEP) + 1))
      const bin = Math.floor((Math.atan2(x, z) / (2 * Math.PI) + 0.5) * BINS) % BINS
      if (m > 0.5) hair[bin][above]++
      else skin[bin][above]++
    }
    const known = new Float32Array(BINS)
    for (let b = 0; b < BINS; b++) {
      const total = hair[b].reduce((s, v) => s + v, 0) + skin[b].reduce((s, v) => s + v, 0)
      if (total < 25) continue
      // the line that puts the fewest places on the wrong side; hair hanging below it is no proof of roots there
      let cost = 0
      for (let s = 0; s <= steps; s++) cost += skin[b][s]
      let best = cost
      let at = 0
      for (let s = 1; s <= steps; s++) {
        cost += hair[b][s - 1] * (close ? 1 : 0.6) - skin[b][s - 1]
        const own = cost + 0.02 * Math.abs(s * STEP - DOWN) * total
        if (own < best) {
          best = own
          at = s
        }
      }
      offsets[b] = Math.max(close ? -DOWN : -0.09, at * STEP - DOWN)
      known[b] = 1
    }
    const given = offsets.slice()
    for (let b = 0; b < BINS; b++) {
      if (known[b]) continue
      const other = BINS - 1 - b
      if (known[other]) offsets[b] = given[other]
      else {
        // towards the back of the head the usual line takes over again
        let near = 1
        while (near < BINS / 2 && !known[(b + near) % BINS] && !known[(b - near + BINS) % BINS]) near++
        const from = known[(b + near) % BINS] ? given[(b + near) % BINS] : given[(b - near + BINS) % BINS]
        offsets[b] = near < BINS / 2 ? from * Math.exp(-near / 3) : 0
      }
    }
    // sides that are clipped to the skin belong to the photo, which shows them; hidden places get short hair instead of none
    for (let b = 0; b < BINS; b++) if (Math.abs(b + 0.5 - BINS / 2) > BINS * 0.17) offsets[b] = Math.min(offsets[b], 0.04)
    for (let round = 0; round < 2; round++) {
      const old = offsets.slice()
      for (let b = 0; b < BINS; b++) offsets[b] = (old[(b + BINS - 1) % BINS] + 2 * old[b] + old[(b + 1) % BINS]) / 4
    }
  }

  private offset(x: number, z: number): number {
    const f = (Math.atan2(x, z) / (2 * Math.PI) + 0.5) * BINS - 0.5 + BINS
    const i = Math.floor(f)
    return this.offsets[i % BINS] + (this.offsets[(i + 1) % BINS] - this.offsets[i % BINS]) * (f - i)
  }

  /**
   * How full the hair is at a place, 0 to 1: single hairs at the line, all of them a good centimetre further in. `place`
   * is the direction on the skull, `p` the point in the space of the camera. `off` moves the line by some metres.
   */
  density(place: ArrayLike<number>, p: Vec3 | undefined, off = 0): number {
    const [x, y, z] = [place[0], place[1], place[2]]
    const height = aboveHairline(x, y, z)
    if (height < -DOWN - 0.1) return 0
    const wobble = 0.0013 * (Math.sin(x * 31 + z * 17) + Math.sin(x * 57 - y * 23) * 0.6)
    const line = (height - this.offset(x, z)) * SKULL
    const usual = ramp(line + wobble + off)
    if (!p || z < -0.35) return usual
    const inside = this.depth(this.clearer(p))
    if (Number.isNaN(inside)) return usual
    const shown = ramp(inside + off)
    // bare skin in the photo stays bare; hair in the photo grows there when it is too short to have fallen there
    if (this.close) return Math.max(shown * smoothstep(-DOWN - 0.1, -DOWN, height), usual * shown)
    // the line was only measured in broad strokes, so the photo decides close to it
    const seen = Math.min(shown, ramp(line + wobble + off + this.trust))
    // on top of the head a small light place is a parting, a glint or the sky beside the outline; a bald head shows much more
    const top = smoothstep(0.35, 0.5, y) * (1 - smoothstep(0.2, 0.45, z)) * smoothstep(-0.03, -0.015, inside)
    return seen + (usual - seen) * top
  }

  /** Density of roots, for Scalp.sample. */
  readonly mask: RootMask = (place, _, p) => this.density(place, p)
}

/** Half height of a usual skull in metres. */
const SKULL = 0.111
/** Metres from the first hairs to full hair. */
const SOFT = 0.013
const ramp = (inside: number) => smoothstep(-0.0015, SOFT, inside) ** 1.3
