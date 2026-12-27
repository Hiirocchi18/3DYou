import { expect, it } from 'vitest'
import { skullOf } from '@/hair/scalp'
import { slant, smoothTop, tuck } from '@/hair/rise'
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

it('makes one dome of a fin on the crown and the lower hair on both sides of it', () => {
  // hair all over the top at 15 mm, and a narrow row of strands across it that stands 20 mm higher
  const [rows, columns] = [60, 50]
  const all = new Float32Array(rows * columns * POINTS * 3)
  const fin = (r: number) => r === 30
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++)
      for (let i = 0; i < POINTS; i++) {
        const [turn, side] = [((r / (rows - 1)) * 2 - 1) * 1.1, ((c + i / POINTS) / columns) * 2.2 - 1.1]
        const way = [Math.sin(side), Math.cos(side) * Math.cos(turn), Math.cos(side) * Math.sin(turn)]
        const p = center.map((v, k) => v + way[k] * radii[k])
        // out of the skin first, then up to its height
        for (let step = 0; step < 6; step++) {
          const more = (i ? (fin(r) ? 0.035 : 0.015) : 0) - bed.field.at(p[0], p[1], p[2])
          for (let k = 0; k < 3; k++) p[k] += way[k] * more
        }
        all.set(p, ((r * columns + c) * POINTS + i) * 3)
      }
  const strandAt = (r: number) => heights(all.subarray((r * columns + 25) * POINTS * 3))
  // from the middle of the fin to 25 degrees beside it
  const step = () => strandAt(30)[12] - strandAt(23)[12]
  expect(step()).toBeGreaterThan(0.018)
  smoothTop(all, head, bed.field)
  expect(step()).toBeLessThan(0.008)
  // the hair beside it does not sink
  expect(strandAt(23)[12]).toBeGreaterThan(0.014)
})
