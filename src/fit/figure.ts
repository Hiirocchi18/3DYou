/**
 * The figure under loose clothes. The fit of the body expects about a centimetre of cloth, so a coat becomes a stout body. As
 * long as the coat is worn that is right, it looks like the photo. For other clothes the build is estimated a second time: the
 * coat only says how large the body can be at most, and what is seen of the body, its bare or tightly dressed parts, says the
 * rest. Head, hands, feet, height and the lengths of the bones stay.
 */
import type { Scan } from '@/avatar/types'
import { SKIN_VERTS, SKIRT_VERTS, VERTS, type BodyModel, type BodyShape } from '@/body/BodyModel'
import { BONES, makeRig, skinMatrices, solvePose, TWISTS } from '@/body/skeleton'
import { clamp, levenbergMarquardt, smoothstep } from '@/core/linalg'
import { buildAdjacency, triangulate, vertexNormals, type Adjacency } from '@/core/mesh'
import { len, qInv, rotate, sub, type Vec3 } from '@/core/vec'

type Seen = Pick<Scan, 'shape' | 'residual' | 'garments' | 'pose' | 'camera'> & Partial<Pick<Scan, 'beard' | 'framed'>>

export interface Figure {
  /** The garments of the photo that hid the body, by id. */
  hiders: string[]
  /** The build that is likely under them. */
  shape: BodyShape
  /** What to add to a body with these controls (base vertices x 3) when only the garments in `worn` hide it still. Null for nothing. */
  offsets(body: BodyShape, worn: ReadonlySet<string>): Float32Array | null
}

type Macro = 'weight' | 'muscle' | 'bust' | 'frame'
/** The controls that say how wide a body is, with their usual spread. */
const GIRTHS: [group: 'macros' | 'details', id: string, sigma: number][] = [
  ['macros', 'weight', 0.2], ['macros', 'muscle', 0.12], ['macros', 'bust', 0.18], ['macros', 'frame', 0.08],
  ['details', 'chest', 0.25], ['details', 'waist', 0.3], ['details', 'hips', 0.3], ['details', 'belly', 0.2], ['details', 'seat', 0.2],
  ['details', 'neckGirth', 0.3], ['details', 'upperArmGirth', 0.3], ['details', 'forearmGirth', 0.3],
  ['details', 'thighGirth', 0.3], ['details', 'calfGirth', 0.3], ['details', 'kneeGirth', 0.25], ['details', 'ankleGirth', 0.25],
]
/** Middle distance of a garment from the fitted waist, in metres: up to the first it lies on the body, from the second on it says little about it. */
const LOOSE = { from: 0.018, to: 0.034 }
/** The same for trousers, at the thighs. Below a skirt there may be anything. */
const WIDE = { from: 0.012, to: 0.028 }
/** How far inside the fitted body the real one lies under loose cloth, and how much that differs from coat to coat. */
const DEEPER = { mean: 0.022, sigma: 0.022 }
/** What is seen is known this well, in metres, and the inside of a coat this well. */
const KNOWN = 0.005
const INSIDE = 0.01
/** So much skin counts as one measurement: neighbours are right or wrong together. Square metres. */
const PATCH = { known: 0.02, loose: 0.12 }
/** A jacket that flares over the hips looks like wide hips. Below a beard the shoulders are the wider part, unless the person says otherwise. */
const BEARDED = 0.85
const BEARD = 2000
/** Every so many vertices one is compared. */
const STEP = 13
/** Rows of skin over which the body of the photo passes into the figure. */
const PASSING = 14

const FOLLOW: Record<string, string> = { pelvis: 'spine_01', spine_01: 'spine_02', spine_02: 'spine_03', spine_03: 'neck_01', neck_01: 'head' }
for (const s of ['l', 'r']) Object.assign(FOLLOW, { [`clavicle_${s}`]: `upperarm_${s}`, [`upperarm_${s}`]: `lowerarm_${s}`, [`lowerarm_${s}`]: `hand_${s}`, [`thigh_${s}`]: `calf_${s}`, [`calf_${s}`]: `foot_${s}`, [`foot_${s}`]: `ball_${s}` })
/** The bones that carry the body. Fingers go with their hand. */
const boneOf = (i: number) => {
  const name = i < BONES.length ? BONES[i] : TWISTS[i - BONES.length][1]
  return /^(thumb|index|middle|ring|pinky)/.test(name) ? `hand_${name.slice(-1)}` : name
}
const CARRIERS = Array.from({ length: BONES.length + TWISTS.length }, (_, i) => boneOf(i))
const JOINTS = [...new Set([...CARRIERS, ...Object.values(FOLLOW)])]
const LIMITS = { macros: [0, 1], details: [-1, 1] } as const

