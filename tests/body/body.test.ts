import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { averageShape, BodyModel, SKIN_VERTS, SKIRT_VERTS, VERTS } from '@/body/BodyModel'
import { MACROS } from '@/body/macro'
import type { BodyPackData } from '@/body/pack'
import { BONE, BONE_COUNT, BONES, blendPoses, makeRig, mirrorPose, PARENT, reach, restPose, SKIN_BONE_COUNT, skinMatrices, solvePose, toPose } from '@/body/skeleton'
import { FACE_UNITS, SLIDERS } from '@/body/sliders'
import { RenderSurface } from '@/body/surface'
import { packInts, unpackInts } from '@/core/codec'
import { skinPositions } from '@/core/mesh'
import { readPack } from '@/core/pack'
import { dist, qAngle, qAxis, qMul, type Vec3 } from '@/core/vec'

let body: BodyModel
beforeAll(async () => {
  body = new BodyModel(await readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack'))))
})

describe('integer codec', () => {
  it('returns the same values, also for large steps', () => {
    const values = [0, 5, -3, 70000, -70000, 12, 1, 2, 3]
    expect([...unpackInts(packInts(values, 3), 3)]).toEqual(values)
  })
})

describe('body model', () => {
  it('stands on the ground at a human height', () => {
    const p = body.shape(averageShape())
    expect(p.length).toBe(VERTS * 3)
    const h = body.height(p)
    expect(h).toBeGreaterThan(1.55)
    expect(h).toBeLessThan(1.85)
    let low = Infinity
    for (let v = 0; v < SKIN_VERTS; v++) low = Math.min(low, p[v * 3 + 1])
    expect(Math.abs(low)).toBeLessThan(0.01)
  })

  it('has the surface for skirts at the vertices where the wardrobe looks for it', () => {
    const [from, to] = SKIRT_VERTS
    for (const v of body.skirt) expect(v >= from && v < to).toBe(true)
    for (const v of body.tights) expect(v >= from && v < to).toBe(false)
  })

  it('reaches a requested height', () => {
    for (const metres of [1.55, 1.7, 1.9]) {
      const s = averageShape()
      s.macros.frame = 1
      expect(body.height(body.shape(body.withHeight(s, metres)))).toBeCloseTo(metres, 2)
    }
  })

  it('is symmetric for the average body and every control', () => {
    const s = averageShape()
    for (const { id } of SLIDERS) s.details[id] = 0.3
    const p = body.shape(s)
    let worst = 0
    for (let v = 0; v < SKIN_VERTS; v++) {
      const m = body.mirror[v]
      worst = Math.max(worst, Math.abs(p[v * 3] + p[m * 3]), Math.abs(p[v * 3 + 1] - p[m * 3 + 1]))
    }
    expect(worst).toBeLessThan(0.004)
  })

  it('evaluates a subset exactly like the whole body', () => {
    const s = averageShape()
    s.macros = { ...MACROS, frame: 0.8, age: 0.7, weight: 0.8, base: [0.2, 0.5, 0.3] }
    s.details = { noseLength: 0.7, waist: -0.5 }
    const ids = [0, 100, 5000, 13379, 19157]
    const whole = body.express(body.shape(s), { jawOpen: 0.5 })
    const ground = body.shape(s)[1] - body.subset([0]).evaluate(s)[1]
    const part = body.subset(ids).evaluate(s, { jawOpen: 0.5 })
    ids.forEach((v, i) => {
      expect(part[i * 3]).toBeCloseTo(whole[v * 3], 5)
      expect(part[i * 3 + 1] + ground).toBeCloseTo(whole[v * 3 + 1], 5)
      expect(part[i * 3 + 2]).toBeCloseTo(whole[v * 3 + 2], 5)
    })
  })

  it('moves the skin for every control and face unit', () => {
    const still = body.shape(averageShape())
    const moved = (p: Float32Array) => p.reduce((m, x, i) => Math.max(m, Math.abs(x - still[i])), 0)
    for (const { id } of SLIDERS) {
      const s = averageShape()
      s.details[id] = 1
      expect(moved(body.shape(s)), id).toBeGreaterThan(0.0005)
    }
    for (const unit of FACE_UNITS) expect(moved(body.express(Float32Array.from(still), { [unit]: 1 })), unit).toBeGreaterThan(0.0005)
  })

  it('places face landmarks on the face', () => {
    const p = body.shape(averageShape())
    const l = body.faceLandmarks(p)
    const j = body.joints(p)
    const at = (i: number): Vec3 => [l[i * 3], l[i * 3 + 1], l[i * 3 + 2]]
    expect(at(1)[2]).toBeGreaterThan(at(152)[2]) // the nose tip is in front of the chin
    expect(at(10)[1]).toBeGreaterThan(at(152)[1]) // the forehead is above the chin
    expect(at(263)[0]).toBeGreaterThan(at(33)[0]) // landmark 263 belongs to the avatar's left eye
    expect(dist(at(468), j.eye_r)).toBeLessThan(0.02)
    expect(dist(at(473), j.eye_l)).toBeLessThan(0.02)
  })
})

describe('skeleton', () => {
  const setup = () => {
    const p = body.shape(averageShape())
    const rig = makeRig(body.joints(p))
    return { p, rig, rest: restPose(rig) }
  }

  it('has weights that add up to one over known bones', () => {
    for (let v = 0; v < VERTS; v++) {
      let s = 0
      for (let k = 0; k < 4; k++) {
        s += body.skinWeights[v * 4 + k]
        expect(body.skinBones[v * 4 + k]).toBeLessThan(SKIN_BONE_COUNT)
      }
      expect(s).toBeCloseTo(1, 5)
    }
  })

  it('lists parents before children', () => PARENT.forEach((p, i) => expect(p).toBeLessThan(i)))

  it('reproduces the rest pose', () => {
    const { rig, rest, p } = setup()
    const w = solvePose(rig, rest)
    BONES.forEach((name, i) => expect(dist(w.p[i], rig.joints[name]), name).toBeLessThan(1e-6))
    const skinned = skinPositions(p, body.skinBones, body.skinWeights, skinMatrices(rig, w))
    let worst = 0
    for (let i = 0; i < p.length; i++) worst = Math.max(worst, Math.abs(skinned[i] - p[i]))
    expect(worst).toBeLessThan(1e-5)
  })

  it('bends elbows and knees the right way about +X', () => {
    const { rig, rest } = setup()
    const pose = blendPoses(rest, rest, 0)
    pose.q[BONE.lowerarm_l] = qMul(pose.q[BONE.lowerarm_l], qAxis([1, 0, 0], 1))
    pose.q[BONE.calf_l] = qMul(pose.q[BONE.calf_l], qAxis([1, 0, 0], 1))
    const w = solvePose(rig, pose)
    expect(w.p[BONE.hand_l][2]).toBeGreaterThan(rig.joints.hand_l[2] + 0.05) // forearm swings forwards
    expect(w.p[BONE.foot_l][2]).toBeLessThan(rig.joints.foot_l[2] - 0.05) // heel swings back
  })

  it('mirrors a pose exactly', () => {
    const { rig, rest } = setup()
    const pose = blendPoses(rest, rest, 0)
    pose.q[BONE.upperarm_l] = qMul(pose.q[BONE.upperarm_l], qAxis([0.6, 0, 0.8], 0.7))
    pose.q[BONE.spine_02] = qMul(pose.q[BONE.spine_02], qAxis([0, 1, 0], 0.3))
    const a = solvePose(rig, pose)
    const b = solvePose(rig, mirrorPose(pose))
    expect(b.p[BONE.hand_r][0]).toBeCloseTo(-a.p[BONE.hand_l][0], 3)
    expect(b.p[BONE.hand_r][1]).toBeCloseTo(a.p[BONE.hand_l][1], 3)
    expect(b.p[BONE.hand_r][2]).toBeCloseTo(a.p[BONE.hand_l][2], 3)
    mirrorPose(mirrorPose(pose)).q.forEach((q, i) => expect(qAngle(q, pose.q[i])).toBeLessThan(1e-3))
  })

  it('reaches a target and survives a round trip through local rotations', () => {
    const { rig, rest } = setup()
    const w = solvePose(rig, rest)
    const target: Vec3 = [0.35, 1.2, 0.25]
    reach(w, BONE.upperarm_l, target)
    expect(dist(w.p[BONE.hand_l], target)).toBeLessThan(1e-4)
    const again = solvePose(rig, toPose(rig, w))
    expect(dist(again.p[BONE.hand_l], target)).toBeLessThan(1e-4)
    expect(again.q.length).toBe(BONE_COUNT)
  })
})

describe('render surface', () => {
  it('subdivides the skin with matching textures and weights', () => {
    const s = new RenderSurface(body.quads, SKIN_VERTS, { bones: body.skinBones, weights: body.skinWeights }, { quads: body.uvQuads, uvs: body.uvs })
    expect(s.tris.length).toBe(body.quads.length / 4 * 24)
    expect(s.uvs.every((x) => x >= 0 && x <= 1)).toBe(true)
    const points = s.points(body.shape(averageShape()))
    expect(points.length).toBe(s.pointCount * 3)
    for (let i = 0; i < s.tris.length; i++) expect(s.pointOf[s.tris[i]]).toBe(s.pointTris[i])
    for (let v = 0; v < s.pointCount; v++) expect(s.skin.weights[v * 4] + s.skin.weights[v * 4 + 1] + s.skin.weights[v * 4 + 2] + s.skin.weights[v * 4 + 3]).toBeCloseTo(1, 4)
  })
})
