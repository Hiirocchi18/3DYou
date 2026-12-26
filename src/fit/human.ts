/**
 * The parametric person as the photo solvers see it: a few hundred points of the body as a function of one
 * flat vector of camera, pose and shape numbers.
 */
import type { BodyModel, BodyShape, BodySubset } from '@/body/BodyModel'
import { BONE, BONES, makeRig, skinMatrices, solvePose, toPose, type Joints, type Pose, type Rig, type WorldPose } from '@/body/skeleton'
import type { PhotoCamera } from '@/core/raster'
import { add, qFromVector, qInv, qMul, qToVector, rotate, sub, type Quat, type Vec3 } from '@/core/vec'

/** One number of the solution, with the value it is drawn towards and how far it may stray. */
export interface Knob {
  name: string
  prior: number
  sigma: number
  low: number
  high: number
  /** Finite difference step. */
  step: number
}

/** Rotations that are free per bone: axis letters with their usual spread in radians. */
const POSE: [bone: string, axes: Partial<Record<'x' | 'y' | 'z', number>>][] = [
  ['spine_01', { x: 0.16, y: 0.1, z: 0.12 }],
  ['spine_02', { x: 0.16, y: 0.1, z: 0.12 }],
  ['spine_03', { x: 0.14, y: 0.1, z: 0.1 }],
  ['neck_01', { x: 0.25, y: 0.25, z: 0.16 }],
  ['head', { x: 0.25, y: 0.35, z: 0.16 }],
]
for (const s of ['l', 'r'])
  POSE.push(
    [`clavicle_${s}`, { x: 0.08, y: 0.14, z: 0.16 }],
    [`upperarm_${s}`, { x: 1.2, y: 0.8, z: 1.2 }],
    [`lowerarm_${s}`, { x: 1.4, y: 0.6 }],
    [`hand_${s}`, { x: 0.35, y: 0.1, z: 0.2 }],
    [`thigh_${s}`, { x: 0.6, y: 0.35, z: 0.45 }],
    [`calf_${s}`, { x: 0.5, y: 0.1 }],
    [`foot_${s}`, { x: 0.35, y: 0.15, z: 0.25 }],
  )
/** How far a hinge turns from where the body at rest has it, in radians. At rest the elbows are bent by 43 degrees and the knees by 7: straight arms and legs lie below zero. */
const HINGES: Record<string, { low: number; usual: number }> = Object.fromEntries(['l', 'r'].flatMap((s) => [[`lowerarm_${s}`, { low: -0.73, usual: -0.4 }], [`calf_${s}`, { low: -0.1, usual: 0 }]]))
const AXES = ['x', 'y', 'z'] as const

const MACRO_KNOBS = { frame: 0.12, age: 0.12, muscle: 0.14, weight: 0.22, height: 0.15, proportions: 0.15, bust: 0.2 } as const
const DETAIL_KNOBS: Record<string, number> = {
  shoulders: 0.4, chest: 0.3, waist: 0.4, hips: 0.4, torsoLength: 0.4, hipDrop: 0.3, belly: 0.3, seat: 0.25,
  neckGirth: 0.4, neckLength: 0.4, upperArmLength: 0.4, forearmLength: 0.4, upperArmGirth: 0.4, forearmGirth: 0.4,
  thighLength: 0.4, shinLength: 0.4, thighGirth: 0.4, calfGirth: 0.4, kneeGirth: 0.3, ankleGirth: 0.3,
  headWidth: 0.5, headHeight: 0.5, headDepth: 0.3,
}

export interface HumanState {
  shape: BodyShape
  rig: Rig
  joints: Joints
  /** In camera space: at the origin, looking down -Z, Y up, metres. */
  world: WorldPose
  matrices: Float32Array
}

export class Human {
  readonly knobs: Knob[] = []
  private readonly index = new Map<string, number>()
  private readonly jointNames: string[]
  private probes!: BodySubset
  private jointStart!: number[]
  private bones!: Uint8Array
  private weights!: Float32Array
  private rest!: Float32Array
  /** Vertices this model evaluates, in the order of `points`. */
  vertices!: Uint32Array
  /** Posed camera-space positions of `vertices` after the last evaluate(). */
  points!: Float32Array
  private shapeKey = ''
  private shapeState: { shape: BodyShape; rig: Rig; joints: Joints } | null = null
  private linear: { x: Float64Array; rest: Float32Array; slopes: Map<number, Float32Array> } | null = null