const value = (shape: BodyShape, group: 'macros' | 'details', id: string): number => (group === 'macros' ? shape.macros[id as Macro] : (shape.details[id] ?? 0))
function changed(shape: BodyShape, to: (group: 'macros' | 'details', id: string, i: number) => number): BodyShape {
  const out: BodyShape = { macros: { ...shape.macros }, details: { ...shape.details } }
  GIRTHS.forEach(([group, id], i) => (group === 'macros' ? (out.macros[id as Macro] = to(group, id, i)) : (out.details[id] = to(group, id, i))))
  return out
}

/** Where a control goes when `home` becomes `goal`: its ends stay its ends, so that sliders keep their whole way. */
export const follow = (v: number, home: number, goal: number, low: number, high: number): number =>
  v <= home ? low + (home > low ? ((goal - low) * (v - low)) / (home - low) : goal - low) : goal + (high > home ? ((high - goal) * (v - home)) / (high - home) : 0)

/** How far each vertex goes with the bones when these move by themselves: `from` and `to` are the places of the joints. */
class Frame {
  private readonly bones: { at: number; next: number }[]
  private readonly share: Float32Array

  constructor(private readonly model: BodyModel, private readonly vertices: ArrayLike<number>, rest: ArrayLike<number>) {
    const joints = model.joints(rest)
    const place = new Map(JOINTS.map((name, i) => [name, i]))
    this.bones = CARRIERS.map((name) => ({ at: place.get(name)!, next: place.get(FOLLOW[name] ?? name)! }))
    // where along its bones a vertex lies does not change with the build
    this.share = new Float32Array(vertices.length * 4)
    for (let i = 0; i < vertices.length; i++) {
      const v = vertices[i]
      const p: Vec3 = [rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]]
      for (let k = 0; k < 4; k++) {
        const { at, next } = this.bones[model.skinBones[v * 4 + k]]
        const along = sub(joints[JOINTS[next]], joints[JOINTS[at]])
        const l = len(along)
        const off = sub(p, joints[JOINTS[at]])
        this.share[i * 4 + k] = l > 1e-6 ? clamp((off[0] * along[0] + off[1] * along[1] + off[2] * along[2]) / (l * l), 0, 1) : 0
      }
    }
  }

  /** Takes the way of the bones out of `moves`, which holds three numbers per vertex of this frame. */
  hold(moves: Float32Array, joints: (name: string) => Vec3): void {
    const { model, vertices, share, bones } = this
    const shift = JOINTS.map(joints)
    for (let i = 0; i < vertices.length; i++)
      for (let k = 0; k < 4; k++) {
        const w = model.skinWeights[vertices[i] * 4 + k]
        if (!w) continue
        const { at, next } = bones[model.skinBones[vertices[i] * 4 + k]]
        const t = share[i * 4 + k]
        for (let c = 0; c < 3; c++) moves[i * 3 + c] -= w * (shift[at][c] + (shift[next][c] - shift[at][c]) * t)
      }
  }
}

/** Mean of every value and its neighbours, a number of times. */
function spread(values: Float32Array, { start, list }: Adjacency, rounds: number): Float32Array {
  let now = values
  for (let round = 0; round < rounds; round++)
    now = now.map((sum, v) => {
      for (let j = start[v]; j < start[v + 1]; j++) sum += now[list[j]]
      return sum / (1 + start[v + 1] - start[v])
    })
  return now
}

const middle = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1] ?? 0

/** Rows of skin that a garment may leave out where it bridges a hollow, such as the armpits. */
const HOLES = 5

export interface Cover {
  /** Which garment was the outermost on each vertex of the skin. -1: none, -2: shoes. */
  outer: Int8Array
  /** How little the garment there says about the body, 0 to 1. */
  loose: Float32Array
}

