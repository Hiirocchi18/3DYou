/**
 * Handcraft's 64 hand animations on any hand. The curves of the reference hand are stored in
 * hands.pack; Handcraft's own retargeting code (vendor/handcraft) carries them over to the avatar's
 * hand and moves fingers apart that would run through each other on fingers of that thickness.
 */
import { BONE, FINGERS, type Side } from '@/body/skeleton'
import { unpackInts } from '@/core/codec'
import { closeGaps, thumbGaps, type HandShape } from './contact'
import { loadPack } from '@/core/load'
import type { Pack } from '@/core/pack'
import { dist, qInv, qMul, rotate, sub, writeMatrix, type Quat, type Vec3 } from '@/core/vec'
import { adapter } from '@vendor/handcraft/retarget/adapter.js'
import type { HandAccessor, HandBank, HandDocument } from '@vendor/handcraft/retarget/glb.js'
import type { Figure } from './figure'
import list from './hands.json'

export const HAND_GROUPS = ['Presence', 'Signals', 'Dexterity', 'Touch', 'Grips', 'Manipulation', 'Climbing', 'Exchange'] as const
export interface HandClipInfo {
  id: string
  label: string
  group: (typeof HAND_GROUPS)[number]
  /** Seconds. */
  duration: number
  loop: boolean
  /** The most telling moment, in seconds. */
  poster: number
  /** Starts and ends in different grips, so repeating it needs a soft cut. */
  seam?: boolean
}
export const HAND_CLIPS = list as HandClipInfo[]

export interface HandNode {
  name: string
  translation: Vec3
  rotation: Quat
}
export interface HandsData {
  scale: number
  /** Forearm, hand and the finger joints of the reference hands, parents first. */
  rigs: Record<Side, HandNode[]>
  takes: { id: string; frames: number; duration: number }[]
}

/** One hand animation on one hand: the change of the wrist, then the local rotations of 15 finger bones. */
export interface HandClip {
  id: string
  side: Side
  frames: number
  duration: number
  seam: boolean
  /** frames x 16 x 4, in the order of HAND_BONES. */
  q: Float32Array
}

/** Handcraft counts the thumb last, the skeleton first. */
const ORDER = [...FINGERS.slice(1), FINGERS[0]]
const NAMES = ['hand', ...ORDER.flatMap((f) => [1, 2, 3].map((k) => `${f}_0${k}`))]
export const HAND_BONES: Record<Side, number[]> = { l: NAMES.map((n) => BONE[`${n}_l`]), r: NAMES.map((n) => BONE[`${n}_r`]) }

/** A rotation of the right reference hand on the left one. Its Z axis points out of the back of the hand instead of the palm. */
export const mirrorCurve = (q: Quat): Quat => [-q[0], -q[1], q[2], q[3]]

const FLOAT = 5126
const USHORT = 5123

/** Collects arrays into the binary half of a glTF document. */
class Builder {
  readonly doc: HandDocument = { nodes: [], accessors: [], bufferViews: [] }
  private parts: Uint8Array[] = []
  private size = 0

  add(data: Float32Array | Uint16Array, type: HandAccessor['type'], count: number): number {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    this.doc.bufferViews.push({ byteOffset: this.size, byteLength: bytes.length })
    this.parts.push(bytes)
    this.size += (bytes.length + 3) & ~3
    return this.doc.accessors.push({ bufferView: this.doc.bufferViews.length - 1, componentType: data instanceof Float32Array ? FLOAT : USHORT, count, type }) - 1
  }

  finish(): HandBank {
    const bin = new Uint8Array(this.size)
    this.parts.forEach((p, i) => bin.set(p, this.doc.bufferViews[i].byteOffset))
    return { doc: this.doc, bin }
  }
}

const parentOf = (i: number) => (i === 0 ? -1 : i === 1 ? 0 : (i - 2) % 3 === 0 ? 1 : i - 1)

function addNodes(doc: HandDocument, nodes: HandNode[]): void {
  nodes.forEach((n, i) => {
    doc.nodes.push({ name: n.name, translation: n.translation, rotation: n.rotation })
    const parent = parentOf(i)
    if (parent >= 0) (doc.nodes[parent].children ??= []).push(i)
  })
}

