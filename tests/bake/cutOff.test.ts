import { describe, expect, it } from 'vitest'
import { hemAtHip, longLegs, plainLegs } from '@/bake/cutOff'
import { slim } from '@/bake/shape'
import { LEG_L, LEG_R } from '@/fit/shell'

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

describe('legs below the end of the photo', () => {
  /** A leg as a tube of rings, with a bulge in the cloth halfway down. */
  const [C, R] = [24, 200]
  const tube = (wide: (r: number) => number) => {
    const points = new Float32Array(C * (R + 1) * 3)
    for (let r = 0; r <= R; r++)
      for (let c = 0; c < C; c++) {
        const a = (2 * Math.PI * c) / C
        points.set([Math.cos(a) * wide(r), 0.8 - r * 0.003, Math.sin(a) * wide(r)], (r * C + c) * 3)
      }
    return points
  }
  const triangles: number[] = []
  const corners: number[] = []
  for (let r = 0; r < R; r++)
    for (let c = 0; c < C; c++) {
      const [a, b] = [r * C + c, r * C + ((c + 1) % C)]
      triangles.push(a, b, a + C, b, b + C, a + C)
      corners.push(c, r, c + 1, r, c, r + 1, c + 1, r, c + 1, r + 1, c, r + 1)
    }
  const roll = { part: LEG_L, columns: C, rows: R, triangle: new Int32Array(C * R), near: Int32Array.from({ length: C * R }, (_, i) => i), high: 0.8, low: 0.2 }
  const none = { roll: { ...roll, part: LEG_R, columns: 1, rows: 1, triangle: new Int32Array(1).fill(-1) }, y: new Float32Array(1) }
  const y = Float32Array.from({ length: C * R }, (_, i) => Math.floor(i / C) * 10)
  const looks = [] as unknown[]
  looks[LEG_L] = { roll, y }
  looks[LEG_R] = none
  const input = { shell: { triangles: Uint32Array.from(triangles), partOf: new Uint8Array(triangles.length / 3).fill(LEG_L) }, unrolled: { corners: Float32Array.from(corners) }, looks, body: tube((r) => 0.07 - 0.0002 * r), outer: tube((r) => (r > 100 && r < 150 ? 0.16 : 0.1)) } as never as Parameters<typeof plainLegs>[0]
  const wide = (points: Float32Array, r: number) => Math.hypot(points[r * C * 3], points[r * C * 3 + 2])

  it('are straight and keep off the body', () => {
    const out = plainLegs(input, 800, () => true)
    expect(wide(out, 20)).toBeCloseTo(0.1)
    expect(wide(out, 125)).toBeLessThan(0.1)
    for (let r = 110; r < R - 5; r++) {
      expect(wide(out, r + 1)).toBeLessThanOrEqual(wide(out, r) + 1e-4)
      expect(wide(out, r)).toBeGreaterThan(0.07 - 0.0002 * r + 0.005)
    }
  })

  it('push out no ledge over a hand in a pocket', () => {
    const at = input as unknown as { shell: object }
    const outer = tube((r) => (r < 12 ? 0.15 : 0.08))
    const all = Array.from({ length: 7 }, (_, part) => ({ ...((part === LEG_L ? looks[LEG_L] : none) as object), known: new Uint8Array(1), label: new Int8Array(1) })) as never
    const backs = Array.from({ length: 7 }, () => ({ label: new Int8Array(C * R).fill(1) })) as never
    const run = (trousers: number) => slim({ ...input, shell: { ...at.shell, count: C * (R + 1) }, looks: all, outer } as never, backs, -1, [false, false], trousers)
    expect(wide(run(1), 5) - 0.069).toBeLessThan(0.034)
    expect(wide(run(1), 60) - (0.07 - 0.012)).toBeGreaterThan(0.021)
    expect(run(-1)).toEqual(outer)
  })

  it('stay as they are where the photo shows them', () => {
    expect(plainLegs(input, 5000, () => true)).toEqual(input.outer)
  })
})
