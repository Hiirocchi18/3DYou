/**
 * Light in the mouth. It only gets in between the lips, so a tooth is as bright as the part of that opening which it faces, and
 * the tongue behind it as bright as what is left between both rows of teeth. Free of three.js, so that scans can use it.
 */
import type { BodyModel } from '@/body/BodyModel'
import { lipsOf, LOWER_ROW, teethOf, UPPER_ROW, type Rows } from '@/body/mouth'
import { luminance } from '@/core/image'
import type { Vec3 } from '@/core/vec'
import type { MouthLook } from '@/photo/teeth'

/** Share of the light that teeth, gums and cheeks throw back into the mouth. */
export const INNER: Vec3 = [0.5, 0.3, 0.26]
/** Usual colours of teeth and tongue, and the shares of the light that neighbours leave to teeth and hollows to a tongue. */
const ENAMEL: Vec3 = [0.57, 0.5, 0.39]
const FLESH: Vec3 = [0.45, 0.19, 0.17]
const BESIDE = 0.88
export const HOLLOW = 0.6
/** The skin inside the mouth has a place of its own in the skin's map. The fingers of the left hand lie close beside it, closer below `bend` than above. */
export const MOUTH_MAP = { left: 0.7545, bend: 0.11, above: 0.768, top: 0.146 }
export const inMouthMap = (u: number, v: number) => v < MOUTH_MAP.top && u > (v < MOUTH_MAP.bend ? MOUTH_MAP.left : MOUTH_MAP.above)
/** Nothing is closer behind the lips than this, in metres. */
const NEAR = 0.0012
/** The tongue lies this far behind the edges of the teeth. */
const TONGUE_BACK = 0.009
/** Lips and cheeks are thin enough to let a trace of light through, so even the corners of a mouth are not black but dark red. */
const GLOW = 0.015
/** The corners of the mouth lie beyond the last line over the lips. */
const CORNER = 0.002

/** Sine of the angle under which something so far above and in front is seen. */
const rise = (above: number, ahead: number) => above / Math.hypot(above, Math.max(NEAR, ahead))

/** Share of the light from the front that gets to a place through a slit which ends so far above and below it, and lies so far ahead. */
export const throughSlit = (above: number, below: number, ahead: number) => Math.max(0, rise(above, ahead) + rise(below, ahead)) / 2

/** How much a mouth that the photo leaves darker than expected swallows of the light in a studio, and the most of it. */
const SWALLOWS = 0.4
const MOST = 2.2

/**
 * Exponent for the share of light that gets between the lips in a studio, whose lamps stand high. `seen` is how bright the photo shows
 * teeth against what this opening should let in. A slit that is black there stays dark in other light too, and still a
 * wide smile of the same person shows white teeth, because nearly all light gets there.
 */
export const slitOf = (seen: Vec3): number => Math.min(MOST, 1 + SWALLOWS * Math.max(0, -Math.log(Math.max(0.01, luminance(...seen)))))

/** What a place looks like in so much light from outside, with what comes back from the walls of the mouth. */
export const inMouth = (light: number): Vec3 => INNER.map((back) => light / (1 - back * (1 - light))) as Vec3

export class MouthOpening {
  /** Heights and depths of the edges of both lips, from the right corner to the left one. */
  private readonly lines: { x: number; top: number; topAt: number; bottom: number; bottomAt: number }[]
  private rows = { upper: 0, lower: 0, front: 0 }
  /** The teeth at rest, against the points of the base mesh that move them. */
  private teeth: Rows | null = null

  constructor(private readonly model: BodyModel) {
    this.lines = lipsOf(model).columns.map(() => ({ x: 0, top: 0, topAt: 0, bottom: 0, bottomAt: 0 }))
  }

  setBody(rest: Float32Array): void {
    const { upper, lower, ...others } = teethOf(rest)
    const against = (edge: number, row: Rows['upper']) => ({ edge: row.edge - rest[edge * 3 + 1], front: row.front - rest[edge * 3 + 2] })
    this.teeth = { ...others, upper: against(UPPER_ROW.edge, upper), lower: against(LOWER_ROW.edge, lower) }
  }

