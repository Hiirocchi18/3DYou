import { SKIN_VERTS, VERTS, type BodyModel, type BodyShape, type Expression } from '@/body/BodyModel'
import { eyeOf, glide, sight, SIDES, socketsOf, type Eye, type Side } from '@/body/eyes'
import { FACE_UNITS } from '@/body/sliders'
import { RenderSurface } from '@/body/surface'
import { vertexNormals } from '@/core/mesh'
import type { Vec3 } from '@/core/vec'

const SHAPES = new WeakMap<BodyModel, Topology>()
const AHEAD = sight(0, 0)

/** Everything about the drawn skin that no slider changes. Shared by all avatars on one model. */
interface Topology {
  surface: RenderSurface
  /** Points that any face unit moves, with their rows of the subdivision stencil. */
  moving: Uint32Array
  start: Uint32Array
  index: Uint32Array
  weight: Float32Array
  /** Points whose normal changes along, and the triangles needed to work those out. */
  turning: Uint32Array
  tris: Uint32Array
  /** Point behind each drawn corner. Corners with changing normals come first. */
  pointOf: Uint32Array
  movingCorners: number
  uvs: Float32Array
  indices: Uint32Array
  bones: Uint16Array
  weights: Float32Array
}

function build(model: BodyModel): Topology {
  const surface = new RenderSurface(model.quads, SKIN_VERTS, { bones: model.skinBones, weights: model.skinWeights }, { quads: model.uvQuads, uvs: model.uvs })
  const probe = new Float32Array(VERTS * 3)
  const touched = new Uint8Array(VERTS)
  for (const unit of FACE_UNITS) {
    probe.fill(0)
    model.express(probe, { [unit]: 1 })
    for (let v = 0; v < VERTS; v++) if (probe[v * 3] || probe[v * 3 + 1] || probe[v * 3 + 2]) touched[v] = 1
  }
  for (const side of SIDES) for (const v of socketsOf(model)[side].vertices) touched[v] = 1
  const { stencil, pointCount, pointTris } = surface
  const moves = new Uint8Array(pointCount)
  const moving: number[] = []
  const start = [0]
  const index: number[] = []
  const weight: number[] = []
  for (let p = 0; p < pointCount; p++) {
    for (let k = stencil.start[p]; k < stencil.start[p + 1]; k++) if (touched[stencil.index[k]]) moves[p] = 1
    if (!moves[p]) continue
    moving.push(p)
    for (let k = stencil.start[p]; k < stencil.start[p + 1]; k++) {
      index.push(stencil.index[k])
      weight.push(stencil.weight[k])
    }
    start.push(index.length)
  }
  const turns = new Uint8Array(pointCount)
  for (let t = 0; t < pointTris.length; t += 3) if (moves[pointTris[t]] || moves[pointTris[t + 1]] || moves[pointTris[t + 2]]) turns[pointTris[t]] = turns[pointTris[t + 1]] = turns[pointTris[t + 2]] = 1
  const tris: number[] = []
  for (let t = 0; t < pointTris.length; t += 3) if (turns[pointTris[t]] || turns[pointTris[t + 1]] || turns[pointTris[t + 2]]) tris.push(pointTris[t], pointTris[t + 1], pointTris[t + 2])

  // corners that change every frame go to the front of the buffers, so that one short range is uploaded
  const corners = surface.pointOf.length
  const order = new Uint32Array(corners)
  let at = 0
  for (const wanted of [1, 0]) for (let c = 0; c < corners; c++) if (turns[surface.pointOf[c]] === wanted) order[at++] = c
  const place = new Uint32Array(corners)
  order.forEach((c, i) => (place[c] = i))
  const uvs = new Float32Array(corners * 2)
  const bones = new Uint16Array(corners * 4)
  const weights = new Float32Array(corners * 4)
  const pointOf = new Uint32Array(corners)
  order.forEach((c, i) => {
    const p = (pointOf[i] = surface.pointOf[c])
    uvs[i * 2] = surface.uvs[c * 2]
    uvs[i * 2 + 1] = surface.uvs[c * 2 + 1]
    for (let k = 0; k < 4; k++) {
      bones[i * 4 + k] = surface.skin.bones[p * 4 + k]
      weights[i * 4 + k] = surface.skin.weights[p * 4 + k]
    }
  })
  let movingCorners = 0
  while (movingCorners < corners && turns[pointOf[movingCorners]]) movingCorners++
  return {
    surface,
    moving: Uint32Array.from(moving),
    start: Uint32Array.from(start),
    index: Uint32Array.from(index),
    weight: Float32Array.from(weight),
    turning: Uint32Array.from({ length: pointCount }, (_, p) => p).filter((p) => turns[p]),
    tris: Uint32Array.from(tris),
    pointOf,
    movingCorners,
    uvs,
    indices: surface.tris.map((c) => place[c]),
    bones,
    weights,
  }
}

/**
 * The skin as the GPU draws it, on the CPU: smooth positions and normals for a body shape, and quick
 * updates of the face for an expression. Free of three.js, so that tests and workers can use it.
 */
