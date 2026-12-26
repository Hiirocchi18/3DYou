import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { bakeGloves } from '@/bake/glove'
import { findGloves, withHands } from '@/bake/gloveFind'
import { gloveSheets } from '@/bake/gloveShape'
import { CLOTH, HAIR, OTHER, SKIN, type Shot } from '@/bake/shot'
import { averageShape, BodyModel, SKIN_VERTS } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { SIDES } from '@/body/skeleton'
import { RenderSurface } from '@/body/surface'
import { linearToSrgb, plane, rgba } from '@/core/image'
import { triangulate } from '@/core/mesh'
import { readPack } from '@/core/pack'
import { rasterTriangles } from '@/core/raster'
import type { PosePoint, Reading, View } from '@/photo/types'

const SIZE = 700
const METRE = 1000
type Paint = (x: number, y: number) => { color: number[]; kind: number }
const FACE = [0.5, 0.32, 0.24]
const WALL = [0.7, 0.68, 0.6]
const COAT = [0.012, 0.012, 0.014]

/** A person of whom only the face and two hands matter: the left hand lies at (200, 350), the right one at (500, 350), both hang down. */
function scene(paint: Paint, skin = FACE) {
  const image = rgba(SIZE, SIZE)
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      paint(x, y).color.forEach((v, c) => (image.data[(y * SIZE + x) * 4 + c] = Math.round(255 * linearToSrgb(v))))
      image.data[(y * SIZE + x) * 4 + 3] = 255
    }
  const mark = (x: number, y: number): PosePoint => ({ x, y, world: [0, 0, 0], visibility: 0.9 })
  const pose = Array.from({ length: 33 }, () => mark(0, 0))
  ;[200, 500].forEach((x, k) => {
    pose[15 + k] = mark(x, 280)
    pose[17 + k] = mark(x - 20, 350)
    pose[19 + k] = mark(x + 20, 350)
  })
  const face = rgba(64, 64)
  for (let i = 0; i < face.data.length; i++) face.data[i] = i % 4 === 3 ? 255 : Math.round(255 * linearToSrgb(skin[i % 4]))
  const classes = { background: plane(64, 64), hair: plane(64, 64), bodySkin: plane(64, 64), faceSkin: plane(64, 64, 1), clothes: plane(64, 64), other: plane(64, 64) }
  const head: View = { crop: { cx: 0, cy: 0, half: 32 }, size: 64, image: face, matte: plane(64, 64, 1), classes, normals: { width: 64, height: 64, data: new Float32Array(64 * 64 * 3) } }
  const reading: Pick<Reading, 'pose' | 'hands' | 'head' | 'detail'> = { pose, hands: { l: null, r: null }, head, detail: { x: 0, y: 0, scale: 1, image } }
  const material = (x: number, y: number, out: Float32Array) => {
    out.fill(0)
    const { kind } = paint(Math.floor(x), Math.floor(y))
    if (kind >= 0) out[kind] = 1
    return 1
  }
  return { reading, shot: { image, material } as unknown as Shot, metre: METRE }
}
const isHand = (x: number, y: number, at: number) => Math.abs(x - at) < 40 && y > 290 && y < 430
const isSleeve = (x: number, y: number, at: number) => Math.abs(x - at) < 45 && y <= 290

const dressed = (hand: (at: number) => { color: number[]; kind: number }): Paint => (x, y) => {
  for (const at of [200, 500]) {
    if (isHand(x, y, at)) return hand(at)
    if (isSleeve(x, y, at)) return { color: COAT, kind: CLOTH }
  }
  return { color: WALL, kind: -1 }
}