  constructor(
    readonly model: BodyModel,
    readonly start: BodyShape,
    /** Spread of build controls that differs from the usual one. */
    spread: Partial<Record<keyof typeof MACRO_KNOBS, number>> = {},
  ) {
    this.jointNames = Object.keys(model.jointVertices)
    this.probe([])
    const knob = (name: string, prior: number, sigma: number, low = -Infinity, high = Infinity, step = 1e-3) => {
      this.index.set(name, this.knobs.length)
      this.knobs.push({ name, prior, sigma, low, high, step })
    }
    knob('tx', 0, 100)
    knob('ty', 0, 100)
    knob('logDepth', 1, 100)
    for (const a of AXES) knob(`pelvis.${a}`, 0, 100)
    for (const [bone, axes] of POSE)
      for (const a of AXES) {
        const sigma = axes[a]
        if (sigma === undefined) continue
        const hinge = a === 'x' ? HINGES[bone] : undefined
        knob(`${bone}.${a}`, hinge?.usual ?? 0, sigma, hinge?.low ?? -2.9, hinge ? 2.6 : 2.9)
      }
    for (const [name, sigma] of Object.entries(MACRO_KNOBS)) {
      const at = start.macros[name as keyof typeof MACRO_KNOBS]
      knob(`macro.${name}`, at, spread[name as keyof typeof MACRO_KNOBS] ?? sigma, name === 'age' ? 0.5 : 0, 1, 4e-3)
    }
    for (const [id, sigma] of Object.entries(DETAIL_KNOBS)) knob(`detail.${id}`, start.details[id] ?? 0, sigma, -1, 1, 4e-3)
  }

  /** Chooses the vertices to evaluate. */
  probe(vertices: ArrayLike<number>): void {
    const { model } = this
    this.vertices = Uint32Array.from(vertices)
    const all = [...this.vertices]
    this.jointStart = this.jointNames.map((name) => {
      const at = all.length
      all.push(...model.jointVertices[name])
      return at
    })
    this.probes = model.subset(all)
    this.rest = new Float32Array(all.length * 3)
    this.points = new Float32Array(this.vertices.length * 3)
    this.bones = new Uint8Array(this.vertices.length * 4)
    this.weights = new Float32Array(this.vertices.length * 4)
    this.vertices.forEach((v, i) => {
      for (let j = 0; j < 4; j++) {
        this.bones[i * 4 + j] = model.skinBones[v * 4 + j]
        this.weights[i * 4 + j] = model.skinWeights[v * 4 + j]
      }
    })
    this.shapeState = null
    this.linear = null
  }

  /**
   * Replaces the shape model by its tangent at x. The build controls blend nearly linearly over the range
   * of one solver round, and the tangent is an order of magnitude faster to evaluate.
   */
  linearise(x: ArrayLike<number>): void {
    this.linear = null
    this.shapeState = null
    this.shaped(x)
    const rest = this.rest.slice()
    const slopes = new Map<number, Float32Array>()
    const probe = Float64Array.from(x)
    this.knobs.forEach((k, i) => {
      if (!this.isShape(i)) return
      const h = x[i] + 0.04 <= k.high ? 0.04 : -0.04
      probe[i] = x[i] + h
      this.shaped(probe)
      slopes.set(i, this.rest.map((v, j) => (v - rest[j]) / h))
      probe[i] = x[i]
    })
    this.linear = { x: Float64Array.from(x), rest, slopes }
    this.shapeState = null
  }

  at(name: string): number {
    const i = this.index.get(name)
    if (i === undefined) throw new Error(`No knob "${name}"`)
    return i
  }

  isShape(i: number): boolean {
    return this.knobs[i].name.startsWith('macro.') || this.knobs[i].name.startsWith('detail.')
  }

  /** Starting vector: priors for the shape, the given world rotations for the pose. */
  encode(world: WorldPose, hip: Vec3): Float64Array {
    const x = Float64Array.from(this.knobs, (k) => k.prior)
    x[this.at('logDepth')] = Math.log(-hip[2])
    x[this.at('tx')] = hip[0] / -hip[2]
    x[this.at('ty')] = hip[1] / -hip[2]
    const { rig } = this.shaped(x)
    const pose = toPose(rig, world)
    this.put(x, 'pelvis', pose.q[0])
    for (const [bone] of POSE) this.put(x, bone, qMul(qInv(rig.restLocal[BONE[bone]]), pose.q[BONE[bone]]))
    return x
  }

  /** The same person, but with these bones at rotations in the world, whatever the bones above them do. */
  turned(x: ArrayLike<number>, turns: ReadonlyMap<string, Quat>): Float64Array {
    const out = Float64Array.from(x)
    const { rig, world } = this.evaluate(out)
    const q = [...world.q]
    turns.forEach((to, bone) => (q[BONE[bone]] = to))
    const pose = toPose(rig, { q, p: world.p })
    for (const bone of turns.keys()) this.put(out, bone, qMul(qInv(rig.restLocal[BONE[bone]]), pose.q[BONE[bone]]))
    return out
  }

  private put(x: Float64Array, bone: string, q: Quat): void {
    const v = qToVector(q)
    AXES.forEach((a, k) => {
      const i = this.index.get(`${bone}.${a}`)
      if (i !== undefined) x[i] = Math.min(this.knobs[i].high, Math.max(this.knobs[i].low, v[k]))
    })
  }

