import { describe, expect, it } from 'vitest'
import { hemAtHip, longLegs } from '@/bake/cutOff'

const [W, H] = [40, 60]

const rolled = (rows: (c: number) => number, garment: number, known: number) => ({
  look: { roll: { columns: W, rows: H, triangle: Int32Array.from({ length: W * H }, (_, i) => (Math.floor(i / W) < rows(i % W) ? 0 : -1)) }, known: new Uint8Array(W * H).fill(known), firm: new Uint8Array(W * H) },
  back: { label: new Int8Array(W * H).fill(garment), tone: new Float32Array(W * H * 3) },
}) as never as Parameters<typeof hemAtHip>[0]

describe('a top that the photo cuts off', () => {
  // the trunk reaches further down between the legs than at the hips
  const ends = (c: number) => 45 + Math.round(10 * Math.sin((c / W) * Math.PI))

  it('ends at one height above the legs', () => {
    const trunk = rolled(ends, 0, 1)
    const legs = [rolled(() => H, 0, 0), rolled(() => H, 0, 0)]
    expect(hemAtHip(trunk, legs, new Set([0]))).toBe(true)
    const last = Array.from({ length: W }, (_, c) => Array.from({ length: H }, (_, r) => trunk.back.label[r * W + c]).lastIndexOf(0))
    expect(new Set(last).size).toBe(1)
    expect(last[0]).toBeLessThan(40)
    expect(legs[0].back.label).not.toContain(0)
  })

  it('keeps the hem that the photo shows on the legs', () => {
    const trunk = rolled(ends, 0, 1)
    expect(hemAtHip(trunk, [rolled(() => H, 0, 1), rolled(() => H, 1, 1)], new Set([0]))).toBe(false)
    expect(trunk.back.label).not.toContain(-1)
  })

  it('has whole trousers below it when the photo shows their waist', () => {
    const trunk = rolled(ends, 1, 1)
    const legs = [rolled(() => H, -1, 0), rolled(() => H, -1, 0)]
    longLegs(trunk, legs, 1, [0.1, 0.2, 0.3])
    expect(legs[1].back.label[20 * W + 3]).toBe(1)
    expect(legs[1].back.tone[(20 * W + 3) * 3 + 2]).toBeCloseTo(0.3)
    // the foot stays bare
    expect(legs[1].back.label[(H - 1) * W]).toBe(-1)
  })

  it('leaves legs alone that the photo shows', () => {
    const legs = [rolled(() => H, -1, 1), rolled(() => H, -1, 1)]
    longLegs(rolled(ends, 1, 1), legs, 1, [0.1, 0.2, 0.3])
    expect(legs[0].back.label).not.toContain(1)
  })
})