describe('gloves in the photo', () => {
  it('finds two brown gloves, and black ones in black sleeves', () => {
    for (const color of [[0.06, 0.022, 0.016], COAT]) {
      const found = findGloves(scene(dressed(() => ({ color, kind: CLOTH }))))
      expect(found?.seen.map(({ side }) => side)).toEqual(['l', 'r'])
      expect(found!.at(200, 380)).toBe(1)
      expect(found!.at(200, 200)).toBe(0)
      expect(found!.at(350, 380)).toBe(0)
    }
  })

  it('leaves bare hands bare, also when the other one is dark', () => {
    expect(findGloves(scene(dressed(() => ({ color: FACE, kind: SKIN }))))).toBeNull()
    expect(findGloves(scene(dressed((at) => (at === 200 ? { color: FACE, kind: SKIN } : { color: COAT, kind: CLOTH }))))).toBeNull()
  })

  it('finds black gloves on somebody with dark skin, and no gloves on dark hands', () => {
    const skin = [0.05, 0.028, 0.02]
    const gloves = findGloves(scene(dressed(() => ({ color: [0.02, 0.015, 0.014], kind: CLOTH })), skin))
    expect(gloves?.seen.map(({ side }) => side)).toEqual(['l', 'r'])
    expect(findGloves(scene(dressed(() => ({ color: skin, kind: SKIN })), skin))).toBeNull()
    // the networks are not sure of a hand in the dark: that is no proof of a glove
    const unsure = scene(dressed(() => ({ color: skin, kind: CLOTH })), skin)
    const { material } = unsure.shot
    unsure.shot.material = (x, y, out) => {
      const inside = material(x, y, out)
      if (y > 290) [out[SKIN], out[CLOTH]] = [0.3 * out[CLOTH], 0.7 * out[CLOTH]]
      return inside
    }
    expect(findGloves(unsure)).toBeNull()
  })

  it('finds leather that passes for a carried thing, also before a street as dark as it', () => {
    const night: Paint = (x, y) => {
      const sleeve = [200, 500].some((at) => isSleeve(x, y, at))
      return { color: sleeve ? [0.08, 0.008, 0.014] : COAT, kind: sleeve ? CLOTH : [200, 500].some((at) => isHand(x, y, at)) ? OTHER : -1 }
    }
    const found = findGloves(scene(night))
    expect(found?.seen.map(({ side }) => side)).toEqual(['l', 'r'])
    expect(found!.at(200, 380)).toBe(1)
    expect(found!.at(350, 380)).toBe(0)
    // a hand that the networks do see holds the thing
    const holding = scene(night)
    holding.reading.hands = { l: {}, r: {} } as never
    expect(findGloves(holding)).toBeNull()
  })

  it('tells a glove from a jumper of its own hue, which is only lighter', () => {
    const glove = [0.02, 0.0065, 0.007]
    const worn: Paint = (x, y) => {
      if (isHand(x, y, 500)) return { color: glove, kind: CLOTH }
      if (isSleeve(x, y, 500)) return { color: COAT, kind: CLOTH }
      return x > 250 && x < 620 ? { color: [0.062, 0.028, 0.03], kind: CLOTH } : { color: WALL, kind: -1 }
    }
    const jumper = scene(worn)
    for (const id of [15, 17, 19]) jumper.reading.pose[id].visibility = 0.1
    const found = findGloves(jumper)
    expect(found?.seen.map(({ side }) => side)).toEqual(['r'])
    expect(found!.at(500, 380)).toBe(1)
    expect(found!.at(420, 380)).toBe(0)
  })

  it('finds the second glove beside its marks, which lie on hair', () => {
    const [glove, hair] = [[0.02, 0.0065, 0.007], [0.14, 0.01, 0.015]]
    const found = findGloves(scene((x, y) => {
      if (Math.abs(x - 200) < 22 && y < 400) return { color: hair, kind: HAIR }
      if (isHand(x, y, 500) || isHand(x, y, 262)) return { color: glove, kind: CLOTH }
      if (isSleeve(x, y, 500) || isSleeve(x, y, 262)) return { color: [0.05, 0.05, 0.04], kind: CLOTH }
      return { color: WALL, kind: -1 }
    }))
    expect(found?.seen.map(({ side }) => side)).toEqual(['l', 'r'])
    expect(found!.at(250, 350)).toBe(1)
    expect(found!.at(200, 350)).toBe(0)
  })

  it('takes no pocket and no bag for a glove', () => {
    const coat: Paint = (x, y) => (x > 80 && x < 620 && y > 100 ? { color: COAT, kind: CLOTH } : { color: WALL, kind: -1 })
    expect(findGloves(scene(coat))).toBeNull()
    expect(findGloves(scene(dressed(() => ({ color: [0.1, 0.04, 0.02], kind: OTHER }))))).toBeNull()
  })

  it('gives the pixels of a glove to the hand', () => {
    const { reading } = scene(dressed(() => ({ color: COAT, kind: CLOTH })))
    const view: View = { ...reading.head, classes: { ...reading.head.classes, clothes: plane(64, 64, 0.9), bodySkin: plane(64, 64, 0.1), other: plane(64, 64) } }
    const out = withHands(view, reading.detail, { seen: [], at: (x) => (x < 0 ? 1 : 0) })
    expect(out.classes.bodySkin.data[0]).toBeCloseTo(1)
    expect(out.classes.clothes.data[0]).toBe(0)
    expect(out.classes.clothes.data[63]).toBeCloseTo(0.9)
  })
})

