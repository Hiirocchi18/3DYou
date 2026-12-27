import { describe, expect, it } from 'vitest'
import { behindHairline, undercoat } from '@/bake/roots'
import { SKIN_VERTS } from '@/body/BodyModel'
import type { Strands } from '@/avatar/types'
import { aboveHairline, faded, sideburn, skullOf } from '@/hair/scalp'
import { bed, model } from './setup'

/** A direction on the head, `side` degrees from the face and `up` degrees above its middle. */
function towards(side: number, up: number): [number, number, number] {
  const [a, b] = [(side * Math.PI) / 180, (up * Math.PI) / 180]
  return [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)]
}

/** Hair of one length on every point of the scalp. */
function cap(length: number): Strands {
  const { center, radii } = skullOf(bed.rest)
  const own: number[] = []
  for (let v = 0; v < SKIN_VERTS; v++) {
    const p = [0, 1, 2].map((c) => (bed.rest[v * 3 + c] - center[c]) / radii[c])
    const l = Math.hypot(...p)
    if (l < 1.25 && aboveHairline(p[0] / l, p[1] / l, p[2] / l) > 0) own.push(v)
  }
  const strands: Strands = { count: own.length, points: 2, positions: new Float32Array(own.length * 6), colors: new Uint8Array(own.length * 6), radii: new Float32Array(own.length).fill(0.0004), roots: new Uint16Array(own.length * 3) }
  own.forEach((v, s) => {
    for (let c = 0; c < 3; c++) {
      strands.positions[s * 6 + c] = bed.rest[v * 3 + c]
      strands.positions[s * 6 + 3 + c] = bed.rest[v * 3 + c] + (c === 1 ? length : 0)
    }
    strands.roots.fill(v, s * 3, s * 3 + 3)
  })
  return strands
}

/** Mean cover of the lowest hair beside the temples. */
function atTemple(length: number): number {
  const { center, radii } = skullOf(bed.rest)
  const coat = undercoat(model, behindHairline(Float32Array.from(bed.rest), cap(length)))
  let [sum, n] = [0, 0]
  for (let v = 0; v < SKIN_VERTS; v++) {
    const p = [0, 1, 2].map((c) => (bed.rest[v * 3 + c] - center[c]) / radii[c])
    const l = Math.hypot(...p)
    const angle = Math.abs(Math.atan2(p[0], p[2])) * (180 / Math.PI)
    const above = aboveHairline(p[0] / l, p[1] / l, p[2] / l)
    if (l > 1.25 || angle < 60 || angle > 85 || above < 0 || above > 0.12) continue
    sum += coat[v]
    n++
  }
  expect(n).toBeGreaterThan(3)
  return sum / n
}

describe('clipped hair', () => {
  it('keeps its clear line over the forehead', () => {
    for (const up of [35, 50, 80]) expect(faded(...towards(10, up))).toBe(1)
  })

  it('gets fuller step by step from the ear up', () => {
    const heights = [-10, 10, 20, 30, 40, 50, 70].map((up) => faded(...towards(80, up)))
    for (let i = 1; i < heights.length; i++) expect(heights[i]).toBeGreaterThanOrEqual(heights[i - 1])
    expect(heights[0]).toBeLessThan(0.3)
    expect(heights[6]).toBe(1)
  })

  it('lets skin through at the temple, which longer hair covers', () => {
    expect(atTemple(0.003)).toBeLessThan(atTemple(0.05) - 0.2)
  })
})

it('finds the sideburn before the ear only, on both sides alike', () => {
  expect(sideburn(...towards(72, -10))).toBeCloseTo(1, 3)
  expect(sideburn(...towards(-72, -10))).toBeCloseTo(1, 3)
  // forehead, behind the ear and the side of the head above the ear
  for (const [side, up] of [[20, 0], [110, -10], [72, 30]]) expect(sideburn(...towards(side, up))).toBe(0)
})
