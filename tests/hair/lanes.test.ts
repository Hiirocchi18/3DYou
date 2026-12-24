import { expect, it } from 'vitest'
import { closeLanes } from '@/hair/lanes'
import { POINTS } from '@/hair/strands'

/** Straight strands behind the shoulders with a bare lane of three centimetres. */
function curtain(count: number): Float32Array {
  const out = new Float32Array(count * POINTS * 3)
  for (let s = 0; s < count; s++) {
    const x = -0.12 + (0.24 * (s + 0.5)) / count
    const beside = Math.abs(x) < 0.015 ? 0.03 * (x < 0 ? -1 : 1) : 0
    for (let i = 0; i < POINTS; i++) out.set([x + beside * Math.min(1, i / 8), 1.5 - i * 0.02, -0.15], (s * POINTS + i) * 3)
  }
  return out
}
const end = (rest: Float32Array, s: number) => rest[(s * POINTS + POINTS - 1) * 3]

it('closes a bare lane on the back and keeps the outline', () => {
  const rest = curtain(600)
  const before = rest.slice()
  closeLanes(rest, 1.45, 0, () => true)
  const share = (all: Float32Array) => Array.from({ length: 600 }, (_, s) => end(all, s)).filter((x) => Math.abs(x) < 0.012).length / 600
  expect(share(before)).toBeLessThan(0.01)
  expect(share(rest)).toBeGreaterThan(0.04)
  expect(Math.max(...Array.from({ length: 600 }, (_, s) => Math.abs(end(rest, s))))).toBeLessThan(0.13)
  const fixed = before.slice()
  closeLanes(fixed, 1.45, 0, () => false)
  expect(fixed).toEqual(before)
})
