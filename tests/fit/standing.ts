/** A made-up person for tests of arms: standing in front of a camera, with the left forearm across the belly. */
import { averageShape } from '@/body/BodyModel'
import { makeRig, solvePose, toPose, type Rig, type WorldPose } from '@/body/skeleton'
import type { PhotoCamera } from '@/core/raster'
import type { Vec3 } from '@/core/vec'
import { startPose } from '@/fit/start'
import type { PosePoint } from '@/photo/types'
import { loadBody } from '../wardrobe/setup'

export const camera: PhotoCamera = { width: 1000, height: 1500, focal: 1700, cx: 500, cy: 750 }
export const AWAY = 3
export const PPM = camera.focal / AWAY
export const SIZE = 512

/** Somebody who faces the camera with the left forearm across the belly. x right, y down, z away. */
export function person(elbow: Vec3, wrist: Vec3): PosePoint[] {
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

/** The average body, and a way to put it into such a pose. */
export async function standing(): Promise<{ model: Awaited<ReturnType<typeof loadBody>>; rest: Float32Array; rig: Rig; stand: (pose: PosePoint[]) => WorldPose }> {
  const model = await loadBody()
  const rest = model.shape(averageShape()).slice()
  const rig = makeRig(model.joints(rest))
  const hip: Vec3 = [0, 0, -AWAY]
  return { model, rest, rig, stand: (pose) => solvePose(rig, { q: toPose(rig, startPose(rig, pose, hip)).q, hip: hip.map((v) => v / rig.leg) as Vec3 }) }
}
