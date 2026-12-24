/**
 * Eyeballs and the lids that glide over them. The face units move every vertex along a straight line, which
 * would take a half-closed lid through the ball; here it is lifted back on to it.
 */
import { smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { averageShape, SKIN_VERTS, type BodyModel } from './BodyModel'

export type Side = 'l' | 'r'
export const SIDES = ['l', 'r'] as const

/** First and last vertex (exclusive) of the eyeballs in the base mesh. */
export const BALLS = { l: [14598, 14670], r: [14670, 14742] } as const

/** Radius of the iris in eyeball radii. The body's eyes are 15 mm balls, and a real iris is 11.8 mm wide. */
export const IRIS = 0.386
/** The same in millimetres. It hardly differs between people, whatever the size of their head. */
export const IRIS_SIZE = 5.9
/** Radius of a pupil by daylight, as a share of the iris. */
export const PUPIL = 0.3
/** Edge of the clear dome over the iris, and the curvature of the dome: flatter than in life, so that closing lids clear it. */
export const DOME_EDGE = IRIS + 0.012
export const DOME = 0.6
/** Where on the line of sight the centre of this dome lies, seen from the centre of the ball. */
export const DOME_AT = Math.sqrt(1 - DOME_EDGE * DOME_EDGE) - Math.sqrt(DOME * DOME - DOME_EDGE * DOME_EDGE)

/**
 * What the photo's light does on an eye lies in a picture that is fixed to the head: directions from the centre of the
 * ball, seen from the front, all of them from side to side and up to this share of the radius above and below. The first
 * half of its rows holds how much of the light gets there, the second one what the wet eye mirrors, both per channel, with
 * the lowest row first and as square roots of a share of the most.
 */
export const EYE_CHART = 0.62
export const EYE_LIGHT = 4
export const EYE_GLOSS = 2

/** Lids are about this thick, in eyeball radii. Whatever lies further away moves freely. */
const LID = 0.065
/** And at least about this. */
const THIN = 0.03
/** Distance from the ball, in radii, up to which skin belongs to the lids, and from which it has nothing to do with them. */
const RIM = 0.12
const FREE = 0.42

export interface Eye {
  centre: Vec3
  radius: number
}

/** Millimetres below the edge of the upper lid, with its lashes, or above that of the lower one, and the share of light that is missing there. */
const UPPER_SHADE = [[0, 0.95], [0.5, 0.82], [1.3, 0.62], [3, 0.37], [5, 0.17], [7.5, 0]] as const
const LOWER_SHADE = [[0, 0.5], [0.5, 0.3], [1.3, 0.14], [3, 0]] as const

function read(table: readonly (readonly [number, number])[], x: number): number {
  let i = 1
  while (i < table.length && table[i][0] < x) i++
  if (i === table.length) return table[i - 1][1]
  const [[x0, y0], [x1, y1]] = [table[i - 1], table[i]]
  return y0 + ((y1 - y0) * Math.max(0, x - x0)) / (x1 - x0)
}

/** Share of the light that lids and lashes keep from the eyeball, at so many millimetres from the edge of either lid. */
export const lidShade = (upper: number, lower: number): number => 1 - (1 - read(UPPER_SHADE, upper)) * (1 - read(LOWER_SHADE, lower))
/** What is left of the light where they keep away all they can: a little, reddened by the skin around. */
export const SHADED: Vec3 = [0.12, 0.06, 0.05]

/** An eyeball for positions of all base vertices, at rest or posed. */
export function eyeOf(model: BodyModel, positions: ArrayLike<number>, side: Side): Eye {
  const list = model.jointVertices[`eye_${side}`]
  const centre: Vec3 = [0, 0, 0]
  for (const v of list) for (let c = 0; c < 3; c++) centre[c] += positions[v * 3 + c] / list.length
  const [first, end] = BALLS[side]
  let radius = 0
  for (let v = first; v < end; v++) radius += Math.hypot(positions[v * 3] - centre[0], positions[v * 3 + 1] - centre[1], positions[v * 3 + 2] - centre[2]) / (end - first)
  return { centre, radius }
}

/** Height of the cornea above the ball, in radii, `cos` being the cosine of the angle to the line of sight. */
export function corneaAt(cos: number): number {
  if (cos <= 0) return 0
  const off = Math.sqrt(Math.max(0, 1 - cos * cos)) / (IRIS + 0.06)
  return off > 1 ? 0 : 0.062 * (1 - off * off)
}

/** The skin around an eye, with its place in the unchanged model. */
export interface Socket {
  vertices: Uint16Array
  /** How far each vertex lies above ball and cornea, in radii. Negative for the skin that folds in behind the lid. */
  height: Float32Array
  /** How much each vertex belongs to the lids, 0 to 1. */
  share: Float32Array
}

const SOCKETS = new WeakMap<BodyModel, Record<Side, Socket>>()

export function socketsOf(model: BodyModel): Record<Side, Socket> {
  let sockets = SOCKETS.get(model)
  if (sockets) return sockets
  const plain = model.shape(averageShape())
  const of = (side: Side): Socket => {
    const { centre, radius } = eyeOf(model, plain, side)
    const vertices: number[] = []
    const height: number[] = []
    const share: number[] = []
    for (let v = 0; v < SKIN_VERTS; v++) {
      const [x, y, z] = [0, 1, 2].map((c) => (plain[v * 3 + c] - centre[c]) / radius)
      const d = Math.hypot(x, y, z)
      if (d > 1 + FREE || z < 0) continue
      vertices.push(v)
      height.push(d - 1 - corneaAt(z / d))
      share.push(1 - smoothstep(RIM, FREE, d - 1))
    }
    return { vertices: Uint16Array.from(vertices), height: Float32Array.from(height), share: Float32Array.from(share) }
  }
  sockets = { l: of('l'), r: of('r') }
  SOCKETS.set(model, sockets)
  return sockets
}

/** Unit vector of a line of sight, relative to the head. */
export const sight = (yaw: number, pitch: number): Vec3 => [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)]

/** Lifts lids that would cut into the eye. `eyes` are the balls at rest; all positions are those of base vertices without the pose of the head. */
export function glide(model: BodyModel, positions: Float32Array, eyes: Record<Side, Eye>, look: Vec3): void {
  const sockets = socketsOf(model)
  for (const side of SIDES) {
    const { vertices, height, share } = sockets[side]
    const { centre, radius } = eyes[side]
    for (let i = 0; i < vertices.length; i++) {
      const at = vertices[i] * 3
      const x = positions[at] - centre[0]
      const y = positions[at + 1] - centre[1]
      const z = positions[at + 2] - centre[2]
      const d = Math.sqrt(x * x + y * y + z * z) || 1e-6
      const ball = 1 + corneaAt((x * look[0] + y * look[1] + z * look[2]) / d)
      const wanted = radius * (ball + Math.min(height[i], LID))
      if (d >= wanted) continue
      // skin beyond the lids moves less, but nothing that covers the ball may sink into it
      const least = height[i] > THIN ? radius * (ball + THIN) : 0
      const k = Math.max(1 + (wanted / d - 1) * share[i], least / d)
      positions[at] = centre[0] + x * k
      positions[at + 1] = centre[1] + y * k
      positions[at + 2] = centre[2] + z * k
    }
  }
}