/** The avatar's hand the way Handcraft reads it: joints in our anatomical frames, and skin to measure finger thickness. */
function destination({ rig, handSkin }: Figure, side: Side): HandBank {
  const out = new Builder()
  const ids = [BONE[`lowerarm_${side}`], ...HAND_BONES[side]]
  addNodes(
    out.doc,
    ids.map((bone, i) => {
      const name = i ? `${NAMES[i - 1]}_${side}` : `lowerarm_${side}`
      return { name, translation: i ? rig.offset[bone] : rig.joints[name], rotation: i ? rig.restLocal[bone] : rig.rest[bone] }
    }),
  )
  const skin = handSkin?.[side]
  if (skin) {
    const count = skin.bones.length
    const inverse = new Float32Array(ids.length * 16)
    ids.forEach((bone, i) => {
      const back = qInv(rig.rest[bone])
      const p = rotate(back, rig.joints[out.doc.nodes[i].name])
      writeMatrix(back, [-p[0], -p[1], -p[2]], inverse, i * 16)
    })
    const joints = new Uint16Array(count * 4)
    const weights = new Float32Array(count * 4)
    skin.bones.forEach((b, v) => {
      joints[v * 4] = ids.indexOf(b)
      weights[v * 4] = 1
    })
    out.doc.skins = [{ joints: ids.map((_, i) => i), inverseBindMatrices: out.add(inverse, 'MAT4', ids.length) }]
    out.doc.meshes = [{ primitives: [{ attributes: { POSITION: out.add(skin.positions, 'VEC3', count), JOINTS_0: out.add(joints, 'VEC4', count), WEIGHTS_0: out.add(weights, 'VEC4', count) } }] }]
    out.doc.nodes.push({ name: 'skin', mesh: 0, skin: 0 })
  }
  return out.finish()
}

/** One take of the reference hand as the glTF bank that Handcraft's adapter expects. */
function source({ data, arrays }: Pack<HandsData>, id: string, side: Side): { bank: HandBank; frames: number; duration: number; gaps: Vec3[][] } {
  const take = data.takes.find((t) => t.id === id)
  if (!take) throw new Error(`There is no hand movement called "${id}"`)
  const steps = unpackInts(arrays[id] as Uint8Array, 48)
  for (let i = 48; i < steps.length; i++) steps[i] += steps[i - 48]
  const out = new Builder()
  addNodes(out.doc, data.rigs[side])
  const times = out.add(Float32Array.from({ length: take.frames }, (_, f) => f / 30), 'SCALAR', take.frames)
  const curves = Array.from({ length: 16 }, (_, j) => {
    const values = new Float32Array(take.frames * 4)
    for (let f = 0; f < take.frames; f++) {
      const [x, y, z] = [0, 1, 2].map((c) => steps[(f * 16 + j) * 3 + c] / data.scale)
      const q: Quat = [x, y, z, Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z))]
      values.set(side === 'l' ? mirrorCurve(q) : q, f * 4)
    }
    return values
  })
  const clip = (name: string, joints: number[]) => ({
    name,
    channels: joints.map((j, sampler) => ({ sampler, target: { node: j + 1, path: 'rotation' } })),
    samplers: joints.map((j) => ({ input: times, output: out.add(curves[j], 'VEC4', take.frames) })),
  })
  out.doc.animations = [clip(id, Array.from({ length: 15 }, (_, j) => j + 1)), clip(`${id}_wrist`, [0])]
  const offsets = data.rigs[side].slice(2).map((n) => n.translation)
  const shape: HandShape = { offsets, tips: [0, 1, 2, 3, 4].map((f) => offsets[f * 3 + 2]), width: dist(offsets[0], offsets[9]), radius: [] }
  const gaps = Array.from({ length: take.frames }, (_, f) => thumbGaps(shape, curves.map((c) => Array.from(c.subarray(f * 4, f * 4 + 4)) as Quat)))
  return { bank: out.finish(), frames: take.frames, duration: take.duration, gaps }
}

