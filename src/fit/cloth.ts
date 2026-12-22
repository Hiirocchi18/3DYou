/**
 * Fits the clothes layer to the photo. The template is the smooth helper surface around the body (neck to
 * wrists to closed feet). First the person's outline tells how far cloth stands off, then the measured
 * depth shapes folds, hems and lapels on the visible side.
 */
import type { BodyModel } from '@/body/BodyModel'
import type { Plane } from '@/core/image'
import type { PhotoCamera } from '@/core/raster'
import type { View } from '@/photo/types'
import { linkOutline, matchSurface, outlineOf, targetOf } from './evidence'
import { Patch } from './patch'
import { displace, Planes, spreadValues } from './register'
import { materialMap, measureSurface, viewCamera, type MeasuredSurface } from './surface'

export interface ClothFit {
  patch: Patch
  /** Camera-space points of the patch: the body below, and the measured outer surface. */
  body: Float32Array
  points: Float32Array
  /** 1 where the photo shows the point, 0 on the far side. */
  seen: Float32Array
  surface: MeasuredSurface
}

export interface ClothInput {
  model: BodyModel
  /** Base vertices at rest with the fitted shape, and posed in camera space. */
  rest: Float32Array
  posed: Float32Array
  matrices: Float32Array
  skinTriangles: Uint32Array
  view: View
  mask: Plane
  camera: PhotoCamera
}

/** Below this height at rest (metres) things a person carries count as shoes. */
const ANKLE = 0.16

export function fitCloth({ model, rest, posed, matrices, skinTriangles, view, mask, camera }: ClothInput): ClothFit {
  const cam = viewCamera(camera, view.crop, view.size)
  const coarse = new Patch(model, model.tights, 1)
  const coarseRest = coarse.points(rest)
  const x0 = coarse.pose(coarseRest, matrices)
  const n0 = coarse.normals(x0)
  const edges = coarse.edges(x0)
  const materials = materialMap(view.classes)
  const outline = outlineOf({ view, materials, camera: cam, depth: mask, model: { inverse: mask, triangle: new Int32Array(0) } }, mask, camera)
  const accept = (material: number, v: number) => material === 2 || material === 3 || (material === 4 && coarseRest[v * 3 + 1] < ANKLE)

  // how far the cloth stands off, from the outline, spread around the limbs
  const sum = new Float32Array(coarse.count)
  const weight = new Float32Array(coarse.count)
  for (const l of linkOutline(outline, cam, x0, n0, coarse.triangles, 0.16, accept)) {
    const turn = l.nx * n0[l.vertex * 3] + l.ny * n0[l.vertex * 3 + 1] + l.nz * n0[l.vertex * 3 + 2]
    const h = Math.min(0.2, Math.max(-0.02, l.gap / Math.max(0.5, turn)))
    sum[l.vertex] += h
    weight[l.vertex]++
  }
  const known = sum.map((h, i) => (weight[i] ? h / weight[i] : 0))
  const ease = spreadValues(edges, known, weight.map((w, i) => (w ? 6 * edges.area[i] : 0)), 0.05, 0.004, 0.02)
  const x1 = x0.map((v, i) => v + n0[i] * Math.max(0.002, ease[(i / 3) | 0]))

  // the measured surface, with skin and cloth together as the coarse guide
  const joined = new Float32Array(posed.length + x1.length)
  joined.set(posed)
  joined.set(x1, posed.length)
  const triangles = new Uint32Array(skinTriangles.length + coarse.triangles.length)
  triangles.set(skinTriangles)
  triangles.set(coarse.triangles.map((v) => v + posed.length / 3), skinTriangles.length)
  const surface = measureSurface(view, mask, camera, joined, triangles, 0.16)

  const { classes } = view
  const trust: Plane = {
    ...mask,
    data: mask.data.map((m, i) => m * Math.min(1, classes.clothes.data[i] + classes.bodySkin.data[i] + (materials[i] === 4 ? classes.other.data[i] : 0))),
  }
  const broad = targetOf(surface, trust, 0.012)
  const share = coarseRest.filter((_, i) => i % 3 === 1).map(() => 1)
  let points = x1
  let offset: Float32Array | null = null
  const hold = edges.area.map((a) => a * 0.02)
  for (const [length, reach, step] of [[0.05, 0.12, 0.08], [0.025, 0.1, 0.05], [0.012, 0.08, 0.04], [0.007, 0.06, 0.03], [0.004, 0.05, 0.02]]) {
    const normals = coarse.normals(points)
    const planes = new Planes()
    matchSurface(planes, broad, points, normals, coarse.triangles, edges, { reach, weight: 1 }, share)
    for (const l of linkOutline(outline, cam, points, normals, coarse.triangles, step, accept)) planes.vertex(l.vertex, l.nx, l.ny, l.nz, 0, 1.5 * edges.area[l.vertex])
    offset = displace(x1, edges, planes, { length, bend: 0.2 }, offset, hold)
    points = x1.map((v, i) => v + offset![i])
  }
  void share
  return { patch: coarse, body: x0, points, seen: new Float32Array(coarse.count), surface }
}
