/**
 * Moves the skin of the fitted body onto the skin seen in the photo. The head view shapes the face, with
 * the landmarks holding features such as lids and lips in place; the body view shapes bare arms, legs
 * and hands. What the photo does not show stays with the fitted body.
 */
import { SKIN_VERTS, type BodyModel, type Expression } from '@/body/BodyModel'
import { gaussianBlur, type Plane } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { rasterTriangles, type PhotoCamera } from '@/core/raster'
import { vertexNormals } from '@/core/mesh'
import type { FaceResult } from '@/photo/types'
import { edgesOf } from './edges'
import { linkOutline, matchSurface, outlineOf, pullInside, signedDistance, targetOf, type Target } from './evidence'
import { unpose } from './patch'
import { displace, Planes } from './register'
import type { MeasuredSurface } from './surface'

/** Landmark rings around the openings of eyes and mouth. */
const OPENINGS = [
  [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7],
  [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249],
  [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95],
]

export interface SkinFit {
  /** Camera-space skin vertices. */
  points: Float32Array
  /** How well each of the 13380 skin vertices was seen, 0 to 1. */
  seen: Float32Array
  /** Offsets at rest, without the expression, on all 19158 base vertices. */
  residual: Float32Array
}

export interface SkinInput {
  model: BodyModel
  /** Base vertices at rest without expression, and posed with it. */
  rest: Float32Array
  posed: Float32Array
  expression: Expression
  matrices: Float32Array
  triangles: Uint32Array
  camera: PhotoCamera
  head: MeasuredSurface
  body: MeasuredSurface
  bodyMask: Plane
  face: FaceResult | null
}

/** Skin pixels, without the openings of eyes and mouth. */
export function skinTrust({ view }: MeasuredSurface, face: FaceResult | null): Plane {
  const { classes, matte, size, crop } = view
  // strands over the forehead lie in front of the skin: stay a few millimetres away from them
  const hair = gaussianBlur(classes.hair, 2.5)
  const trust: Plane = { ...matte, data: matte.data.map((m, i) => m * smoothstep(0.5, 0.85, classes.bodySkin.data[i] + classes.faceSkin.data[i]) * (1 - smoothstep(0.04, 0.2, hair.data[i]))) }
  if (face) {
    const scale = size / (2 * crop.half)
    for (const ring of OPENINGS) {
      const points = ring.map((id) => [(face.points[id * 3] - crop.cx + crop.half) * scale, (face.points[id * 3 + 1] - crop.cy + crop.half) * scale])
      const fan: number[] = []
      for (let i = 1; i + 1 < points.length; i++) fan.push(0, i, i + 1)
      rasterTriangles(points.flat(), 2, fan, size, size, (i) => (trust.data[i] = 0))
    }
  }
  return trust
}

