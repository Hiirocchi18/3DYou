import { describe, expect, it } from 'vitest'
import type { Scan, ScanGarment } from '@/avatar/types'
import { averageShape, SKIN_VERTS, type BodyShape } from '@/body/BodyModel'
import { measureBody } from '@/body/measure'
import { BONES, makeRig, restPose } from '@/body/skeleton'
import { triangulate, vertexNormals } from '@/core/mesh'
import { figureOf, follow } from '@/fit/figure'
import { model } from '../hair/setup'

/** The bone that most of a vertex moves with. */
const boneOf = (v: number) => {
  let most = 0
  for (let k = 1; k < 4; k++) if (model.skinWeights[v * 4 + k] > model.skinWeights[v * 4 + most]) most = k
  return BONES[model.skinBones[v * 4 + most]] ?? 'twist'
}
const bones = Array.from({ length: SKIN_VERTS }, (_, v) => boneOf(v))

/** Cloth over these bones, as many metres from the skin. */
function cloth(id: string, slot: ScanGarment['slot'], layer: number, over: RegExp, gap: number, body: Float32Array): ScanGarment {
  const normals = vertexNormals(body.slice(0, SKIN_VERTS * 3), triangulate(model.quads))
  const list = bones.flatMap((b, v) => (over.test(b) ? [v] : []))
  return {
    id, slot, layer, label: id,
    bindIds: Uint16Array.from(list.flatMap((v) => [v, v, v])), bindWeights: Float32Array.from(list.flatMap(() => [1, 0, 0])),
    offsets: Float32Array.from(list.flatMap((v) => [0, 1, 2].map((c) => normals[v * 3 + c] * gap))),
  } as unknown as ScanGarment
}

const build = (weight: number, details: Record<string, number> = {}): BodyShape => ({ macros: { ...averageShape().macros, weight }, details })
const COAT = /^(pelvis|spine|clavicle|upperarm|lowerarm|twist|thigh)/

function photo(shape: BodyShape, garments: (body: Float32Array) => ScanGarment[]): Pick<Scan, 'shape' | 'residual' | 'garments' | 'pose' | 'camera'> {
  const body = model.shape(shape)
  const rig = makeRig(model.joints(body))
  return { shape, residual: new Float32Array(0), garments: garments(body), pose: restPose(rig), camera: { width: 600, height: 900, focal: 1600, cx: 300, cy: 450, position: [0, 0.9, 4], rotation: [0, 0, 0, 1] } }
}

