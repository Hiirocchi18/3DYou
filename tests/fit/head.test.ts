import { beforeAll, describe, expect, it } from 'vitest'
import { averageShape, SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { BONE, makeRig, restPose, skinMatrices, solvePose, toPose, type Rig, type WorldPose } from '@/body/skeleton'
import { skinPositions } from '@/core/mesh'
import type { PhotoCamera } from '@/core/raster'
import { add, dist, len, qAxis, qMul, sub, type Vec3 } from '@/core/vec'
import { fitFace } from '@/fit/face'
import { fitHands } from '@/fit/hands'
import { joinHead } from '@/fit/neck'
import { loadBody } from '../render/setup'

const camera: PhotoCamera = { width: 1200, height: 1600, focal: 2000, cx: 600, cy: 800 }
let model: BodyModel
beforeAll(async () => {
  model = await loadBody()
})

/** A person three metres in front of the camera with the head turned a little. */
function standing(rig: Rig): WorldPose {
  const pose = restPose(rig)
  pose.q[BONE.neck_01] = qMul(pose.q[BONE.neck_01], qAxis([0, 1, 0], 0.15))
  pose.q[BONE.head] = qMul(pose.q[BONE.head], qAxis([1, 0, 0], 0.1))
  pose.hip = add(pose.hip, [0.05, -1.2, -3 / rig.leg] as Vec3)
  return solvePose(rig, pose)
}

const landmark = (points: ArrayLike<number>, id: number): Vec3 => {
  const p: Vec3 = [0, 0, 0]
  for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) p[c] += model.faceWeights[id * 3 + k] * points[model.faceIds[id * 3 + k] * 3 + c]
  return p
}
const seen = ([x, y, z]: Vec3): [number, number] => [camera.cx + (camera.focal * x) / -z, camera.cy - (camera.focal * y) / -z]

describe('the head', () => {
  it('is joined to the neck where the photo shows it', () => {
    const shape = averageShape()
    const rig = makeRig(model.joints(model.shape(shape)))
    const world = standing(rig)
    const target = add(world.p[BONE.head], [0.006, 0.014, -0.003])
    world.p[BONE.head] = target
    const joined = joinHead(model, shape, { rig, world }, 0.98)
    expect(dist(joined.world.p[BONE.head], target)).toBeLessThan(1e-4)
    // every joint is at the end of its bone again
    const again = solvePose(joined.rig, toPose(joined.rig, joined.world))
    for (const [bone, p] of again.p.entries()) expect(dist(p, joined.world.p[bone])).toBeLessThan(1e-4)
    const rest = model.shape(shape)
    const [chin, brow] = [152, 10].map((id) => landmark(rest, id))
    const moved = rest.map((v, i) => v + joined.offsets[i])
    expect(dist(landmark(moved, 152), landmark(moved, 10)) / dist(chin, brow)).toBeCloseTo(0.98, 3)
    // the body stays as it is
    let below = 0
    for (let v = 0; v < SKIN_VERTS; v++) if (rest[v * 3 + 1] < rig.joints.neck_01[1] - 0.05 && model.skinBones[v * 4] !== BONE.head) below = Math.max(below, len(joined.offsets.slice(v * 3, v * 3 + 3) as unknown as Vec3))
    expect(below).toBe(0)
  })

  it('covers the face in the photo after the fit', () => {
    const real = averageShape()
    Object.assign(real.details, { headOval: 0.4 })
    const actual = model.shape(real).slice()
    const own = makeRig(model.joints(actual))
    const world = standing(own)
    // the person's head is smaller and sits a centimetre higher than the body fit believes
    const smaller = joinHead(model, real, { rig: own, world: { q: world.q, p: world.p.map((p, i) => (i === BONE.head ? add(p, [0.004, 0.01, 0]) : p)) } }, 0.97)
    const smile = { mouthSmileLeft: 0.6, mouthSmileRight: 0.6, jawOpen: 0.2 }
    const posed = skinPositions(model.express(actual.map((v, i) => v + smaller.offsets[i]), smile), model.skinBones, model.skinWeights, skinMatrices(smaller.rig, smaller.world))
    const points = new Float32Array(478 * 3)
    for (let id = 0; id < 468; id++) points.set(seen(landmark(posed, id)), id * 3)

    const start = averageShape()
    const rig = makeRig(model.joints(model.shape(start)))
    const fit = fitFace({ model, face: { points, expression: smile }, camera, shape: start, rig, world: standing(rig) })
    expect(fit.error).toBeLessThan(0.0012)
    const joined = joinHead(model, fit.shape, { rig, world: fit.world }, fit.size)
    const again = skinPositions(model.express(model.shape(fit.shape).map((v, i) => v + joined.offsets[i]), fit.expression), model.skinBones, model.skinWeights, skinMatrices(joined.rig, joined.world))
    let off = 0
    for (let id = 0; id < 468; id++) off += Math.hypot(...(sub([...seen(landmark(again, id)), 0], [points[id * 3], points[id * 3 + 1], 0]).slice(0, 2) as [number, number])) / 468
    expect(off).toBeLessThan(1)
  })
})

