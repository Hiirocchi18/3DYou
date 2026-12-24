import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { averageShape, BodyModel, SKIN_VERTS } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { BONE, BONES, makeRig, restPose, SIDES, skinMatrices, solvePose, type Rig, type WorldPose } from '@/body/skeleton'
import { plane, rgba } from '@/core/image'
import { skinPositions, triangulate, vertexNormals } from '@/core/mesh'
import { readPack } from '@/core/pack'
import { projectPoints, rasterTriangles, type PhotoCamera } from '@/core/raster'
import { add, qAxis, qMul, rotate, sub, type Vec3 } from '@/core/vec'
import { formsOf, placeFeet, placeShoe, turned, type Standing } from '@/fit/feet'
import { facesOf, shapeShoe, usualShoe, type ShoePlan } from '@/fit/shoe'
import { shodFeet } from '@/fit/shoeFoot'
import { fromShoe, lastOf, shoeSkin, toRest } from '@/fit/shoePose'
import { stanceOf, standIn } from '@/fit/shoeStance'

const SIZE = 320
let model: BodyModel
let rest: Float32Array
let rig: Rig

beforeAll(async () => {
  const pack = await readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack')))
  model = new BodyModel(pack)
  rest = model.shape(averageShape())
  rig = makeRig(model.joints(rest))
})

/** The resting body three metres in front of the camera, which is at the height of the knees and looks straight ahead. */
const standing = (): WorldPose => ({ q: rig.rest.slice(), p: BONES.map((name): Vec3 => sub(rig.joints[name], [0, 0.5, 3])) })

describe('a shoe', () => {
  const plans: ShoePlan[] = [usualShoe(), { ...usualShoe(), step: 0.012 }, { ...usualShoe(), toe: 1, front: 0.012, heel: 0.05, block: 1 }, { ...usualShoe(), front: 0.04, heel: 0.1, block: 1, opening: { back: 0.18, side: 0.18, front: 0.18 } }]

  it('stands on the ground and is as long as the foot and a little more', () => {
    const form = formsOf(model, rest, rig, SKIN_VERTS).l!
    for (const plan of plans) {
      const { sheets, stand } = shapeShoe(plan, form, { columns: 64, upper: 20 })
      const y = sheets.flatMap((s) => Array.from(s.points).filter((_, i) => i % 3 === 1))
      expect(Math.min(...y)).toBeGreaterThan(-1e-4)
      expect(Math.min(...y)).toBeLessThan(1e-3)
      expect(stand.length).toBeGreaterThan(form.length * 0.85)
      expect(stand.length).toBeLessThan(form.length + 0.04)
      // both ends of the sheets around the shoe meet
      for (const { id, columns, rows, points } of sheets)
        if (id !== 'block') for (let r = 0; r <= rows; r++) for (let k = 0; k < 3; k++) expect(points[r * (columns + 1) * 3 + k]).toBeCloseTo(points[(r * (columns + 1) + columns) * 3 + k], 4)
    }
  })

  it('stands on heel and toes when a pose for flat feet is played', () => {
    const forms = formsOf(model, rest, rig, SKIN_VERTS)
    for (const plan of [...plans, { ...usualShoe(), front: 0.018, heel: 0.03 }]) {
      const soles = SIDES.flatMap((side) => {
        const last = lastOf(rig, plan, forms[side]!)
        return shapeShoe(plan, forms[side]!, { columns: 48, upper: 12 }).sheets.map(({ points }) => ({ ...shoeSkin(last, points), positions: toRest(last, points) }))
      })
      const stance = stanceOf(soles, rig)
      const pose = restPose(rig)
      const lowest = () => {
        const matrices = skinMatrices(rig, solvePose(rig, pose))
        const [heel, toe] = [[], []] as number[][]
        for (const { positions, bones, weights } of soles) {
          const at = skinPositions(positions, bones, weights, matrices)
          for (let v = 0; v < at.length / 3; v++) (weights[v * 4 + 1] > 0.6 ? toe : heel).push(at[v * 3 + 1] + stance.depth)
        }
        return [Math.min(...heel), Math.min(...toe)]
      }
      standIn(stance, rig, pose, { l: true, r: true })
      for (const y of lowest()) expect(Math.abs(y)).toBeLessThan(0.0025)
      // a foot that stands like that already stays as it is
      const before = pose.hip[1]
      standIn(stance, rig, pose, { l: true, r: true })
      expect(pose.hip[1]).toBeCloseTo(before, 3)
    }
  })

  it('comes back from the resting body as it was', () => {
    for (const form of Object.values(formsOf(model, rest, rig, SKIN_VERTS)))
      for (const plan of plans) {
        const last = lastOf(rig, plan, form!)
        const points = shapeShoe(plan, form!, { columns: 24, upper: 8 }).sheets[0].points
        const skin = shoeSkin(last, points)
        const again = skinPositions(toRest(last, points, skin), skin.bones, skin.weights, last.matrices)
        for (let i = 0; i < points.length; i += 3) fromShoe(form!, [points[i], points[i + 1], points[i + 2]]).forEach((v, k) => expect(again[i + k]).toBeCloseTo(v, 4))
      }
  })
})