/** Our hand in the order Handcraft counts fingers. */
function shapeOf({ rig, handSkin }: Figure, side: Side): HandShape {
  const { joints } = rig
  const width = dist(joints[`index_01_${side}`], joints[`pinky_01_${side}`])
  const tips = ORDER.map((f) => {
    const last = `${f}_03_${side}`
    return rotate(qInv(rig.rest[BONE[last]]), sub(joints[`${f}_tip_${side}`], joints[last]))
  })
  const radius = handSkin?.thickness ?? ORDER.map((f) => width * (f === 'thumb' ? 0.16 : 0.13))
  return { offsets: HAND_BONES[side].slice(1).map((b) => rig.offset[b]), tips, width, radius }
}

/** Runs Handcraft's adapter for one hand. Takes a few hundredths of a second, so the result is worth keeping. */
export function fitHandClip(pack: Pack<HandsData>, figure: Figure, side: Side, id: string): HandClip {
  const { bank, frames, duration, gaps } = source(pack, id, side)
  const { keys } = adapter(bank, destination(figure, side), side).track(id, true)
  const q = new Float32Array(frames * 16 * 4)
  const still = qInv(figure.rig.restLocal[HAND_BONES[side][0]])
  const shape = shapeOf(figure, side)
  for (let f = 0; f < frames; f++) {
    const now = keys.map(({ values }) => Array.from(values.subarray(f * 4, f * 4 + 4)) as Quat)
    // the wrist is kept as a change, to go on top of whatever the arm does
    now[0] = qMul(still, now[0])
    closeGaps(shape, now, gaps[f])
    now.forEach((r, j) => {
      const at = (f * 16 + j) * 4
      const p = at - 64
      const flip = f > 0 && q[p] * r[0] + q[p + 1] * r[1] + q[p + 2] * r[2] + q[p + 3] * r[3] < 0 ? -1 : 1
      for (let c = 0; c < 4; c++) q[at + c] = r[c] * flip
    })
  }
  return { id, side, frames, duration, seam: HAND_CLIPS.find((c) => c.id === id)?.seam ?? false, q }
}

/** What the result depends on: joint distances and finger thickness relative to the palm. */
export function handSignature({ rig, handSkin }: Figure): number[] {
  const { joints } = rig
  const width = dist(joints.index_01_l, joints.pinky_01_l)
  const out: number[] = []
  for (const f of FINGERS) for (const [a, b] of [['01', '02'], ['02', '03']]) out.push(dist(joints[`${f}_${a}_l`], joints[`${f}_${b}_l`]) / width)
  for (const f of FINGERS) out.push(dist(joints[`${f}_01_l`], joints.hand_l) / width)
  out.push(...(handSkin?.thickness ?? []).map((r) => (r / width) * 2))
  return out
}
export const sameHand = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 0.03)

export const loadHands = () => loadPack<HandsData>('assets/motion/hands.pack')

/** Samples a hand clip into 16 rotations. The time wraps around; a seam gets a short cross-fade. */
export function sampleHand(clip: HandClip, t: number, out: Quat[]): void {
  const x = clip.duration ? (((t % clip.duration) + clip.duration) % clip.duration) / clip.duration * (clip.frames - 1) : 0
  const i = Math.min(clip.frames - 1, Math.floor(x))
  const next = Math.min(clip.frames - 1, i + 1)
  const u = x - i
  // the last fifth of a second leads back to the first frame when the grip has changed
  const left = clip.frames - 1 - x
  const back = clip.seam && left < 7 ? 1 - left / 7 : 0
  for (let j = 0; j < 16; j++) {
    const a = (i * 16 + j) * 4
    const b = (next * 16 + j) * 4
    const o = out[j]
    for (let c = 0; c < 4; c++) o[c] = clip.q[a + c] * (1 - u) + clip.q[b + c] * u
    if (back) {
      const s = o[0] * clip.q[j * 4] + o[1] * clip.q[j * 4 + 1] + o[2] * clip.q[j * 4 + 2] + o[3] * clip.q[j * 4 + 3] < 0 ? -back : back
      for (let c = 0; c < 4; c++) o[c] = o[c] * (1 - back) + clip.q[j * 4 + c] * s
    }
    const l = 1 / Math.hypot(o[0], o[1], o[2], o[3])
    for (let c = 0; c < 4; c++) o[c] *= l
  }
}