describe('hands', () => {
  it('that were not found hang loosely, with the thumb beside the forefinger', () => {
    const rig = makeRig(model.joints(model.shape(averageShape())))
    const world = standing(rig)
    fitHands(rig, world, camera, { l: null, r: null })
    for (const side of ['l', 'r'] as const) {
      const at = (bone: string) => world.p[BONE[`${bone}_${side}` as keyof typeof BONE]]
      expect(dist(at('thumb_03'), at('index_02'))).toBeLessThan(0.045)
      expect(dist(at('index_03'), at('middle_03'))).toBeLessThan(0.03)
    }
  })

  it('that were not found leave the face free', () => {
    const rig = makeRig(model.joints(model.shape(averageShape())))
    const world = standing(rig)
    const [wrist, knuckle] = [BONE.hand_l, BONE.middle_01_l]
    const before = seen(world.p[knuckle])
    const at = seen(world.p[wrist])
    // everything on the side of the wrist where the fingers are is taken
    const taken = (x: number, y: number) => ((x - at[0]) * (before[0] - at[0]) + (y - at[1]) * (before[1] - at[1]) > 0 ? 2 : 0)
    fitHands(rig, world, camera, { l: null, r: null }, taken)
    const tips = ['index_03_l', 'middle_03_l', 'ring_03_l'].map((b) => seen(world.p[BONE[b]]))
    const free = standing(rig)
    fitHands(rig, free, camera, { l: null, r: null })
    const far = (points: [number, number][]) => points.reduce((sum, p) => sum + ((p[0] - at[0]) * (before[0] - at[0]) + (p[1] - at[1]) * (before[1] - at[1])) / dist([...before, 0], [...at, 0]), 0) / points.length
    expect(far(tips)).toBeLessThan(far(['index_03_l', 'middle_03_l', 'ring_03_l'].map((b) => seen(free.p[BONE[b]]))) - 5)
  })

  it('that lie on the head keep their direction, although the face is behind them', () => {
    const rig = makeRig(model.joints(model.shape(averageShape())))
    const world = standing(rig)
    const [wrist, knuckle] = [BONE.hand_l, BONE.middle_01_l]
    const before = seen(world.p[knuckle])
    const at = seen(world.p[wrist])
    const taken = (x: number, y: number) => ((x - at[0]) * (before[0] - at[0]) + (y - at[1]) * (before[1] - at[1]) > 0 ? 2 : 0)
    fitHands(rig, world, camera, { l: null, r: null }, taken, { l: true, r: false })
    expect(seen(world.p[knuckle])[0]).toBeCloseTo(before[0], 3)
    expect(seen(world.p[knuckle])[1]).toBeCloseTo(before[1], 3)
    // its fingers are loose all the same
    expect(dist(world.p[BONE.thumb_03_l], world.p[BONE.index_02_l])).toBeLessThan(0.045)
  })
})
