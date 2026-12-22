import { applyStencil, splitWedges, subdivideQuads, triangulate, type Stencil } from '@/core/mesh'
import { SKIN_BONE_COUNT } from './skeleton'

export interface SkinData {
  /** Four bone indices and weights per vertex. */
  bones: Uint16Array
  weights: Float32Array
}

/** Carries skinning over to the rows of a stencil and keeps the four strongest bones. */
export function refineSkin(stencil: Stencil, bones: ArrayLike<number>, weights: ArrayLike<number>): SkinData {
  const n = stencil.start.length - 1
  const outBones = new Uint16Array(n * 4)
  const outWeights = new Float32Array(n * 4)
  const sum = new Float32Array(SKIN_BONE_COUNT)
  for (let r = 0; r < n; r++) {
    sum.fill(0)
    for (let k = stencil.start[r]; k < stencil.start[r + 1]; k++)
      for (let j = 0; j < 4; j++) sum[bones[stencil.index[k] * 4 + j]] += weights[stencil.index[k] * 4 + j] * stencil.weight[k]
    let total = 0
    for (let j = 0; j < 4; j++) {
      let best = 0
      for (let b = 1; b < SKIN_BONE_COUNT; b++) if (sum[b] > sum[best]) best = b
      if (sum[best] <= 0) break
      outBones[r * 4 + j] = best
      outWeights[r * 4 + j] = sum[best]
      total += sum[best]
      sum[best] = 0
    }
    for (let j = 0; j < 4; j++) outWeights[r * 4 + j] /= total || 1
  }
  return { bones: outBones, weights: outWeights }
}

/**
 * A quad surface of the base mesh, subdivided once for rendering. "Points" are its smooth positions;
 * "corners" are what the GPU draws: points split along texture seams.
 */
export class RenderSurface {
  /** Fine quads over points. */
  readonly quads: Uint32Array
  readonly stencil: Stencil
  readonly pointCount: number
  readonly skin: SkinData
  /** Point behind each corner. */
  readonly pointOf: Uint32Array
  readonly uvs: Float32Array
  readonly tris: Uint32Array
  /** Triangles over points, in the same order as `tris`. */
  readonly pointTris: Uint32Array

  constructor(quads: ArrayLike<number>, vertexCount: number, skin: { bones: ArrayLike<number>; weights: ArrayLike<number> }, texture?: { quads: ArrayLike<number>; uvs: ArrayLike<number> }) {
    const fine = subdivideQuads(quads, vertexCount)
    this.quads = fine.quads
    this.stencil = fine.stencil
    this.pointCount = fine.stencil.start.length - 1
    this.skin = refineSkin(fine.stencil, skin.bones, skin.weights)
    this.pointTris = triangulate(fine.quads)
    if (texture) {
      const count = texture.uvs.length / 2
      const uv = subdivideQuads(texture.quads, count, 'linear')
      const fineUvs = applyStencil(uv.stencil, texture.uvs, 2)
      const wedges = splitWedges(fine.quads, uv.quads, fineUvs.length / 2)
      this.pointOf = wedges.positionOf
      this.uvs = new Float32Array(wedges.uvOf.length * 2)
      for (let i = 0; i < wedges.uvOf.length; i++) for (let c = 0; c < 2; c++) this.uvs[i * 2 + c] = fineUvs[wedges.uvOf[i] * 2 + c]
      this.tris = triangulate(wedges.faces)
    } else {
      this.pointOf = Uint32Array.from({ length: this.pointCount }, (_, i) => i)
      this.uvs = new Float32Array(this.pointCount * 2)
      this.tris = this.pointTris
    }
  }

  /** Smooth positions for base mesh positions. */
  points(base: ArrayLike<number>, out?: Float32Array): Float32Array {
    return applyStencil(this.stencil, base, 3, out)
  }

  /** Copies per-point values to the corners. */
  spread(values: ArrayLike<number>, components: number, out: Float32Array = new Float32Array(this.pointOf.length * components)): Float32Array {
    for (let i = 0; i < this.pointOf.length; i++) for (let c = 0; c < components; c++) out[i * components + c] = values[this.pointOf[i] * components + c]
    return out
  }
}
