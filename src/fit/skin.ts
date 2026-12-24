/**
 * Moves the skin of the fitted body onto the skin seen in the photo. The head view shapes the face, with
 * the landmarks holding features such as lids and lips in place; the body view shapes bare arms, legs
 * and hands. What the photo does not show stays with the fitted body.
 */
import { SKIN_VERTS, type BodyModel, type Expression } from '@/body/BodyModel'
import { eyeOf } from '@/body/eyes'
import { BONES } from '@/body/skeleton'
import { gaussianBlur, type Plane } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import { rasterTriangles, type PhotoCamera } from '@/core/raster'
import { vertexNormals } from '@/core/mesh'
import type { MouthLook } from '@/photo/teeth'
import type { FaceResult } from '@/photo/types'
import { edgesOf } from './edges'
import { innerSkin } from './inner'
import { linkOutline, matchSurface, outlineOf, pullInside, signedDistance, targetOf, type Target } from './evidence'
import { settleMouth, shut } from './mouth'
import { unpose } from './patch'
import { displace, Planes } from './register'
import { seat, type SeatInput } from './seat'
import type { MeasuredSurface } from './surface'

/** Landmark rings around the openings of eyes and mouth. */
export const OPENINGS = [
  [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7],
  [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249],
  [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95],
]

const FINGER = /^(thumb|index|middle|ring|pinky)/
const HEAD = /^(head|neck)/

/** How much of every skin vertex follows the bones with these names. */
export function weightOf(model: BodyModel, names: RegExp): Float32Array {
  const out = new Float32Array(SKIN_VERTS)
  for (let i = 0; i < SKIN_VERTS * 4; i++) if (names.test(BONES[model.skinBones[i]] ?? '')) out[i >> 2] += model.skinWeights[i]
  return out
}

export interface SkinFit {
  /** How well each of the 13380 skin vertices was seen, 0 to 1. */
  seen: Float32Array
  /** Offsets at rest, without the expression, on all 19158 base vertices. The lips of this face are closed. */
  residual: Float32Array
  /** The expression that brings the face with these offsets to the photo. */
  expression: Expression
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
  /** Without it only the head is brought to the photo, however neck and shoulders are held there. */
  body: { surface: MeasuredSurface; mask: Plane } | null
  face: FaceResult | null
  /** What the photo shows between the lips, or null when they are closed. */
  mouth: MouthLook | null
  /** How much of each vertex is known from a better photo already and stays where it is, 0 to 1. */
  kept?: Float32Array | null
}

/** Share of a view beside its border in which it counts less and less: the closer one cuts through arms and chest. */
const BAND = 0.12

