import { beforeAll, describe, expect, it } from 'vitest'
import { averageShape, SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { eyeOf, socketsOf } from '@/body/eyes'
import { smoothstep } from '@/core/linalg'
import { loose, steadyEars, unfold } from '@/fit/unfold'
import { loadBody } from '../render/setup'

let model: BodyModel
let rest: Float32Array
beforeAll(async () => {
  model = await loadBody()
  rest = model.shape(averageShape()).slice()
})

/** The rim of an upper lid pushed up by some metres, and the skin above it not at all. */
function lifted(by: number): Float32Array {
  const residual = new Float32Array(rest.length)
  const { centre, radius } = eyeOf(model, rest, 'l')
  const { vertices, height } = socketsOf(model).l
  vertices.forEach((v, i) => {
    if (rest[v * 3 + 1] < centre[1] || height[i] > 0.075) return
    residual[v * 3 + 1] = by * Math.max(0, 1 - Math.abs(rest[v * 3] - centre[0]) / radius)
  })
  return residual
}

describe('unfold', () => {
  it('leaves skin alone that lies well', () => {
    const residual = Float32Array.from(rest, (_, i) => 0.004 * Math.sin(20 * rest[i - (i % 3) + 1] + i % 3))
    const before = residual.slice()
    expect(unfold({ model, rest, residual, expression: { eyeBlinkLeft: 0.4, mouthSmileLeft: 0.5 }, free: loose(model, rest) })).toBe(0)
    expect(residual).toEqual(before)
  })

  it('moves ears as a whole', () => {
    const residual = new Float32Array(rest.length)
    // front and back of the ears are pressed through each other
    const { head } = model.joints(rest)
    for (let v = 0; v < SKIN_VERTS; v++) if (Math.abs(rest[v * 3 + 1] - head[1] - 0.02) < 0.05) residual[v * 3 + 2] = -1.4 * (rest[v * 3 + 2] - head[2]) * smoothstep(0.068, 0.076, Math.abs(rest[v * 3]))
    const free = loose(model, rest)
    const folded = unfold({ model, rest, residual: residual.slice(), expression: {}, free: free.map((f) => f * 1e-6) })
    steadyEars(model, rest, residual, new Float32Array(SKIN_VERTS).fill(1))
    expect(folded).toBeGreaterThan(50)
    expect(unfold({ model, rest, residual, expression: {}, free })).toBeLessThan(folded / 20)
  })

  it('spreads the shift of a lid over the skin above it', () => {
    const residual = lifted(0.0035)
    const before = residual.slice()
    const free = loose(model, rest)
    const none = { model, rest, residual: before.slice(), expression: {}, free: new Float32Array(SKIN_VERTS).fill(1e-6) }
    expect(unfold(none)).toBeGreaterThan(0)
    expect(unfold({ model, rest, residual, expression: {}, free })).toBe(0)
    let moved = 0
    for (let v = 0; v < SKIN_VERTS; v++) {
      const change = Math.hypot(...[0, 1, 2].map((c) => residual[v * 3 + c] - before[v * 3 + c]))
      // the rim itself stays where the photo shows it, and the body below the neck too
      if (!free[v]) expect(change).toBe(0)
      moved = Math.max(moved, change)
    }
    expect(moved).toBeLessThan(0.0035)
  })
})