export function fitSkin({ model, rest, posed, expression, matrices, triangles, camera, head, body, bodyMask, face }: SkinInput): SkinFit {
  const start = posed.slice(0, SKIN_VERTS * 3)
  const edges = edgesOf(model.quads, start, SKIN_VERTS)
  const headTrust = skinTrust(head, face)
  const bodyTrust = skinTrust(body, face)
  const targets: [Target, number][] = [
    [targetOf(head, headTrust, 0.004), 1],
    [targetOf(body, bodyTrust, 0.008), 0.5],
  ]
  const outline = outlineOf(body, bodyMask, camera)
  const headOutline = outlineOf(head, head.view.matte, camera)
  const borders: [Plane, PhotoCamera][] = [
    [signedDistance(head.view.matte), head.camera],
    [signedDistance(bodyMask), body.camera],
  ]
  const seen = new Float32Array(SKIN_VERTS)
  // the front of the head is free: lids, lips and the insides of eyes, nose and mouth move as one piece
  const free = model.joints(rest).head
  const hold = edges.area.map((a, i) => (rest[i * 3 + 1] > free[1] && rest[i * 3 + 2] > free[2] ? 0 : a * 0.03))
  let points = start
  let offset: Float32Array | null = null
  for (const [length, reach] of [[0.04, 0.05], [0.02, 0.035], [0.01, 0.025], [0.006, 0.018], [0.004, 0.012], [0.003, 0.01]]) {
    const normals = vertexNormals(points, triangles)
    const planes = new Planes()
    for (const [target, weight] of targets) matchSurface(planes, target, points, normals, triangles, edges, { reach, weight })
    if (length <= 0.003) {
      const most = new Float32Array(SKIN_VERTS)
      for (let p = 0; p < planes.count; p++) most[planes.ids[p * 3]] += planes.weights[p]
      for (let i = 0; i < SKIN_VERTS; i++) seen[i] = Math.min(1, (most[i] / edges.area[i]) * 1.5)
    }
    if (face)
      for (let id = 0; id < 468; id++) {
        const u = face.points[id * 3] - camera.cx
        const v = face.points[id * 3 + 1] - camera.cy
        const ids = [0, 1, 2].map((k) => model.faceIds[id * 3 + k])
        const shares = [0, 1, 2].map((k) => model.faceWeights[id * 3 + k])
        const l1 = Math.hypot(camera.focal, u)
        const l2 = Math.hypot(camera.focal, v)
        planes.blend(ids, shares, camera.focal / l1, 0, u / l1, 0, 6e-5)
        planes.blend(ids, shares, 0, camera.focal / l2, -v / l2, 0, 6e-5)
      }
    for (const l of linkOutline(outline, body.camera, points, normals, triangles, reach, (material) => material === 2)) planes.vertex(l.vertex, l.nx, l.ny, l.nz, 0, edges.area[l.vertex])
    for (const l of linkOutline(headOutline, head.camera, points, normals, triangles, reach, (material) => material === 2)) planes.vertex(l.vertex, l.nx, l.ny, l.nz, 0, edges.area[l.vertex])
    for (const [signed, cam] of borders) pullInside(planes, signed, cam, points, edges, 1.5)
    offset = displace(start, edges, planes, { length, bend: 0.2 }, offset, hold)
    points = start.map((v, i) => v + offset![i])
  }
  // back to rest and to a neutral face
  const relaxed = unpose(points, model.skinBones, model.skinWeights, matrices)
  const units = model.express(new Float32Array(rest.length), expression)
  const residual = new Float32Array(rest.length)
  for (let i = 0; i < SKIN_VERTS * 3; i++) residual[i] = relaxed[i] - units[i] - rest[i]
  completeResidual(model, residual, seen, rest)
  return { points, seen, residual }
}

/** Fills unseen skin from its mirror side and carries the offsets over to the helper surfaces. */
function completeResidual(model: BodyModel, residual: Float32Array, seen: Float32Array, rest: Float32Array): void {
  const edges = edgesOf(model.quads, rest, SKIN_VERTS)
  const planes = new Planes()
  const flat = new Float32Array(SKIN_VERTS * 3)
  for (let i = 0; i < SKIN_VERTS; i++) {
    const m = model.mirror[i]
    const own = seen[i]
    const other = m < SKIN_VERTS ? seen[m] : 0
    const target = [0, 1, 2].map((c) => residual[i * 3 + c])
    let trust = own
    if (other > own) {
      const mirrored = [-residual[m * 3], residual[m * 3 + 1], residual[m * 3 + 2]]
      const share = other / (own + other)
      for (let c = 0; c < 3; c++) target[c] += (mirrored[c] - target[c]) * share
      trust = Math.max(own, other * 0.6)
    }
    if (trust < 0.05) continue
    for (let c = 0; c < 3; c++) planes.vertex(i, c === 0 ? 1 : 0, c === 1 ? 1 : 0, c === 2 ? 1 : 0, target[c], edges.area[i] * trust * 4)
  }
  const field = displace(flat, edges, planes, { length: 0.006, bend: 0.2 }, residual.slice(0, SKIN_VERTS * 3), edges.area.map((a) => a * 0.02))
  residual.set(field)
}

