/** A part of the base mesh (skin, clothes helper or skirt helper) refined for measuring against a photo. */
import type { BodyModel } from '@/body/BodyModel'
import { refineSkin } from '@/body/surface'
import { applyStencil, subdivideQuads, triangulate, vertexNormals, type Stencil } from '@/core/mesh'
import { edgesOf, type Edges } from './edges'
import { skinPoints } from './human'

export interface Binding {
  /** Three base mesh vertices per point. */
  ids: Uint16Array
  weights: Float32Array
}

export class Patch {
  readonly count: number
  readonly quads: Uint32Array
  readonly triangles: Uint32Array
  readonly bones: Uint16Array
  readonly weights: Float32Array
  /** Where every point sits on the base mesh, before smoothing. */
  readonly binding: Binding
  private readonly base: Uint32Array
  private readonly stencils: Stencil[] = []
  /** Points on the plane of symmetry. */
  private readonly middle: number[] = []

  constructor(model: BodyModel, quads: ArrayLike<number>, levels: number) {
    const local = new Map<number, number>()
    let faces: Uint32Array = Uint32Array.from(quads, (v) => {
      let i = local.get(v)
      if (i === undefined) local.set(v, (i = local.size))
      return i
    })
    this.base = Uint32Array.from(local.keys())
    let bones: ArrayLike<number> = Uint16Array.from({ length: this.base.length * 4 }, (_, i) => model.skinBones[this.base[i >> 2] * 4 + (i & 3)])
    let weights: ArrayLike<number> = Float32Array.from({ length: this.base.length * 4 }, (_, i) => model.skinWeights[this.base[i >> 2] * 4 + (i & 3)])
    let bound = Array.from({ length: this.base.length }, (_, i) => [i, 1] as number[])
    let count = this.base.length
    for (let level = 0; level < levels; level++) {
      const fine = subdivideQuads(faces, count)
      const straight = subdivideQuads(faces, count, 'linear').stencil
      const skin = refineSkin(fine.stencil, bones, weights)
      bones = skin.bones
      weights = skin.weights
      bound = refineBinding(bound, straight)
      faces = fine.quads
      count = fine.stencil.start.length - 1
      this.stencils.push(fine.stencil)
    }
    this.count = count
    this.quads = faces
    this.triangles = triangulate(faces)
    this.bones = Uint16Array.from(bones)
    this.weights = Float32Array.from(weights)
    this.binding = { ids: new Uint16Array(count * 3), weights: new Float32Array(count * 3) }
    bound.forEach((pairs, i) => {
      const three = threeOf(pairs)
      for (let k = 0; k < 3; k++) {
        this.binding.ids[i * 3 + k] = this.base[three[k][0]]
        this.binding.weights[i * 3 + k] = three[k][1]
      }
      if (three[0][1] > 0.999 && model.mirror[this.binding.ids[i * 3]] === this.binding.ids[i * 3]) this.middle.push(i)
    })
  }

  /** Height at rest of the lowest point between the legs. */
  crotch(rest: ArrayLike<number>): number {
    return this.middle.reduce((low, v) => Math.min(low, rest[v * 3 + 1]), Infinity)
  }

  /** Smooth points for positions (or any xyz) on the 19158 base vertices. */
  points(positions: ArrayLike<number>): Float32Array {
    let values: Float32Array = Float32Array.from({ length: this.base.length * 3 }, (_, i) => positions[this.base[(i / 3) | 0] * 3 + (i % 3)])
    for (const stencil of this.stencils) values = applyStencil(stencil, values, 3)
    return values
  }

  pose(rest: ArrayLike<number>, matrices: ArrayLike<number>): Float32Array {
    return skinPoints(rest, this.bones, this.weights, matrices, new Float32Array(this.count * 3))
  }

  normals(points: Float32Array): Float32Array {
    return vertexNormals(points, this.triangles)
  }

  edges(points: ArrayLike<number>): Edges {
    return edgesOf(this.quads, points, this.count)
  }
}

/** Combines the weights of a refinement step with those of the level above. */
function refineBinding(bound: number[][], stencil: Stencil): number[][] {
  return Array.from({ length: stencil.start.length - 1 }, (_, r) => {
    const sum = new Map<number, number>()
    for (let k = stencil.start[r]; k < stencil.start[r + 1]; k++) {
      const pairs = bound[stencil.index[k]]
      for (let j = 0; j < pairs.length; j += 2) sum.set(pairs[j], (sum.get(pairs[j]) ?? 0) + pairs[j + 1] * stencil.weight[k])
    }
    return [...sum].flat()
  })
}

/** The three strongest vertices of a blend, sharing the weight of the others. */
function threeOf(pairs: number[]): [number, number][] {
  const list: [number, number][] = []
  for (let j = 0; j < pairs.length; j += 2) list.push([pairs[j], pairs[j + 1]])
  list.sort((a, b) => b[1] - a[1])
  while (list.length < 3) list.push([list[0][0], 0])
  const three = list.slice(0, 3)
  const total = three[0][1] + three[1][1] + three[2][1]
  return three.map(([v, w]) => [v, w / total])
}

/** Moves posed points back to rest: the inverse of blended skinning. */
export function unpose(points: ArrayLike<number>, bones: ArrayLike<number>, weights: ArrayLike<number>, m: ArrayLike<number>, out = new Float32Array(points.length)): Float32Array {
  const a = new Float64Array(12)
  for (let i = 0; i < out.length / 3; i++) {
    a.fill(0)
    for (let j = 0; j < 4; j++) {
      const w = weights[i * 4 + j]
      if (w === 0) continue
      const o = bones[i * 4 + j] * 16
      for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) a[c * 3 + r] += w * m[o + c * 4 + r]
    }
    const x = points[i * 3] - a[9]
    const y = points[i * 3 + 1] - a[10]
    const z = points[i * 3 + 2] - a[11]
    const c0 = a[4] * a[8] - a[7] * a[5]
    const c1 = a[7] * a[2] - a[1] * a[8]
    const c2 = a[1] * a[5] - a[4] * a[2]
    const inv = 1 / (a[0] * c0 + a[3] * c1 + a[6] * c2)
    out[i * 3] = (c0 * x + (a[6] * a[5] - a[3] * a[8]) * y + (a[3] * a[7] - a[6] * a[4]) * z) * inv
    out[i * 3 + 1] = (c1 * x + (a[0] * a[8] - a[6] * a[2]) * y + (a[6] * a[1] - a[0] * a[7]) * z) * inv
    out[i * 3 + 2] = (c2 * x + (a[3] * a[2] - a[0] * a[5]) * y + (a[0] * a[4] - a[3] * a[1]) * z) * inv
  }
  return out
}
