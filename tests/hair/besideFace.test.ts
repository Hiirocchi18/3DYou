import { describe, expect, it } from 'vitest'
import type { Vec3 } from '@/core/vec'
import { besideFace } from '@/hair/besideFace'
import type { Scene } from '@/hair/fromPhoto'
import { MARK } from '@/hair/scalp'
import { POINTS } from '@/hair/strands'

/** A round head of 10 cm, half a metre before the camera, with its left side (+x) turned away. All its pixels are skin. */
const posed = new Float32Array((MARK.ear + 1) * 3)
posed.set([0.095, 0, -0.5], MARK.ear * 3)
const place = (x: number, y: number, z: number, out: Vec3) => {
  ;[out[0], out[1], out[2]] = [x / 0.1, y / 0.1, (z + 0.5) / 0.1]
  return Math.hypot(...out)
}
const view = {
  mask: { width: 8, height: 8, data: new Float32Array(64) },
  front: { width: 8, height: 8, data: new Float32Array(64).fill(0.4) },
  covers: () => true,
  nearest: () => 0.4,
  project: (_x: number, _y: number, z: number, px: number[]) => {
    px[0] = px[1] = 4
    return -z
  },
}
const field = { at: (x: number, y: number, z: number) => Math.hypot(x, y, z + 0.5) - 0.1 }
const scene = { input: { posed }, views: [view], field, head: { place, axes: [[1, 0, -0.1], [0, 1, 0], [0.1, 0, 1]], skull: { radii: [0.1, 0.1, 0.1] } } } as unknown as Scene

describe('hair of a hidden temple', () => {
  it('falls first and then goes behind the ear instead of running level over the skin', () => {
    // from the temple straight down before the ear
    const positions = new Float32Array(POINTS * 3)
    for (let i = 0; i < POINTS; i++) positions.set([0.085, 0.05 - i * 0.006, -0.44], i * 3)
    const before = positions.slice()
    besideFace(scene, positions)
    const back = (i: number) => before[i * 3 + 2] - positions[i * 3 + 2]
    expect(back(2)).toBeLessThan(0.006)
    expect(back(POINTS - 1)).toBeGreaterThan(0.045)
    // it gets lower all the time and goes back less than it falls near its root
    for (let i = 1; i < POINTS; i++) expect(positions[i * 3 + 1]).toBeLessThan(positions[i * 3 - 2])
    expect(back(5)).toBeLessThan(0.03)
  })
})
