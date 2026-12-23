/**
 * The dress form: the surface clothes are fitted on. Where MakeHuman has its "tights" helper, that smooth
 * shell stands in for the skin, so no garment ever shows anatomical detail. Everywhere else the skin itself
 * is used. The form has one fixed list of vertices for all bodies, which makes it cheap to update.
 */
import { averageShape, SKIN_VERTS, VERTS, type BodyModel } from '@/body/BodyModel'
import { BONE, BONES, makeRig, PARENT, SKIN_BONE_COUNT, skinMatrices, type Joints, type Rig, type WorldPose } from '@/body/skeleton'
import { buildAdjacency, skinPositions, smoothValues, triangulate, vertexNormals, type Adjacency } from '@/core/mesh'
import { add, qBetween, qIdentity, qMul, rotate, sub, unit, type Quat, type Vec3 } from '@/core/vec'
import { contactTree, type ContactTree } from './tree'

/** What never changes between bodies. Plain arrays, so it can be sent to the worker once. */
export interface FormPlan {
  /** Base mesh vertex behind each form vertex. */
  source: Uint16Array
  triangles: Uint32Array
  bones: Uint16Array
  weights: Float32Array
  /** For each skin vertex its place in the form, or the nearest shell vertex where the shell replaces it. */
  under: Uint16Array
  joints: Record<string, number[]>
  /** Skin quads, for hiding covered skin. */
  quads: Uint16Array
  /** Quads of the closed shell around body, arms and legs, and the bone weights of all base vertices. */
  shell: Uint16Array
  skin: { bones: Uint16Array; weights: Float32Array }
}

/** Chooses the shell triangles and the skin that stays visible around them. */
export function planForm(model: BodyModel): FormPlan {
  const p = model.shape(averageShape())
  const shell = triangulate(model.tights)
  const tree = contactTree(p, shell)
  const covered = new Uint8Array(SKIN_VERTS)
  const nearest = new Int32Array(SKIN_VERTS).fill(-1)
  for (let v = 0; v < SKIN_VERTS; v++) {
    if (!tree.closest(p[v * 3], p[v * 3 + 1], p[v * 3 + 2], 0.03)) continue
    const gap = tree.dx * tree.nx + tree.dy * tree.ny + tree.dz * tree.nz
    const distance = Math.hypot(tree.dx, tree.dy, tree.dz)
    if (distance < 0.012 || (gap < 0 && -gap > 0.8 * distance)) {
      covered[v] = 1
      const w = [1 - tree.u - tree.v, tree.u, tree.v]
      nearest[v] = shell[tree.face + w.indexOf(Math.max(...w))]
    }
  }
  const place = new Map<number, number>()
  const at = (v: number) => {
    let i = place.get(v)
    if (i === undefined) place.set(v, (i = place.size))
    return i
  }
  const triangles: number[] = []
  const skin = triangulate(model.quads)
  for (let i = 0; i < skin.length; i += 3) {
    const [a, b, c] = [skin[i], skin[i + 1], skin[i + 2]]
    if (!(covered[a] && covered[b] && covered[c])) triangles.push(at(a), at(b), at(c))
  }
  for (const v of shell) triangles.push(at(v))
  const source = Uint16Array.from(place.keys())
  const bones = new Uint16Array(source.length * 4)
  const weights = new Float32Array(source.length * 4)
  source.forEach((v, i) => {
    for (let k = 0; k < 4; k++) {
      bones[i * 4 + k] = model.skinBones[v * 4 + k]
      weights[i * 4 + k] = model.skinWeights[v * 4 + k]
    }
  })
  return {
    source,
    triangles: Uint32Array.from(triangles),
    bones,
    weights,
    under: Uint16Array.from(nearest, (n, v) => (n < 0 ? (place.get(v) ?? 0) : place.get(n)!)),
    joints: model.jointVertices,
    quads: model.quads,
    shell: model.tights,
    skin: { bones: Uint16Array.from(model.skinBones), weights: model.skinWeights },
  }
}