/** Skin pixels, without the openings of eyes and mouth and without what glasses or a mask hide. */
export function skinTrust({ view, hidden }: MeasuredSurface, face: FaceResult | null): Plane {
  const { classes, matte, size, crop } = view
  // strands over the forehead lie in front of the skin: stay a few millimetres away from them
  const hair = gaussianBlur(classes.hair, 2.5)
  const inside = (i: number) => smoothstep(0, BAND * size, Math.min(i % size, size - 1 - (i % size), Math.floor(i / size), size - 1 - Math.floor(i / size)))
  const trust: Plane = { ...matte, data: matte.data.map((m, i) => m * inside(i) * (1 - (hidden?.data[i] ?? 0)) * smoothstep(0.5, 0.85, classes.bodySkin.data[i] + classes.faceSkin.data[i]) * (1 - smoothstep(0.04, 0.2, hair.data[i]))) }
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

export function fitSkin({ model, rest, posed, expression, matrices, triangles, camera, head, body, face, mouth, kept }: SkinInput): SkinFit {
  const start = posed.slice(0, SKIN_VERTS * 3)
  const edges = edgesOf(model.quads, start, SKIN_VERTS)
  const targets: [Target, number][] = [[targetOf(head, skinTrust(head, face), 0.004), 1]]
  if (body) targets.push([targetOf(body.surface, skinTrust(body.surface, face), 0.008), 0.5])
  const outline = body && outlineOf(body.surface, body.mask, camera)
  const headOutline = outlineOf(head, head.view.matte, camera)
  const seen = new Float32Array(SKIN_VERTS)
  // the front of the head is free: lids, lips and the insides of eyes, nose and mouth move as one piece
  const free = model.joints(rest).head
  // fingers are too thin to be told apart by the surface: they keep the pose that the landmarks gave them
  const share = body ? weightOf(model, FINGER).map((f) => 1 - smoothstep(0.1, 0.5, f)) : weightOf(model, /^head$/).map((h) => smoothstep(0.4, 0.8, h))
  // the head view cuts through arms and shoulders, so its outline only counts for head and neck
  const onHead = body ? weightOf(model, HEAD) : share
  const borders: [Plane, PhotoCamera, Float32Array][] = [[signedDistance(head.view.matte), head.camera, onHead]]
  if (body) borders.push([signedDistance(body.mask), body.surface.camera, share])
  const inner = innerSkin(model)
  let points = start
  let offset: Float32Array | null = null
  for (const [length, reach] of [[0.04, 0.05], [0.02, 0.035], [0.01, 0.025], [0.006, 0.018], [0.004, 0.012], [0.003, 0.01]]) {
    const normals = vertexNormals(points, triangles)
    const planes = new Planes()
    for (const [target, weight] of targets) matchSurface(planes, target, points, normals, triangles, edges, { reach, weight }, share)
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
        const weight = 6e-5 * (kept ? 1 - ids.reduce((sum, v, k) => sum + kept[v] * shares[k], 0) : 1)
        if (weight < 1e-7) continue
        const l1 = Math.hypot(camera.focal, u)
        const l2 = Math.hypot(camera.focal, v)
        planes.blend(ids, shares, camera.focal / l1, 0, u / l1, 0, weight)
        planes.blend(ids, shares, 0, camera.focal / l2, -v / l2, 0, weight)
      }
    if (outline) for (const l of linkOutline(outline, body.surface.camera, points, normals, triangles, reach, (material, v) => material === 2 && share[v] > 0.5)) planes.vertex(l.vertex, l.nx, l.ny, l.nz, 0, edges.area[l.vertex])
    for (const l of linkOutline(headOutline, head.camera, points, normals, triangles, reach, (material, v) => material === 2 && onHead[v] > 0.5)) planes.vertex(l.vertex, l.nx, l.ny, l.nz, 0, edges.area[l.vertex])
    for (const [signed, cam, part] of borders) pullInside(planes, signed, cam, points, edges, 1.5, 0.5, part)
    for (let i = 0; i < SKIN_VERTS; i++) {
      const o = inner[i]
      if (o < 0) continue
      for (let c = 0; c < 3; c++) planes.blend([i, o, o], [1, -1, 0], c === 0 ? 1 : 0, c === 1 ? 1 : 0, c === 2 ? 1 : 0, start[i * 3 + c] - start[o * 3 + c], edges.area[i] * 0.5)
    }
    // offsets fade out over about 12 cm where nothing is seen
    const fade = (length / 0.12) ** 2
    const hold = edges.area.map((a, i) => a * ((rest[i * 3 + 1] > free[1] && rest[i * 3 + 2] > free[2] ? 0 : fade + 4 * (1 - share[i])) + (kept ? 12 * kept[i] : 0)))
    offset = displace(start, edges, planes, { length, bend: 0.2 }, offset, hold)
    points = start.map((v, i) => v + offset![i])
  }
  // back to rest and to a neutral face
  const relaxed = unpose(points, model.skinBones, model.skinWeights, matrices)
  const units = model.express(new Float32Array(rest.length), expression)
  const residual = new Float32Array(rest.length)
  for (let i = 0; i < SKIN_VERTS * 3; i++) residual[i] = relaxed[i] - units[i] - rest[i]
  if (kept) for (let i = 0; i < SKIN_VERTS * 3; i++) residual[i] *= 1 - kept[(i / 3) | 0]
  const rims = OPENINGS.map((ring) => ring.map((id) => rimOf(model, id)))
  completeResidual(model, residual, seen, rest, face ? rims.flat() : [], firmness(model, matrices))
  if (kept) return { seen, residual, expression: face && !mouth ? shut(expression) : expression }
  const corners = { l: [rimOf(model, 362), rimOf(model, 263)], r: [rimOf(model, 133), rimOf(model, 33)] } satisfies SeatInput['corners']
  const nose = rimOf(model, 2)
  seat({ model, rest, residual, expression, iris: face && irisOf(face, camera, model, posed), corners, nose, lip: rimOf(model, 13) })
  return { seen, residual, expression: face ? settleMouth({ model, rest, residual, expression, look: mouth, nose, tilt: tiltAt(posed, rimOf(model, 14), matrices) }) : expression }
}