/** What the clothes of a photo hide. */
export function coverOf(model: BodyModel, garments: Scan['garments'], rest: ArrayLike<number>, near: Adjacency, beside: Uint16Array): Cover {
  const outer = new Int8Array(SKIN_VERTS).fill(-1)
  const layer = new Float32Array(SKIN_VERTS).fill(-1)
  const [skirt, end] = SKIRT_VERTS
  const kinds = garments.map((g, at) => {
    const cloth = g.slot === 'top' || g.slot === 'dress' || g.slot === 'outer' || g.slot === 'bottom'
    if (!cloth && g.slot !== 'shoes') return { trunk: 0, legs: 0 }
    const waist: number[] = []
    const thigh: number[] = []
    let hangs = 0
    for (let j = 0; j < g.offsets.length / 3; j++) {
      let most = 0
      for (let k = 0; k < 3; k++) {
        // clothes are bound to a shell around the skin that has no hollows
        const bound = g.bindIds[j * 3 + k]
        const v = bound < SKIN_VERTS ? bound : beside[bound - SKIN_VERTS]
        if (g.bindWeights[j * 3 + k] > g.bindWeights[j * 3 + most]) most = k
        if (g.bindWeights[j * 3 + k] < 0.05 || layer[v] >= g.layer) continue
        layer[v] = g.layer
        outer[v] = cloth ? at : -2
      }
      const near = g.bindIds[j * 3 + most]
      if (near >= skirt && near < end) hangs++
      let bone = 0
      for (let k = 1; k < 4; k++) if (model.skinWeights[near * 4 + k] > model.skinWeights[near * 4 + bone]) bone = k
      const name = CARRIERS[model.skinBones[near * 4 + bone]]
      const d = Math.hypot(g.offsets[j * 3], g.offsets[j * 3 + 1], g.offsets[j * 3 + 2])
      if (name === 'spine_02' || name === 'spine_01') waist.push(d)
      else if (name.startsWith('thigh')) thigh.push(d)
    }
    if (!cloth) return { trunk: 0, legs: 0 }
    const legs = hangs > g.offsets.length * 0.03 ? 1 : thigh.length > 100 ? smoothstep(WIDE.from, WIDE.to, middle(thigh)) : 0
    const trunk = g.slot !== 'bottom' && waist.length > 100 ? smoothstep(LOOSE.from, LOOSE.to, middle(waist)) : 0
    // the skirt of a coat is as wide as its waist at least
    return { trunk, legs: Math.max(legs, trunk) }
  })
  // cloth lies on the outside of the legs and does not say that it covers the inside as well
  garments.forEach((g, at) => {
    if (g.slot === 'shoes') return
    const ends: number[] = []
    for (let v = 0; v < SKIN_VERTS; v++) if (outer[v] === at && isLeg(model, v)) ends.push(rest[v * 3 + 1])
    if (ends.length < 60) return
    const hem = ends.sort((a, b) => a - b)[Math.floor(ends.length * 0.03)]
    for (let v = 0; v < SKIN_VERTS; v++) if (outer[v] === -1 && isLeg(model, v) && rest[v * 3 + 1] > hem) outer[v] = at
  })
  // holes are what is gone after growing the cloth and taking the same off again
  const { start, list } = near
  const grown = outer.slice()
  for (let ring = 1; ring <= HOLES; ring++) {
    const last = grown.slice()
    for (let v = 0; v < SKIN_VERTS; v++) {
      if (last[v] !== -1) continue
      for (let j = start[v]; j < start[v + 1]; j++) if (last[list[j]] !== -1) {
        grown[v] = last[list[j]]
        break
      }
    }
  }
  let bare = Uint8Array.from(grown, (g) => (g === -1 ? 1 : 0))
  for (let ring = 1; ring <= HOLES; ring++) bare = bare.map((b, v) => { for (let j = start[v]; !b && j < start[v + 1]; j++) b = bare[list[j]]; return b })
  for (let v = 0; v < SKIN_VERTS; v++) if (outer[v] === -1 && !bare[v]) outer[v] = grown[v]
  return { outer, loose: Float32Array.from(outer, (g, v) => (g < 0 ? 0 : isLeg(model, v) ? kinds[g].legs : kinds[g].trunk)) }
}

const LEG = BONES.map((name) => /^(thigh|calf)/.test(name))
function isLeg(model: BodyModel, v: number): boolean {
  let w = 0
  for (let k = 0; k < 4; k++) if (LEG[model.skinBones[v * 4 + k]]) w += model.skinWeights[v * 4 + k]
  return w > 0.5
}