const plans = new WeakMap<BodyModel, FormPlan>()
export function formPlan(model: BodyModel): FormPlan {
  let plan = plans.get(model)
  if (!plan) plans.set(model, (plan = planForm(model)))
  return plan
}

/** Limb directions for a pose, by bone. Bones that are not listed follow their parent. */
export type Aims = Partial<Record<string, Vec3>>

/** Turns limbs to given directions in the world, starting from the rest pose. */
export function aimLimbs(rig: Rig, aims: Aims): WorldPose {
  const turn: Quat[] = []
  const p: Vec3[] = []
  const child: Record<string, string> = { upperarm: 'lowerarm', lowerarm: 'hand', hand: 'middle_01', thigh: 'calf', calf: 'foot', foot: 'ball' }
  BONES.forEach((name, i) => {
    const parent = PARENT[i]
    const from = parent < 0 ? qIdentity() : turn[parent]
    const at = rig.joints[name]
    p[i] = parent < 0 ? at : add(p[parent], rotate(from, sub(at, rig.joints[BONES[parent]])))
    const aim = aims[name]
    if (!aim) {
      turn[i] = from
      return
    }
    const [limb, side] = [name.slice(0, -2), name.slice(-1)]
    const along = unit(sub(rig.joints[`${child[limb]}_${side}`], at))
    // keep what the parent already turned and add the shortest way to the target
    turn[i] = qMul(qBetween(rotate(from, along), unit(aim)), from)
  })
  return { p, q: turn.map((q, i) => qMul(q, rig.rest[i])) }
}

/** Arms spread and legs straight: the pose the garment builders cut in. `slope` lowers the arms, in radians. */
export function fittingPose(rig: Rig, slope = 0): WorldPose {
  const [c, s] = [Math.cos(slope), Math.sin(slope)]
  const aims: Aims = {}
  for (const [side, sign] of [['l', 1], ['r', -1]] as const) {
    const arm = (x: number, y: number, z: number): Vec3 => [sign * (x * c + y * s), y * c - x * s, z]
    aims[`upperarm_${side}`] = arm(280, -8, -9)
    aims[`lowerarm_${side}`] = arm(217, 7, 22)
    aims[`thigh_${side}`] = [sign, -431, 11]
    aims[`calf_${side}`] = [sign, -376, -16]
    aims[`foot_${side}`] = rotate(qIdentity(), sub(rig.joints[`ball_${side}`], rig.joints[`foot_${side}`]))
  }
  return aimLimbs(rig, aims)
}

/** The form in one pose. */
export interface Surface {
  points: Float32Array
  normals: Float32Array
}

/** One body as a dress form, at rest and in the fitting pose. */
const HIPS = new Set([BONE.pelvis, BONE.thigh_l, BONE.thigh_r, BONE.spine_01])

export class Form {
  readonly plan: FormPlan
  readonly rig: Rig
  /** Base mesh positions at rest. */
  readonly base: Float32Array
  /** Form vertices at rest, raised by the clothes already worn. */
  readonly rest: Float32Array
  /** The same vertices without those clothes. */
  readonly bare: Float32Array
  readonly restNormals: Float32Array
  readonly fit: Float32Array
  /** 56 matrices from rest to the fitting pose. */
  readonly matrices: Float32Array
  readonly world: WorldPose
  private restTreeCache?: ContactTree
  private bareTreeCache?: ContactTree
  private fitTreeCache?: ContactTree
  private loweredCache?: Surface & { matrices: Float32Array }
  private static readonly adjacency = new WeakMap<FormPlan, Adjacency>()

