import { beforeAll, describe, expect, it } from 'vitest'
import { SKIN_VERTS } from '@/body/BodyModel'
import { BONE, BONES, skinMatrices, type WorldPose } from '@/body/skeleton'
import { plane, type Plane } from '@/core/image'
import { dist, type Vec3 } from '@/core/vec'
import { quadTriangles } from '@/fit/body'
import { project, skinPoints } from '@/fit/human'
import { armOnClothes, type Layer } from '@/fit/onCloth'
import { viewCamera } from '@/fit/surface'
import { renderDepth, projectPoints } from '@/core/raster'
import type { View } from '@/photo/types'
import { AWAY, camera, person, PPM, SIZE, standing } from './standing'

const crop = { cx: camera.cx, cy: camera.cy, half: 750 }
const HAND = /^(hand|thumb|index|middle|ring|pinky).*_l$/
/** How far the front of the coat lies before the middle of the body, in metres. */
const COAT = 0.2

/** The front of a stiff, thick coat. */
function coat(bone: number): Layer {
  const [wide, tall] = [20, 30]
  const points: number[] = []
  const triangles: number[] = []
  for (let j = 0; j <= tall; j++)
    for (let i = 0; i <= wide; i++) {
      points.push(-0.25 + (0.5 * i) / wide, -0.3 + (0.9 * j) / tall, COAT - AWAY)
      const k = j * (wide + 1) + i
      if (i < wide && j < tall) triangles.push(k, k + 1, k + wide + 2, k, k + wide + 2, k + wide + 1)
    }
  const count = points.length / 3
  return { points: Float32Array.from(points), triangles, bones: Uint16Array.from({ length: count * 4 }, () => bone), weights: Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 ? 0 : 1)) }
}

describe('a hand on a thick coat', () => {
  let set: Awaited<ReturnType<typeof standing>>
  beforeAll(async () => void (set = await standing()))

  const skinIn = (world: WorldPose) => skinPoints(set.rest, set.model.skinBones, set.model.skinWeights, skinMatrices(set.rig, world), new Float32Array(SKIN_VERTS * 3))
  const hand = (points: Float32Array) => {
    const out: Vec3[] = []
    for (let v = 0; v < SKIN_VERTS; v++) if (HAND.test(BONES[set.model.skinBones[v * 4]] ?? '')) out.push([points[v * 3], points[v * 3 + 1], points[v * 3 + 2]])
    return out
  }
  /** What the photo shows as skin: the hand, or nothing at all. */
  function view(points: Float32Array, shown: boolean): View {
    const wanted = quadTriangles(set.model.quads)
    const kept: number[] = []
    for (let t = 0; t < wanted.length; t += 3) if (shown && [0, 1, 2].every((k) => HAND.test(BONES[set.model.skinBones[wanted[t + k] * 4]] ?? ''))) kept.push(wanted[t], wanted[t + 1], wanted[t + 2])
    const { inverse } = renderDepth(projectPoints(viewCamera(camera, crop, SIZE), points), kept, SIZE, SIZE)
    const bodySkin: Plane = { ...inverse, data: inverse.data.map((v) => (v > 0 ? 1 : 0)) }
    const none = plane(SIZE, SIZE)
    return { crop, size: SIZE, classes: { background: none, hair: none, faceSkin: none, other: none, clothes: none, bodySkin } } as unknown as View
  }
  const sunk = (points: Vec3[]) => points.filter((p) => p[2] < COAT - AWAY - 0.009 && Math.abs(p[0]) < 0.25).length / points.length

  it('comes out of it, and the photo looks the same', () => {
    const { model, rig, stand } = set
    const world = stand(person([0.27, -0.24, -0.06], [0.05, -0.2, -0.17]))
    const points = skinIn(world)
    const [elbow, wrist] = [BONE.lowerarm_l, BONE.hand_l].map((b) => world.p[b])
    expect(sunk(hand(points))).toBeGreaterThan(0.4)
    expect(armOnClothes({ model, rig, camera, view: view(points, true), points, clothes: [coat(BONE.spine_01)] }, world, 'l')).toBe(true)

    const after = skinIn(world)
    expect(sunk(hand(after))).toBeLessThan(0.05)
    const [then, now] = [hand(points), hand(after)]
    const moved = then.map((p, i) => {
      const [[u, v], [x, y]] = [project(camera, p), project(camera, now[i])]
      return Math.hypot(u - x, v - y) / PPM
    })
    expect(moved.reduce((a, b) => a + b) / moved.length).toBeLessThan(0.012)
    // the bones keep their lengths, and the hand does not fly
    expect(dist(world.p[BONE.lowerarm_l], world.p[BONE.hand_l])).toBeCloseTo(dist(elbow, wrist), 4)
    expect(Math.max(...now.map((p) => p[2]))).toBeLessThan(COAT - AWAY + 0.12)
  })

  it('stays where it is when nothing hides it, or when the photo does not show it', () => {
    const { model, rig, stand } = set
    for (const [z, shown] of [[-0.3, true], [-0.17, false]] as const) {
      const world = stand(person([0.27, -0.24, -0.06], [0.05, -0.2, z]))
      const points = skinIn(world)
      const before = world.p.map((p) => [...p])
      expect(armOnClothes({ model, rig, camera, view: view(points, shown), points, clothes: [coat(BONE.spine_01)] }, world, 'l')).toBe(false)
      expect(world.p).toEqual(before)
    }
  })

  it('does not run away from its own sleeve', () => {
    const { model, rig, stand } = set
    const world = stand(person([0.27, -0.24, -0.06], [0.05, -0.2, -0.17]))
    const points = skinIn(world)
    expect(armOnClothes({ model, rig, camera, view: view(points, true), points, clothes: [coat(BONE.lowerarm_l)] }, world, 'l')).toBe(false)
  })
})