export class BodySurface {
  readonly topology: Topology
  /** Base mesh at rest without expression, 19158 vertices. */
  readonly rest = new Float32Array(VERTS * 3)
  /** Base mesh at rest with the current expression. */
  readonly live = new Float32Array(VERTS * 3)
  /** Smooth points; the first 13380 belong to the base vertices of the same number. */
  readonly points: Float32Array
  readonly pointNormals: Float32Array
  readonly positions: Float32Array
  readonly normals: Float32Array
  private eyes!: Record<Side, Eye>

  constructor(private readonly model: BodyModel) {
    let topology = SHAPES.get(model)
    if (!topology) SHAPES.set(model, (topology = build(model)))
    this.topology = topology
    this.points = new Float32Array(topology.surface.pointCount * 3)
    this.pointNormals = new Float32Array(this.points.length)
    this.positions = new Float32Array(topology.pointOf.length * 3)
    this.normals = new Float32Array(this.positions.length)
  }

  setShape(shape: BodyShape, residual: Float32Array | null | undefined, expression: Expression, look: Vec3 = AHEAD): void {
    this.model.shape(shape, residual, this.rest)
    this.eyes = { l: eyeOf(this.model, this.rest, 'l'), r: eyeOf(this.model, this.rest, 'r') }
    this.act(expression, look)
    this.topology.surface.points(this.live, this.points)
    vertexNormals(this.points, this.topology.surface.pointTris, this.pointNormals)
    this.spread(this.topology.pointOf.length)
  }

  /** Moves the base vertices, with lids that lie on eyes looking in the direction of `look`. */
  private act(expression: Expression, look: Vec3): void {
    this.live.set(this.rest)
    this.model.express(this.live, expression)
    glide(this.model, this.live, this.eyes, look)
  }

  /** Updates only what face units can move: the first `topology.movingCorners` corners. */
  express(expression: Expression, look: Vec3 = AHEAD): void {
    const { moving, start, index, weight, turning, tris, movingCorners } = this.topology
    const { live, points: p, pointNormals: n } = this
    this.act(expression, look)
    for (let i = 0; i < moving.length; i++) {
      let x = 0
      let y = 0
      let z = 0
      for (let k = start[i]; k < start[i + 1]; k++) {
        const v = index[k] * 3
        const w = weight[k]
        x += live[v] * w
        y += live[v + 1] * w
        z += live[v + 2] * w
      }
      const at = moving[i] * 3
      p[at] = x
      p[at + 1] = y
      p[at + 2] = z
    }
    for (let i = 0; i < turning.length; i++) n[turning[i] * 3] = n[turning[i] * 3 + 1] = n[turning[i] * 3 + 2] = 0
    // triangles at the border also write to points that keep their normal; those are not copied to corners
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t] * 3
      const b = tris[t + 1] * 3
      const c = tris[t + 2] * 3
      const ux = p[b] - p[a]
      const uy = p[b + 1] - p[a + 1]
      const uz = p[b + 2] - p[a + 2]
      const vx = p[c] - p[a]
      const vy = p[c + 1] - p[a + 1]
      const vz = p[c + 2] - p[a + 2]
      const x = uy * vz - uz * vy
      const y = uz * vx - ux * vz
      const z = ux * vy - uy * vx
      n[a] += x
      n[a + 1] += y
      n[a + 2] += z
      n[b] += x
      n[b + 1] += y
      n[b + 2] += z
      n[c] += x
      n[c + 1] += y
      n[c + 2] += z
    }
    for (let i = 0; i < turning.length; i++) {
      const at = turning[i] * 3
      const l = 1 / (Math.sqrt(n[at] * n[at] + n[at + 1] * n[at + 1] + n[at + 2] * n[at + 2]) || 1)
      n[at] *= l
      n[at + 1] *= l
      n[at + 2] *= l
    }
    this.spread(movingCorners)
  }

  private spread(count: number): void {
    const { pointOf } = this.topology
    const { points, pointNormals, positions, normals } = this
    for (let i = 0; i < count; i++) {
      const p = pointOf[i] * 3
      const at = i * 3
      positions[at] = points[p]
      positions[at + 1] = points[p + 1]
      positions[at + 2] = points[p + 2]
      normals[at] = pointNormals[p]
      normals[at + 1] = pointNormals[p + 1]
      normals[at + 2] = pointNormals[p + 2]
    }
  }

  /** Triangles without those whose three points are covered. `hidden` has one entry per skin vertex. */
  visibleTriangles(hidden: Uint8Array): Uint32Array {
    const { surface, indices } = this.topology
    const { stencil, pointTris } = surface
    const covered = new Uint8Array(surface.pointCount)
    for (let p = 0; p < covered.length; p++) {
      covered[p] = 1
      for (let k = stencil.start[p]; k < stencil.start[p + 1]; k++) if (!hidden[stencil.index[k]]) covered[p] = 0
    }
    const out = new Uint32Array(indices.length)
    let n = 0
    for (let t = 0; t < indices.length; t += 3) {
      if (covered[pointTris[t]] && covered[pointTris[t + 1]] && covered[pointTris[t + 2]]) continue
      out[n++] = indices[t]
      out[n++] = indices[t + 1]
      out[n++] = indices[t + 2]
    }
    return out.slice(0, n)
  }
}
