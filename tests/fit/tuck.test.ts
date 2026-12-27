import { expect, it } from 'vitest'
import { SKIN_VERTS } from '@/body/BodyModel'
import { BONE, BONES, skinMatrices, type WorldPose } from '@/body/skeleton'
import { plane } from '@/core/image'
import { mix3 } from '@/core/vec'
import { quadTriangles } from '@/fit/body'
import { fingersOf, looseBends } from '@/fit/hands'
import { project, skinPoints } from '@/fit/human'
import { isBehind, isTucked, settleHand, tuckHand } from '@/fit/tuck'
import type { Reading } from '@/photo/types'
import { camera, person, PPM, SIZE, standing } from './standing'

it('a forearm whose hand is seen on the belly lies in front of the body, not in it', async () => {
  const { model, rest, rig, stand } = await standing()
  const real = stand(person([0.27, -0.24, -0.14], [0.02, -0.2, -0.28]))
  const [elbow, wrist] = [BONE.lowerarm_l, BONE.hand_l]

  // the marks of the hand as they are in the photo
  const points = fingersOf(rig, real.q[wrist], real.p[wrist], looseBends(rig, 'l'), 'l', { q: [...real.q], p: [...real.p] }, 1)
  const metres = -real.p[wrist][2] / camera.focal
  const marks = Float32Array.from(points.flatMap((p) => [...project(camera, p), (real.p[wrist][2] - p[2]) / metres]))

  // the network has the whole arm 22 cm too far away, which hardly changes the picture
  const pose = person([0.27, -0.24, 0.08], [0.02, -0.2, -0.06])
  const world = stand(pose)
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

it('a hand that is hidden behind the hips does not lie in front of them', async () => {
  const { model, rest, rig, stand } = await standing()
  // elbow out to the side, hand on the back of the hips
  const real = person([0.36, -0.22, 0.08], [0.15, -0.05, 0.17])
  const world = stand(person([0.36, -0.22, 0.02], [0.15, -0.05, -0.14]))
  for (const i of [15, 17, 19, 21]) real[i].visibility = 0.1
  const posed = new Float32Array(SKIN_VERTS * 3)
  skinPoints(rest, model.skinBones, model.skinWeights, skinMatrices(rig, world), posed)
  const [none, all] = [plane(SIZE, SIZE, 0), plane(SIZE, SIZE, 1)]
  const classes = { background: none, hair: none, faceSkin: none, other: none, bodySkin: none, clothes: all }
  const reading = { pose: real, hands: { l: null, r: null }, body: { crop: { cx: camera.cx, cy: camera.cy, half: 750 }, size: SIZE, classes } } as unknown as Reading
  expect(isTucked(reading, 'l', PPM)).toBe(false)
  expect(isBehind(reading, 'l')).toBe(true)
  expect(isBehind(reading, 'r')).toBe(false)

  const [elbow, wrist, palm] = ['lowerarm_l', 'hand_l', 'middle_01_l'].map((n) => BONE[n as keyof typeof BONE])
  const [elbowWas, wristWas] = [elbow, wrist].map((b) => project(camera, world.p[b]))
  /** How far a joint lies behind the back of the body, in metres. */
  const beyond = (bone: number) => {
    const at = world.p[bone]
    let back = Infinity
    for (let v = 0; v < SKIN_VERTS; v++) if (/^(pelvis|spine|thigh)/.test(BONES[model.skinBones[v * 4]] ?? '') && Math.hypot(posed[v * 3] - at[0], posed[v * 3 + 1] - at[1]) < 0.03) back = Math.min(back, posed[v * 3 + 2])
    return back - at[2]
  }
  expect(beyond(palm)).toBeLessThan(-0.1)
  tuckHand({ model, reading, camera, mask: all, rig, posed, triangles: quadTriangles(model.quads), ppm: PPM, behind: true }, world, 'l')
  expect(beyond(palm)).toBeGreaterThan(-0.01)
  expect(beyond(palm)).toBeLessThan(0.08)
  // the picture of the arm stays the same
  for (const [bone, was] of [[elbow, elbowWas], [wrist, wristWas]] as const) {
    const [u, v] = project(camera, world.p[bone])
    expect(Math.hypot(u - was[0], v - was[1]) / PPM).toBeLessThan(0.04)
  }
})
