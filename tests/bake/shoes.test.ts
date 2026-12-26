import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { averageShape, BodyModel, SKIN_VERTS } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { BONE, BONES, makeRig, SIDES, skinMatrices, type Rig } from '@/body/skeleton'
import { bakeShoes } from '@/bake/shoe'
import { showsToes } from '@/bake/shoeCollar'
import { evenLight, mainOf, settleLight, takeLight, whiteOf } from '@/bake/shoeLight'
import { goOn } from '@/bake/shoeSock'
import { clearLines } from '@/bake/shoeSheet'
import type { Panel } from '@/bake/shoeSkin'
import { cutStraps } from '@/bake/shoeStraps'
import { footIn, makeRoom, moveAlong, wrap } from '@/bake/shoeWrap'
import { Shot } from '@/bake/shot'
import { plane, rgba } from '@/core/image'
import { skinPositions, triangulate, vertexNormals } from '@/core/mesh'
import { readPack } from '@/core/pack'
import { projectPoints, renderDepth } from '@/core/raster'
import { add, qAxis, qMul, rotate, sub, type Vec3 } from '@/core/vec'
import { formsOf, type FeetFit } from '@/fit/feet'
import type { FoundGarment } from '@/fit/garments'
import { facesOf, shapeShoe, usualShoe } from '@/fit/shoe'
import { shodFeet } from '@/fit/shoeFoot'
import { lastOf, shoeSkin, toRest } from '@/fit/shoePose'

describe('socks', () => {
  it('go on with their stripes around the leg and up below the trousers', () => {
    const [width, height] = [90, 60]
    const count = width * height
    const picture = { width, height, color: new Float32Array(count * 3), cover: new Float32Array(count).fill(1), weight: new Float32Array(count), told: new Float32Array(count) }
    const stripe = (y: number) => (y % 10 < 5 ? 0.6 : 0.1)
    for (let y = 20; y < 40; y++)
      for (let x = 30; x < 60; x++) {
        picture.weight[y * width + x] = 1
        picture.color.fill(stripe(y), (y * width + x) * 3, (y * width + x) * 3 + 3)
      }
    goOn(picture, [0.9, 0.9, 0.9])
    for (const x of [0, 45, 89]) for (let y = 20; y < 40; y++) expect(picture.color[(y * width + x) * 3]).toBeCloseTo(stripe(y), 5)
    // above and below there is nothing but the two colours either
    expect([...picture.color].every((v) => Math.abs(v - 0.6) < 1e-5 || Math.abs(v - 0.1) < 1e-5)).toBe(true)
  })
})

