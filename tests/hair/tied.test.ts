import { describe, expect, it } from 'vitest'
import type { Vec3 } from '@/core/vec'
import { natural } from '@/hair/groom'
import { tiedAt } from '@/hair/tied'
import type { Scene } from '@/hair/fromPhoto'

/** A view of 40 x 40 pixels of 5 mm, with hair on the head and `loose` pixels of it far below the ears. */
function scene(loose: number, forward: number, cropped = false): Scene {
  const size = 40
  const mask = new Float32Array(size * size)
  for (let y = 4; y < 14; y++) for (let x = 12; x < 28; x++) mask[y * size + x] = 1
  for (let k = 0; k < loose; k++) mask[(24 + Math.floor(k / 3)) * size + 30 + (k % 3)] = 1
  const depth = new Float32Array(size * size).fill(1)
  const place = (x: number, y: number, _z: number, q: Vec3) => {
    q[0] = x / 0.045
    q[1] = y / 0.09
    q[2] = 0
    return Math.hypot(q[0], q[1])
  }
  const view = { size, mask: { data: mask }, depth: { data: depth }, camera: { cx: 20, cy: 16, focal: 200 } }
  return { views: [view], grain: 0.005, head: { cropped, comb: { part: 0, sides: 0, forward }, place } } as unknown as Scene
}

describe('hair that is tied behind the head', () => {
  it('shows by a loose lock below the ears beside hair combed back', () => {
    expect(tiedAt(scene(18, -2))).not.toBeNull()
  })
  it('is not assumed for short hair combed back, for other partings or clipped hair', () => {
    expect(tiedAt(scene(0, -2))).toBeNull()
    expect(tiedAt(scene(18, 0))).toBeNull()
    expect(tiedAt(scene(18, -2, true))).toBeNull()
  })
})

describe('hues of hair', () => {
  const red = (hue: Vec3) => hue[0] / hue[1]
  it('makes olive hair blond', () => expect(red(natural([1.05, 1, 0.45]))).toBeGreaterThan(1.3))
  it('leaves grey, golden, red and green hair alone', () => {
    for (const hue of [[1, 1, 1], [1.6, 0.95, 0.4], [4, 0.4, 0.4], [0.4, 1.2, 0.4]] as Vec3[]) expect(red(natural(hue))).toBeCloseTo(red(hue), 1)
  })
})
