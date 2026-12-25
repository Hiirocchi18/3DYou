import { expect, it } from 'vitest'
import { averageShape, SKIN_VERTS } from '@/body/BodyModel'
import { BONE, BONES, makeRig, skinMatrices, solvePose, toPose, type WorldPose } from '@/body/skeleton'
import { plane } from '@/core/image'
import type { PhotoCamera } from '@/core/raster'
import { mix3, type Vec3 } from '@/core/vec'
import { quadTriangles } from '@/fit/body'
import { fingersOf, looseBends } from '@/fit/hands'
import { project, skinPoints } from '@/fit/human'
import { startPose } from '@/fit/start'
import { settleHand } from '@/fit/tuck'
import type { PosePoint, Reading } from '@/photo/types'
import { loadBody } from '../wardrobe/setup'

const camera: PhotoCamera = { width: 1000, height: 1500, focal: 1700, cx: 500, cy: 750 }
const AWAY = 3
const PPM = camera.focal / AWAY
const SIZE = 512

/** Somebody who faces the camera with the left forearm across the belly. x right, y down, z away. */
function person(elbow: Vec3, wrist: Vec3): PosePoint[] {
  const pose = Array.from({ length: 33 }, (): PosePoint => ({ x: 0, y: 0, world: [0, 0, 0], visibility: 1 }))
  const put = (i: number, [x, y, z]: Vec3) => (pose[i] = { x: camera.cx + x * PPM, y: camera.cy + y * PPM, world: [x, y, z], visibility: 1 })
  put(0, [0, -0.68, -0.12])
  for (const [k, s] of [[0, 1], [1, -1]] as const) {
    put(7 + k, [s * 0.07, -0.7, 0])
    put(11 + k, [s * 0.18, -0.5, 0])
    put(13 + k, k ? [-0.28, -0.24, 0] : elbow)
    put(15 + k, k ? [-0.3, 0.02, -0.03] : wrist)
    for (const [i, a] of [[17, 0.02], [19, -0.02], [21, -0.03]] as const) put(i + k, k ? [-0.3, 0.1, -0.03] : [wrist[0] - 0.09, wrist[1] + a, wrist[2] - 0.01])
    put(23 + k, [s * 0.1, 0, 0])
    put(25 + k, [s * 0.1, 0.42, 0])
    put(27 + k, [s * 0.1, 0.82, 0.02])
    put(29 + k, [s * 0.1, 0.87, 0.06])
    put(31 + k, [s * 0.11, 0.88, -0.1])
  }
  return pose
}

it('a forearm whose hand is seen on the belly lies in front of the body, not in it', async () => {
  const model = await loadBody()
  const shape = averageShape()
  const rest = model.shape(shape)
  const rig = makeRig(model.joints(rest))
  const hip: Vec3 = [0, 0, -AWAY]
  const standing = (pose: PosePoint[]) => solvePose(rig, { q: toPose(rig, startPose(rig, pose, hip)).q, hip: hip.map((v) => v / rig.leg) as Vec3 })
  const real = standing(person([0.27, -0.24, -0.14], [0.02, -0.2, -0.28]))
  const [elbow, wrist] = [BONE.lowerarm_l, BONE.hand_l]

  // the marks of the hand as they are in the photo
  const points = fingersOf(rig, real.q[wrist], real.p[wrist], looseBends(rig, 'l'), 'l', { q: [...real.q], p: [...real.p] }, 1)
  const metres = -real.p[wrist][2] / camera.focal
  const marks = Float32Array.from(points.flatMap((p) => [...project(camera, p), (real.p[wrist][2] - p[2]) / metres]))

  // the network has the whole arm 22 cm too far away, which hardly changes the picture
  const pose = person([0.27, -0.24, 0.08], [0.02, -0.2, -0.06])
  const world = standing(pose)
  const posed = new Float32Array(SKIN_VERTS * 3)
  skinPoints(rest, model.skinBones, model.skinWeights, skinMatrices(rig, world), posed)

  const skin = plane(SIZE, SIZE, 0)
  const crop = { cx: camera.cx, cy: camera.cy, half: 750 }
  const cell = (2 * crop.half) / SIZE
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const [px, py] = [(x + 0.5) * cell + crop.cx - crop.half, (y + 0.5) * cell + crop.cy - crop.half]
      for (let i = 0; i < 21; i++) if (Math.hypot(px - marks[i * 3], py - marks[i * 3 + 1]) < 0.016 * PPM) skin.data[y * SIZE + x] = 1
    }
  const none = plane(SIZE, SIZE, 0)
  const classes = { background: none, hair: none, faceSkin: none, other: none, bodySkin: skin, clothes: { ...skin, data: skin.data.map((v) => 1 - v) } }
  const reading = { pose, hands: { l: marks, r: null }, body: { crop, size: SIZE, classes } } as unknown as Reading

  /** How far the middle of the forearm lies before the trunk, at some places along it. */
  const before = (w: WorldPose) =>
    [0.3, 0.5, 0.7, 0.9].map((share) => {
      const at = mix3(w.p[elbow], w.p[wrist], share)
      let front = -Infinity
      for (let v = 0; v < SKIN_VERTS; v++) if (/^(pelvis|spine)/.test(BONES[model.skinBones[v * 4]] ?? '') && Math.hypot(posed[v * 3] - at[0], posed[v * 3 + 1] - at[1]) < 0.03) front = Math.max(front, posed[v * 3 + 2])
      return at[2] - front
    })
  expect(Math.min(...before(real))).toBeGreaterThan(0.04)
  expect(Math.min(...before(world))).toBeLessThan(0)

  settleHand({ model, reading, camera, mask: plane(SIZE, SIZE, 1), rig, posed, triangles: quadTriangles(model.quads), ppm: PPM }, world, 'l')
  expect(Math.min(...before(world))).toBeGreaterThan(0.03)
  // and the picture is the same: elbow and hand stay where they are seen
  for (const [bone, most] of [[elbow, 0.03], [wrist, 0.02]] as const) {
    const [[u, v], [x, y]] = [project(camera, world.p[bone]), project(camera, real.p[bone])]
    expect(Math.hypot(u - x, v - y) / PPM).toBeLessThan(most)
  }
})
