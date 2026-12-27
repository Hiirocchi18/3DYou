import { beforeAll, describe, expect, it } from 'vitest'
import { averageShape, type BodyModel, type Expression } from '@/body/BodyModel'
import { lipsOf, teethOf, TONGUE } from '@/body/mouth'
import { BONES } from '@/body/skeleton'
import { inMouth, inMouthMap, MouthOpening, slitOf } from '@/render/mouthLight'
import { loadBody } from './setup'

let model: BodyModel
let rest: Float32Array
beforeAll(async () => {
  model = await loadBody()
  rest = model.shape(averageShape())
})

/** Light on a point just above the edge of the upper front teeth and on the tongue, for an expression. */
function light(expression: Expression) {
  const live = model.express(rest.slice(), expression)
  const opening = new MouthOpening(model)
  opening.setBody(rest)
  opening.read(live)
  const middle = lipsOf(model).columns[lipsOf(model).columns.length >> 1]
  const { upper } = teethOf(rest)
  const tongue = live.slice(TONGUE.from * 3, TONGUE.to * 3)
  const on = opening.light(tongue, new Float32Array(tongue.length / 3), { behind: true })
  return {
    tooth: opening.light([0, upper.edge + 0.001, upper.front], new Float32Array(1))[0],
    tongue: on.reduce((most, v) => Math.max(most, v), 0),
    deepest: on.reduce((least, v) => Math.min(least, v), 1),
    before: opening.light([0, live[middle.upper[0] * 3 + 1], live[middle.upper[0] * 3 + 2] + 0.02], new Float32Array(1))[0],
    colours: opening.colours({ upper: 0.4, lower: 0 }),
  }
}

describe('the light in the mouth', () => {
  it('falls on nothing else that lies in that corner of the map', () => {
    const bones = new Set<string>()
    const spare = { inside: Infinity, outside: Infinity }
    model.quads.forEach((v, i) => {
      if (v >= 13380) return
      const [u, w] = [model.uvs[model.uvQuads[i] * 2], model.uvs[model.uvQuads[i] * 2 + 1]]
      const inside = inMouthMap(u, w)
      if (inside) bones.add(BONES[model.skinBones[v * 4]])
      // a few pixels of a map with 2048 of them lie between the mouth and the fingers beside it
      if (w < 0.14 && u > 0.69 && u < 0.8) spare[inside ? 'inside' : 'outside'] = Math.min(spare[inside ? 'inside' : 'outside'], Math.abs(u - (w < 0.11 ? 0.7545 : 0.768)) * 2048)
    })
    expect([...bones]).toEqual(['head'])
    expect(spare.inside).toBeGreaterThan(4)
    expect(spare.outside).toBeGreaterThan(4)
  })

  it('stays out behind closed lips', () => {
    const { tooth, tongue } = light({})
    expect(tooth).toBeLessThan(0.25)
    expect(tongue).toBeLessThan(0.05)
  })

  it('gets in with the opening, and to the teeth before the tongue', () => {
    const [little, wide] = [light({ jawOpen: 0.15, mouthUpperUpLeft: 0.4, mouthUpperUpRight: 0.4 }), light({ jawOpen: 0.7, mouthUpperUpLeft: 0.6, mouthUpperUpRight: 0.6 })]
    expect(little.tooth).toBeGreaterThan(0.3)
    expect(wide.tooth).toBeGreaterThan(little.tooth)
    expect(wide.tongue).toBeGreaterThan(little.tongue)
    expect(wide.tooth).toBeGreaterThan(wide.tongue)
    expect(wide.deepest).toBeLessThan(wide.tongue * 0.7)
  })

  it('gives numbers between none and all of it, everywhere', () => {
    const live = model.express(rest.slice(), { jawOpen: 0.5, mouthSmileLeft: 0.8, mouthSmileRight: 0.8 })
    const opening = new MouthOpening(model)
    opening.setBody(rest)
    opening.read(live)
    const list = Uint32Array.from({ length: 100 }, (_, i) => i * 130)
    const out = opening.light(live, new Float32Array(live.length / 3).fill(-1), { list })
    expect(list.every((v) => out[v] >= 0 && out[v] <= 1)).toBe(true)
    expect(out.filter((v) => v === -1).length).toBe(out.length - list.length)
  })

  it('shows light teeth above dark red flesh', () => {
    const { teeth, flesh } = light({ jawOpen: 0.3, mouthUpperUpLeft: 0.5, mouthUpperUpRight: 0.5 }).colours
    expect(teeth[1]).toBeGreaterThan(3 * flesh[1])
    expect(flesh[0] / flesh[1]).toBeGreaterThan(teeth[0] / teeth[1])
  })
})

it('keeps a slit dark in the studio that the photo leaves black, and white teeth white', () => {
  const studio = (got: number, seen: [number, number, number]) => inMouth(got ** slitOf(seen))[0]
  // teeth that the photo shows as bright as expected, or brighter
  expect(slitOf([1.7, 1.9, 2])).toBe(1)
  expect(slitOf([0.95, 0.92, 0.88])).toBeLessThan(1.05)
  // half open lips over black: far less light than expected, but the same mouth in a wide smile gets nearly all of it
  const black: [number, number, number] = [0.25, 0.03, 0.08]
  expect(studio(0.5, black)).toBeLessThan(0.65 * inMouth(0.5)[0])
  expect(studio(0.9, black)).toBeGreaterThan(0.85 * inMouth(0.9)[0])
  expect(slitOf([0, 0, 0])).toBeLessThan(2.5)
})