describe('the figure under loose clothes', () => {
  // a coat made the body stout, but not the calves, which can be seen
  const stout = build(0.88, { calfGirth: -0.35, kneeGirth: -0.25, ankleGirth: -0.1 })
  const scan = photo(stout, (body) => [cloth('photo:top', 'top', 23, COAT, 0.045, body)])
  const figure = figureOf(model, scan)!
  const before = model.shape(stout)
  const bare = figure.offsets(stout, new Set())!
  const after = before.map((v, i) => v + bare[i])

  it('is as slim as the calves below a coat', () => {
    expect(figure.hiders).toEqual(['photo:top'])
    expect(figure.shape.macros.weight).toBeLessThan(0.65)
    const [a, b] = [measureBody(model, before), measureBody(model, after)]
    expect(b.waist).toBeLessThan(a.waist - 0.035)
    expect(b.hips).toBeLessThan(a.hips - 0.025)
    expect(b.chest).toBeLessThan(a.chest - 0.025)
  })

  it('keeps the head, the hands, the feet and every joint', () => {
    for (let v = 0; v < SKIN_VERTS; v++) if (/^(head|thumb|index|middle|ring|pinky|ball)/.test(bones[v])) expect(Math.hypot(bare[v * 3], bare[v * 3 + 1], bare[v * 3 + 2])).toBeLessThan(0.002)
    const [a, b] = [model.joints(before), model.joints(after)]
    for (const name of Object.keys(a)) expect(Math.hypot(...a[name].map((x, i) => x - b[name][i]))).toBeLessThan(1e-6)
    expect(model.height(after)).toBeCloseTo(model.height(before), 5)
  })

  it('leaves alone what can be seen', () => {
    const calves = bones.flatMap((b, v) => (b.startsWith('calf') && before[v * 3 + 1] < 0.3 ? [Math.hypot(bare[v * 3], bare[v * 3 + 1], bare[v * 3 + 2])] : []))
    expect(calves.length).toBeGreaterThan(100)
    expect(Math.max(...calves)).toBeLessThan(0.001)
  })

  it('is not there while the coat is worn', () => {
    expect(figure.offsets(stout, new Set(['photo:top', 'classic-tee']))).toBeNull()
  })

  it('follows the sliders', () => {
    const slider = (weight: number) => {
      const body = { ...stout, macros: { ...stout.macros, weight } }
      const off = figure.offsets(body, new Set())!
      return measureBody(model, model.shape(body).map((v, i) => v + off[i])).waist
    }
    const waist = measureBody(model, after).waist
    expect(slider(0.6)).toBeLessThan(waist - 0.005)
    expect(slider(1)).toBeGreaterThan(waist + 0.05)
  })

  it('is the body of the photo in close clothes', () => {
    expect(figureOf(model, photo(stout, (body) => [cloth('photo:top', 'top', 23, COAT, 0.009, body)]))).toBeNull()
    expect(figureOf(model, photo(stout, () => []))).toBeNull()
  })

  it('has the frame that the person named, or that goes with a beard, not that of a flaring jacket', () => {
    const flaring = { ...stout, macros: { ...stout.macros, frame: 0.02 } }
    const jacket = photo(flaring, (body) => [cloth('photo:top', 'top', 23, COAT, 0.045, body)])
    const beard = { count: 9000 } as Scan['beard']
    expect(figureOf(model, jacket)!.shape.macros.frame).toBeLessThan(0.2)
    expect(figureOf(model, { ...jacket, beard })!.shape.macros.frame).toBeGreaterThan(0.6)
    expect(figureOf(model, { ...jacket, beard, framed: true })!.shape.macros.frame).toBeLessThan(0.2)
  })

  it('keeps the legs in trousers that stay on', () => {
    const both = photo(stout, (body) => [cloth('photo:bottom', 'bottom', 2, /^(pelvis|thigh|calf)/, 0.008, body), cloth('photo:top', 'top', 23, /^(pelvis|spine|clavicle|upperarm|lowerarm|twist)/, 0.045, body)])
    const off = figureOf(model, both)!.offsets(stout, new Set(['photo:bottom']))!
    const moves = (test: (v: number) => boolean) => bones.flatMap((_, v) => (test(v) ? [Math.hypot(off[v * 3], off[v * 3 + 1], off[v * 3 + 2])] : []))
    expect(Math.max(...moves((v) => bones[v].startsWith('thigh') && before[v * 3 + 1] < 0.6))).toBeLessThan(0.001)
    const waist = moves((v) => bones[v] === 'spine_02').sort((a, b) => a - b)
    expect(waist[waist.length >> 1]).toBeGreaterThan(0.005)
  })
})

describe('a control that leads to another build', () => {
  it('keeps its ends and meets the figure where the photo was', () => {
    expect(follow(0, 0.88, 0.5, 0, 1)).toBe(0)
    expect(follow(0.88, 0.88, 0.5, 0, 1)).toBeCloseTo(0.5)
    expect(follow(1, 0.88, 0.5, 0, 1)).toBeCloseTo(1)
    expect(follow(-0.4, -0.3, 0, -1, 1)).toBeCloseTo(-0.1429, 3)
    expect(follow(1, 1, 0.5, 0, 1)).toBeCloseTo(0.5)
    expect(follow(0, 0, 0.3, 0, 1)).toBeCloseTo(0.3)
  })
})
