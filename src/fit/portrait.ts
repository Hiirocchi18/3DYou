/**
 * A second photo shows the same head from closer, with a pose, an expression and a lens of its own. What it says about
 * the shape of the head is worth more than what can be made out in the photo of the whole body.
 */
import type { BodyModel, BodyShape, Expression } from '@/body/BodyModel'
import { SKIN_VERTS } from '@/body/BodyModel'
import { BONE, BONES, makeRig, skinMatrices, type Rig, type WorldPose } from '@/body/skeleton'
import { alignPoints, smoothstep } from '@/core/linalg'
import { skinPositions } from '@/core/mesh'
import type { PhotoCamera } from '@/core/raster'
import { add, qBasis, qInv, qMul, rotate, sub, type Quat, type Vec3 } from '@/core/vec'
import { coversOf, reliefOver } from '@/photo/covers'
import { readMouth } from '@/photo/teeth'
import type { FaceResult, Portrait } from '@/photo/types'
import { edgesOf } from './edges'
import { fitFace } from './face'
import { spreadValues } from './register'
import { fitSkin, weightOf } from './skin'
import { measureSurface, type MeasuredSurface } from './surface'

/** Focal lengths to try when the camera did not say, as multiples of the longer side: phones held at arm's length to portrait lenses. */
const LENSES = [0.75, 1.05, 1.5, 2.3]
/** Landmarks and model may differ by this much on average, in metres. Beyond it the photo shows something else. */
const WORST = 0.006

export interface CloseUp {
  camera: PhotoCamera
  /** The controls, with those of the face as this photo shows them. */
  shape: BodyShape
  /** Offsets on all base vertices at rest, and how much each of them is worth, 0 to 1. */
  residual: Float32Array
  share: Float32Array
  /** The skin as this photo shows it, in the space of its camera. */
  points: Float32Array
  surface: MeasuredSurface
}

export interface PortraitInput {
  model: BodyModel
  portrait: Portrait
  shape: BodyShape
  triangles: Uint32Array
}

/** The person standing straight, turned and moved as a whole so that the face lies on its landmarks. */
function standing(model: BodyModel, rest: Float32Array, rig: Rig, { points }: FaceResult, camera: PhotoCamera): WorldPose {
  const count = 468
  const own = new Float64Array(count * 3)
  const seen = new Float64Array(count * 3)
  for (let i = 0; i < count; i++)
    for (let c = 0; c < 3; c++) {
      for (let k = 0; k < 3; k++) own[i * 3 + c] += model.faceWeights[i * 3 + k] * rest[model.faceIds[i * 3 + k] * 3 + c]
      seen[i * 3 + c] = c === 0 ? points[i * 3] - camera.cx : c === 1 ? camera.cy - points[i * 3 + 1] : -points[i * 3 + 2]
    }
  const { rotation: r, scale, translation: t } = alignPoints(own, seen)
  const turn = qBasis([r[0], r[3], r[6]], [r[1], r[4], r[7]], [r[2], r[5], r[8]])
  // pixels to a metre at the face say how far away it is
  const place = (p: Vec3): Vec3 => {
    const q = rotate(turn, p)
    return [q[0] + t[0] / scale, q[1] + t[1] / scale, q[2] + t[2] / scale - camera.focal / scale]
  }
  return { q: rig.rest.map((q) => qMul(turn, q)), p: BONES.map((name) => place(rig.joints[name])) }
}

/** All bones moved along with the head. */
function withHead(rig: Rig, { q, p }: WorldPose): WorldPose {
  const { head } = BONE
  const turn: Quat = qMul(q[head], qInv(rig.rest[head]))
  return { q: rig.rest.map((r) => qMul(turn, r)), p: BONES.map((name) => add(p[head], rotate(turn, sub(rig.joints[name], rig.joints.head)))) }
}

/** Returns null when the photo does not fit this person. */
export function fitPortrait({ model, portrait, shape: start, triangles }: PortraitInput): (CloseUp & { expression: Expression }) | null {
  const { face, head, detail, width, height } = portrait
  const rig = makeRig(model.joints(model.shape(start)))
  const plain = model.shape(start).slice()
  const found = (portrait.focal ? [portrait.focal] : LENSES)
    .map((focal) => {
      const camera: PhotoCamera = { width, height, focal: focal * Math.max(width, height), cx: width / 2, cy: height / 2 }
      return { camera, ...fitFace({ model, face, camera, shape: start, rig, world: standing(model, plain, rig, face, camera) }) }
    })
    .reduce((a, b) => (b.error < a.error ? b : a))
  if (found.error > WORST) return null

  const { camera, shape } = found
  const matrices = skinMatrices(rig, withHead(rig, found.world))
  const rest = model.shape(shape).slice()
  const pose = (from: Float32Array, expression: Expression) => skinPositions(model.express(from.slice(), expression), model.skinBones, model.skinWeights, matrices)
  const posed = pose(rest, found.expression)
  const surface = measureSurface(head, head.matte, camera, posed, triangles, 0.1, reliefOver(coversOf(head, face), head, face, head))
  const { residual, seen, expression } = fitSkin({ model, rest, posed, expression: found.expression, matrices, triangles, camera, head: surface, body: null, face, mouth: readMouth(face, detail) })

  // only the head: how neck and shoulders are held is unknown
  const ofHead = weightOf(model, /^head$/)
  const edges = edgesOf(model.quads, rest, SKIN_VERTS)
  const known = spreadValues(edges, seen, edges.area, 0.012)
  const share = new Float32Array(rest.length / 3).fill(1)
  for (let v = 0; v < SKIN_VERTS; v++) share[v] = smoothstep(0.35, 0.9, ofHead[v]) * smoothstep(0.08, 0.4, known[v])
  const points = pose(rest.map((v, i) => v + residual[i]), expression).slice(0, SKIN_VERTS * 3)
  return { camera, shape, expression, residual, share, points, surface }
}