  /** `relief` is the thickness of the clothes already worn above each form vertex, in metres. */
  constructor(plan: FormPlan, base: Float32Array, relief?: Float32Array | null) {
    this.plan = plan
    this.base = base
    this.rig = makeRig(jointsOf(plan.joints, base))
    const n = plan.source.length
    const p = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) p[i * 3 + c] = base[plan.source[i] * 3 + c]
    this.restNormals = vertexNormals(p, plan.triangles)
    this.bare = relief ? p.slice() : p
    if (relief) this.raise(p, relief)
    this.rest = p
    this.world = fittingPose(this.rig, 0.12)
    this.matrices = skinMatrices(this.rig, this.world)
    this.fit = skinPositions(p, plan.bones, plan.weights, this.matrices)
  }

  /** Moves the surface out to the clothes already worn. Cloth above them spans hollows such as the one between the hips. */
  private raise(p: Float32Array, relief: Float32Array): void {
    const { restNormals: normal, plan } = this
    const { start, list } = this.neighbours
    const hips: number[] = []
    for (let i = 0; i < relief.length; i++) {
      for (let c = 0; c < 3; c++) p[i * 3 + c] += normal[i * 3 + c] * relief[i]
      if (relief[i] > 0 && HIPS.has(plan.bones[i * 4])) hips.push(i)
    }
    for (let round = 0; round < 10; round++)
      for (const i of round % 2 ? hips.slice().reverse() : hips) {
        let h = 0
        for (let k = start[i]; k < start[i + 1]; k++) for (let c = 0; c < 3; c++) h += (p[list[k] * 3 + c] - p[i * 3 + c]) * normal[i * 3 + c]
        h /= start[i + 1] - start[i]
        if (h > 0) for (let c = 0; c < 3; c++) p[i * 3 + c] += normal[i * 3 + c] * h
      }
  }

  get restTree(): ContactTree {
    return (this.restTreeCache ??= contactTree(this.rest, this.plan.triangles))
  }

  get bareTree(): ContactTree {
    return this.bare === this.rest ? this.restTree : (this.bareTreeCache ??= contactTree(this.bare, this.plan.triangles))
  }

  get fitTree(): ContactTree {
    return (this.fitTreeCache ??= contactTree(this.fit, this.plan.triangles))
  }

  /** The form with its arms down, the way people stand. Shoulders are judged in this pose. */
  get lowered(): Surface & { matrices: Float32Array } {
    if (!this.loweredCache) {
      const { plan, rig } = this
      const matrices = skinMatrices(rig, aimLimbs(rig, { upperarm_l: [0.24, -1, -0.03], upperarm_r: [-0.24, -1, -0.03], lowerarm_l: [0.14, -1, 0.15], lowerarm_r: [-0.14, -1, 0.15] }))
      const points = skinPositions(this.rest, plan.bones, plan.weights, matrices)
      this.loweredCache = { matrices, points, normals: vertexNormals(points, plan.triangles) }
    }
    return this.loweredCache
  }

  get neighbours(): Adjacency {
    let adjacency = Form.adjacency.get(this.plan)
    if (!adjacency) Form.adjacency.set(this.plan, (adjacency = buildAdjacency(this.plan.triangles, this.plan.source.length)))
    return adjacency
  }

  /** A joint in the fitting pose. */
  fitJoint(name: string): Vec3 {
    const [x, y, z] = this.rig.joints[name]
    const m = this.matrices.subarray(BONE[name] * 16, BONE[name] * 16 + 16)
    return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]
  }

  /** Relaxes a value per form vertex. */
  blur(values: Float32Array, iterations: number): Float32Array {
    smoothValues(values, 1, this.neighbours, iterations)
    return values
  }
}

export function jointsOf(lists: Record<string, number[]>, positions: ArrayLike<number>): Joints {
  const joints: Joints = {}
  for (const [name, list] of Object.entries(lists)) {
    const p: Vec3 = [0, 0, 0]
    for (const v of list) for (let c = 0; c < 3; c++) p[c] += positions[v * 3 + c] / list.length
    joints[name] = p
  }
  return joints
}

export { BONE, SKIN_BONE_COUNT, VERTS }
