/**
 * Explains the 478 face landmarks by the head's position, the shape controls of the face and the face
 * units, all at once, so that a smile in the photo ends up in the expression and not in the bones.
 */
import type { BodyModel, BodyShape, Expression } from '@/body/BodyModel'
import { BONE, PARENT, type Rig, type WorldPose } from '@/body/skeleton'
import { FACE_UNITS, SLIDERS, type FaceUnit } from '@/body/sliders'
import { samplePlane, type Plane } from '@/core/image'
import { solveBoxed } from '@/core/linalg'
import type { PhotoCamera } from '@/core/raster'
import { add, cross, dot, len, mul, qFromVector, qInv, qMul, qUnit, rotate, sub, unit, type Quat, type Vec3 } from '@/core/vec'
import type { FaceResult } from '@/photo/types'

const GROUPS = new Set(['forehead', 'brows', 'eyes', 'nose', 'mouth', 'cheeks', 'chin'])
const HEAD_SHAPES = ['headOval', 'headRound', 'headSquare', 'headRectangular', 'headTriangular', 'headHeart', 'headDiamond', 'headFat']
/** Units the landmarks cannot see, or that would explain away identity. */
const UNSEEN = new Set<FaceUnit>(['tongueOut', 'cheekPuff', 'jawForward', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight', 'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight'])
/** What the reading reports for a calm face. Taken at its word, relaxed eyes would open far too wide. */
const CALM: Partial<Record<FaceUnit, number>> = { eyeSquintLeft: 0.35, eyeSquintRight: 0.35, eyeBlinkLeft: 0.12, eyeBlinkRight: 0.12 }
/** The face outline: less exact than features, because it slides along the cheek when the head turns. */
const OVAL = new Set([10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109])
const LANDMARKS = 468

export interface FaceFit {
  shape: BodyShape
  expression: Expression
  /** The pose with the head where the photo shows it, which can be a little off the end of the neck. */
  world: WorldPose
  /** Size of the head as a share of the size that the controls give it. */
  size: number
  /** Mean distance between landmarks and model in metres, across the view. */
  error: number
}

export interface FaceInput {
  model: BodyModel
  face: FaceResult
  camera: PhotoCamera
  shape: BodyShape
  rig: Rig
  world: WorldPose
  /** Depth measured in the head view, with the camera of that view. */
  depth?: { map: Plane; camera: PhotoCamera; toView: (x: number, y: number) => [number, number] }
  /** Offsets of a face that is known from a better photo. Only its position and expression are looked for then. */
  known?: Float32Array | null
}

export function fitFace({ model, face, camera, shape, rig, world, depth, known }: FaceInput): FaceFit {
  const vertices: number[] = []
  for (let i = 0; i < LANDMARKS * 3; i++) vertices.push(model.faceIds[i])
  const probes = model.subset(vertices)
  const blend = (values: Float32Array) => {
    const out = new Float64Array(LANDMARKS * 3)
    for (let i = 0; i < LANDMARKS; i++) for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) out[i * 3 + c] += model.faceWeights[i * 3 + k] * values[(i * 3 + k) * 3 + c]
    return out
  }
  const head = BONE.head
  // the subset is not grounded, joints are: measure rest positions from the head joint
  const ungrounded = model.joints(model.shape(shape))
  const rest = blend(probes.evaluate(shape))
  const lift = groundOf(model, shape)
  for (let i = 1; i < rest.length; i += 3) rest[i] -= lift
  if (known) blend(Float32Array.from({ length: vertices.length * 3 }, (_, i) => known[vertices[(i / 3) | 0] * 3 + (i % 3)])).forEach((v, i) => (rest[i] += v))
  const origin = ungrounded.head

  // columns: 6 for the head's movement, then controls (both signs share one column), then units
  const sliders = known ? [] : SLIDERS.filter((s) => GROUPS.has(s.group) || HEAD_SHAPES.includes(s.id))
  const units = FACE_UNITS.filter((u) => !UNSEEN.has(u))
  const positive = sliders.map((s) => blend(probes.control(s.id, 1)))
  const negative = sliders.map((s) => (s.neg ? blend(probes.control(s.id, -1)) : null))
  const moves = units.map((u) => blend(probes.unit(u)))
  const cols = 6 + sliders.length + units.length
  const values = new Float64Array(cols)
  const start = Float64Array.from(units, (u) => {
    const calm = CALM[u] ?? 0
    return Math.min(1, Math.max(0, (face.expression[u] ?? 0) - calm) / (1 - calm))
  })
  units.forEach((_, k) => (values[6 + sliders.length + k] = start[k]))
  sliders.forEach((s, k) => (values[6 + k] = shape.details[s.id] ?? 0))

  let turn: Quat = qMul(world.q[head], qInv(rig.rest[head]))
  let at: Vec3 = [...world.p[head]]
  const place = new Float64Array(LANDMARKS * 3)
  const compute = () => {
    for (let i = 0; i < LANDMARKS; i++) {
      const p: Vec3 = [rest[i * 3] - origin[0], rest[i * 3 + 1] - origin[1], rest[i * 3 + 2] - origin[2]]
      sliders.forEach((_, k) => {
        const v = values[6 + k]
        if (!v) return
        const d = v > 0 ? positive[k] : negative[k]
        if (d) for (let c = 0; c < 3; c++) p[c] += d[i * 3 + c] * Math.abs(v)
      })
      units.forEach((_, k) => {
        const v = values[6 + sliders.length + k]
        if (v) for (let c = 0; c < 3; c++) p[c] += moves[k][i * 3 + c] * v
      })
      const q = add(at, rotate(turn, p))
      for (let c = 0; c < 3; c++) place[i * 3 + c] = q[c]
    }
  }
  const rows = LANDMARKS * 3
  const across = 0.0012
  const along = 0.005
  for (let round = 0; round < 7; round++) {
    compute()
    const a = new Float64Array(rows * cols)
    const b = new Float64Array(rows)
    // how far the measured surface lies behind the model on average: the head may slide along the view
    let shift = 0
    let seen = 0
    const measured = new Float64Array(LANDMARKS)
    if (depth)
      for (let i = 0; i < LANDMARKS; i++) {
        const [u, v] = depth.toView(face.points[i * 3], face.points[i * 3 + 1])
        const d = depth.map.data[Math.floor(v) * depth.map.width + Math.floor(u)]
        if (!(d > 0)) continue
        measured[i] = samplePlane(depth.map, u, v)
        if (Math.abs(measured[i] - d) > 0.004) measured[i] = d
        shift += measured[i] + place[i * 3 + 2]
        seen++
      }
    if (seen) shift /= seen
    for (let i = 0; i < LANDMARKS; i++) {
      const p: Vec3 = [place[i * 3], place[i * 3 + 1], place[i * 3 + 2]]
      const u = face.points[i * 3] - camera.cx
      const v = face.points[i * 3 + 1] - camera.cy
      const planes: [Vec3, number, number][] = [
        [unit([camera.focal, 0, u]), 0, across],
        [unit([0, camera.focal, -v]), 0, across],
      ]
      if (measured[i] > 0) planes.push([[0, 0, 1], -(measured[i] - shift), along])
      planes.forEach(([m, d, sigma], j) => {
        const row = i * 3 + j
        const error = dot(m, p) - d
        // Huber weights keep single stray landmarks from bending the face
        const w = ((OVAL.has(i) ? 0.35 : 1) / sigma) * Math.sqrt(Math.min(1, (2.5 * sigma) / Math.max(1e-9, Math.abs(error))))
        const o = row * cols
        const arm = sub(p, at)
        const c = cross(arm, m)
        for (let k = 0; k < 3; k++) {
          a[o + k] = w * c[k]
          a[o + 3 + k] = w * m[k]
        }
        const local = rotate(qInv(turn), m)
        let known = 0
        sliders.forEach((_, k) => {
          const x = values[6 + k]
          const d3 = x < 0 ? negative[k] : positive[k]
          const s = x < 0 ? -1 : 1
          const g = d3 ? s * (local[0] * d3[i * 3] + local[1] * d3[i * 3 + 1] + local[2] * d3[i * 3 + 2]) : 0
          a[o + 6 + k] = w * g
          known += g * x
        })
        units.forEach((_, k) => {
          const d3 = moves[k]
          const g = local[0] * d3[i * 3] + local[1] * d3[i * 3 + 1] + local[2] * d3[i * 3 + 2]
          a[o + 6 + sliders.length + k] = w * g
          known += g * values[6 + sliders.length + k]
        })
        b[row] = w * (known - error)
      })
    }
    const strength = Math.sqrt(LANDMARKS / 60)
    const ridge = new Float64Array(cols)
    const prior = new Float64Array(cols)
    const lower = new Float64Array(cols).fill(-1)
    const upper = new Float64Array(cols).fill(1)
    for (let k = 0; k < 3; k++) {
      ridge[k] = 1
      ridge[3 + k] = 100
      lower[3 + k] = -0.2
      upper[3 + k] = 0.2
    }
    sliders.forEach((s, k) => {
      ridge[6 + k] = (strength / (round < 2 ? 0.2 : 0.32)) ** 2
      if (!s.neg) lower[6 + k] = 0
    })
    units.forEach((_, k) => {
      const j = 6 + sliders.length + k
      ridge[j] = (strength / 0.12) ** 2
      prior[j] = start[k]
      lower[j] = 0
    })
    const x = solveBoxed({ a, b, rows, cols, ridge, prior, lower, upper, sweeps: 80 })
    turn = qUnit(qMul(qFromVector([x[0], x[1], x[2]]), turn))
    at = add(at, [x[3], x[4], x[5]])
    for (let k = 6; k < cols; k++) values[k] = x[k]
  }
  compute()
  let error = 0
  for (let i = 0; i < LANDMARKS; i++) {
    const z = -place[i * 3 + 2]
    error += Math.hypot(camera.cx + (camera.focal * place[i * 3]) / z - face.points[i * 3], camera.cy - (camera.focal * place[i * 3 + 1]) / z - face.points[i * 3 + 1]) * (z / camera.focal)
  }
  const details = { ...shape.details }
  sliders.forEach((s, k) => (details[s.id] = Math.abs(values[6 + k]) < 0.005 ? 0 : values[6 + k]))
  const expression: Expression = {}
  units.forEach((u, k) => {
    const v = values[6 + sliders.length + k]
    if (v > 0.01) expression[u] = v
  })
  const q = world.q.map((r) => [...r] as Quat)
  const p = world.p.map((r) => [...r] as Vec3)
  q[head] = qMul(turn, rig.rest[head])
  // A head that lies deeper looks the same as a smaller one. Heads differ in size more than necks stretch, so the depth
  // is that of the neck. Everything is scaled around the camera, which leaves the picture as it is.
  const neck = PARENT[head]
  const end = add(p[neck], rotate(q[neck], rig.offset[head]))
  const size = Math.min(1.1, Math.max(0.9, end[2] / at[2]))
  p[head] = mul(at, size)
  return { shape: { macros: shape.macros, details }, expression, world: { q, p }, size, error: error / LANDMARKS }
}

/** How far the soles of a shape lie above the origin of the ungrounded subset positions. */
function groundOf(model: BodyModel, shape: BodyShape): number {
  const list = model.jointVertices.ground
  const low = model.subset(list).evaluate(shape)
  let y = 0
  for (let i = 0; i < list.length; i++) y += low[i * 3 + 1] / list.length
  return y
}

export type Gaze = { yaw: number; pitch: number }

/** The direction of a gaze, in the frame of `headTurn`. */
export const sightOf = ({ yaw, pitch }: Gaze, headTurn: Quat): Vec3 => rotate(headTurn, [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)])

/**
 * Where the eyes look, from the centres of the irises among the landmarks: angles relative to the head, yaw
 * towards the avatar's own left, pitch up.
 */
export function fitGaze(points: Float32Array, camera: PhotoCamera, eyes: { l: Vec3; r: Vec3 }, radius: number, headTurn: Quat): Gaze {
  const look: Vec3[] = []
  for (const [centre, id] of [[eyes.r, 468], [eyes.l, 473]] as const) {
    const ray = unit([(points[id * 3] - camera.cx) / camera.focal, -(points[id * 3 + 1] - camera.cy) / camera.focal, -1])
    const along = dot(ray, centre)
    const miss = sub(mul(ray, along), centre)
    const off = len(miss)
    // the iris plane lies a little in front of the ball's radius
    const reach = Math.sqrt(Math.max(1e-8, radius * radius - Math.min(off, radius * 0.75) ** 2))
    look.push(unit(sub(miss, mul(ray, reach))))
  }
  const d = rotate(qInv(headTurn), unit(add(look[0], look[1])))
  return { yaw: Math.atan2(d[0], d[2]), pitch: Math.asin(Math.max(-1, Math.min(1, d[1]))) }
}
