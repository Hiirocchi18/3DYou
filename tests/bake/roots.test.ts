import { expect, it } from 'vitest'
import { behindHairline, coverOf, covers, grows, NOWHERE, speckled } from '@/bake/roots'
import { SKIN_VERTS } from '@/body/BodyModel'
import type { Strands } from '@/avatar/types'

/** Vertices 3 mm apart on a plane, and hair wherever x is above nought. */
const WIDE = 120
const rest = new Float32Array(SKIN_VERTS * 3)
for (let v = 0; v < SKIN_VERTS; v++) rest.set([(v % WIDE) * 0.003 - 0.18, 1.6 + Math.floor(v / WIDE) * 0.003, 0], v * 3)
const roots: number[] = []
for (let x = 0; x < 0.17; x += 0.0015) for (let y = 1.6; y < 1.93; y += 0.0015) roots.push(x, y, 0.001)
const hair = { count: roots.length / 3, points: 1, positions: Float32Array.from(roots) } as Strands
const at = (of: Float32Array, x: number, y = 1.76) => of[Math.round((y - 1.6) / 0.003) * WIDE + Math.round((x + 0.18) / 0.003)]

it('measures how far skin lies behind the hairline', () => {
  const behind = behindHairline(rest, hair)
  expect(at(behind, -0.06)).toBe(NOWHERE)
  expect(Math.abs(at(behind, -0.012) + 0.012)).toBeLessThan(0.009)
  for (const x of [0.012, 0.021, 0.03]) expect(Math.abs(at(behind, x) - x)).toBeLessThan(0.009)
  expect(at(behind, 0.12)).toBeCloseTo(0.05)
  expect(behindHairline(rest, null).every((v) => v === NOWHERE)).toBe(true)
})

it('goes from skin over drawn hair to covered scalp', () => {
  expect(coverOf(grows(0), covers(0))).toBe(1)
  expect(coverOf(1, 0)).toBe(0.5)
  expect(coverOf(grows(0.03), covers(0.03))).toBe(0)
})

it('shows few hairs as single dots', () => {
  expect(speckled(0, 0.9)).toBe(0)
  expect(speckled(1, 0.1)).toBe(1)
  expect(speckled(0.3, 0.95)).toBeGreaterThan(0.5)
  expect(speckled(0.3, 0.05)).toBe(0)
})