  /** Looks at the lips and the teeth of the base mesh as they are now. */
  read(live: Float32Array): void {
    lipsOf(this.model).columns.forEach(({ upper, lower }, i) => {
      const line = this.lines[i]
      const top = upper.reduce((a, v) => (live[v * 3 + 1] < live[a * 3 + 1] ? v : a))
      const bottom = lower.reduce((a, v) => (live[v * 3 + 1] > live[a * 3 + 1] ? v : a))
      line.x = (live[top * 3] + live[bottom * 3]) / 2
      ;[line.top, line.topAt] = [live[top * 3 + 1], live[top * 3 + 2]]
      ;[line.bottom, line.bottomAt] = [live[bottom * 3 + 1], live[bottom * 3 + 2]]
    })
    if (!this.teeth) throw new Error('The body has to be known first')
    const { upper, lower } = this.teeth
    this.rows = { upper: live[UPPER_ROW.edge * 3 + 1] + upper.edge, lower: live[LOWER_ROW.edge * 3 + 1] + lower.edge, front: live[UPPER_ROW.edge * 3 + 2] + upper.front }
  }

  /**
   * Teeth and flesh in light of strength 1, where the photo shows them: in the middle of the visible part of the longer row
   * of teeth, and of the dark between both rows.
   */
  colours({ upper, lower }: Pick<MouthLook, 'upper' | 'lower'>): { teeth: Vec3; flesh: Vec3 } {
    const line = this.lines[this.lines.length >> 1]
    const at = (share: number) => line.top + (line.bottom - line.top) * share
    // without any teeth in sight, those that the avatar shows are the upper ones
    const onTeeth = upper >= lower ? Math.max(0.2, upper) / 2 : 1 - lower / 2
    const places = [line.x, at(onTeeth), this.rows.front, line.x, at((1 + upper - lower) / 2), this.rows.front - TONGUE_BACK]
    const [teeth] = this.light(places.slice(0, 3), new Float32Array(1))
    const [flesh] = this.light(places.slice(3), new Float32Array(1), { behind: true })
    const seen = (own: Vec3, light: number) => inMouth(light).map((v, c) => v * own[c]) as Vec3
    return { teeth: seen(ENAMEL, teeth * BESIDE), flesh: seen(FLESH, flesh * HOLLOW) }
  }

  /**
   * Share of the light outside that gets to each of these places, or only to those in the `list`. `behind` the teeth it also
   * has to pass between them.
   */
  light(points: ArrayLike<number>, out: Float32Array, { behind = false, list }: { behind?: boolean; list?: Uint32Array } = {}): Float32Array {
    const { lines, rows } = this
    const last = lines.length - 1
    for (let j = 0; j < (list ?? out).length; j++) {
      const i = list ? list[j] : j
      const [x, y, z] = [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]
      let k = 1
      while (k < last && lines[k].x < x) k++
      const [a, b] = [lines[k - 1], lines[k]]
      const t = Math.min(1, Math.max(0, (x - a.x) / (b.x - a.x || 1)))
      const between = (p: number, q: number) => p + (q - p) * t
      const topAt = between(a.topAt, b.topAt)
      const bottomAt = between(a.bottomAt, b.bottomAt)
      let up = rise(between(a.top, b.top) - y, topAt - z)
      let down = rise(y - between(a.bottom, b.bottom), bottomAt - z)
      if (behind) {
        up = Math.min(up, rise(rows.upper - y, rows.front - z))
        down = Math.min(down, rise(y - rows.lower, rows.front - z))
      }
      const aside = throughSlit(lines[last].x + CORNER - x, x - lines[0].x + CORNER, (topAt + bottomAt) / 2 - z)
      out[i] = Math.max(GLOW, (Math.max(0, up + down) / 2) * aside)
    }
    return out
  }
}
