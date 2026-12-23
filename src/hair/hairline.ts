/**
 * Where hair grows on one person. The usual hairline is moved, direction by direction, to where the photo separates
 * hair from skin; sides that the photo does not show follow the side that it does.
 */
import { samplePlane } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { Scene } from './fromPhoto'
import { aboveHairline, type RootMask } from './scalp'

/** Directions around the head, from the back over the avatar's right side, the face and the left side. */
const BINS = 48
/** Furthest move of the line up and down, as a share of the skull's half height. */
const UP = 0.42
const DOWN = 0.3
const STEP = 0.02

export class Hairline {
  /** Height of this person's hairline over the usual one, by direction. */
  private readonly offsets = new Float32Array(BINS)
  private readonly scene: Scene
  private readonly close: boolean
  private readonly px = [0, 0]
  private readonly n: Vec3 = [0, 0, 0]

  constructor(scene: Scene) {
    this.scene = scene
    // hair of a few millimetres shows exactly where it grows; longer hair also falls over the skin beside it
    this.close = scene.head.height < 0.008
    this.measure()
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
    const facing = -(n[0] * x + n[1] * y + n[2] * z) / Math.hypot(x, y, z)
    const front = view.nearest(view.front, px[0], px[1])
    if (facing < 0.22 || front <= 0 || front < d - 0.06) return -1
    return samplePlane(view.mask, px[0], px[1])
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
        cost += hair[b][s - 1] * (close ? 1 : 0.3) - skin[b][s - 1]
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

  /** Density of roots, for Scalp.sample. */
  readonly mask: RootMask = ([x, y, z], _, p) => {
    const height = aboveHairline(x, y, z)
    if (height < -DOWN - 0.1) return 0
    const wobble = 0.012 * (Math.sin(x * 31 + z * 17) + Math.sin(x * 57 - y * 23) * 0.6)
    const usual = smoothstep(-0.012, 0.045, height - this.offset(x, z) + wobble)
    if (!p || z < -0.35) return usual
    const m = this.seen(p)
    if (m < 0) return usual
    const shown = smoothstep(0.3, 0.7, m)
    // bare skin in the photo stays bare; hair in the photo grows there when it is too short to have fallen there
    return this.close ? Math.max(shown * smoothstep(-DOWN - 0.1, -DOWN, height), usual * shown) : usual * shown
  }
}
