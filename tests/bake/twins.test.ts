import { describe, expect, it } from 'vitest'
import { averageShape, SKIN_VERTS } from '@/body/BodyModel'
import { BONE } from '@/body/skeleton'
import { RenderSurface } from '@/body/surface'
import { rgba } from '@/core/image'
import { rasterTriangles } from '@/core/raster'
import { alikeHalves, twinPoints, twinTexels, usualBrows } from '@/bake/twins'
import { loadBody } from '../render/setup'

const SIZE = 1024
const model = await loadBody()
const surface = new RenderSurface(model.quads, SKIN_VERTS, { bones: model.skinBones, weights: model.skinWeights }, { quads: model.uvQuads, uvs: model.uvs })
const xy = Float32Array.from(surface.uvs, (v, i) => (i % 2 ? 1 - v : v) * SIZE)
const points = surface.points(model.shape(averageShape()))
const head = Float32Array.from({ length: surface.pointCount }, (_, i) => {
  let sum = 0
  for (let k = i * 4; k < i * 4 + 4; k++) if (surface.skin.bones[k] === BONE.head) sum += surface.skin.weights[k]
  return sum
})
const twin = twinTexels({ surface, xy, size: SIZE }, model, head)
/** Where each texel lies on the body. */
const places = new Float32Array(SIZE * SIZE * 3)
rasterTriangles(xy, 2, surface.tris, SIZE, SIZE, (pixel, t, ...b) => {
  for (let c = 0; c < 3; c++) places[pixel * 3 + c] = b.reduce((s, w, k) => s + w * points[surface.pointTris[t * 3 + k] * 3 + c], 0)
})
const place = (pixel: number) => [0, 1, 2].map((c) => places[pixel * 3 + c])
const face = Array.from(twin.keys()).filter((i) => twin[i] >= 0 && places[i * 3 + 2] > 0.09)
/** A strip of skin above the eyes. */
const marks = model.faceLandmarks(model.shape(averageShape()))
const nearBrow = (pixel: number) => {
  const [x, y] = place(pixel)
  return Math.abs(y - marks[105 * 3 + 1]) < 0.007 && Math.abs(x) > 0.015 && Math.abs(x) < 0.05
}

describe('the two halves of a face', () => {
  it('finds the same place on the other side for every point and texel', () => {
    const pairs = twinPoints(surface, model)
    let worst = 0
    for (let i = 0; i < pairs.length; i++) {
      expect(pairs[i]).toBeGreaterThanOrEqual(0)
      expect(pairs[pairs[i]]).toBe(i)
      worst = Math.max(worst, Math.hypot(points[i * 3] + points[pairs[i] * 3], points[i * 3 + 1] - points[pairs[i] * 3 + 1]))
    }
    expect(worst).toBeLessThan(0.002)
    expect(face.length).toBeGreaterThan(20000)
    const off = face.map((i) => Math.hypot(place(i)[0] + place(twin[i])[0], place(i)[1] - place(twin[i])[1])).sort((a, b) => a - b)
    expect(off[Math.floor(off.length * 0.95)]).toBeLessThan(0.0016)
  })

  it('takes a tint from one half when both are seen, and nothing when only one is', () => {
    const base = rgba(SIZE, SIZE)
    base.data.fill(150)
    const none = new Uint8Array(SIZE * SIZE)
    const cover = new Uint8Array(SIZE * SIZE).fill(255)
    const paint = (seen: (x: number) => number) => {
      const color = rgba(SIZE, SIZE)
      // the left half is darker and greener
      for (const i of face) color.data.set(place(i)[0] > 0 ? [110, 118, 100, seen(1) * 255] : [150, 130, 115, seen(-1) * 255], i * 4)
      alikeHalves({ surface, xy, size: SIZE, base }, { color, brows: none, lipped: none, mixed: none, cover }, twin)
      const middle = (side: number) => [0, 1, 2].map((k) => {
        const of = face.filter((i) => place(i)[0] * side > 0.02 && place(i)[0] * side < 0.05).map((i) => color.data[i * 4 + k])
        return of.reduce((s, v) => s + v, 0) / of.length
      })
      return [middle(1), middle(-1)]
    }
    const [left, right] = paint(() => 1)
    left.forEach((v, k) => expect(Math.abs(v - right[k])).toBeLessThan(6))
    expect(left[0]).toBeGreaterThan(120)
    const [shown, hidden] = paint((side) => (side > 0 ? 1 : 0))
    expect(shown[0]).toBeCloseTo(110, 0)
    expect(hidden[0]).toBeCloseTo(150, 0)
    // what differs because hair grows there on one side is left alone
    for (const i of face) if (place(i)[0] > 0) cover[i] = 140
    const [hair, skin] = paint(() => 1)
    expect(hair[0]).toBeCloseTo(110, 0)
    expect(skin[0]).toBeCloseTo(150, 0)
  })

  it('draws usual brows when both are hidden', () => {
    const map = { surface, xy, size: SIZE }
    const brows = usualBrows(map, model, () => 0, () => 0)!
    const inside = face.filter(nearBrow)
    const mean = (list: number[]) => list.reduce((s, i) => s + brows[i], 0) / list.length
    expect(mean(inside.filter((i) => place(i)[0] > 0))).toBeGreaterThan(45)
    expect(mean(inside.filter((i) => place(i)[0] < 0))).toBeGreaterThan(45)
    // nothing on the cheeks or the forehead
    expect(mean(face.filter((i) => Math.abs(place(i)[1] - marks[105 * 3 + 1]) > 0.02))).toBeLessThan(0.5)
    // somebody whose bare brows are seen has none, and one brow is enough to know both
    expect(usualBrows(map, model, () => 1, () => 0)).toBeNull()
    expect(usualBrows(map, model, (i) => (place(i)[0] > 0 ? 1 : 0), (i) => (place(i)[0] > 0 && nearBrow(i) ? 1 : 0))).toBeNull()
  })
})
