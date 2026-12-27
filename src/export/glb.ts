/**
 * Writes glTF 2.0 as one binary file. Only what the core of the format knows is required; the clear coat of
 * the eyes, the rim of fibres and the soft shine of hair are extensions that other programs may ignore.
 */
import type { Morph, Model, ModelMaterial, ModelMesh } from './model'

const FLOAT = 5126
const UBYTE = 5121
const SHORT = 5122
const USHORT = 5123
const UINT = 5125
const VERTICES = 34962
const INDICES = 34963

interface Accessor {
  bufferView?: number
  componentType: number
  count: number
  type: string
  normalized?: true
  min?: number[]
  max?: number[]
  sparse?: { count: number; indices: { bufferView: number; componentType: number }; values: { bufferView: number } }
}

type Bytes = { buffer: ArrayBufferLike; byteOffset: number; byteLength: number }

/** Collects binary data and the entries that describe it. */
class Buffers {
  readonly views: { buffer: 0; byteOffset: number; byteLength: number; target?: number }[] = []
  readonly accessors: Accessor[] = []
  readonly parts: Bytes[] = []
  size = 0

  view(data: Bytes, target?: number): number {
    this.views.push({ buffer: 0, byteOffset: this.size, byteLength: data.byteLength, ...(target ? { target } : {}) })
    this.parts.push(data)
    this.size = (this.size + data.byteLength + 3) & ~3
    return this.views.length - 1
  }

  accessor(data: Bytes, componentType: number, type: string, count: number, more: Partial<Accessor> = {}, target?: number): number {
    this.accessors.push({ bufferView: this.view(data, target), componentType, count, type, ...more })
    return this.accessors.length - 1
  }

  floats(data: Float32Array, size: 1 | 3 | 4, target?: number, bounds = false): number {
    return this.accessor(data, FLOAT, size === 1 ? 'SCALAR' : `VEC${size}`, data.length / size, bounds ? range(data, size) : {}, target)
  }

  /** Zero everywhere except at the listed vertices. */
  sparse(index: Uint32Array, values: Float32Array, count: number, bounds: boolean): number {
    // vertices that are not listed stay at zero, and the bounds must say so
    const limits = bounds ? range(values, 3, index.length < count ? 0 : undefined) : {}
    if (!index.length) {
      this.accessors.push({ componentType: FLOAT, count, type: 'VEC3', ...(bounds ? { min: [0, 0, 0], max: [0, 0, 0] } : {}) })
      return this.accessors.length - 1
    }
    const small = count <= 65535
    const indices = { bufferView: this.view(small ? Uint16Array.from(index) : index), componentType: small ? USHORT : UINT }
    this.accessors.push({ componentType: FLOAT, count, type: 'VEC3', ...limits, sparse: { count: index.length, indices, values: { bufferView: this.view(values) } } })
    return this.accessors.length - 1
  }
}

/** Smallest and largest value per component, exactly as stored in 32 bits. */
function range(data: Float32Array, size: number, start?: number): { min: number[]; max: number[] } {
  const min = new Array<number>(size).fill(start ?? Infinity)
  const max = new Array<number>(size).fill(start ?? -Infinity)
  for (let i = 0; i < data.length; i++) {
    const c = i % size
    if (data[i] < min[c]) min[c] = data[i]
    if (data[i] > max[c]) max[c] = data[i]
  }
  return { min, max }
}

/** Four weights as 16 bit shares that add up to exactly 65535, and bones without weight set to 0 as the format asks. */
export function packWeights(bones: Uint16Array, weights: Float32Array): { joints: Uint8Array; shares: Uint16Array } {
  const joints = new Uint8Array(bones.length)
  const shares = new Uint16Array(weights.length)
  for (let i = 0; i < weights.length; i += 4) {
    let total = 0
    for (let k = 0; k < 4; k++) total += Math.max(0, weights[i + k])
    let left = 65535
    let top = 0
    for (let k = 0; k < 4; k++) {
      const w = Math.round((Math.max(0, weights[i + k]) / (total || 1)) * 65535)
      shares[i + k] = w
      left -= w
      if (weights[i + k] > weights[i + top]) top = k
    }
    // the largest share takes what rounding left over
    shares[i + top] += left
    for (let k = 0; k < 4; k++) joints[i + k] = shares[i + k] ? bones[i + k] : 0
  }
  return { joints, shares }
}

