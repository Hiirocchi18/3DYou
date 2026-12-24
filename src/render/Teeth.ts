import { averageShape, type BodyModel } from '@/body/BodyModel'
import { LOWER_ROW, teethOf, UPPER_ROW } from '@/body/mouth'
import type { Pack } from '@/core/pack'
import { BoundMesh } from './BoundMesh'
import type { HeadPackData } from './headPack'

/**
 * Teeth and gums. Each row is one solid piece of a natural size that stands right behind the lips and goes along with its jaw.
 * The base mesh would stretch them with the jaw, and leave them half a centimetre behind the lips, where hardly any light gets.
 */
export class Teeth extends BoundMesh {
  /** Every point from the middle of the edge of its incisors, in the average body. */
  private readonly own: Float32Array
  private readonly lower: Uint8Array

  constructor(pack: Pack<HeadPackData>, model: BodyModel) {
    super(pack, 'teeth', true)
    const plain = model.shape(averageShape())
    super.setBody(plain)
    super.place(plain)
    this.own = this.positions.slice()
    this.lower = Uint8Array.from({ length: this.own.length / 3 }, (_, i) => Number(this.ids[i * 3] < LOWER_ROW.to))
    this.lower.forEach((low, i) => {
      const { edge, above, ahead } = low ? LOWER_ROW : UPPER_ROW
      this.own[i * 3 + 1] -= plain[edge * 3 + 1] + above
      this.own[i * 3 + 2] -= plain[edge * 3 + 2] + ahead
    })
  }

  override setBody(rest: Float32Array): void {
    const rows = teethOf(rest)
    const { own, ids, weights, scaled } = this
    for (let i = 0; i < own.length; i += 3) {
      const { edge, front } = this.lower[i / 3] ? rows.lower : rows.upper
      const from = [rows.x, edge, front]
      // what is added to the points of the base mesh, which bring the movement
      for (let c = 0; c < 3; c++) scaled[i + c] = from[c] + rows.size * own[i + c] - [0, 1, 2].reduce((sum, k) => sum + weights[i + k] * rest[ids[i + k] * 3 + c], 0)
    }
  }
}
