/** Reads a GLB back and lists what is wrong with it. Used by the tests and by tools/check-glb.ts; not part of the app. */

interface Accessor {
  bufferView?: number
  byteOffset?: number
  componentType: number
  count: number
  type: string
  normalized?: boolean
  min?: number[]
  max?: number[]
  sparse?: { count: number; indices: { bufferView: number; componentType: number }; values: { bufferView: number } }
}
interface Primitive {
  attributes: Record<string, number>
  indices: number
  material: number
  targets?: Record<string, number>[]
}
export interface Gltf {
  asset: { version: string; copyright?: string }
  nodes: { name: string; mesh?: number; skin?: number; children?: number[]; translation?: number[]; rotation?: number[] }[]
  meshes: { name: string; primitives: Primitive[]; weights?: number[]; extras?: { targetNames?: string[] } }[]
  skins: { joints: number[]; inverseBindMatrices: number }[]
  materials: { name: string; alphaMode?: string; pbrMetallicRoughness: Record<string, unknown> }[]
  images?: { name: string; mimeType: string; bufferView: number }[]
  textures?: { source: number }[]
  animations?: { name: string; samplers: { input: number; output: number }[]; channels: { sampler: number; target: { node: number; path: string } }[] }[]
  accessors: Accessor[]
  bufferViews: { byteOffset: number; byteLength: number; target?: number }[]
  buffers: { byteLength: number }[]
  extensionsUsed?: string[]
  extensionsRequired?: string[]
}

export interface Report {
  json: Gltf
  problems: string[]
  meshes: { name: string; vertices: number; triangles: number; morphs: number; bytes: number }[]
  animations: { name: string; seconds: number; channels: number; bytes: number }[]
  images: { name: string; mime: string; width: number; height: number; bytes: number }[]
  /** Reads an accessor as numbers, sparse parts applied. */
  read: (accessor: number) => Float64Array
}

const SIZES: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }

/** Width and height from the header of a PNG or JPEG. */
function pictureSize(b: Uint8Array): [number, number] | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b[0] === 0x89 && b[1] === 0x50) return [view.getUint32(16), view.getUint32(20)]
  if (b[0] !== 0xff || b[1] !== 0xd8) return null
  for (let i = 2; i + 9 < b.length; ) {
    if (b[i] !== 0xff) return null
    const kind = b[i + 1]
    if (kind >= 0xc0 && kind <= 0xcf && kind !== 0xc4 && kind !== 0xc8 && kind !== 0xcc) return [view.getUint16(i + 7), view.getUint16(i + 5)]
    i += 2 + view.getUint16(i + 2)
  }
  return null
}