describe('socks with a pattern', () => {
  const [width, height] = [300, 120]
  /** What is around the leg when a piece of 60 by 40 pixels is seen of it. */
  const around = (pattern: (x: number, y: number) => number) => {
    const count = width * height
    const picture = { width, height, color: new Float32Array(count * 3), cover: new Float32Array(count).fill(1), weight: new Float32Array(count), told: new Float32Array(count) }
    for (let y = 40; y < 80; y++) for (let x = 120; x < 180; x++) picture.weight[y * width + x] = 1
    for (let i = 0; i < count; i++) if (picture.weight[i]) picture.color.fill(pattern(i % width, Math.floor(i / width)), i * 3, i * 3 + 3)
    goOn(picture, [0.9, 0.9, 0.9])
    return (x: number, y: number) => picture.color[(y * width + x) * 3]
  }

  it('keep checks in line', () => {
    const checks = (x: number, y: number) => ((Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? 0.6 : 0.05)
    const at = around(checks)
    let same = 0
    for (let y = 5; y < 120; y += 10) for (let x = 5; x < 300; x += 10) if (Math.abs(at(x, y) - checks(x, y)) < 1e-5) same++
    expect(same / (12 * 30)).toBeGreaterThan(0.95)
  })

  it('make no columns of bricks', () => {
    const tones = [0.04, 0.6, 0.1, 0.35, 0.8, 0.06, 0.2, 0.5, 0.09, 0.7, 0.05, 0.3]
    const at = around((x, y) => tones[(Math.floor(x / 20) + 5 * Math.floor(y / 10)) % 12])
    // a column has very few colours from top to bottom
    const colours = [15, 60, 230, 280].map((x) => new Set(Array.from({ length: 12 }, (_, i) => at(x, i * 10 + 5).toFixed(3))).size)
    expect(Math.min(...colours)).toBeGreaterThan(3)
  })
})

describe('straps', () => {
  const [width, height] = [240, 100]
  /** A side view of 24 by 10 centimetres with straps where `leather` says so. */
  const view = (leather: (z: number, y: number) => boolean, noise = 0) => {
    const [cover, told, side] = [new Float32Array(width * height), new Float32Array(width * height).fill(1), new Float32Array(width * height * 2)]
    for (let i = 0; i < cover.length; i++) {
      const [z, y] = [(i % width) / 1000, (height - Math.floor(i / width)) / 1000]
      side.set([z, y], i * 2)
      // torn borders and holes, always the same ones
      cover[i] = leather(z, y) !== Math.sin(i * 12.9898) * 43758.5453 % 1 > 1 - noise ? 1 : 0
    }
    return { width, height, cover, told, side }
  }
  const two = (z: number, y: number) => Math.abs(z - 0.17) < 0.02 || Math.abs(y - 0.08) < 0.008

  it('come out with clean edges where the photo shows them', () => {
    const found = cutStraps(view(two, 0.1))!
    expect(found).not.toBeNull()
    expect(found.explained).toBeGreaterThan(0.7)
    const cut = found.cover
    let wrong = 0
    // the strap at the ankle ends the shoe: nothing stands up above it
    for (let i = 0; i < cut.length; i++) {
      const [z, y] = [(i % width) / 1000, (height - Math.floor(i / width)) / 1000]
      if (y < 0.086 && cut[i] > 0.5 !== two(z, y)) wrong++
    }
    expect(wrong / cut.length).toBeLessThan(0.04)
  })

  it('close behind the heel where the photo does not look', () => {
    const seen = view((z) => z < 0.05)
    for (let i = 0; i < seen.told.length; i++) if (i % width < 25) seen.told[i] = 0
    const { cover } = cutStraps(seen)!
    expect([5, 40, 90].map((x) => cover[50 * width + x])).toEqual([1, 1, 0])
  })

  it('are not made up when no leather was seen', () => {
    expect(cutStraps(view(() => false))).toBeNull()
  })
})

describe('the look of shoes', () => {
  it('takes the colour of most of the leather, not of its shine', () => {
    const color = new Float32Array(3000)
    for (let i = 0; i < 1000; i++) color.set(i % 10 ? [0.05, 0.05, 0.05] : [0.8, 0.8, 0.8], i * 3)
    const main = mainOf([{ color, weight: new Float32Array(1000).fill(1) }])!
    for (const v of main.color) expect(v).toBeLessThan(0.1)
  })

  it('is that of the photo in its light, whatever the other shoe added', () => {
    const [w, h] = [80, 60]
    const flat = (rgb: number[]) => Float32Array.from({ length: w * h * 3 }, (_, i) => rgb[i % 3])
    // only the left half was seen
    const weight = Float32Array.from({ length: w * h }, (_, i) => (i % w < 40 ? 1 : 0))
    const glow = [0, 1, 2].map(() => new Float32Array(w * h).fill(0.1))
    settleLight(glow, flat([0.6, 0.55, 0.5]), weight, flat([0.4, 0.55, 0.7]), w, h)
    const at = 30 * w + 10
    expect(0.4 * Math.exp(glow[0][at])).toBeCloseTo(0.6, 2)
    expect(0.7 * Math.exp(glow[2][at])).toBeCloseTo(0.5, 2)
    expect(glow[0][30 * w + 78]).toBeCloseTo(0.1, 5)
  })

  it('is white when the photo shows it white, however strong and warm the sun was', () => {
    const shoe = (own: number[], seen: number[]) => {
      const all = (rgb: number[]) => Float32Array.from({ length: 3000 }, (_, i) => rgb[i % 3])
      const more = whiteOf([{ color: all(own), weight: new Float32Array(1000).fill(1), seen: all(seen) }], own)
      return own.map((v, k) => v * Math.exp(more[k]))
    }
    // grey and blue without the light of the sun
    const white = shoe([0.22, 0.27, 0.38], [0.86, 0.88, 0.85])
    expect(Math.min(...white)).toBeGreaterThan(0.55)
    expect(white[2] / white[0]).toBeLessThan(1.15)
    // cream stays cream
    const cream = shoe([0.3, 0.26, 0.19], [0.85, 0.76, 0.6])
    expect(cream[0]).toBeGreaterThan(0.4)
    expect(cream[2] / cream[0]).toBeCloseTo(0.19 / 0.3, 2)
    // grey shoes in the shade, black ones, and the white stripe of a black one
    expect(shoe([0.2, 0.2, 0.2], [0.3, 0.3, 0.3])).toEqual([0.2, 0.2, 0.2])
    expect(shoe([0.02, 0.02, 0.02], [0.05, 0.05, 0.05])).toEqual([0.02, 0.02, 0.02])
  })

  it('is as bright as white leather in the sun, though it looks blue without that', () => {
    const [w, h] = [80, 60]
    const all = (rgb: number[]) => Float32Array.from({ length: w * h * 3 }, (_, i) => rgb[i % 3])
    const color = all([0.57, 0.7, 0.94])
    takeLight([{ id: 'upper', width: w, height: h, color, weight: new Float32Array(w * h).fill(1), seen: all([0.88, 0.9, 0.93]) } as unknown as Panel, null])
    const at = (30 * w + 40) * 3
    expect(Math.min(color[at], color[at + 1], color[at + 2])).toBeGreaterThan(0.52)
    expect(Math.max(color[at], color[at + 1], color[at + 2])).toBeLessThan(0.65)
  })

  it('keeps laces on black leather clear and the grain of it calm', () => {
    const [w, h] = [80, 60]
    const color = Float32Array.from({ length: w * h * 3 }, (_, i) => {
      const x = Math.floor(i / 3) % w
      return x > 38 && x < 42 ? 0.012 : x === 10 ? 0.0205 : 0.02
    })
    clearLines(color, w, h, 0.5, 1)
    const at = (x: number) => color[(30 * w + x) * 3]
    expect(at(40) / at(60)).toBeLessThan(0.55)
    expect(at(10) / at(20)).toBeCloseTo(1.02, 1)
  })

  it('knows no light where nothing was seen', () => {
    const { data } = evenLight(4, 4)
    for (let i = 4; i < data.length; i++) expect(data[i]).toBe(data[i % 4])
  })
})

describe('a foot in motion', () => {
  let model: BodyModel
  let rest: Float32Array
  let rig: Rig
  let triangles: ArrayLike<number>

  beforeAll(async () => {
    model = new BodyModel(await readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack'))))
    rest = model.shape(averageShape())
    rig = makeRig(model.joints(rest))
    triangles = triangulate(model.quads)
  })

  /** Skin matrices of a foot that turns at the ankle and the ball. */
  const bent = (ankle: number, ball: number) => {
    const world = { q: rig.rest.slice(), p: BONES.map((name): Vec3 => rig.joints[name]) }
    world.q[BONE.foot_l] = qMul(qAxis([1, 0, 0], ankle), rig.rest[BONE.foot_l])
    world.p[BONE.ball_l] = add(world.p[BONE.foot_l], rotate(world.q[BONE.foot_l], rig.offset[BONE.ball_l]))
    world.q[BONE.ball_l] = qMul(qAxis([1, 0, 0], ankle + ball), rig.rest[BONE.ball_l])
    return skinMatrices(rig, world)
  }

  /** The upper of a shoe, and the skin that was pressed into it, both at rest. */
  const shod = (open: boolean) => {
    // tight and high, so that there is something to do
    const plan = open ? usualShoe() : { ...usualShoe(), width: 0.088, box: 0.024, room: 0.01, opening: { back: 0.15, side: 0.15, front: 0.15 } }
    const form = formsOf(model, rest, rig, SKIN_VERTS).l!
    const residual = new Float32Array(rest.length)
    if (!open) shodFeet(model, rig, rest, residual, { plan, up: [0, 1, 0], bare: false, miss: [0, 0], feet: { l: { turn: [0, 0, 0, 1], at: [0, 0, 0], bend: 0, form }, r: null } }, SKIN_VERTS)
    const body = rest.map((v, i) => v + residual[i])
    const last = lastOf(rig, plan, form)
    const { columns, rows, points } = shapeShoe(plan, form, { columns: 64, upper: 24 }).sheets[0]
    const { bones, weights: usual } = shoeSkin(last, points)
    const foot = footIn(last, body, triangles, model, SKIN_VERTS, bones)
    if (open) wrap(points, columns, rows, foot)
    else makeRoom(points, columns, rows, foot, false)
    const weights = moveAlong(points, columns, rows, usual, foot)
    return { body, columns, rows, points, bones, weights, upper: toRest(last, points, { bones, weights }) }
  }

  it('never comes through the leather, and the leather does not tear', () => {
    const { body, columns, rows, bones, weights, upper } = shod(false)
    for (let i = 0; i < weights.length; i += 4) expect(weights[i] + weights[i + 1] + weights[i + 2]).toBeCloseTo(1, 4)
    const faces = facesOf({ columns, rows }, 0, true)
    let tight = 0
    for (const [ankle, ball] of [[0, 0], [0.4, 0], [-0.4, 0], [0.2, -0.6], [0, 0.3]]) {
      const matrices = bent(ankle, ball)
      const skin = skinPositions(body, model.skinBones, model.skinWeights, matrices)
      const normals = vertexNormals(skin, triangles)
      const leather = skinPositions(upper, bones, weights, matrices)
      let through = 0
      for (let i = (columns + 1) * 3 * 5; i < leather.length; i += 3) {
        let [near, least] = [0, Infinity]
        for (let v = 0; v < SKIN_VERTS * 3; v += 3) {
          const d = (skin[v] - leather[i]) ** 2 + (skin[v + 1] - leather[i + 1]) ** 2 + (skin[v + 2] - leather[i + 2]) ** 2
          if (d < least) [near, least] = [v, d]
        }
        const out = [0, 1, 2].reduce((sum, k) => sum + (leather[i + k] - skin[near + k]) * normals[near + k], 0)
        // pressed toes have folds, whose normals say nothing about leather a centimetre away
        if (out < -0.001 && least < 0.009 ** 2) through++
        // tights and lining lie in between
        if (out < 0.005) tight++
      }
      expect(through).toBe(0)
      // edges stay about as long as they were
      for (const t of [0, 1, 2]) for (let f = t; f < faces.length; f += 3) {
        const [a, b] = [faces[f] * 3, faces[f - t + ((t + 1) % 3)] * 3]
        const long = (p: ArrayLike<number>) => Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2])
        expect(long(leather)).toBeLessThan(long(upper) * 1.6 + 0.004)
      }
    }
    expect(tight).toBeLessThan(30)
  }, 60000)

  it('lies under the straps of an open shoe', () => {
    const { body, points, upper, columns } = shod(true)
    expect(points.every(Number.isFinite)).toBe(true)
    let far = 0
    for (let i = (columns + 1) * 3 * 8; i < upper.length; i += 3) {
      let least = Infinity
      for (let v = 0; v < SKIN_VERTS * 3; v += 3) least = Math.min(least, Math.hypot(body[v] - upper[i], body[v + 1] - upper[i + 1], body[v + 2] - upper[i + 2]))
      if (least > 0.012) far++
    }
    expect(far / (upper.length / 3)).toBeLessThan(0.05)
  })
})

