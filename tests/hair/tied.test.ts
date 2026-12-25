import { describe, expect, it } from 'vitest'
import type { Vec3 } from '@/core/vec'
import { natural } from '@/hair/groom'
import { addKnot, tiedAt } from '@/hair/tied'
import type { Growth, Scene } from '@/hair/fromPhoto'
import { random, type Roots } from '@/hair/scalp'
import { POINTS } from '@/hair/strands'

/** A view of 40 x 40 pixels of 5 mm, with hair on the head and `loose` pixels of it far below the ears. */
function scene(loose: number, forward: number, cropped = false, piled = 0): Scene {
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
  return { views: [view], grain: 0.005, head: { cropped, piled, comb: { part: 0, sides: 0, forward }, place } } as unknown as Scene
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
  it('gets no second knot when the photo shows one on top of the head', () => {
    expect(tiedAt(scene(18, -2, false, 0.003))).toBeNull()
  })
  it('gets a knot of three centimetres that lies on the head', () => {
    // a round head of 10 cm whose axes are those of the camera
    const field = {
      at: (x: number, y: number, z: number) => Math.hypot(x, y, z) - 0.1,
      away: (x: number, y: number, z: number, out: Vec3) => [x, y, z].forEach((v, c) => (out[c] = v / Math.hypot(x, y, z))),
      push: (p: Float32Array, o: number, goal: number) => {
        const l = Math.hypot(p[o], p[o + 1], p[o + 2])
        if (l < 0.1 + goal) for (let c = 0; c < 3; c++) p[o + c] *= (0.1 + goal) / l
      },
    }
    const head = { knot: [0, 0, -1], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], shift: [0, 0, 0], skull: { center: [0, 0, 0], radii: [0.1, 0.1, 0.1] } }
    const growth: Growth = { positions: new Float32Array(POINTS * 3), radii: new Float32Array([0.0001]), root: new Int32Array(1), lock: new Int32Array(1), edge: new Float32Array(1) }
    addKnot({ head, field } as unknown as Scene, { positions: new Float32Array([0, 0, -0.1, 0, 0.1, 0]) } as Roots, growth, random(3))
    const count = growth.radii.length
    expect(growth.positions.length).toBe(count * POINTS * 3)
    expect([growth.root.length, growth.lock.length, growth.edge.length]).toEqual([count, count, count])
    let [wide, deep, low] = [0, 0, Infinity]
    for (let o = POINTS * 3; o < growth.positions.length; o += 3) {
      const [x, y, z] = growth.positions.subarray(o, o + 3)
      wide = Math.max(wide, Math.hypot(x, y))
      deep = Math.max(deep, -z - 0.1)
      low = Math.min(low, field.at(x, y, z))
    }
    expect(wide).toBeGreaterThan(0.028)
    expect(wide).toBeLessThan(0.045)
    expect(deep).toBeGreaterThan(0.02)
    expect(deep).toBeLessThan(0.045)
    expect(low).toBeGreaterThan(0)
    expect(growth.root.slice(1).every((r) => r === 0)).toBe(true)
  })
})

describe('hues of hair', () => {
  const red = (hue: Vec3) => hue[0] / hue[1]
  it('makes olive hair blond', () => expect(red(natural([1.05, 1, 0.45]))).toBeGreaterThan(1.3))
  it('leaves grey, golden, red and green hair alone', () => {
    for (const hue of [[1, 1, 1], [1.6, 0.95, 0.4], [4, 0.4, 0.4], [0.4, 1.2, 0.4]] as Vec3[]) expect(red(natural(hue))).toBeCloseTo(red(hue), 1)
  })
})