  shapeOf(x: ArrayLike<number>): BodyShape {
    const macros = { ...this.start.macros }
    for (const name of Object.keys(MACRO_KNOBS) as (keyof typeof MACRO_KNOBS)[]) macros[name] = x[this.at(`macro.${name}`)]
    const details = { ...this.start.details }
    for (const id of Object.keys(DETAIL_KNOBS)) details[id] = x[this.at(`detail.${id}`)]
    return { macros, details }
  }

  private shaped(x: ArrayLike<number>) {
    let key = ''
    for (let i = 0; i < this.knobs.length; i++) if (this.isShape(i)) key += x[i] + ' '
    if (!this.shapeState || key !== this.shapeKey) {
      const shape = this.shapeOf(x)
      if (this.linear) {
        this.rest.set(this.linear.rest)
        for (const [i, slope] of this.linear.slopes) {
          const d = x[i] - this.linear.x[i]
          if (d !== 0) for (let j = 0; j < slope.length; j++) this.rest[j] += slope[j] * d
        }
      } else this.probes.evaluate(shape, undefined, this.rest)
      const joints: Joints = {}
      this.jointNames.forEach((name, j) => {
        const n = this.model.jointVertices[name].length
        const p: Vec3 = [0, 0, 0]
        for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) p[c] += this.rest[(this.jointStart[j] + k) * 3 + c] / n
        joints[name] = p
      })
      // the solver's own ground level, so that Rig.leg means the same as elsewhere
      const ground = joints.ground[1]
      for (const p of Object.values(joints)) p[1] -= ground
      for (let i = 1; i < this.rest.length; i += 3) this.rest[i] -= ground
      this.shapeKey = key
      this.shapeState = { shape, joints, rig: makeRig(joints) }
    }
    return this.shapeState
  }

  /** Local rotations for the pose numbers. Fingers and toes stay as in `hands`, or at rest. */
  poseOf(x: ArrayLike<number>, rig: Rig): Pose {
    const q = rig.restLocal.map((r) => [...r] as Quat)
    const vector = (bone: string): Vec3 => AXES.map((a) => {
      const i = this.index.get(`${bone}.${a}`)
      return i === undefined ? 0 : x[i]
    }) as Vec3
    q[0] = qFromVector(vector('pelvis'))
    for (const [bone] of POSE) q[BONE[bone]] = qMul(rig.restLocal[BONE[bone]], qFromVector(vector(bone)))
    const depth = Math.exp(x[2])
    return { hip: [(x[0] * depth) / rig.leg, (x[1] * depth) / rig.leg, -depth / rig.leg], q }
  }

  evaluate(x: ArrayLike<number>): HumanState {
    const { shape, rig, joints } = this.shaped(x)
    const world = solvePose(rig, this.poseOf(x, rig))
    const matrices = skinMatrices(rig, world)
    skinPoints(this.rest, this.bones, this.weights, matrices, this.points)
    return { shape, rig, joints, world, matrices }
  }
}

/** Linear blend skinning of packed points. `rest` may be longer than `out`. */
export function skinPoints(rest: ArrayLike<number>, bones: ArrayLike<number>, weights: ArrayLike<number>, m: ArrayLike<number>, out: Float32Array): Float32Array {
  for (let i = 0; i < out.length / 3; i++) {
    const x = rest[i * 3]
    const y = rest[i * 3 + 1]
    const z = rest[i * 3 + 2]
    let px = 0
    let py = 0
    let pz = 0
    for (let j = 0; j < 4; j++) {
      const w = weights[i * 4 + j]
      if (w === 0) continue
      const o = bones[i * 4 + j] * 16
      px += w * (m[o] * x + m[o + 4] * y + m[o + 8] * z + m[o + 12])
      py += w * (m[o + 1] * x + m[o + 5] * y + m[o + 9] * z + m[o + 13])
      pz += w * (m[o + 2] * x + m[o + 6] * y + m[o + 10] * z + m[o + 14])
    }
    out[i * 3] = px
    out[i * 3 + 1] = py
    out[i * 3 + 2] = pz
  }
  return out
}

/** World position of a named place: a bone, a finger or toe tip, an eye centre. */
export function placeOf(state: HumanState, name: string): Vec3 {
  const bone = BONE[name]
  if (bone !== undefined) return state.world.p[bone]
  const parent = name.startsWith('toe_') ? BONE[`ball_${name.slice(4)}`] : name.includes('_tip_') ? BONE[name.replace('_tip_', '_03_')] : BONE.head
  const turn = qMul(state.world.q[parent], qInv(state.rig.rest[parent]))
  return add(state.world.p[parent], rotate(turn, sub(state.joints[name], state.joints[BONES[parent]])))
}

export const project = (camera: PhotoCamera, p: ArrayLike<number>, at = 0): [number, number] => {
  const inv = 1 / -p[at + 2]
  return [camera.cx + camera.focal * p[at] * inv, camera.cy - camera.focal * p[at + 1] * inv]
}