interface Sight {
  /** Skin outside the photo: nothing is known about it but what the rest of the body suggests. */
  outside: Uint8Array
  /** How much each place of the skin takes part in the outline, 0 to 1: a photo tells how wide a body is, hardly how deep. */
  side: Float32Array
}

function sightOf(model: BodyModel, scan: Seen, rest: Float32Array, normals: Float32Array): Sight {
  const rig = makeRig(model.joints(rest))
  const m = skinMatrices(rig, solvePose(rig, scan.pose))
  const { camera } = scan
  const back = qInv(camera.rotation)
  const outside = new Uint8Array(SKIN_VERTS)
  const side = new Float32Array(SKIN_VERTS)
  for (let v = 0; v < SKIN_VERTS; v++) {
    const p: Vec3 = [0, 0, 0]
    const n: Vec3 = [0, 0, 0]
    for (let k = 0; k < 4; k++) {
      const w = model.skinWeights[v * 4 + k]
      if (!w) continue
      const o = model.skinBones[v * 4 + k] * 16
      for (let c = 0; c < 3; c++) {
        n[c] += w * (m[o + c] * normals[v * 3] + m[o + 4 + c] * normals[v * 3 + 1] + m[o + 8 + c] * normals[v * 3 + 2])
        p[c] += w * (m[o + c] * rest[v * 3] + m[o + 4 + c] * rest[v * 3 + 1] + m[o + 8 + c] * rest[v * 3 + 2] + m[o + 12 + c])
      }
    }
    const ray = sub(p, camera.position)
    const [x, y, z] = rotate(back, ray)
    const [px, py] = [camera.cx - (camera.focal * x) / z, camera.cy + (camera.focal * y) / z]
    if (z >= 0 || px < 0 || py < 0 || px > camera.width || py > camera.height) outside[v] = 1
    side[v] = 1 - Math.min(1, (n[0] * ray[0] + n[1] * ray[1] + n[2] * ray[2]) ** 2 / ((n[0] ** 2 + n[1] ** 2 + n[2] ** 2) * (ray[0] ** 2 + ray[1] ** 2 + ray[2] ** 2) || 1))
  }
  return { outside, side }
}

/** Height of the slices that a body is judged by, in metres. */
const SLICE = 0.025

/** Which slice of the trunk, the neck, an arm or a leg each vertex of the skin is in. */
function slicesOf(model: BodyModel, rest: ArrayLike<number>): Uint16Array {
  const numbers = new Map<string, number>()
  return Uint16Array.from({ length: SKIN_VERTS }, (_, v) => {
    let bone = 0
    for (let k = 1; k < 4; k++) if (model.skinWeights[v * 4 + k] > model.skinWeights[v * 4 + bone]) bone = k
    const name = CARRIERS[model.skinBones[v * 4 + bone]]
    const arm = /^(upperarm|lowerarm|hand)/.test(name)
    const part = arm ? `arm${name.slice(-1)}` : /^(thigh|calf|foot|ball)/.test(name) ? `leg${name.slice(-1)}` : name === 'neck_01' || name === 'head' ? name : 'trunk'
    const key = `${part} ${Math.floor((arm ? Math.abs(rest[v * 3]) : rest[v * 3 + 1]) / SLICE)}`
    const known = numbers.get(key) ?? numbers.size
    numbers.set(key, known)
    return known
  })
}

const HELD = /^(head|hand|thumb|index|middle|ring|pinky|foot|ball)/

