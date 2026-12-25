import { beforeAll, describe, expect, it } from 'vitest'
import { averageShape, SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { edgesOf } from '@/fit/edges'
import { innerSkin } from '@/fit/inner'
import { keepLips } from '@/fit/profile'
import { loadBody } from '../render/setup'

let model: BodyModel
/** The average person two and a half metres in front of the camera, whose eyes look at it. */
let start: Float32Array
let marks: Float32Array

beforeAll(async () => {
  model = await loadBody()
  const rest = model.shape(averageShape()).slice(0, SKIN_VERTS * 3)
  marks = model.faceLandmarks(model.shape(averageShape()).slice()).slice()
  start = rest.map((v, i) => (i % 3 === 1 ? v - marks[0 * 3 + 1] : i % 3 === 2 ? v - 2.5 : v))
})

/** Metres towards the camera, and across the picture. */
const split = (offset: Float32Array, v: number) => {
  const p = [0, 1, 2].map((c) => start[v * 3 + c]), l = Math.hypot(...p)
  const near = -[0, 1, 2].reduce((sum, c) => sum + (offset[v * 3 + c] * p[c]) / l, 0)
  return { near, across: Math.hypot(...[0, 1, 2].map((c) => offset[v * 3 + c] + (near * p[c]) / l)) }
}
const nearest = (id: number) => {
  let best = 0
  for (let v = 0, least = Infinity; v < SKIN_VERTS; v++) {
    const d = Math.hypot(...[0, 1, 2].map((c) => start[v * 3 + c] - (marks[id * 3 + c] - (c === 1 ? marks[1] : c === 2 ? 2.5 : 0))))
    if (d < least) [least, best] = [d, v]
  }
  return best
}

describe('lips that a photo shows from the front', () => {
  it('do not stand out like a beak, and stay where they are in the picture', () => {
    const edges = edgesOf(model.quads, start, SKIN_VERTS)
    const inner = innerSkin(model)
    const [upper, lower, chin, nose] = [0, 17, 152, 2].map(nearest)
    // the measured surface pushes the upper lip 9 mm out and the lower one 6 mm in, and the whole face 2 mm forward and 3 mm aside
    const offset = new Float32Array(SKIN_VERTS * 3)
    for (let v = 0; v < SKIN_VERTS; v++) {
      const at = (o: number) => Math.exp(-(((start[v * 3] - start[o * 3]) / 0.022) ** 2) - ((start[v * 3 + 1] - start[o * 3 + 1]) / 0.006) ** 2 - ((start[v * 3 + 2] - start[o * 3 + 2]) / 0.02) ** 2)
      offset[v * 3] = 0.003
      offset[v * 3 + 2] = 0.002 + 0.009 * at(upper) - 0.006 * at(lower)
    }
    const before = offset.slice()
    keepLips(model, edges, inner, start, offset)
    expect(split(before, upper).near - split(before, lower).near).toBeGreaterThan(0.013)
    expect(split(offset, upper).near - split(offset, lower).near).toBeLessThan(0.0035)
    // skin around the mouth still tells where the face is
    for (const v of [upper, lower]) expect(Math.abs(split(offset, v).near - 0.002)).toBeLessThan(0.002)
    for (const v of [upper, lower, chin, nose]) expect(Math.abs(split(offset, v).across - split(before, v).across)).toBeLessThan(0.0001)
    for (const v of [chin, nose]) expect(Math.abs(split(offset, v).near - split(before, v).near)).toBeLessThan(0.0012)
    // and nothing else of the body moves
    let far = 0
    for (let v = 0; v < SKIN_VERTS; v++) if (Math.hypot(start[v * 3] - start[upper * 3], start[v * 3 + 1] - start[upper * 3 + 1], start[v * 3 + 2] - start[upper * 3 + 2]) > 0.09) far = Math.max(far, Math.abs(offset[v * 3 + 2] - before[v * 3 + 2]))
    expect(far).toBeLessThan(1e-6)
  })

  it('follow a face that is turned or further away', () => {
    const edges = edgesOf(model.quads, start, SKIN_VERTS)
    const offset = new Float32Array(SKIN_VERTS * 3).map((_, i) => (i % 3 === 2 ? 0.004 + 0.05 * start[i - 2] : 0))
    const before = offset.slice()
    keepLips(model, edges, innerSkin(model), start, offset)
    for (const id of [0, 17, 61, 291]) expect(Math.abs(offset[nearest(id) * 3 + 2] - before[nearest(id) * 3 + 2])).toBeLessThan(0.0004)
  })
})
