import { beforeAll, describe, expect, it } from 'vitest'
import type { BodyModel } from '@/body/BodyModel'
import { BodySurface } from '@/render/BodySurface'
import { BODIES, loadBody } from './setup'

let model: BodyModel
beforeAll(async () => {
  model = await loadBody()
})

const worst = (a: Float32Array, b: Float32Array) => a.reduce((most, x, i) => Math.max(most, Math.abs(x - b[i])), 0)

describe('BodySurface', () => {
  it('gives the same skin from a quick update as from a full rebuild', () => {
    const expression = { jawOpen: 0.7, eyeBlinkLeft: 1, mouthSmileRight: 0.8, browInnerUp: 0.5 }
    const quick = new BodySurface(model)
    quick.setShape(BODIES.heavy, null, { mouthPucker: 1 })
    quick.express({ cheekPuff: 1 })
    quick.express(expression)
    const full = new BodySurface(model)
    full.setShape(BODIES.heavy, null, expression)
    expect(worst(quick.positions, full.positions)).toBeLessThan(1e-6)
    expect(worst(quick.normals, full.normals)).toBeLessThan(1e-4)
  })

  it('goes back to the resting face', () => {
    const s = new BodySurface(model)
    s.setShape(BODIES.average, null, {})
    const before = s.positions.slice()
    s.express({ jawOpen: 1 })
    expect(worst(s.positions, before)).toBeGreaterThan(0.01)
    s.express({})
    expect(worst(s.positions, before)).toBeLessThan(1e-7)
  })

  it('uploads only a part of the skin for an expression', () => {
    const { movingCorners, pointOf } = new BodySurface(model).topology
    expect(movingCorners).toBeGreaterThan(1000)
    expect(movingCorners).toBeLessThan(pointOf.length * 0.6)
  })

  it('has unit normals that point outwards', () => {
    const s = new BodySurface(model)
    for (const shape of Object.values(BODIES)) {
      s.setShape(shape, null, {})
      let volume = 0
      const { indices } = s.topology
      const p = s.positions
      for (let t = 0; t < indices.length; t += 3) {
        const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3]
        volume += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6
      }
      expect(volume).toBeGreaterThan(0.03)
      for (let i = 0; i < s.normals.length; i += 3 * 97) expect(Math.hypot(s.normals[i], s.normals[i + 1], s.normals[i + 2])).toBeCloseTo(1, 4)
    }
  })

  it('leaves out skin only where all of it is covered', () => {
    const s = new BodySurface(model)
    const all = s.topology.indices.length
    expect(s.visibleTriangles(new Uint8Array(13380)).length).toBe(all)
    expect(s.visibleTriangles(new Uint8Array(13380).fill(1)).length).toBe(0)
    s.setShape(BODIES.average, null, {})
    const chest = Uint8Array.from({ length: 13380 }, (_, v) => (s.rest[v * 3 + 1] > 1.1 && s.rest[v * 3 + 1] < 1.3 ? 1 : 0))
    const left = s.visibleTriangles(chest)
    expect(left.length).toBeLessThan(all)
    for (const c of left) if (c >= s.topology.movingCorners && s.topology.pointOf[c] < 13380) expect(s.positions[c * 3 + 1] < 1.14 || s.positions[c * 3 + 1] > 1.26 || !chest[s.topology.pointOf[c]]).toBe(true)
  })
})