describe('feet in a photo', () => {
  const camera: PhotoCamera = { width: SIZE, height: SIZE, focal: 1100, cx: SIZE / 2, cy: -20 }
  const plan = { ...usualShoe(), front: 0.018, heel: 0.03 }
  /** What the network sees of two shoes, one turned outwards and one set aside. */
  const photo = () => {
    const forms = formsOf(model, rest, rig, SKIN_VERTS)
    const mask = plane(SIZE, SIZE)
    const normals = new Float32Array(SIZE * SIZE * 3)
    const places = {} as Record<'l' | 'r', Standing>
    for (const side of ['l', 'r'] as const) {
      const form = forms[side]!
      const { stand, sheets } = shapeShoe(plan, form, { columns: 48, upper: 16 })
      const turn = qMul(qAxis([0, 1, 0], side === 'l' ? 0.35 : 0), form.turn)
      const [x, y, z] = stand.foot(stand.ankle)
      const ankle = sub(add(rig.joints[`foot_${side}`], [side === 'r' ? -0.02 : 0, 0, 0]), [0, 0.5, 3])
      places[side] = { turn, at: sub(ankle, rotate(turn, [side === 'l' ? x : -x, y, z])), bend: 0 }
      for (const sheet of sheets) {
        const points = placeShoe(sheet.points, side, stand, places[side])
        const faces = facesOf(sheet, 0, (sheet.id === 'upper') !== (side === 'r'))
        const n = vertexNormals(points, faces)
        rasterTriangles(projectPoints(camera, points), 3, faces, SIZE, SIZE, (i, t) => {
          if (n[faces[t * 3] * 3 + 2] < 0) return
          mask.data[i] = 1
          for (let k = 0; k < 3; k++) normals[i * 3 + k] = n[faces[t * 3] * 3 + k]
        })
      }
    }
    const empty = () => plane(SIZE, SIZE)
    const view = { size: SIZE, crop: { cx: SIZE / 2, cy: SIZE / 2, half: SIZE / 2 }, image: rgba(SIZE, SIZE), matte: mask, normals: { width: SIZE, height: SIZE, data: normals }, classes: { background: empty(), hair: empty(), bodySkin: empty(), faceSkin: empty(), clothes: empty(), other: mask } }
    return { view, mask, places }
  }

  it('are found where they stand', () => {
    const { view, mask, places } = photo()
    const world = standing()
    const fit = placeFeet({ model, rest, rig, world, camera, view, mask, triangles: triangulate(model.quads), up: [0, 1, 0], seen: { l: 1, r: 1 } })!
    expect(fit).not.toBeNull()
    expect(fit.bare).toBe(false)
    expect(fit.miss[1]).toBeLessThan(0.15)
    for (const side of ['l', 'r'] as const) expect(turned(fit.feet[side]!.turn, places[side].turn)).toBeLessThan(0.25)
    // the bones carry the same foot
    const moved = world.p[BONE.ball_l][0] - world.p[BONE.foot_l][0] - (rig.joints.ball_l[0] - rig.joints.foot_l[0])
    expect(moved).toBeGreaterThan(0.02)
  }, 180000)

  it('stay as they are when nobody saw them', () => {
    const { view, mask } = photo()
    const world = standing()
    expect(placeFeet({ model, rest, rig, world, camera, view, mask, triangles: triangulate(model.quads), up: [0, 1, 0], seen: { l: 0.1, r: 0 } })).toBeNull()
    expect(world.p[BONE.ball_l]).toEqual(standing().p[BONE.ball_l])
  })
})

describe('the foot in a shoe', () => {
  it('has room, and the leg above it stays', () => {
    const forms = formsOf(model, rest, rig, SKIN_VERTS)
    const stand: Standing = { turn: [0, 0, 0, 1], at: [0, 0, 0], bend: 0 }
    const plan = { ...usualShoe(), room: 0.004, width: 0.08, box: 0.02 }
    const residual = new Float32Array(rest.length).fill(0.004)
    shodFeet(model, rig, rest, residual, { plan, up: [0, 1, 0], bare: false, miss: [0, 0], feet: { l: { ...stand, form: forms.l! }, r: null } }, SKIN_VERTS)
    let [most, high] = [0, 0]
    for (let v = 0; v < SKIN_VERTS; v++) {
      if (rest[v * 3 + 1] > 0.25) high = Math.max(high, Math.abs(residual[v * 3] - 0.004))
      else most = Math.max(most, Math.hypot(residual[v * 3], residual[v * 3 + 1], residual[v * 3 + 2]))
    }
    expect(high).toBeLessThan(1e-6)
    // this shoe is far too narrow: the toes give way by centimetres, but nothing flies off
    expect(most).toBeLessThan(0.04)
    expect(skinMatrices(rig, standing()).every(Number.isFinite)).toBe(true)
  })
})
