/** Straps on the shoulders of tops and dresses without sleeves. */
import { BONE } from '@/body/skeleton'
import { smoothstep } from '@/core/linalg'
import { buildAdjacency, triangulate } from '@/core/mesh'
import type { Form, FormPlan } from './form'
import { weldVertices } from './tailor'
import { contactTree } from './tree'

const ARMS = new Set([BONE.upperarm_l, BONE.upperarm_r])
const SHOULDER = new Set(['clavicle_l', 'clavicle_r', 'neck_01', 'neck_02', 'upperarm_l', 'upperarm_r'].map((name) => BONE[name]))
/** The form may lie this far above the skin of the shoulders, in metres. */
const REACH = 0.05

const skins = new WeakMap<FormPlan, Uint32Array>()
const skinOf = (plan: FormPlan) => {
  let faces = skins.get(plan)
  if (!faces) skins.set(plan, (faces = triangulate(plan.quads)))
  return faces
}

/**
 * Lays straps on the skin and lets them bend with it. The form spans the slope between neck and arm like the shoulders
 * of a jacket: a strap sewn on it stands two centimetres in the air there, and one looks into it from the front. Every
 * point keeps the height it has above the form, so that cords stay round. Clothes worn below hold the straps up.
 */
export function layStraps(positions: Float32Array, indices: Uint32Array, bones: Uint16Array, weights: Float32Array, form: Form): void {
  const n = positions.length / 3
  let sleeve = 0
  for (let v = 0; v < n; v++) if (ARMS.has(bones[v * 4])) sleeve++
  if (sleeve > 0.05 * n) return
  const { restTree, plan, bare, rest } = form
  const skin = contactTree(form.base, skinOf(plan))
  const weld = weldVertices(positions)
  const [move, share, count] = [new Float32Array(weld.count * 3), new Float32Array(weld.count), new Float32Array(weld.count)]
  for (let v = 0; v < n; v++) {
    let on = 0
    for (let k = 0; k < 4; k++) if (SHOULDER.has(bones[v * 4 + k])) on += weights[v * 4 + k]
    const [x, y, z] = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]
    if (on < 0.05 || !restTree.closest(x, y, z, 0.03)) continue
    const { dx, dy, dz, face, u } = restTree
    let worn = 0
    if (bare !== rest) for (const [c, w] of [1 - u - restTree.v, u, restTree.v].entries()) {
      const i = plan.triangles[face + c] * 3
      worn += w * Math.hypot(rest[i] - bare[i], rest[i + 1] - bare[i + 1], rest[i + 2] - bare[i + 2])
    }
    const part = smoothstep(0.05, 0.4, on) * (1 - smoothstep(0.012, 0.03, Math.hypot(dx, dy, dz))) * (1 - smoothstep(0.0005, 0.002, worn))
    if (!part || !skin.closest(x - dx, y - dy, z - dz, REACH)) continue
    const id = weld.id[v]
    count[id]++
    share[id] += part
    move[id * 3] -= skin.dx * part
    move[id * 3 + 1] -= skin.dy * part
    move[id * 3 + 2] -= skin.dz * part
  }
  for (let i = 0; i < weld.count; i++) {
    if (!count[i]) continue
    share[i] /= count[i]
    for (let c = 0; c < 3; c++) move[i * 3 + c] /= count[i]
  }
  // the nearest skin can jump from one side of a hollow to the other, cloth does not
  const { start, list } = buildAdjacency(indices.map((v) => weld.id[v]), weld.count)
  for (let round = 0; round < 6; round++) {
    const before = move.slice()
    for (let i = 0; i < weld.count; i++) {
      const many = start[i + 1] - start[i]
      if (!many) continue
      for (let c = 0; c < 3; c++) {
        let sum = 0
        for (let k = start[i]; k < start[i + 1]; k++) sum += before[list[k] * 3 + c]
        move[i * 3 + c] = 0.5 * before[i * 3 + c] + (0.5 * sum) / many
      }
    }
  }
  const { bones: skinBones, weights: skinWeights } = plan.skin
  const sum = new Map<number, number>()
  for (let v = 0; v < n; v++) {
    const id = weld.id[v]
    for (let c = 0; c < 3; c++) positions[v * 3 + c] += move[id * 3 + c]
    const part = share[id]
    if (part < 0.02 || !skin.closest(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2], REACH)) continue
    sum.clear()
    const add = (bone: number, w: number) => w && sum.set(bone, (sum.get(bone) ?? 0) + w)
    for (let k = 0; k < 4; k++) add(bones[v * 4 + k], weights[v * 4 + k] * (1 - part))
    for (const [c, w] of [1 - skin.u - skin.v, skin.u, skin.v].entries()) {
      const i = skin.triangles[skin.face + c] * 4
      for (let k = 0; k < 4; k++) add(skinBones[i + k], skinWeights[i + k] * w * part)
    }
    const top = [...sum].sort((a, b) => b[1] - a[1]).slice(0, 4)
    const total = top.reduce((s, [, w]) => s + w, 0) || 1
    for (let k = 0; k < 4; k++) {
      bones[v * 4 + k] = top[k]?.[0] ?? 0
      weights[v * 4 + k] = (top[k]?.[1] ?? 0) / total
    }
  }
}