describe('open and closed shoes', () => {
  it('are told by the skin that both of them show', () => {
    expect(showsToes([{ skin: 60, all: 200 }, { skin: 80, all: 200 }])).toBe(true)
    expect(showsToes([{ skin: 0, all: 200 }, { skin: 80, all: 200 }])).toBe(false)
    // too little of a shoe to say anything
    expect(showsToes([{ skin: 5, all: 8 }])).toBe(false)
    expect(showsToes([])).toBe(false)
  })
})

/** Photos of shoes that were never made, 240 pixels wide. */
describe('shoes in a photo', () => {
  const SIZE = 240
  const skinTone = [0.39, 0.14, 0.06]
  const brown = [0.22, 0.093, 0.043]
  let model: BodyModel
  let rest: Float32Array
  let rig: Rig
  let triangles: Uint32Array

  beforeAll(async () => {
    model = new BodyModel(await readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack'))))
    rest = model.shape(averageShape())
    rig = makeRig(model.joints(rest))
    triangles = Uint32Array.from(triangulate(model.quads)).filter((_, i, all) => all[i - (i % 3)] < SKIN_VERTS && all[i - (i % 3) + 1] < SKIN_VERTS && all[i - (i % 3) + 2] < SKIN_VERTS)
  })

  /** Someone in shoes seen from the front and above. `leather` says what lies at a place of a shoe, in the frame of the shoe: a colour, or bare skin. */
  const shoot = (leather: (x: number, y: number, z: number) => number[] | null) => {
    const plan = { ...usualShoe(), welt: 0.004 }
    const forms = formsOf(model, rest, rig, SKIN_VERTS)
    const matrices = skinMatrices(rig, { q: rig.rest.slice(), p: BONES.map((name): Vec3 => sub(rig.joints[name], [0, 1.2, 1.6])) })
    const points = skinPositions(rest.slice(0, SKIN_VERTS * 3), model.skinBones, model.skinWeights, matrices)
    const camera = { width: SIZE, height: SIZE, focal: 480, cx: SIZE / 2, cy: -230 }
    const [all, faces, places]: number[][] = [[...points], [...triangles], []]
    for (const side of SIDES) {
      const last = lastOf(rig, plan, forms[side]!)
      for (const sheet of shapeShoe(plan, forms[side]!, { columns: 96, upper: 40 }).sheets) {
        const skin = shoeSkin(last, sheet.points)
        const first = all.length / 3
        for (const v of skinPositions(toRest(last, sheet.points, skin), skin.bones, skin.weights, matrices)) all.push(v)
        for (const v of sheet.points) places.push(v)
        for (const f of facesOf(sheet)) faces.push(first + f)
      }
    }
    const { triangle } = renderDepth(projectPoints(camera, Float32Array.from(all)), faces, SIZE, SIZE)
    const image = rgba(SIZE, SIZE)
    const classes = { background: plane(SIZE, SIZE), hair: plane(SIZE, SIZE), bodySkin: plane(SIZE, SIZE), faceSkin: plane(SIZE, SIZE), clothes: plane(SIZE, SIZE), other: plane(SIZE, SIZE) }
    const [matte, share] = [plane(SIZE, SIZE), plane(SIZE, SIZE)]
    triangle.forEach((t, i) => {
      const v = t < 0 ? 0 : faces[t * 3] - SKIN_VERTS
      const seen = t < 0 ? [0.35, 0.37, 0.4] : v < 0 ? null : leather(places[v * 3], places[v * 3 + 1], places[v * 3 + 2])
      ;(seen ?? skinTone).forEach((c, k) => (image.data[i * 4 + k] = Math.round(255 * (1.055 * c ** (1 / 2.4) - 0.055))))
      image.data[i * 4 + 3] = 255
      matte.data[i] = t < 0 ? 0 : 1
      share.data[i] = t >= 0 && seen ? 1 : 0
      const of = t < 0 ? classes.background : seen ? classes.clothes : classes.bodySkin
      of.data[i] = 1
    })
    const crop = { cx: SIZE / 2, cy: SIZE / 2, half: SIZE / 2 }
    const view = { image, matte, classes, crop, size: SIZE } as unknown as ConstructorParameters<typeof Shot>[2]['body']
    const shot = new Shot({ x: 0, y: 0, scale: 1, image }, camera, { head: view, body: view }, points, triangles)
    const fit: FeetFit = { plan, up: [0, 1, 0], bare: false, miss: [0, 0], feet: { l: { turn: [0, 0, 0, 1], at: [0, 0, 0], bend: 0, form: forms.l! }, r: { turn: [0, 0, 0, 1], at: [0, 0, 0], bend: 0, form: forms.r! } } }
    const garment = { id: 'photo:shoes', label: 'Shoes', slot: 'shoes', layer: 0, share } as unknown as FoundGarment
    const light = Float32Array.from({ length: 27 }, (_, i) => (i < 3 ? 1 : 0))
    return bakeShoes(garment, [garment], { fit, rig, matrices, rest, model, skinVertices: SKIN_VERTS, points, triangles }, { shot, light, share, crop })!
  }

  it('stay closed when brown leather shines in the colour of skin', () => {
    const { shoes, collar } = shoot((x, y) => (y > 0.05 ? skinTone : y < 0.02 ? [0.03, 0.02, 0.015] : brown.map((v) => v * (1 + 0.3 * Math.sin(x * 400)))))
    expect(collar.open).toBe(false)
    // a closed shoe has no holes
    expect(shoes.maps.color.data.every((v, i) => i % 4 < 3 || v === 255)).toBe(true)
  }, 60000)

  it('open up when toes and instep are seen between straps', () => {
    const { collar } = shoot((_, y, z) => (y < 0.022 || (z > 0.17 && z < 0.21) || y > 0.088 ? [0.03, 0.012, 0.008] : null))
    expect(collar.open).toBe(true)
  }, 60000)
})
