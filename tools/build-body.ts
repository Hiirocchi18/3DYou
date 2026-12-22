/**
 * Builds public/assets/body.pack: the CC0 MakeHuman base mesh, its rig, every shape control and the ARKit
 * face units. Run with `npm run assets:body` after fetching the sources (tools/README.md).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { macroTargets, macroWeights, MACROS } from '@/body/macro'
import type { BodyPackData } from '@/body/pack'
import { BONES, BONE, BONE_COUNT, FINGERS, SIDES, TWISTS, makeRig, type Joints } from '@/body/skeleton'
import { FACE_UNITS, SLIDERS, targetFiles } from '@/body/sliders'
import { packInts } from '@/core/codec'
import { writePack } from '@/core/pack'
import { dist, ease, qInv, rotate, sub, type Vec3 } from '@/core/vec'
import { cutBaseLayer } from './lib/baselayer'
import { symmetricEigen } from './lib/eigen'
import { BODY_VERTS, MPFB, readObj, readRig, readShapeTarget, readTarget, readVertexGroups, SOURCES, VERTS, type Target } from './lib/makehuman'

const base = readObj(`${MPFB}/3dobjs/base.obj`)
const groups = readVertexGroups()
const rig = readRig()

// --- the overall build: 336 dense targets reduced to 200 basis shapes ---
const macros = macroTargets()
  .map((name) => ({ name, target: readShapeTarget(name) }))
  .filter((m): m is { name: string; target: Target } => m.target !== null)
const M = macros.length
const RANK = 200
const dense = macros.map(({ target }) => {
  const row = new Float32Array(VERTS * 3)
  target.index.forEach((v, i) => {
    for (let c = 0; c < 3; c++) row[v * 3 + c] = target.delta[i * 3 + c]
  })
  return row
})
const gram = new Float64Array(M * M)
for (let i = 0; i < M; i++)
  for (let j = i; j < M; j++) {
    let s = 0
    const a = dense[i]
    const b = dense[j]
    for (let k = 0; k < a.length; k++) s += a[k] * b[k]
    gram[i * M + j] = gram[j * M + i] = s
  }
console.time('eigenvectors')
const { vectors } = symmetricEigen(gram, M)
console.timeEnd('eigenvectors')

// finer steps where people look closely: 0.02 mm on the head, 0.05 mm on the hands, 0.1 mm elsewhere
const STEP = 0.001
const neckY = groups['joint-neck'].reduce((s, v) => s + base.positions[v * 3 + 1], 0) / 8
const wristX = groups['joint-l-hand'].reduce((s, v) => s + base.positions[v * 3], 0) / 8
const grain = new Uint8Array(VERTS)
for (let v = 0; v < VERTS; v++) grain[v] = base.positions[v * 3 + 1] > neckY ? 5 : Math.abs(base.positions[v * 3]) > wristX ? 2 : 1

const coefficients = new Float32Array(M * RANK)
const basis = new Int32Array(RANK * VERTS * 3)
for (let k = 0; k < RANK; k++) {
  let peak = 0
  for (let i = 0; i < M; i++) peak = Math.max(peak, Math.abs(vectors[i * M + k]))
  const shape = new Float64Array(VERTS * 3)
  for (let i = 0; i < M; i++) {
    const w = vectors[i * M + k]
    coefficients[i * RANK + k] = w / peak
    const row = dense[i]
    for (let c = 0; c < row.length; c++) shape[c] += row[c] * w * peak
  }
  for (let v = 0; v < VERTS; v++) for (let c = 0; c < 3; c++) basis[(k * VERTS + v) * 3 + c] = Math.round((shape[v * 3 + c] * grain[v]) / STEP)
}
let worst = 0
for (let i = 0; i < M; i++) {
  const sum = new Float64Array(VERTS * 3)
  for (let k = 0; k < RANK; k++) {
    const w = coefficients[i * RANK + k]
    for (let v = 0; v < VERTS; v++) for (let c = 0; c < 3; c++) sum[v * 3 + c] += (w * basis[(k * VERTS + v) * 3 + c] * STEP) / grain[v]
  }
  for (let v = 0; v < VERTS; v++) worst = Math.max(worst, Math.hypot(sum[v * 3] - dense[i][v * 3], sum[v * 3 + 1] - dense[i][v * 3 + 1], sum[v * 3 + 2] - dense[i][v * 3 + 2]))
}
console.log(`build: ${M} targets, largest error ${(worst * 100).toFixed(2)} mm`)
const packedBasis = new Uint8Array(RANK * VERTS * 9)
for (let k = 0; k < RANK; k++) packedBasis.set(packInts(basis.subarray(k * VERTS * 3, (k + 1) * VERTS * 3), 3), k * VERTS * 9)

// --- sparse targets: shape controls first (negative, positive), then the face units ---
const DETAIL_STEP = 0.0002
const starts = [0]
const index: number[] = []
const delta: number[] = []
const addSparse = (targets: Target[], name: string) => {
  const sum = new Map<number, [number, number, number]>()
  for (const t of targets)
    t.index.forEach((v, i) => {
      const s = sum.get(v) ?? [0, 0, 0]
      for (let c = 0; c < 3; c++) s[c] += t.delta[i * 3 + c]
      sum.set(v, s)
    })
  const rows = [...sum].map(([v, d]) => [v, ...d.map((x) => Math.round(x / DETAIL_STEP))]).filter((r) => r[1] || r[2] || r[3])
  rows.sort((a, b) => a[0] - b[0])
  if (!rows.length) throw new Error(`Empty target ${name}`)
  for (const [v, x, y, z] of rows) {
    index.push(v)
    delta.push(x, y, z)
  }
  starts.push(index.length)
}
const load = (path: string) =>
  targetFiles(path).map((file) => {
    const target = readShapeTarget(file)
    if (!target) throw new Error(`Missing target ${file}`)
    return target
  })
for (const s of SLIDERS) {
  if (s.neg) addSparse(load(s.neg), s.neg)
  else starts.push(index.length)
  addSparse(load(s.pos), s.pos)
}
for (const unit of FACE_UNITS) {
  const target = readTarget(`${SOURCES}/faceunits01/targets/faceunits/${unit}`)
  if (!target) throw new Error(`Missing face unit ${unit}`)
  addSparse([target], unit)
}

// --- the average body in metres, for data that is measured once ---
const average = new Float32Array(VERTS * 3)
for (let i = 0; i < average.length; i++) average[i] = base.positions[i]
macroWeights(MACROS, (name, w) => {
  const i = macros.findIndex((m) => m.name === name)
  if (i >= 0) for (let c = 0; c < average.length; c++) average[c] += dense[i][c] * w
})
const mean = (list: number[], p = average): Vec3 => {
  const s: Vec3 = [0, 0, 0]
  for (const v of list) for (let c = 0; c < 3; c++) s[c] += p[v * 3 + c] / list.length
  return s
}
const ground = mean(groups['joint-ground'])[1]
for (let v = 0; v < VERTS; v++) {
  average[v * 3] *= 0.1
  average[v * 3 + 1] = (average[v * 3 + 1] - ground) * 0.1
  average[v * 3 + 2] *= 0.1
}

// --- rig ---
const jointVerts: Record<string, number[]> = {}
for (const name of BONES) jointVerts[name] = rig.joints[name].head
for (const s of SIDES) {
  for (const f of FINGERS) jointVerts[`${f}_tip_${s}`] = rig.joints[`${f}_03_${s}`].tail
  jointVerts[`toe_${s}`] = rig.joints[`ball_${s}`].tail
  jointVerts[`eye_${s}`] = groups[`joint-${s}-eye`]
}
jointVerts.ground = groups['joint-ground']
jointVerts.head_top = rig.joints.head.tail
const joints: Joints = Object.fromEntries(Object.entries(jointVerts).map(([name, list]) => [name, mean(list)]))
const averageRig = makeRig(joints)

const influences: [bone: number, weight: number][][] = Array.from({ length: VERTS }, () => [])
for (const [name, list] of Object.entries(rig.weights)) {
  const bone = BONE[name === 'Root' ? 'pelvis' : name]
  if (bone === undefined) throw new Error(`Unknown bone ${name}`)
  for (const [v, w] of list) if (w > 0) influences[v].push([bone, w])
}
const skinBones = new Uint8Array(VERTS * 4)
const skinWeights = new Uint8Array(VERTS * 4)
let dropped = 0
influences.forEach((list, v) => {
  const at: Vec3 = [average[v * 3], average[v * 3 + 1], average[v * 3 + 2]]
  const split = list.flatMap(([bone, w]): [number, number][] => {
    const k = TWISTS.findIndex(([, limb]) => BONE[limb] === bone)
    if (k < 0) return [[bone, w]]
    const limb = TWISTS[k][1]
    const next = BONES[BONE[limb] + 1]
    const along = rotate(qInv(averageRig.rest[bone]), sub(at, joints[limb]))[1] / dist(joints[limb], joints[next])
    const share = k < 2 ? ease((along - 0.1) / 0.75) : 1 - ease(along / 0.7)
    return [[BONE_COUNT + k, w * share], [bone, w * (1 - share)]]
  })
  const total = split.reduce((s, [, w]) => s + w, 0)
  if (!total) throw new Error(`Vertex ${v} has no bone`)
  split.sort((a, b) => b[1] - a[1])
  for (const [, w] of split.slice(4)) dropped = Math.max(dropped, w / total)
  const top = split.slice(0, 4)
  const kept = top.reduce((s, [, w]) => s + w, 0)
  let left = 255
  top.forEach(([bone, w], k) => {
    const q = k === top.length - 1 ? left : Math.min(left, Math.round((w / kept) * 255))
    skinBones[v * 4 + k] = bone
    skinWeights[v * 4 + k] = q
    left -= q
  })
})
console.log(`skin: largest dropped influence ${(dropped * 100).toFixed(1)} %`)

// --- surfaces ---
const surface = (name: string) => base.groups.get(name)!
const uvIds = new Map<number, number>()
const uvQuads = surface('body').uvs.flat().map((id) => {
  if (!uvIds.has(id)) uvIds.set(id, uvIds.size)
  return uvIds.get(id)!
})
const uvs = new Uint16Array(uvIds.size * 2)
for (const [from, to] of uvIds) for (let c = 0; c < 2; c++) uvs[to * 2 + c] = Math.round(base.uvs[from * 2 + c] * 65535)
const bodyQuads = surface('body').faces.flat()
const tights = surface('helper-tights').faces.flat()
const layer = cutBaseLayer(average, joints, tights, bodyQuads, BODY_VERTS)

// left and right partners, exact because the base mesh is symmetric
const mirror = new Uint16Array(VERTS)
const cell = (x: number, y: number, z: number) => `${Math.round(x * 50)},${Math.round(y * 50)},${Math.round(z * 50)}`
const cells = new Map<string, number[]>()
for (let v = 0; v < VERTS; v++) {
  const key = cell(base.positions[v * 3], base.positions[v * 3 + 1], base.positions[v * 3 + 2])
  cells.set(key, [...(cells.get(key) ?? []), v])
}
let unpaired = 0
for (let v = 0; v < VERTS; v++) {
  const [x, y, z] = [-base.positions[v * 3], base.positions[v * 3 + 1], base.positions[v * 3 + 2]]
  let best = 0.02
  mirror[v] = v
  let found = false
  for (const dx of [-0.02, 0, 0.02]) for (const dy of [-0.02, 0, 0.02]) for (const dz of [-0.02, 0, 0.02]) for (const w of cells.get(cell(x + dx, y + dy, z + dz)) ?? []) {
    const d = Math.hypot(base.positions[w * 3] - x, base.positions[w * 3 + 1] - y, base.positions[w * 3 + 2] - z)
    if (d < best) {
      best = d
      mirror[v] = w
      found = true
    }
  }
  if (!found) unpaired++
}
console.log(`mirror: ${unpaired} vertices without a partner`)

const landmarks = JSON.parse(readFileSync('tools/data/mediapipe-to-hm08.json', 'utf8')) as ({ ids: number[]; w: number[] } | null)[]
// point 58 at the jaw has no direct match; its partner on the other side is 288
landmarks[58] ??= { ids: landmarks[288]!.ids.map((v) => mirror[v]), w: landmarks[288]!.w }
const placed = landmarks.map((l, i) => {
  if (!l) throw new Error(`Face landmark ${i} has no place on the mesh`)
  return l
})
const helper = (name: string) => surface(name).faces.flat()

const data: BodyPackData = {
  macros: macros.map((m) => m.name),
  rank: RANK,
  step: STEP,
  detailStep: DETAIL_STEP,
  sliders: SLIDERS.map((s) => s.id),
  units: [...FACE_UNITS],
  joints: jointVerts,
}
const pack = writePack(data, {
  positions: Float32Array.from(base.positions),
  grain,
  coefficients,
  basis: packedBasis,
  detailStart: Uint32Array.from(starts),
  detailIndex: packInts(index),
  detailDelta: packInts(delta, 3),
  bodyQuads: Uint16Array.from(bodyQuads),
  uvQuads: Uint16Array.from(uvQuads),
  uvs,
  tights: Uint16Array.from(tights),
  skirt: Uint16Array.from(helper('helper-skirt')),
  hairHelper: Uint16Array.from(helper('helper-hair')),
  tongue: Uint16Array.from(helper('helper-tongue')),
  skinBones,
  skinWeights,
  mirror,
  faceIds: Uint16Array.from(placed.flatMap((l) => l.ids)),
  faceWeights: Float32Array.from(placed.flatMap((l) => l.w)),
  layerA: layer.a,
  layerB: layer.b,
  layerT: layer.t,
  layerTris: layer.tris,
  layerPart: layer.part,
  hidden: layer.hidden,
})
mkdirSync('public/assets', { recursive: true })
const zipped = gzipSync(pack, { level: 9 })
writeFileSync('public/assets/body.pack', zipped)
console.log(`body.pack ${(zipped.length / 1e6).toFixed(2)} MB (${(pack.length / 1e6).toFixed(1)} MB unpacked), ${starts.length - 1} sparse shapes with ${index.length} entries`)