export function inspectGlb(bytes: Uint8Array): Report {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const problems: string[] = []
  const bad = (text: string) => {
    if (problems.length < 60) problems.push(text)
  }
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) throw new Error('This is not a glTF 2.0 binary file')
  if (view.getUint32(8, true) !== bytes.length) bad(`The header says ${view.getUint32(8, true)} bytes, the file has ${bytes.length}`)
  const jsonLength = view.getUint32(12, true)
  if (jsonLength % 4 || view.getUint32(16, true) !== 0x4e4f534a) bad('The first chunk is not aligned JSON')
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))) as Gltf
  const binary = 20 + jsonLength
  if (view.getUint32(binary + 4, true) !== 0x004e4942) bad('The second chunk is not binary data')
  const body = bytes.subarray(binary + 8, binary + 8 + view.getUint32(binary, true))
  if (json.buffers[0].byteLength > body.length) bad('The buffer is longer than the binary chunk')
  json.bufferViews.forEach((v, i) => {
    if (v.byteOffset + v.byteLength > body.length) bad(`Buffer view ${i} ends outside the buffer`)
    if (v.byteOffset % 4) bad(`Buffer view ${i} is not aligned`)
  })

  const raw = (bufferView: number, type: number, count: number): Float64Array => {
    const { byteOffset, byteLength } = json.bufferViews[bufferView]
    const size = BYTES[type]
    if (count * size > byteLength) bad(`Buffer view ${bufferView} is too short for ${count} values`)
    const data = new DataView(body.buffer, body.byteOffset + byteOffset, byteLength)
    const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[type] as 'getFloat32'
    return Float64Array.from({ length: Math.min(count, Math.floor(byteLength / size)) }, (_, i) => data[get](i * size, true))
  }
  const read = (index: number): Float64Array => {
    const a = json.accessors[index]
    const n = SIZES[a.type]
    const out = a.bufferView === undefined ? new Float64Array(a.count * n) : raw(a.bufferView, a.componentType, a.count * n)
    if (a.sparse) {
      const ids = raw(a.sparse.indices.bufferView, a.sparse.indices.componentType, a.sparse.count)
      const values = raw(a.sparse.values.bufferView, a.componentType, a.sparse.count * n)
      let last = -1
      ids.forEach((id, i) => {
        if (id <= last || id >= a.count) bad(`Accessor ${index}: sparse index ${id} is out of order or range`)
        last = id
        for (let c = 0; c < n; c++) out[id * n + c] = values[i * n + c]
      })
    }
    if (a.normalized) {
      const most = { 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType] ?? 1
      for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, out[i] / most)
    }
    return out
  }
  const bytesOf = (index: number): number => {
    const { bufferView, sparse } = json.accessors[index]
    return [bufferView, sparse?.indices.bufferView, sparse?.values.bufferView].reduce<number>((sum, v) => sum + (v === undefined ? 0 : json.bufferViews[v].byteLength), 0)
  }
  json.accessors.forEach((a, i) => {
    const values = read(i)
    const n = SIZES[a.type]
    if (values.some((x) => !Number.isFinite(x))) bad(`Accessor ${i} has values that are not numbers`)
    if (!a.min || !a.max) return
    for (let c = 0; c < n; c++) {
      let [low, high] = [Infinity, -Infinity]
      for (let k = c; k < values.length; k += n) {
        low = Math.min(low, values[k])
        high = Math.max(high, values[k])
      }
      if (Math.abs(low - a.min[c]) > 1e-6 || Math.abs(high - a.max[c]) > 1e-6) bad(`Accessor ${i}: bounds [${a.min[c]}, ${a.max[c]}] but values from ${low} to ${high}`)
    }
  })

  const joints = json.skins[0]?.joints ?? []
  if (new Set(joints).size !== joints.length) bad('A joint is listed twice')
  if (joints.length && json.accessors[json.skins[0].inverseBindMatrices].count !== joints.length) bad('There is not one bind matrix per joint')
  const parents = new Map<number, number>()
  json.nodes.forEach(({ children = [], rotation }, i) => {
    for (const child of children) {
      if (parents.has(child)) bad(`Node ${child} has two parents`)
      parents.set(child, i)
    }
    if (rotation && Math.abs(Math.hypot(...rotation) - 1) > 1e-4) bad(`Node ${i} has a rotation of length ${Math.hypot(...rotation)}`)
  })
  if (new Set(json.nodes.map(({ name }) => name)).size !== json.nodes.length) bad('Two nodes have the same name')

  const meshes = json.meshes.map(({ name, primitives: [p], weights, extras }) => {
    const { attributes } = p
    const count = json.accessors[attributes.POSITION].count
    let size = bytesOf(p.indices)
    for (const [key, a] of Object.entries(attributes)) {
      if (json.accessors[a].count !== count) bad(`${name}: ${key} has another number of vertices`)
      size += bytesOf(a)
    }
    const index = read(p.indices)
    if (index.length % 3 || index.some((v) => v >= count)) bad(`${name}: triangles point to missing vertices`)
    if (!json.materials[p.material]) bad(`${name} has no material`)
    const normal = read(attributes.NORMAL)
    for (let i = 0; i < normal.length; i += 3) if (Math.abs(Math.hypot(normal[i], normal[i + 1], normal[i + 2]) - 1) > 1e-3) { bad(`${name}: normal ${i / 3} is not a unit vector`); break }
    const share = read(attributes.WEIGHTS_0)
    const bone = read(attributes.JOINTS_0)
    for (let i = 0; i < share.length; i += 4) {
      const sum = share[i] + share[i + 1] + share[i + 2] + share[i + 3]
      if (Math.abs(sum - 1) > 1e-6 || bone[i] >= joints.length || bone[i + 1] >= joints.length || bone[i + 2] >= joints.length || bone[i + 3] >= joints.length) { bad(`${name}: vertex ${i / 4} has weights that add up to ${sum} or unknown joints`); break }
    }
    const targets = p.targets ?? []
    for (const target of targets) for (const a of Object.values(target)) {
      if (json.accessors[a].count !== count) bad(`${name}: a morph target has another number of vertices`)
      size += bytesOf(a)
    }
    if (targets.length && (weights?.length !== targets.length || extras?.targetNames?.length !== targets.length)) bad(`${name}: weights or names of the morph targets are missing`)
    return { name, vertices: count, triangles: index.length / 3, morphs: targets.length, bytes: size }
  })

  const animations = (json.animations ?? []).map(({ name, samplers, channels }) => {
    let seconds = 0
    let size = 0
    for (const { sampler, target } of channels) {
      const { input, output } = samplers[sampler]
      const times = read(input)
      if (times.some((t, i) => i > 0 && t <= times[i - 1])) bad(`${name}: times do not rise`)
      const shapes = json.nodes[target.node]?.mesh === undefined ? 0 : (json.meshes[json.nodes[target.node].mesh!].weights?.length ?? 0)
      if (target.path === 'weights' && !shapes) bad(`${name} mixes shapes of a mesh that has none`)
      if (json.accessors[output].count !== times.length * (target.path === 'weights' ? shapes : 1)) bad(`${name}: ${times.length} times but ${json.accessors[output].count} values`)
      if (!json.nodes[target.node]) bad(`${name} moves a node that is not there`)
      if (target.path === 'rotation') {
        const q = read(output)
        for (let i = 0; i < q.length; i += 4) if (Math.abs(Math.hypot(q[i], q[i + 1], q[i + 2], q[i + 3]) - 1) > 2e-3) { bad(`${name}: rotation ${i / 4} of ${json.nodes[target.node].name} is not a unit quaternion`); break }
      }
      seconds = Math.max(seconds, times[times.length - 1])
      size += bytesOf(output)
    }
    return { name, seconds, channels: channels.length, bytes: size }
  })

  const images = (json.images ?? []).map(({ name, mimeType, bufferView }) => {
    const { byteOffset, byteLength } = json.bufferViews[bufferView]
    const size = pictureSize(body.subarray(byteOffset, byteOffset + byteLength))
    if (!size) bad(`${name} is neither PNG nor JPEG`)
    return { name, mime: mimeType, width: size?.[0] ?? 0, height: size?.[1] ?? 0, bytes: byteLength }
  })
  for (const { source } of json.textures ?? []) if (!images[source]) bad('A texture has no picture')
  if (json.extensionsRequired?.length) bad(`Needs extensions: ${json.extensionsRequired.join(', ')}`)
  return { json, problems, meshes, animations, images, read }
}
