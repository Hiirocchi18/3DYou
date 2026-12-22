import type { Pack } from '@/core/pack'
import type { Vec3 } from '@/core/vec'
import type { HeadPackData } from './headPack'

/** Entries of the tables that space things evenly along a lid. */
const EVEN = 40

/** Smooth curves along the eyelids, for lashes, tears and shade. Ring 0 lies inside the lid, ring 3 on its outer edge. */
export class LidCurves {
  /** Per side, left eye first: vertex loops of the smooth skin. */
  private readonly rings: Uint16Array[][]

  constructor(
    { data, arrays }: Pack<HeadPackData>,
    private readonly points: Float32Array,
  ) {
    const loop = data.lidLoop
    const all = arrays.lids as Uint16Array
    const rings = all.length / 2 / loop
    this.rings = [0, 1].map((s) => Array.from({ length: rings }, (_, r) => all.slice((s * rings + r) * loop, (s * rings + r + 1) * loop)))
  }

  /** Loop vertices crowd in the corners. These tables turn an even share of a lid's length into a loop position. */
  private readonly even = [0, 1].map(() => [new Float32Array(EVEN + 1), new Float32Array(EVEN + 1)])

  /** To be called whenever the lids have moved. */
  measure(): void {
    const p: Vec3 = [0, 0, 0]
    const steps = 96
    const length = new Float32Array(steps + 1)
    for (let s = 0; s < 2; s++)
      for (const lower of [0, 1]) {
        let x = 0
        let y = 0
        let z = 0
        for (let i = 0; i <= steps; i++) {
          this.onLid(s, 3, lower ? 1 - (0.5 * i) / steps : (0.5 * i) / steps, p)
          length[i] = i ? length[i - 1] + Math.hypot(p[0] - x, p[1] - y, p[2] - z) : 0
          ;[x, y, z] = p
        }
        let i = 0
        for (let k = 0; k <= EVEN; k++) {
          const want = (k / EVEN) * length[steps]
          while (i < steps - 1 && length[i + 1] < want) i++
          const at = (i + (want - length[i]) / Math.max(1e-9, length[i + 1] - length[i])) / steps
          this.even[s][lower][k] = lower ? 1 - 0.5 * at : 0.5 * at
        }
      }
  }

  /** Loop position at a share of the upper (0) or lower (1) lid, from the inner to the outer corner. */
  along(side: number, lower: 0 | 1, share: number): number {
    const table = this.even[side][lower]
    const x = Math.min(0.9999, Math.max(0, share)) * EVEN
    const i = Math.floor(x)
    return table[i] + (table[i + 1] - table[i]) * (x - i)
  }

  /** A point on a lid loop, smoothly between its vertices. t runs once around: 0 inner corner, 0.5 outer, upper lid first. */
  onLid(side: number, ring: number, t: number, out: Vec3): Vec3 {
    const lower = Math.floor(ring)
    const mixRing = ring - lower
    out[0] = out[1] = out[2] = 0
    for (let r = 0; r < (mixRing > 0 ? 2 : 1); r++) {
      const loop = this.rings[side][lower + r]
      const n = loop.length
      const x = (((t % 1) + 1) % 1) * n
      const i = Math.floor(x)
      const f = x - i
      const share = mixRing > 0 ? (r ? mixRing : 1 - mixRing) : 1
      const w = [(-f + 2 * f * f - f * f * f) / 2, (2 - 5 * f * f + 3 * f * f * f) / 2, (f + 4 * f * f - 3 * f * f * f) / 2, (-f * f + f * f * f) / 2]
      for (let k = 0; k < 4; k++) {
        const v = loop[(i + k - 1 + n) % n] * 3
        for (let c = 0; c < 3; c++) out[c] += this.points[v + c] * w[k] * share
      }
    }
    return out
  }
}