/** The figure of a scan, or null when its clothes lie close enough to show the body. */
export function figureOf(model: BodyModel, scan: Seen): Figure | null {
  const { garments, shape } = scan
  const plain = model.shape(shape)
  const near = buildAdjacency(model.quads, SKIN_VERTS, 4)
  const beside = nearestSkin(plain)
  const { outer, loose } = coverOf(model, garments, plain, near, beside)
  const hides = garments.map(() => 0)
  for (let v = 0; v < SKIN_VERTS; v++) if (loose[v] > 0.2) hides[outer[v]]++
  // a hand's breadth of the body is worth it
  const hiders = garments.filter((_, i) => hides[i] > 60).map((g) => g.id)
  if (!hiders.length) return null
  const rest = scan.residual.length ? model.shape(shape, scan.residual) : plain
  const skin = model.quads
  const normals = vertexNormals(plain.slice(0, SKIN_VERTS * 3), triangulate(skin))
  const { outside, side } = sightOf(model, scan, rest, normals)
  // head, hands and feet have their own measures from the photo
  const held = Float32Array.from({ length: SKIN_VERTS }, (_, v) => {
    let w = 0
    for (let k = 0; k < 4; k++) if (HELD.test(CARRIERS[model.skinBones[v * 4 + k]])) w += model.skinWeights[v * 4 + k]
    return w
  })
  const area = new Float32Array(SKIN_VERTS)
  for (let q = 0; q < skin.length; q += 4) {
    const at = (k: number): Vec3 => [plain[skin[q + k] * 3], plain[skin[q + k] * 3 + 1], plain[skin[q + k] * 3 + 2]]
    const [a, b, c, d] = [at(0), at(1), at(2), at(3)]
    const [u, w] = [sub(c, a), sub(d, b)]
    const size = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 8
    for (let k = 0; k < 4; k++) area[skin[q + k]] += size
  }

  // cloth beside the middle of an open coat is no news about the body: a slice is as well known as its two outer sides
  const slices = slicesOf(model, plain)
  const count = slices.reduce((a, b) => Math.max(a, b), 0) + 1
  const overSlices = (value: (v: number) => number): Float32Array => {
    const sum = new Float64Array(count)
    const all = new Float64Array(count).fill(1e-9)
    for (let v = 0; v < SKIN_VERTS; v++) {
      const w = area[v] * side[v] ** 2
      sum[slices[v]] += w * value(v)
      all[slices[v]] += w
    }
    return Float32Array.from(slices, (s) => smoothstep(0.2, 0.6, sum[s] / all[s]))
  }
  const unknown = overSlices((v) => loose[v])
  const hidden = overSlices((v) => outside[v])

  const probes: number[] = []
  for (let v = 0; v < SKIN_VERTS; v += STEP) if (held[v] < 0.3 && outer[v] !== -2) probes.push(v)
  const all = [...probes]
  const starts = new Map(JOINTS.map((name) => {
    const at = all.length
    all.push(...model.jointVertices[name])
    return [name, at] as const
  }))
  const subset = model.subset(all)
  const before = subset.evaluate(shape).slice()
  const carried = new Frame(model, probes, plain)
  const now = new Float32Array(all.length * 3)
  const moves = new Float32Array(probes.length * 3)
  const jointMove = (name: string): Vec3 => {
    const at = starts.get(name)!
    const n = model.jointVertices[name].length
    const p: Vec3 = [0, 0, 0]
    for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) p[c] += (now[(at + k) * 3 + c] - before[(at + k) * 3 + c]) / n
    return p
  }
  const weigh = probes.map((v) => {
    if (hidden[v] > 0.5) return { known: 0, deeper: 0, limit: 0 }
    const l = unknown[v]
    const a = area[v] * STEP * side[v] ** 2
    return { known: ((1 - l) ** 2 * Math.sqrt(a / PATCH.known)) / KNOWN, deeper: (l * Math.sqrt(a / PATCH.loose)) / DEEPER.sigma, limit: (l * Math.sqrt(a / PATCH.known)) / INSIDE }
  })
  const start = GIRTHS.map(([group, id]) => value(shape, group, id))
  const frame = !scan.framed && (scan.beard?.count ?? 0) > BEARD ? Math.max(BEARDED, shape.macros.frame) : shape.macros.frame
  const prior = GIRTHS.map(([group, id]) => (id === 'frame' ? frame : group === 'macros' ? 0.5 : 0))
  const build = (x: ArrayLike<number>) => changed(shape, (_, __, i) => x[i])
  const residuals = (x: Float64Array, out: Float64Array) => {
    subset.evaluate(build(x), undefined, now)
    for (let i = 0; i < moves.length; i++) moves[i] = now[i] - before[i]
    carried.hold(moves, jointMove)
    probes.forEach((v, i) => {
      const w = weigh[i]
      const d = moves[i * 3] * normals[v * 3] + moves[i * 3 + 1] * normals[v * 3 + 1] + moves[i * 3 + 2] * normals[v * 3 + 2]
      out[i * 3] = d * w.known
      out[i * 3 + 1] = (d + DEEPER.mean) * w.deeper
      out[i * 3 + 2] = Math.max(0, d) * w.limit
    })
    GIRTHS.forEach(([, , sigma], i) => (out[probes.length * 3 + i] = (x[i] - prior[i]) / sigma))
  }
  const { x } = levenbergMarquardt(residuals, start, probes.length * 3 + GIRTHS.length, {
    steps: Float64Array.from(GIRTHS, () => 0.01), lower: Float64Array.from(GIRTHS, ([group]) => LIMITS[group][0]), upper: Float64Array.from(GIRTHS, ([group]) => LIMITS[group][1]), maxIterations: 12, tolerance: 1e-4,
  })
  const goal = build(x)

  const everywhere = Uint32Array.from({ length: VERTS }, (_, v) => v)
  const whole = new Frame(model, everywhere, plain)
  const joints = new Set(Object.values(model.jointVertices).flat())
  const isJoint = Uint8Array.from(everywhere, (v) => (v >= SKIN_VERTS && joints.has(v) ? 1 : 0))
  let known: { key: string; share: Float32Array } | null = null
  /** How much of the figure each vertex shows when these garments are still worn. */
  const shareOf = (worn: ReadonlySet<string>): Float32Array => {
    const key = garments.map((g) => (worn.has(g.id) ? 1 : 0)).join('')
    if (known?.key === key) return known.share
    const free = overSlices((v) => {
      const g = outer[v]
      return g < 0 ? outside[v] : worn.has(garments[g].id) ? 0 : loose[v]
    })
    const soft = spread(free.map((f, v) => (held[v] >= 0.5 ? 0 : f)), near, PASSING)
    const share = Float32Array.from(everywhere, (v) => {
      if (isJoint[v]) return 0
      const s = v < SKIN_VERTS ? v : beside[v - SKIN_VERTS]
      return smoothstep(0.15, 0.85, soft[s]) * (1 - held[s])
    })
    known = { key, share }
    return share
  }
  return {
    hiders,
    shape: goal,
    offsets(body, worn) {
      if (hiders.every((id) => worn.has(id))) return null
      const share = shareOf(worn)
      const from = model.shape(body)
      const to = model.shape(changed(body, (group, id) => {
        const [low, high] = LIMITS[group]
        return follow(value(body, group, id), value(shape, group, id), value(goal, group, id), low, high)
      }))
      const out = to.map((v, i) => v - from[i])
      const [a, b] = [model.joints(from), model.joints(to)]
      whole.hold(out, (name) => sub(b[name], a[name]))
      for (let i = 0; i < out.length; i++) out[i] *= share[(i / 3) | 0]
      return out
    },
  }
}

