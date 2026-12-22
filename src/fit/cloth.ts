/**
 * Fits the clothes layer to the photo. The template is the smooth helper surface around the body (neck to
 * wrists to closed feet). First the person's outline tells how far cloth stands off, then the measured
 * depth shapes folds, hems and lapels on the visible side.
 */
import type { BodyModel } from '@/body/BodyModel'
import type { Plane } from '@/core/image'
import { applyStencil, subdivideQuads } from '@/core/mesh'
import type { PhotoCamera } from '@/core/raster'
import type { View } from '@/photo/types'
import { drape } from './drape'
import type { Edges } from './edges'
import { linkOutline, matchSurface, outlineOf, pullInside, signedDistance, targetOf, type Target } from './evidence'
import { Patch } from './patch'
import { displace, Planes, spreadValues } from './register'
import { materialMap, measureSurface, viewCamera, type MeasuredSurface } from './surface'

export interface ClothFit {
  patch: Patch
  /** Camera-space points of the patch: the body below, and the measured outer surface. */
  body: Float32Array
  points: Float32Array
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
  // the body itself, and cloth hanging from it: what the photo does not show starts from the latter
  const skin = coarse.pose(coarseRest, matrices)
  const x0 = coarse.pose(drape(coarse, coarseRest, coarse.edges(coarseRest)), matrices)
  const n0 = coarse.normals(x0)
  const edges = coarse.edges(x0)
  const materials = materialMap(view.classes)
  const outline = outlineOf({ view, materials }, mask, camera)
  const accept = (material: number, v: number) => material === 2 || material === 3 || (material === 4 && coarseRest[v * 3 + 1] < ANKLE)

  // how far the cloth stands off, from the outline, spread around the limbs
  const sum = new Float32Array(coarse.count)
  const weight = new Float32Array(coarse.count)
  for (const l of linkOutline(outline, cam, x0, n0, coarse.triangles, 0.16, accept)) {
    const turn = l.nx * n0[l.vertex * 3] + l.ny * n0[l.vertex * 3 + 1] + l.nz * n0[l.vertex * 3 + 2]
    sum[l.vertex] += Math.min(0.2, Math.max(-0.05, l.gap / Math.max(0.5, turn)))
    weight[l.vertex]++
  }
  const known = sum.map((h, i) => (weight[i] ? h / weight[i] : 0))
  const ease = spreadValues(edges, known, weight.map((w, i) => (w ? 6 * edges.area[i] : 0)), 0.05, 0.004, 0.02)
  const x1 = outside(x0.map((v, i) => v + n0[i] * ease[(i / 3) | 0]), skin, coarse.normals(skin), 0.002)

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
  const signed = signedDistance(mask)
  const broad = targetOf(surface, trust, 0.012)
  const follow = (patch: Patch, from: Float32Array, net: Edges, target: Target, plan: [number, number, number][]) => {
    let points = from
    let offset: Float32Array | null = null
    const hold = net.area.map((a) => a * 0.02)
    for (const [length, reach, step] of plan) {
      const normals = patch.normals(points)
      const planes = new Planes()
      matchSurface(planes, target, points, normals, patch.triangles, net, { reach, weight: 1 })
      for (const l of linkOutline(outline, cam, points, normals, patch.triangles, step, (m) => m === 2 || m === 3 || m === 4)) planes.vertex(l.vertex, l.nx, l.ny, l.nz, 0, 1.5 * net.area[l.vertex])
      pullInside(planes, signed, cam, points, net, 1.5)
      offset = displace(from, net, planes, { length, bend: 0.2 }, offset, hold)
      points = from.map((v, i) => v + offset![i])
    }
    return points
  }
  const shaped = follow(coarse, x1, edges, broad, [[0.05, 0.12, 0.08], [0.025, 0.1, 0.05], [0.012, 0.08, 0.04], [0.007, 0.06, 0.03]])

  // a finer mesh for folds and hems
  const patch = new Patch(model, model.tights, 2)
  const lift = shaped.map((v, i) => v - skin[i])
  const up = refinement(coarse)
  const body = applyStencil(up, skin, 3)
  const start = applyStencil(up, lift, 3).map((v, i) => v + body[i])
  const fineEdges = patch.edges(start)
  const folded = follow(patch, start, fineEdges, targetOf(surface, trust, 0.006), [[0.004, 0.04, 0.03], [0.003, 0.03, 0.02]])
  return { patch, body, points: outside(folded, body, patch.normals(body), 0.0025), surface }
}

/** Pushes points out of the body, along its normals, until they stand `gap` metres off. */
function outside(points: Float32Array, body: Float32Array, normals: Float32Array, gap: number): Float32Array {
  const out = points.slice()
  for (let i = 0; i < points.length; i += 3) {
    let d = 0
    for (let c = 0; c < 3; c++) d += (points[i + c] - body[i + c]) * normals[i + c]
    if (d < gap) for (let c = 0; c < 3; c++) out[i + c] += (gap - d) * normals[i + c]
  }
  return out
}

/** The smoothing step from a patch to the next finer one. */
const refinement = (patch: Patch) => subdivideQuads(patch.quads, patch.count).stencil
