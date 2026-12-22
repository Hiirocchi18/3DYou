/** Reads the parts of a GLB that motion needs: accessors, one skeleton and rotation and position curves. */
import { MeshoptDecoder } from 'meshoptimizer/decoder'
import { add, qMul, qUnit, rotate, slerp, type Quat, type Vec3 } from '@/core/vec'

interface View {
  byteOffset?: number
  byteLength: number
  byteStride?: number
  extensions?: { EXT_meshopt_compression?: { byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: string; filter?: string } }
}
interface Node {
  name: string
  children?: number[]
  translation?: Vec3
  rotation?: Quat
}
export interface Gltf {
  nodes: Node[]
  scene?: number
  scenes: { nodes: number[] }[]
  skins: { joints: number[] }[]
  meshes: { primitives: { attributes: Record<string, number>; indices: number }[] }[]
  animations: { name: string; channels: { sampler: number; target: { node: number; path: string } }[]; samplers: { input: number; output: number; interpolation?: string }[] }[]
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }[]
  bufferViews: View[]
}
export interface Glb {
  json: Gltf
  accessor(index: number): Float32Array
}

const SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }
const PARTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
const TOP: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }

export async function parseGlb(bytes: Uint8Array): Promise<Glb> {
  await MeshoptDecoder.ready
  const head = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (head.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file')
  const length = head.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length))) as Gltf
  const bin = bytes.subarray(28 + length)
  const views = new Map<number, Uint8Array>()
  const view = (i: number): Uint8Array => {
    let out = views.get(i)
    if (!out) {
      const v = json.bufferViews[i]
      const packed = v.extensions?.EXT_meshopt_compression
      if (packed) {
        out = new Uint8Array(packed.count * packed.byteStride)
        const from = packed.byteOffset ?? 0
        MeshoptDecoder.decodeGltfBuffer(out, packed.count, packed.byteStride, bin.subarray(from, from + packed.byteLength), packed.mode, packed.filter)
      } else out = bin.slice(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)
      views.set(i, out)
    }
    return out
  }
  return {
    json,
    accessor(index) {
      const a = json.accessors[index]
      const n = PARTS[a.type]
      const size = SIZE[a.componentType]
      const raw = view(a.bufferView)
      const v = json.bufferViews[a.bufferView]
      const stride = v.byteStride ?? v.extensions?.EXT_meshopt_compression?.byteStride ?? n * size
      const d = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
      const out = new Float32Array(a.count * n)
      const read = (o: number) => {
        switch (a.componentType) {
          case 5120: return d.getInt8(o)
          case 5121: return d.getUint8(o)
          case 5122: return d.getInt16(o, true)
          case 5123: return d.getUint16(o, true)
          case 5125: return d.getUint32(o, true)
          default: return d.getFloat32(o, true)
        }
      }
      for (let k = 0; k < a.count; k++)
        for (let c = 0; c < n; c++) {
          const x = read((a.byteOffset ?? 0) + k * stride + c * size)
          out[k * n + c] = a.normalized ? Math.max(-1, x / TOP[a.componentType]) : x
        }
      return out
    },
  }
}

export interface Joint {
  name: string
  parent: number
  t: Vec3
  r: Quat
}

/** Joints of the first skin, parents first. */
export function readJoints({ json }: Glb): Joint[] {
  const { nodes } = json
  const parent = new Array<number>(nodes.length).fill(-1)
  nodes.forEach((n, i) => n.children?.forEach((c) => (parent[c] = i)))
  const order: number[] = []
  const visit = (i: number) => {
    order.push(i)
    nodes[i].children?.forEach(visit)
  }
  json.scenes[json.scene ?? 0].nodes.forEach(visit)
  const joints = new Set(json.skins[0].joints)
  const list = order.filter((i) => joints.has(i))
  const place = new Map(list.map((n, k) => [n, k]))
  return list.map((n) => {
    let p = parent[n]
    while (p !== -1 && !place.has(p)) p = parent[p]
    return { name: nodes[n].name, parent: p === -1 ? -1 : place.get(p)!, t: nodes[n].translation ?? [0, 0, 0], r: nodes[n].rotation ?? [0, 0, 0, 1] }
  })
}

interface Curve {
  times: Float32Array
  values: Float32Array
  step: boolean
}
export interface SourceClip {
  duration: number
  curves: Map<string, { rotation?: Curve; translation?: Curve }>
}

export function readAnimation(glb: Glb): SourceClip {
  const animation = glb.json.animations[0]
  const curves: SourceClip['curves'] = new Map()
  let duration = 0
  for (const { sampler, target } of animation.channels) {
    const s = animation.samplers[sampler]
    const curve = { times: glb.accessor(s.input), values: glb.accessor(s.output), step: s.interpolation === 'STEP' }
    duration = Math.max(duration, curve.times[curve.times.length - 1])
    const name = glb.json.nodes[target.node].name
    const entry = curves.get(name) ?? {}
    if (target.path === 'rotation' || target.path === 'translation') entry[target.path] = curve
    curves.set(name, entry)
  }
  return { duration, curves }
}

function sample({ times, values, step }: Curve, t: number, n: number): { a: number[]; b: number[]; u: number } {
  let low = 0
  let high = times.length - 1
  const at = (i: number) => Array.from(values.subarray(i * n, i * n + n))
  if (t <= times[0]) return { a: at(0), b: at(0), u: 0 }
  if (t >= times[high]) return { a: at(high), b: at(high), u: 0 }
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (times[middle] <= t) low = middle
    else high = middle
  }
  return { a: at(low), b: at(high), u: step ? 0 : (t - times[low]) / (times[high] - times[low]) }
}

/** World rotation and position of every joint at a time of the clip, or at rest without one. */
export function jointWorld(joints: Joint[], clip?: SourceClip, t = 0): { q: Quat[]; p: Vec3[] } {
  const q: Quat[] = []
  const p: Vec3[] = []
  joints.forEach((joint, i) => {
    const curve = clip?.curves.get(joint.name)
    let r = joint.r
    let place = joint.t
    if (curve?.rotation) {
      const { a, b, u } = sample(curve.rotation, t, 4)
      r = slerp(qUnit(a as Quat), qUnit(b as Quat), u)
    }
    if (curve?.translation) {
      const { a, b, u } = sample(curve.translation, t, 3)
      place = a.map((x, c) => x + (b[c] - x) * u) as Vec3
    }
    q[i] = joint.parent < 0 ? r : qMul(q[joint.parent], r)
    p[i] = joint.parent < 0 ? place : add(p[joint.parent], rotate(q[joint.parent], place))
  })
  return { q, p }
}
