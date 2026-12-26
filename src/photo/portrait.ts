/**
 * In a portrait the pose network sees little more than a head, and it makes up the rest: shoulders on the brim of a hat, or a
 * trunk that bows low to the camera. A body that the photo does not show has to be the plainest one: upright below the face.
 */
import { clamp } from '@/core/linalg'
import { add, dist, len, mul, sub, unit, type Vec3 } from '@/core/vec'
import type { FaceResult, PosePoint } from './types'

/** How sure the network has to be of hips, knees or ankles in the photo to be believed how the trunk leans. */
const SEEN = 0.5
/** Marks of shoulders lie 0.1 to 1.2 faces below the chin in photos of whole people. What lies so much above it is none. */
const NO_SHOULDER = 0.1
/** A trunk whose hips are not in the photo leans this far at most, in radians. More of it looks odd over legs that stand straight, because nobody sees them either. */
const LEAN = 0.1
/** The marks of the face network at the forehead, the chin, in front of both ears and on the nose. */
const [FOREHEAD, CHIN, RIGHT, LEFT, NOSE] = [10, 152, 234, 454, 1]
/** Metres from that forehead to that chin. */
const FACE = 0.178
/** Metres from the chin down to the line between the shoulders and back to it, and from there down to the hips. */
const [DROP, BACK, TRUNK] = [0.11, 0.08, 0.47]
/** Half the way from shoulder to shoulder and from hip to hip, and the lengths of the parts of an arm, in metres. */
const [SHOULDER, HIP, UPPER, FORE] = [0.165, 0.1, 0.26, 0.24]
/** The body goes along with this share of the turn of a head, up to so many radians. */
const [ALONG, TURNED] = [0.5, 0.6]

interface Photo {
  width: number
  height: number
}

/** Whether the photo shows more of a body than its chest and arms: a hip, a knee or an ankle. */
export function showsHips(pose: PosePoint[], { width, height }: Photo): boolean {
  return [23, 24, 25, 26, 27, 28].some((i) => pose[i].visibility >= SEEN && pose[i].x > 0 && pose[i].y > 0 && pose[i].x < width && pose[i].y < height)
}

/** The pose with a plain body in place of one that nobody can see, or the same pose. */
export function belowFace(pose: PosePoint[], face: Pick<FaceResult, 'points'> | null, photo: Photo): PosePoint[] {
  if (showsHips(pose, photo)) return pose
  return (face && madeUp(pose, face.points) ? standing(pose, face.points) : null) ?? upright(pose)
}

/** Whether a shoulder of the network lies beside the face instead of below it. */
function madeUp(pose: PosePoint[], points: Float32Array): boolean {
  const [ax, ay, bx, by] = [points[CHIN * 3], points[CHIN * 3 + 1], points[FOREHEAD * 3], points[FOREHEAD * 3 + 1]]
  const tall = (bx - ax) ** 2 + (by - ay) ** 2
  return [11, 12].some((i) => ((pose[i].x - ax) * (bx - ax) + (pose[i].y - ay) * (by - ay)) / (tall || 1) > NO_SHOULDER)
}

/** Somebody who stands below the face, turned halfway with it, with hanging arms. */
function standing(pose: PosePoint[], points: Float32Array): PosePoint[] | null {
  const mark = (i: number): Vec3 => [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]
  const tall = dist(mark(FOREHEAD), mark(CHIN))
  if (!(tall > 0)) return null
  const metres = FACE / tall
  const chin = mark(CHIN)
  const place = (i: number) => mul(sub(mark(i), chin), metres)
  const ears = sub(mark(LEFT), mark(RIGHT))
  const turn = clamp(Math.atan2(ears[2], ears[0]) * ALONG, -TURNED, TURNED)
  // x right in the photo, y down, z away from the viewer: to the left of the person, and behind them
  const left: Vec3 = [Math.cos(turn), 0, Math.sin(turn)]
  const behind: Vec3 = [-Math.sin(turn), 0, Math.cos(turn)]
  const neck = add([0, DROP, 0], mul(behind, BACK))
  const below = (across: number, down: number): Vec3 => add(neck, add(mul(left, across), [0, down, 0]))
  const at: [mark: number, world: Vec3, seen: number][] = [[0, place(NOSE), 1], [7, place(LEFT), 1], [8, place(RIGHT), 1]]
  for (const [k, side] of [[0, 1], [1, -1]] as const) {
    at.push([11 + k, below(side * SHOULDER, 0), 0.2], [23 + k, below(side * HIP, TRUNK), 0])
    at.push([13 + k, below(side * (SHOULDER + 0.03), UPPER), 0])
    for (const i of [15, 17, 19, 21]) at.push([i + k, below(side * (SHOULDER + 0.04), UPPER + FORE + (i > 15 ? 0.08 : 0)), 0])
    for (const [i, down] of [[25, 0.4], [27, 0.78], [29, 0.82], [31, 0.84]]) at.push([i + k, add(below(side * HIP, TRUNK + down), mul(behind, i === 31 ? -0.15 : 0)), 0])
  }
  const middle = below(0, TRUNK)
  // marks of the eyes and the mouth stay where they are in the photo, as far from the viewer as the nose
  const out = pose.map((p): PosePoint => ({ ...p, world: sub([(p.x - chin[0]) * metres, (p.y - chin[1]) * metres, place(NOSE)[2]], middle) }))
  for (const [i, world, visibility] of at) out[i] = { x: chin[0] + world[0] / metres, y: chin[1] + world[1] / metres, world: sub(world, middle), visibility }
  return out
}

/** The same shoulders over hips that are not as far aside or away as the network has them. */
function upright(pose: PosePoint[]): PosePoint[] {
  const middle = (a: number) => mul(add(pose[a].world, pose[a + 1].world), 0.5)
  const trunk = sub(middle(23), middle(11))
  const long = len(trunk)
  if (!(long > 0) || trunk[1] >= Math.cos(LEAN) * long) return pose
  const aside = mul(unit([trunk[0], 0, trunk[2]]), Math.sin(LEAN) * long)
  const by = sub([aside[0], Math.cos(LEAN) * long, aside[2]], trunk)
  const spread = dist(pose[11].world, pose[12].world)
  const scale = spread > 0 ? Math.hypot(pose[11].x - pose[12].x, pose[11].y - pose[12].y) / spread : 0
  return pose.map((p, i) => (i < 23 ? p : { ...p, x: p.x + by[0] * scale, y: p.y + by[1] * scale, world: add(p.world, by) }))
}
