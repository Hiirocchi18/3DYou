import { expect, it } from 'vitest'
import { skullOf } from '@/hair/scalp'
import { slant, tuck } from '@/hair/rise'
import { POINTS } from '@/hair/strands'
import type { Vec3 } from '@/core/vec'
import { bed } from './setup'

/** Height of the hair in the photo. */
let lift = 0.03
const { center, radii } = skullOf(bed.rest)
const head = {
  liftAt: () => lift,
  place(x: number, y: number, z: number, out: Vec3): number {
    ;[x, y, z].forEach((v, c) => (out[c] = (v - center[c]) / radii[c]))
    return Math.hypot(...out)
  },
}

/** A strand from the top of the head that goes straight up for `up` metres and then to the side. */
function strand(up: number): Float32Array {
  const p = new Float32Array(POINTS * 3)
  let low = center[1]
  while (bed.field.at(center[0], low, center[2]) < 0) low += 0.0005
  for (let i = 0; i < POINTS; i++) {
    const way = (0.15 * i) / (POINTS - 1)
    p.set([center[0] + Math.max(0, way - up), low + Math.min(way, up), center[2]], i * 3)
  }
  return p
}
const heights = (p: Float32Array) => Array.from({ length: POINTS }, (_, i) => bed.field.at(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]))

it('lets long hair leave the scalp at a slant', () => {
  const p = strand(0.028)
  const before = heights(p)
  const root = p.slice(0, 3)
  slant(p, head, bed.field)
  const after = heights(p)
  const third = Math.round(POINTS / 5)
  expect(before[third]).toBeGreaterThan(0.025)
  expect(after[third]).toBeLessThan(0.019)
  expect([...p.subarray(0, 3)]).toEqual([...root])
  // it still gets as high as in the photo
  expect(Math.max(...after)).toBeGreaterThan(0.022)
})

it('lowers a strand that stands high above the hair around it', () => {
  lift = 0.015
  // rises at a slant to twice the height of the others and comes down again
  const p = strand(0).map((v, i) => (i % 3 === 0 ? center[0] + (v - center[0]) * 0.4 : v))
  for (let i = 0; i < POINTS; i++) p[i * 3 + 1] += 0.035 * Math.max(0, 1 - Math.abs(i / (POINTS - 1) - 0.6) / 0.5)
  const before = Math.max(...heights(p))
  slant(p, head, bed.field)
  expect(before).toBeGreaterThan(0.028)
  expect(Math.max(...heights(p))).toBeLessThan(before - 0.007)
  lift = 0.03
})

it('leaves hair alone that lies flat', () => {
  const p = strand(0.003)
  const before = p.slice(0, 12)
  slant(p, head, bed.field)
  for (let i = 0; i < 12; i++) expect(p[i]).toBeCloseTo(before[i], 2)
})

it('hides ends that lie on top of the head', () => {
  const p = strand(0.028).map((v, i) => (i % 3 === 0 ? center[0] + (v - center[0]) * 0.4 : v))
  const before = heights(p)
  tuck(p, head, bed.field)
  const after = heights(p)
  expect(before[POINTS - 1]).toBeGreaterThan(0.025)
  expect(after[POINTS - 1]).toBeLessThan(before[POINTS - 1] * 0.45)
  expect(after[3]).toBeCloseTo(before[3], 4)
})
