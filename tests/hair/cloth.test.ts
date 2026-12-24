import { describe, expect, it } from 'vitest'
import type { FittedGarment, Strands } from '@/avatar/types'
import { ClothLayer, layOnCloth, sameFor, wornPoints } from '@/hair/cloth'
import { groom, ownFactor, PLAIN } from '@/hair/groom'
import { POINTS } from '@/hair/strands'
import { bed, model } from './setup'

const neck = model.joints(bed.rest).neck_01[1] + 0.03
const { field } = bed

/** A sweater two centimetres off the body, as points. */
function sweater(): Float32Array {
  const out: number[] = []
  const n: [number, number, number] = [0, 0, 0]
  for (let i = 0; i < 13380 * 3; i += 3) {
    const [x, y, z] = [bed.rest[i], bed.rest[i + 1], bed.rest[i + 2]]
    if (y > neck - 0.02 || y < neck - 0.35 || Math.abs(x) > 0.2) continue
    field.away(x, y, z, n)
    out.push(x + n[0] * 0.02, y + n[1] * 0.02, z + n[2] * 0.02)
  }
  return Float32Array.from(out)
}

/** Straight strands from behind the head down the skin of the back. */
function curtain(count: number): Float32Array {
  const out = new Float32Array(count * POINTS * 3)
  for (let s = 0; s < count; s++)
    for (let i = 0; i < POINTS; i++) {
      const o = (s * POINTS + i) * 3
      out[o] = -0.06 + (0.12 * s) / count
      out[o + 1] = neck + 0.12 - (0.36 * i) / (POINTS - 1)
      out[o + 2] = -0.02
      field.pushBack(out, o, 0.002)
    }
  return out
}

describe('hair on clothes', () => {
  it('lies on a sweater instead of running through it', () => {
    const hair = curtain(40)
    const before = hair.slice()
    layOnCloth(hair, 40, ClothLayer.build(sweater(), field)!, field, neck)
    for (let i = 0; i < hair.length; i += 3) {
      if (hair[i + 1] > neck - 0.06 || hair[i + 1] < neck - 0.28) continue
      // the view draws hair a little nearer than it is, so it may lie a little lower than the outside of the cloth
      expect(field.at(hair[i], hair[i + 1], hair[i + 2])).toBeGreaterThan(0.013)
    }
    // the roots stay where they grow
    for (let s = 0; s < 40; s++) for (let c = 0; c < 3; c++) expect(hair[s * POINTS * 3 + c]).toBe(before[s * POINTS * 3 + c])
  })

  it('knows no cloth where none is worn', () => {
    expect(ClothLayer.build(new Float32Array(0), field)).toBeNull()
    expect(ClothLayer.build(sweater(), field)!.at(0, neck + 0.2, 0)).toBe(0)
  })
})

describe('hair and the clothes worn now', () => {
  const worn = (slot: FittedGarment['slot'], positions: Float32Array): FittedGarment[] => [{ id: slot, slot, layer: 2, parts: [{ mesh: { positions, indices: new Uint32Array(0) } } as FittedGarment['parts'][number]], hides: new Uint8Array(0), covers: { top: false, bottom: false } }]
  const layer = (garments: FittedGarment[]) => ClothLayer.build(wornPoints(garments, neck), field)

  it('comes down to the body when the sweater is taken off', () => {
    const [on, off] = [curtain(40), curtain(40)]
    const sweatered = layer(worn('top', sweater()))
    expect(layer([])).toBeNull()
    layOnCloth(on, 40, sweatered!, field, neck)
    const mid = (POINTS >> 1) * 3
    expect(field.at(on[mid], on[mid + 1], on[mid + 2])).toBeGreaterThan(field.at(off[mid], off[mid + 1], off[mid + 2]) + 0.01)
    const points = Float32Array.from({ length: (on.length / 3) * 4 }, (_, i) => (i % 4 < 3 ? on[(i >> 2) * 3 + (i % 4)] : 0))
    expect(sameFor(points, sweatered, null)).toBe(false)
    expect(sameFor(points, sweatered, layer(worn('top', sweater())))).toBe(true)
  })

  it('does not care about shoes, nor about clothes it does not touch', () => {
    expect(wornPoints(worn('shoes', sweater()), neck)).toHaveLength(0)
    const short = new Float32Array(400).map((_, i) => [0, neck + 0.2, 0, 0][i % 4])
    expect(sameFor(short, layer(worn('top', sweater())), null)).toBe(true)
  })
})

describe('colours of a photo in other light', () => {
  it('are even across the head and keep their streaks', () => {
    const count = 400
    const positions = curtain(count)
    const colors = new Uint8Array(count * POINTS * 3)
    // one half of the hair hung in the shade
    for (let s = 0; s < count; s++) for (let i = 0; i < POINTS * 3; i++) colors[s * POINTS * 3 + i] = [150, 110, 70][i % 3] * (s < count / 2 ? 1 : 0.2) * (s % 2 ? 1 : 0.6)
    const roots = new Uint16Array(count * 3)
    const strands: Strands = { count, points: POINTS, positions, colors, radii: new Float32Array(count).fill(0.0001), roots }
    const { colors: shown, behind } = groom(model, { strands, from: bed.rest, to: bed.rest, shape: PLAIN, field, moves: false, coat: false, photo: true })
    const own = (s: number) => {
      const i = (s * POINTS + 12) * 4
      return (shown[i * 2] / 255) ** 2 * ownFactor(behind[i + 3])
    }
    const mean = (from: number, to: number, step: number) => {
      let sum = 0
      for (let s = from; s < to; s += step) sum += own(s)
      return (sum * step) / (to - from)
    }
    expect(mean(20, 180, 1) / mean(220, 380, 1)).toBeLessThan(1.45)
    expect(mean(21, 180, 2) / mean(20, 180, 2)).toBeGreaterThan(1.1)
  })
})
