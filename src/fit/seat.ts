/**
 * Keeps together what the photo shows only in part: an eyeball of the right size sits behind the measured lids,
 * which then lie on it as they do in the model, and teeth and tongue move along with nose and lips.
 */
import { BALLS, corneaAt, eyeOf, IRIS, SIDES, socketsOf, type Eye, type Side } from '@/body/eyes'
import { averageShape, type BodyModel, type Expression } from '@/body/BodyModel'
import { solveSPD } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'

/** Tongue and teeth, first and last vertex (exclusive), in the base mesh. */
const MOUTH = [[13380, 13606], [14998, 15128]] as const
/** Rims of the lids lie at most this far above or below the ball, in radii. */
const TOUCHING = 0.075
/** Eyeballs differ very little between adults: at most by this share from what the face suggests. */
const VARIES = 0.12

export interface SeatInput {
  model: BodyModel
  /** Base vertices at rest without expression, as the controls make them. */
  rest: Float32Array
  /** Offsets on all base vertices at rest. Will be changed. */
  residual: Float32Array
  /** Expression in the photo: the lids are measured in this state. */
  expression: Expression
  /** Radius of the irises in the photo in metres, or null. */
  iris: number | null
  /** Vertices at the corners of each eye, inner and outer. */
  corners: Record<Side, [number, number]>
  /** Vertices at the base of the nose and at the middle of the edge of the upper lip. */
  nose: number
  lip: number
}

const distance = (p: ArrayLike<number>, a: number, b: number) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2])

/** Eyeballs grow with the distance between the outer corners of the eyes; the irises have a say in it if they were seen. */
function radiusFor(face: number, iris: number | null): number {
  if (!iris) return face
  const own = Math.min(face * (1 + VARIES), Math.max(face * (1 - VARIES), iris / IRIS))
  return Math.sqrt(own * face)
}

export function seat({ model, rest, residual, expression, iris, corners, nose, lip }: SeatInput): void {
  const plain = model.shape(averageShape())
  const now = rest.map((v, i) => v + residual[i])
  model.express(now, expression)
  const sockets = socketsOf(model)
  const across = (p: ArrayLike<number>) => distance(p, corners.l[1], corners.r[1])
  const size = across(now) / across(plain)
  for (const side of SIDES) {
    const usual = eyeOf(model, plain, side)
    const old = eyeOf(model, rest, side)
    const eye: Eye = { centre: [0, 0, 0], radius: radiusFor(usual.radius * size, iris) }
    const { vertices, height, share } = sockets[side]
    const rim = Array.from(vertices, (_, i) => i).filter((i) => height[i] > -TOUCHING && height[i] < TOUCHING)

    // first guess: as far behind the lids as in the model. Then the ball that touches all of the rim best.
    for (const i of rim) for (let c = 0; c < 3; c++) eye.centre[c] += (now[vertices[i] * 3 + c] - (plain[vertices[i] * 3 + c] - usual.centre[c]) * (eye.radius / usual.radius)) / rim.length
    const guess: Vec3 = [...eye.centre]
    // the rim shows how deep the ball lies, but hardly how high
    const trust = [0.15, 0.3, 0.02]
    for (let round = 0; round < 8; round++) {
      const a = new Float64Array(9)
      const b = new Float64Array(3)
      for (const i of rim) {
        const { d, wanted, n } = lidOn(eye, now, vertices[i], height[i])
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 3; c++) a[r * 3 + c] += (n[r] * n[c]) / rim.length
          b[r] += (n[r] * (d - wanted)) / rim.length
        }
      }
      for (let c = 0; c < 3; c++) {
        a[c * 4] += trust[c]
        b[c] += trust[c] * (guess[c] - eye.centre[c])
      }
      const step = solveSPD(a, b) ?? b
      for (let c = 0; c < 3; c++) eye.centre[c] += step[c]
    }

    for (let i = 0; i < vertices.length; i++) {
      const v = vertices[i]
      const { d, wanted } = lidOn(eye, now, v, height[i])
      const k = (wanted / d - 1) * share[i]
      for (let c = 0; c < 3; c++) residual[v * 3 + c] += (now[v * 3 + c] - eye.centre[c]) * k
    }
    const [first, end] = BALLS[side]
    for (const v of model.jointVertices[`eye_${side}`]) for (let c = 0; c < 3; c++) residual[v * 3 + c] = eye.centre[c] - old.centre[c]
    for (let v = first; v < end; v++) for (let c = 0; c < 3; c++) residual[v * 3 + c] = eye.centre[c] + (rest[v * 3 + c] - old.centre[c]) * (eye.radius / old.radius) - rest[v * 3 + c]
  }

  // teeth stand in the skull: a smile lifts the lip off them. Only how deep they lie shows in the lips.
  const shift = [residual[nose * 3], residual[nose * 3 + 1], residual[lip * 3 + 2]]
  for (const [first, end] of MOUTH) for (let v = first; v < end; v++) residual.set(shift, v * 3)
}

/** Distance of a vertex from the middle of an eye that looks straight on, the distance it has in the model, and its direction. */
function lidOn({ centre, radius }: Eye, positions: ArrayLike<number>, v: number, height: number) {
  const n: Vec3 = [positions[v * 3] - centre[0], positions[v * 3 + 1] - centre[1], positions[v * 3 + 2] - centre[2]]
  const d = Math.hypot(...n) || 1e-6
  for (let c = 0; c < 3; c++) n[c] /= d
  return { d, wanted: radius * (1 + corneaAt(n[2]) + height), n }
}