/** Unit normals; a vertex without one gets any, because a length of zero is an error in the format. */
function unitNormals(normals: Float32Array): Float32Array {
  const out = new Float32Array(normals.length)
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2])
    if (l > 1e-6) for (let c = 0; c < 3; c++) out[i + c] = normals[i + c] / l
    else out[i + 1] = 1
  }
  return out
}

const signed = (q: Float32Array) => Int16Array.from(q, (x) => Math.round(Math.min(1, Math.max(-1, x)) * 32767))

function material(m: ModelMaterial, used: Set<string>) {
  const pbr: Record<string, unknown> = { baseColorFactor: m.color, metallicFactor: m.metalness, roughnessFactor: m.roughness }
  if (m.colorMap !== null) pbr.baseColorTexture = { index: m.colorMap }
  if (m.surfaceMap !== null) pbr.metallicRoughnessTexture = { index: m.surfaceMap }
  const extensions: Record<string, unknown> = {}
  if (m.coat) extensions.KHR_materials_clearcoat = { clearcoatFactor: m.coat[0], clearcoatRoughnessFactor: m.coat[1] }
  if (m.sheen) extensions.KHR_materials_sheen = { sheenColorFactor: m.sheen.slice(0, 3), sheenRoughnessFactor: m.sheen[3] }
  if (m.shine !== 1) extensions.KHR_materials_specular = { specularFactor: m.shine }
  for (const name of Object.keys(extensions)) used.add(name)
  return {
    name: m.name,
    pbrMetallicRoughness: pbr,
    ...(m.normalMap !== null ? { normalTexture: { index: m.normalMap } } : {}),
    ...(m.surfaceMap !== null ? { occlusionTexture: { index: m.surfaceMap } } : {}),
    ...(m.alpha === 'opaque' ? {} : { alphaMode: m.alpha.toUpperCase() }),
    ...(m.alpha === 'mask' ? { alphaCutoff: 0.5 } : {}),
    ...(m.twoSided ? { doubleSided: true } : {}),
    ...(Object.keys(extensions).length ? { extensions } : {}),
  }
}

function primitive(mesh: ModelMesh, out: Buffers) {
  const count = mesh.positions.length / 3
  const { joints, shares } = packWeights(mesh.bones, mesh.weights)
  const attributes: Record<string, number> = {
    POSITION: out.floats(mesh.positions, 3, VERTICES, true),
    NORMAL: out.floats(unitNormals(mesh.normals), 3, VERTICES),
    JOINTS_0: out.accessor(joints, UBYTE, 'VEC4', count, {}, VERTICES),
    WEIGHTS_0: out.accessor(shares, USHORT, 'VEC4', count, { normalized: true }, VERTICES),
  }
  if (mesh.uvs) {
    // the format counts v from the top
    const uvs = new Uint16Array(count * 2)
    for (let i = 0; i < count; i++) {
      uvs[i * 2] = Math.round(Math.min(1, Math.max(0, mesh.uvs[i * 2])) * 65535)
      uvs[i * 2 + 1] = Math.round((1 - Math.min(1, Math.max(0, mesh.uvs[i * 2 + 1]))) * 65535)
    }
    attributes.TEXCOORD_0 = out.accessor(uvs, USHORT, 'VEC2', count, { normalized: true }, VERTICES)
  }
  if (mesh.colors) attributes.COLOR_0 = out.accessor(mesh.colors, UBYTE, 'VEC4', count, { normalized: true }, VERTICES)
  // 65535 itself is reserved
  const small = count < 65535
  const indices = out.accessor(small ? Uint16Array.from(mesh.indices) : mesh.indices, small ? USHORT : UINT, 'SCALAR', mesh.indices.length, {}, INDICES)
  const withNormals = mesh.morphs.some((m) => m.normals)
  const targets = mesh.morphs.map((m: Morph) => ({
    POSITION: out.sparse(m.index, m.positions, count, true),
    ...(withNormals ? { NORMAL: out.sparse(m.index, m.normals ?? new Float32Array(m.index.length * 3), count, false) } : {}),
  }))
  return { attributes, indices, material: mesh.material, ...(targets.length ? { targets } : {}) }
}