/** How steeply the camera looks up at a place on the head: the height that its line of sight gains per metre on its way into the head. */
function tiltAt(posed: Float32Array, vertex: number, matrices: Float32Array): number {
  const m = BONES.indexOf('head') * 16
  const [up, ahead] = [1, 2].map((axis) => [0, 1, 2].reduce((sum, c) => sum + matrices[m + axis * 4 + c] * posed[vertex * 3 + c], 0))
  return clamp(-up / ahead, -1, 1)
}

/** Radius of the irises in metres. A turned eye shows a narrower iris, but not a lower one. */
function irisOf({ points }: FaceResult, { focal }: PhotoCamera, model: BodyModel, posed: Float32Array): number {
  const across = (a: number, b: number) => Math.hypot(points[a * 3] - points[b * 3], points[a * 3 + 1] - points[b * 3 + 1]) / 2
  const sizes = ([[468, 'r'], [473, 'l']] as const).map(([middle, side]) => {
    const { centre, radius } = eyeOf(model, posed, side)
    return (Math.max(across(middle + 1, middle + 3), across(middle + 2, middle + 4)) * (-centre[2] - radius * 0.86)) / focal
  })
  return (sizes[0] + sizes[1]) / 2
}

/** The vertex a landmark mostly lies on. */
function rimOf({ faceIds, faceWeights }: BodyModel, id: number): number {
  const best = [0, 1, 2].reduce((a, k) => (faceWeights[id * 3 + k] > faceWeights[id * 3 + a] ? k : a), 0)
  return faceIds[id * 3 + best]
}

/**
 * How much of its width the skin keeps in this pose: less than 1 where a joint is bent, because its two bones carry the skin
 * to different sides and meet half way.
 */
function firmness({ skinBones, skinWeights }: BodyModel, matrices: ArrayLike<number>): Float32Array {
  const m = new Float64Array(9)
  return Float32Array.from({ length: SKIN_VERTS }, (_, v) => {
    m.fill(0)
    for (let j = v * 4; j < v * 4 + 4; j++) for (let k = 0; k < 9; k++) m[k] += skinWeights[j] * matrices[skinBones[j] * 16 + k + ((k / 3) | 0)]
    return Math.sqrt(Math.max(0, m[0] * (m[4] * m[8] - m[5] * m[7]) - m[3] * (m[1] * m[8] - m[2] * m[7]) + m[6] * (m[1] * m[5] - m[2] * m[4])))
  })
}

/** Rows of vertices around a bent joint whose shape says nothing about the other side: about ten centimetres. */
const BENT = 8

/**
 * Fills unseen skin from its mirror side and calms the rest. Around the `rims` of eyes and mouth the landmarks have the last word.
 * At a joint that is bent far the photo asks for skin that the bones have lost: this tells nothing about the straight joint
 * on the other side, and not all of it is kept for other poses.
 */
function completeResidual(model: BodyModel, residual: Float32Array, seen: Float32Array, rest: Float32Array, rims: number[], firm: Float32Array): void {
  for (let i = 0; i < SKIN_VERTS * 3; i++) residual[i] *= Math.min(1, firm[(i / 3) | 0])
  const edges = edgesOf(model.quads, rest, SKIN_VERTS)
  // the photo pulls at the skin around such a joint as well
  let straight = firm.map((f) => smoothstep(0.8, 0.96, f))
  for (let ring = 0; ring < BENT; ring++) straight = straight.map((f, v) => { for (let j = edges.start[v]; j < edges.start[v + 1]; j++) f = Math.min(f, straight[edges.list[j]] + 1 / BENT); return f })
  const planes = new Planes()
  const flat = new Float32Array(SKIN_VERTS * 3)
  for (let i = 0; i < SKIN_VERTS; i++) {
    const m = model.mirror[i]
    const own = seen[i]
    const other = m < SKIN_VERTS ? seen[m] * Math.min(1, straight[m]) : 0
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
  for (let i = 0; i < SKIN_VERTS; i++) {
    let near = Infinity
    for (const v of rims) near = Math.min(near, Math.hypot(rest[i * 3] - rest[v * 3], rest[i * 3 + 1] - rest[v * 3 + 1], rest[i * 3 + 2] - rest[v * 3 + 2]))
    const exact = 1 - smoothstep(0.008, 0.02, near)
    for (let c = 0; c < 3; c++) residual[i * 3 + c] = field[i * 3 + c] + (residual[i * 3 + c] - field[i * 3 + c]) * exact
  }
}

