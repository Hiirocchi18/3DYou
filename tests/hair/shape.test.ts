import { describe, expect, it } from 'vitest'
import { gatherLocks } from '@/hair/locks'
import { hairShade, lightTable } from '@/hair/openness'
import { BodyField } from '@/hair/field'
import { hairLevels, poseStrands, restStrands } from '@/hair/skin'
import { POINTS } from '@/hair/strands'
import { SKIN_BONE_COUNT } from '@/body/skeleton'
import { bed, model, scalp } from './setup'

const field = BodyField.build(model, bed.rest)

/** Straight hairs that stand on the scalp. */
function brush(count: number, length: number): Float32Array {
  const roots = scalp.sample(bed.rest, count, 3, scalp.hairMask())
  const out = new Float32Array(count * POINTS * 3)
  for (let s = 0; s < count; s++) for (let i = 0; i < POINTS; i++) for (let c = 0; c < 3; c++) out[(s * POINTS + i) * 3 + c] = roots.positions[s * 3 + c] + (roots.normals[s * 3 + c] * length * i) / (POINTS - 1)
  return out
}

describe('light in the hair', () => {
  // 6000 strands once made every sample the root of a strand, and all hair black
  it.each([6000, 6100])('reaches the outside of %i strands and fades inside', (count) => {
    const { before } = lightTable(brush(count, 0.03), count, new Float32Array(count).fill(0.0002), field, count * POINTS)
    const mean = (point: number) => {
      let sum = 0
      for (let s = 0; s < count; s++) sum += hairShade(before[(s * POINTS + point) * 4 + 3] / 255) / count
      return sum
    }
    expect(mean(POINTS - 1)).toBeGreaterThan(0.8)
    expect(mean(1)).toBeLessThan(mean(POINTS - 1))
  })
})

describe('locks', () => {
  it('pull the tips of neighbours together and leave the roots alone', () => {
    const before = brush(3000, 0.05)
    const after = before.slice()
    const { of } = gatherLocks(after, field, { size: 0.012, hold: 0.8, radius: 0, pitch: 0.05 })
    const members = new Map<number, number[]>()
    of.forEach((l, s) => members.set(l, [...(members.get(l) ?? []), s]))
    expect(members.size).toBeGreaterThan(50)
    expect(members.size).toBeLessThan(1500)
    const spread = (list: Float32Array, point: number) => {
      let sum = 0
      for (const group of members.values()) {
        for (let c = 0; c < 3; c++) {
          const at = group.map((s) => list[(s * POINTS + point) * 3 + c])
          const middle = at.reduce((a, b) => a + b, 0) / at.length
          sum += at.reduce((a, b) => a + (b - middle) ** 2, 0)
        }
      }
      return Math.sqrt(sum)
    }
    expect(spread(after, POINTS - 1)).toBeLessThan(0.7 * spread(before, POINTS - 1))
    expect(spread(after, 0)).toBeCloseTo(spread(before, 0), 6)
  })
})

describe('posing hair', () => {
  it('hangs loose hair straight down when the whole body leans, and finds the way back', () => {
    const lean = 0.4
    const [c, s] = [Math.cos(lean), Math.sin(lean)]
    const matrices = new Float32Array(SKIN_BONE_COUNT * 16)
    for (let b = 0; b < SKIN_BONE_COUNT; b++) matrices.set([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1], b * 16)
    const levels = hairLevels(model, bed.rest)
    // one long hair behind the back
    const rest = new Float32Array(POINTS * 3)
    for (let i = 0; i < POINTS; i++) rest.set([0, 1.6 - i * 0.025, -0.2], i * 3)
    const posed = poseStrands(levels, rest, POINTS, matrices)
    const e = (POINTS - 1) * 3
    const slope = (posed[e + 2] - posed[e - 4]) / (posed[e + 1] - posed[e - 5])
    expect(Math.abs(slope)).toBeLessThan(0.25 * Math.tan(lean))
    const back = restStrands(levels, posed, POINTS, matrices)
    for (let i = 0; i < back.length; i++) expect(Math.abs(back[i] - rest[i])).toBeLessThan(0.03)
  })
})
