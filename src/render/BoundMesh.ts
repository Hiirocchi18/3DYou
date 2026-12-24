import { BufferAttribute, BufferGeometry, DynamicDrawUsage } from 'three/webgpu'
import { vertexNormals } from '@/core/mesh'
import type { Pack } from '@/core/pack'
import type { AxisScaleData, HeadPackData } from './headPack'

/** An accessory from the MakeHuman library, placed by its three base vertices and a scaled offset per vertex. */
export class BoundMesh {
  readonly geometry = new BufferGeometry()
  protected readonly ids: Uint16Array
  protected readonly weights: Float32Array
  private readonly offsets: Float32Array
  protected readonly scaled: Float32Array
  private readonly scale: (AxisScaleData | null)[]
  readonly positions: Float32Array
  private readonly normals: Float32Array
  private readonly tris: Uint16Array
  /** Share of the light that gets to each vertex, for parts inside the mouth. */
  readonly light: Float32Array

  constructor({ data, arrays }: Pack<HeadPackData>, id: string, lit = false) {
    this.ids = arrays[`${id}.ids`] as Uint16Array
    this.weights = arrays[`${id}.weights`] as Float32Array
    this.offsets = arrays[`${id}.offsets`] as Float32Array
    this.scale = data.parts[id].scale
    this.scaled = new Float32Array(this.offsets.length)
    this.positions = new Float32Array(this.offsets.length)
    this.normals = new Float32Array(this.offsets.length)
    this.tris = arrays[`${id}.tris`] as Uint16Array
    this.geometry.setAttribute('position', new BufferAttribute(this.positions, 3).setUsage(DynamicDrawUsage))
    this.geometry.setAttribute('normal', new BufferAttribute(this.normals, 3).setUsage(DynamicDrawUsage))
    this.geometry.setAttribute('uv', new BufferAttribute(arrays[`${id}.uvs`] as Float32Array, 2))
    this.geometry.setIndex(new BufferAttribute(this.tris, 1))
    for (const name of ['tint', 'open']) {
      const own = arrays[`${id}.${name}`] as Uint8Array | undefined
      if (!own) continue
      const size = own.length / (this.positions.length / 3)
      // WebGPU reads bytes only in fours
      this.geometry.setAttribute(name, size === 4 ? new BufferAttribute(own, 4, true) : new BufferAttribute(Float32Array.from(own, (v) => v / 255), size))
    }
    this.light = new Float32Array(lit ? this.positions.length / 3 : 0)
    if (lit) this.geometry.setAttribute('light', new BufferAttribute(this.light, 1).setUsage(DynamicDrawUsage))
  }

  /** The size follows the resting body alone, whatever it does. `ahead` moves everything forward. */
  setBody(rest: Float32Array, ahead = 0): void {
    const s = this.scale.map((axis, c) => (axis ? Math.abs(rest[axis.a * 3 + c] - rest[axis.b * 3 + c]) / axis.size : 1))
    for (let i = 0; i < this.offsets.length; i++) this.scaled[i] = this.offsets[i] * s[i % 3] + (i % 3 === 2 ? ahead : 0)
  }

  place(live: Float32Array): void {
    const { ids, weights, scaled, positions } = this
    for (let i = 0; i < positions.length; i += 3) {
      const a = ids[i] * 3
      const b = ids[i + 1] * 3
      const c = ids[i + 2] * 3
      for (let k = 0; k < 3; k++) positions[i + k] = weights[i] * live[a + k] + weights[i + 1] * live[b + k] + weights[i + 2] * live[c + k] + scaled[i + k]
    }
    vertexNormals(positions, this.tris, this.normals)
    this.geometry.attributes.position.needsUpdate = true
    this.geometry.attributes.normal.needsUpdate = true
    if (this.light.length) this.geometry.attributes.light.needsUpdate = true
  }
}