describe('gloves on the body', async () => {
  const model = new BodyModel(await readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack'))))
  const rest = model.shape(averageShape())
  const joints = model.joints(rest)
  const surface = new RenderSurface(model.quads, SKIN_VERTS, { bones: model.skinBones, weights: model.skinWeights }, { quads: model.uvQuads, uvs: model.uvs })

  it('lies flat without overlaps, close to the hand below', () => {
    const { sheets, width, height } = gloveSheets(surface, rest, joints, { l: 0.03, r: 0.05 })
    expect(sheets.map(({ side }) => side)).toEqual([...SIDES])
    const skin = surface.points(Float32Array.from(rest))
    const taken = new Uint8Array(width * height)
    let twice = 0
    for (const { points, texels, triangles, rest: places } of sheets) {
      expect(points.length).toBeGreaterThan(500)
      for (let i = 0; i < texels.length; i++) expect(texels[i] >= 0 && texels[i] < (i % 2 ? height : width)).toBe(true)
      for (let i = 0; i < points.length; i++) expect(Math.hypot(...[0, 1, 2].map((c) => places[i * 3 + c] - skin[points[i] * 3 + c]))).toBeLessThan(0.008)
      rasterTriangles(texels, 2, triangles, width, height, (pixel) => {
        twice += taken[pixel]
        taken[pixel] = 1
      })
    }
    expect(twice).toBeLessThan(0.01 * taken.reduce((sum, v) => sum + v, 0))
  })

  it('gives both hands the colour of the one glove that is seen', () => {
    const points = Float32Array.from(rest, (v, i) => (i % 3 === 2 ? v - 3 : i % 3 === 1 ? v - 1 : v))
    const leather = [0.06, 0.022, 0.016]
    const shot = {
      image: rgba(1000, 1000),
      camera: { width: 1000, height: 1000, focal: 1300, cx: 500, cy: 500 },
      place: (x: number, y: number, z: number, out: Float64Array) => out.set([500 - (1300 * x) / z, 500 + (1300 * y) / z, -1 / z]),
      visible: () => 1,
      color: (_x: number, _y: number, out: number[]) => leather.forEach((v, c) => (out[c] = v)),
      normal: (_x: number, _y: number, out: Float64Array) => (out.set([0, 0, 1]), true),
      material: (_x: number, _y: number, out: Float32Array) => (out.fill(0), (out[CLOTH] = 1), 1),
    }
    const bytes = [...leather, 1].map((v) => Math.round(255 * linearToSrgb(v)))
    for (let i = 0; i < shot.image.data.length; i++) shot.image.data[i] = bytes[i % 4]
    const light = new Float32Array(27)
    light.fill(1, 0, 3)
    const mask = plane(100, 100, 1)
    const glove = bakeGloves({ model, surface, joints, rest, points, triangles: triangulate(model.quads), shot: shot as unknown as Shot, light }, { seen: [{ side: 'l', x: 0, y: 0, step: 10, mask, lab: [19, 16, 9] }], at: () => 1 })
    expect(glove.slot).toBe('accessory')
    const { color } = glove.maps
    // red over green, wherever there is a glove
    const shares = [0, 1].map((half) => {
      let [red, green] = [0, 0]
      for (let v = half ? glove.uvs.length / 4 : 0; v < (half ? glove.uvs.length / 2 : glove.uvs.length / 4); v += 7) {
        const i = Math.floor((1 - glove.uvs[v * 2 + 1]) * color.height) * color.width + Math.floor(glove.uvs[v * 2] * color.width)
        if (color.data[i * 4 + 3] < 255) continue
        red += color.data[i * 4]
        green += color.data[i * 4 + 1]
      }
      return red / green
    })
    const usual = linearToSrgb(leather[0]) / linearToSrgb(leather[1])
    for (const share of shares) expect(Math.abs(share / usual - 1)).toBeLessThan(0.12)
    for (let v = 0; v < glove.bindWeights.length; v += 3) expect(glove.bindWeights[v] + glove.bindWeights[v + 1] + glove.bindWeights[v + 2]).toBeCloseTo(1, 4)
  })
})