/** For every vertex of the base mesh after the skin (inner parts, the shells for tights and skirts, joints) the nearest one of the skin. */
export function nearestSkin(rest: Float32Array): Uint16Array {
  const cell = 0.03
  const key = (x: number, y: number, z: number) => (x + 200) * 160000 + (y + 200) * 400 + z + 200
  const cells = new Map<number, number[]>()
  const at = (v: number) => [0, 1, 2].map((c) => Math.floor(rest[v * 3 + c] / cell))
  for (let v = 0; v < SKIN_VERTS; v++) {
    const [x, y, z] = at(v)
    const k = key(x, y, z)
    const list = cells.get(k)
    if (list) list.push(v)
    else cells.set(k, [v])
  }
  return Uint16Array.from({ length: VERTS - SKIN_VERTS }, (_, i) => {
    const v = i + SKIN_VERTS
    const [x, y, z] = at(v)
    let best = 0
    let least = Infinity
    for (let r = 0; r < 12 && least === Infinity; r++)
      // the ring after the first hit can hold a nearer one
      for (let a = -r - 1; a <= r + 1; a++) for (let b = -r - 1; b <= r + 1; b++) for (let c = -r - 1; c <= r + 1; c++)
        for (const s of cells.get(key(x + a, y + b, z + c)) ?? []) {
          const d = (rest[v * 3] - rest[s * 3]) ** 2 + (rest[v * 3 + 1] - rest[s * 3 + 1]) ** 2 + (rest[v * 3 + 2] - rest[s * 3 + 2]) ** 2
          if (d < least) {
            least = d
            best = s
          }
        }
    return best
  })
}

