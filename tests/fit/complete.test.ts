import { beforeAll, describe, expect, it } from 'vitest'
import { averageShape, SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { completeResidual, leanOf } from '@/fit/complete'
import { innerSkin } from '@/fit/inner'
import { weightOf } from '@/fit/skin'
import { loadBody } from '../render/setup'

let model: BodyModel
let rest: Float32Array
let held: Float32Array
let centre: number[]
beforeAll(async () => {
  model = await loadBody()
  rest = model.shape(averageShape()).slice()
  held = weightOf(model, /^head$/)
  centre = [...model.joints(rest).head]
})

/** Offsets of a head that is held a little to the side and turned. */
const turned = (shift: number, yaw: number, roll: number) => {
  const out = new Float32Array(rest.length)
  for (let v = 0; v < SKIN_VERTS; v++) {
    const [x, y, z] = [0, 1, 2].map((c) => rest[v * 3 + c] - centre[c])
    out.set([shift + yaw * z - roll * y, roll * x, -yaw * x].map((d) => d * held[v]), v * 3)
  }
  return out
}
/** A narrower face, the same on both sides. */
const narrow = (out: Float32Array) => {
  for (let v = 0; v < SKIN_VERTS; v++) if (rest[v * 3 + 2] > centre[2] + 0.03) out[v * 3] -= 0.06 * rest[v * 3] * held[v]
  return out
}

describe('the skin that the photo does not show', () => {
  it('tells how the head is held from both halves of the face', () => {
    const seen = new Float32Array(SKIN_VERTS).map((_, v) => (rest[v * 3 + 2] > centre[2] ? 1 : 0))
    const lean = leanOf(model, narrow(turned(0.003, 0.02, -0.015)), seen, rest, held)
    expect(lean.shift).toBeCloseTo(0.003, 3)
    expect(lean.yaw).toBeCloseTo(0.02, 2)
    expect(lean.roll).toBeCloseTo(-0.015, 2)
  })

  it('gets the shape of the other half, but goes along with the whole head', () => {
    // only the left half was seen, and what was found on the right one is wrong
    const seen = new Float32Array(SKIN_VERTS).map((_, v) => (rest[v * 3 + 2] > centre[2] && rest[v * 3] > -0.004 ? 1 : 0))
    const truth = narrow(turned(0.003, 0.02, 0))
    const residual = truth.map((d, i) => (seen[(i / 3) | 0] ? d : 0))
    completeResidual({ model, residual, seen, rest, rims: [], firm: new Float32Array(SKIN_VERTS).fill(1), held, lean: { shift: 0.003, yaw: 0.02, roll: 0 }, inner: innerSkin(model) })
    let [most, count] = [0, 0]
    for (let v = 0; v < SKIN_VERTS; v++) {
      // the right cheek
      if (held[v] < 0.99 || rest[v * 3] > -0.02 || rest[v * 3 + 2] < centre[2] + 0.05) continue
      count++
      most = Math.max(most, Math.hypot(...[0, 1, 2].map((c) => residual[v * 3 + c] - truth[v * 3 + c])))
    }
    expect(count).toBeGreaterThan(200)
    expect(most).toBeLessThan(0.0016)
  })

  it('moves the inside of the nose together with the nose', () => {
    const inner = innerSkin(model)
    const seen = new Float32Array(SKIN_VERTS).map((_, v) => (rest[v * 3 + 2] > centre[2] && inner[v] < 0 ? 1 : 0))
    // the whole face lies further ahead than the controls have it
    const residual = new Float32Array(rest.length)
    for (let v = 0; v < SKIN_VERTS; v++) if (inner[v] < 0) residual[v * 3 + 2] = 0.006 * held[v]
    completeResidual({ model, residual, seen, rest, rims: [], firm: new Float32Array(SKIN_VERTS).fill(1), held, lean: { shift: 0, yaw: 0, roll: 0 }, inner })
    const hidden = Array.from(inner.keys()).filter((v) => inner[v] >= 0 && seen[inner[v]] && Math.abs(rest[v * 3]) < 0.02 && rest[v * 3 + 2] > centre[2] + 0.08)
    expect(hidden.length).toBeGreaterThan(20)
    for (const v of hidden) expect(Math.abs(residual[v * 3 + 2] - residual[inner[v] * 3 + 2])).toBeLessThan(0.0015)
  })
})