/** The complete file. `check` may throw to stop the work. */
export function writeGlb(model: Model, check: () => void = () => undefined): Blob {
  const out = new Buffers()
  const used = new Set<string>()
  const { joints } = model
  // node 0 is the armature, joints follow, then one node per mesh
  const nodes: Record<string, unknown>[] = [
    { name: 'Armature', ...(model.lift ? { translation: [0, model.lift, 0] } : {}), children: [1, ...model.meshes.map((_, i) => 1 + joints.length + i)] },
    ...joints.map((joint, i) => {
      const children = joints.flatMap((other, k) => (other.parent === i ? [k + 1] : []))
      return { name: joint.name, translation: joint.pose.t, rotation: joint.pose.q, ...(children.length ? { children } : {}) }
    }),
    ...model.meshes.map((mesh, i) => ({ name: mesh.name, mesh: i, skin: 0 })),
  ]
  const meshes = model.meshes.map((mesh) => {
    check()
    return {
      name: mesh.name,
      primitives: [primitive(mesh, out)],
      ...(mesh.morphs.length ? { weights: mesh.expression, extras: { targetNames: mesh.morphs.map((m) => m.unit) } } : {}),
    }
  })
  const inverse = Float32Array.from(joints.flatMap((joint) => joint.inverse))
  const skin = { name: 'Skeleton', skeleton: 1, joints: joints.map((_, i) => i + 1), inverseBindMatrices: out.accessor(inverse, FLOAT, 'MAT4', joints.length) }
  const animations = model.animations.map(({ name, times, hip, turns, shapes = [] }) => {
    check()
    const input = out.accessor(times, FLOAT, 'SCALAR', times.length, range(times, 1))
    // a joint that never moves needs its rotation only once at each end
    const ends = Float32Array.of(times[0], times[times.length - 1])
    let short: number | undefined
    const samplers: { input: number; output: number; interpolation: 'LINEAR' }[] = []
    const channels: { sampler: number; target: { node: number; path: string } }[] = []
    const add = (node: number, path: string, sampler: (typeof samplers)[number]) => channels.push({ sampler: samplers.push(sampler) - 1, target: { node, path } })
    if (hip) add(1, 'translation', { input, output: out.floats(hip, 3), interpolation: 'LINEAR' })
    for (const { joint, q } of turns) {
      let q16 = signed(q)
      const still = times.length > 2 && q16.every((x, i) => Math.abs(x - q16[i % 4]) < 2)
      if (still) {
        q16 = Int16Array.from({ length: 8 }, (_, i) => q16[i % 4])
        short ??= out.accessor(ends, FLOAT, 'SCALAR', 2, range(ends, 1))
      }
      add(joint + 1, 'rotation', { input: still && short !== undefined ? short : input, output: out.accessor(q16, SHORT, 'VEC4', q16.length / 4, { normalized: true }), interpolation: 'LINEAR' })
    }
    for (const { mesh, weights } of shapes) add(1 + joints.length + mesh, 'weights', { input, output: out.floats(weights, 1), interpolation: 'LINEAR' })
    return { name, samplers, channels }
  })
  const images = model.images.map(({ name, mime, bytes }) => ({ name, mimeType: mime, bufferView: out.view(bytes) }))
  const materials = model.materials.map((m) => material(m, used))
  const json = {
    asset: { version: '2.0', generator: '3DYou', ...(model.credits.length ? { copyright: model.credits.join('; ') } : {}) },
    scene: 0,
    scenes: [{ name: model.name, nodes: [0] }],
    nodes, meshes, skins: [skin], materials,
    ...(images.length ? { images, samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }], textures: images.map(({ name }, i) => ({ name, source: i, sampler: 0 })) } : {}),
    ...(animations.length ? { animations } : {}),
    ...(used.size ? { extensionsUsed: [...used] } : {}),
    accessors: out.accessors,
    bufferViews: out.views,
    buffers: [{ byteLength: out.size }],
  }
  return assemble(json, out)
}

function assemble(json: object, out: Buffers): Blob {
  let text = new TextEncoder().encode(JSON.stringify(json))
  const padded = new Uint8Array((text.length + 3) & ~3).fill(0x20)
  padded.set(text)
  text = padded
  const head = new DataView(new ArrayBuffer(20))
  const total = 12 + 8 + text.length + 8 + out.size
  ;[0x46546c67, 2, total, text.length, 0x4e4f534a].forEach((x, i) => head.setUint32(i * 4, x, true))
  const chunk = new DataView(new ArrayBuffer(8))
  chunk.setUint32(0, out.size, true)
  chunk.setUint32(4, 0x004e4942, true)
  const pieces: BlobPart[] = [head.buffer, text, chunk.buffer]
  for (const { buffer, byteOffset, byteLength } of out.parts) {
    pieces.push(new Uint8Array(buffer as ArrayBuffer, byteOffset, byteLength))
    if (byteLength & 3) pieces.push(new Uint8Array(4 - (byteLength & 3)))
  }
  return new Blob(pieces, { type: 'model/gltf-binary' })
}
