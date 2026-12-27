/**
 * Finds the camera, the pose and the body shape that explain a photo. Landmarks give a start; then rounds of
 * matching the body's surface to the outline and to the measured surface directions refine it.
 */
import { SKIN_VERTS, type BodyModel, type BodyShape } from '@/body/BodyModel'
import { BONE, skinMatrices } from '@/body/skeleton'
import { components, gaussianBlur, resizePlane, samplePlane, type Plane } from '@/core/image'
import { lerp, levenbergMarquardt, smoothstep } from '@/core/linalg'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'
import { add, cross, dot, mul, sub, unit, type Vec3 } from '@/core/vec'
import type { PosePoint, Reading, View } from '@/photo/types'
import { pixelsPerMetre } from '@/photo/scale'
import { signedDistance } from './evidence'
import { Human, placeOf, project, skinPoints, type HumanState } from './human'
import { usualLens } from './lens'
import { EAR, elbowsOfHands, handsAtHead, handsInFront, hangUnseen, MADE_UP, NOSE, ON_ARM, standUnseen, startPose, toCamera, touchesOf, withoutImagined, type Touch } from './start'
import { isBehind, isTucked, settleHand, tuckHand } from './tuck'

export interface BodyFit {
  human: Human
  x: Float64Array
  state: HumanState
  camera: PhotoCamera
  /** Photo pixels per metre at the person's distance. */
  ppm: number
  /** The person without loose blobs of background, on the grid of the body view. */
  mask: Plane
  /** Where raised hands touch the head. */
  touches: { l: Touch | null; r: Touch | null }
}

export interface BodyOptions {
  start: BodyShape
  /** How far the build (narrow or broad shoulders) may move away from the start: little when the person named it. */
  frameSpread?: number
  /** Standing height in metres, or null when the person did not say. */
  height: number | null
  /** A fit of the same photo through another lens, to go on from. */
  from?: { x: Float64Array; focal: number }
  /** So many rounds only, when a rough fit is enough. */
  rounds?: number
  onRound?: (round: number, rounds: number) => void
}

/** Landmark number, place on the body, and how far apart (metres) the two may be. */
const POINTS: [landmark: number, place: string, sigma: number][] = [
  [11, 'upperarm_l', 0.03], [12, 'upperarm_r', 0.03],
  [13, 'lowerarm_l', 0.022], [14, 'lowerarm_r', 0.022],
  [15, 'hand_l', 0.02], [16, 'hand_r', 0.02],
  [23, 'thigh_l', 0.045], [24, 'thigh_r', 0.045],
  [25, 'calf_l', 0.025], [26, 'calf_r', 0.025],
  [27, 'foot_l', 0.02], [28, 'foot_r', 0.02],
  [31, 'toe_l', 0.035], [32, 'toe_r', 0.035],
  [2, 'eye_l', 0.02], [5, 'eye_r', 0.02],
]
/** Knuckles seen by the pose network, used when the hand network found nothing. */
const HAND_POINTS: Record<'l' | 'r', [landmark: number, place: string][]> = {
  l: [[17, 'pinky_01_l'], [19, 'index_01_l']],
  r: [[18, 'pinky_01_r'], [20, 'index_01_r']],
}
/** Wrist and knuckles seen by the hand network. */
const KNUCKLES: [landmark: number, place: string][] = [[0, 'hand'], [5, 'index_01'], [9, 'middle_01'], [13, 'ring_01'], [17, 'pinky_01']]
/** Face landmarks on bone or firm skin: eye corners, nose, cheekbones, temples, chin, mouth corners. */
const FACE_POINTS = [33, 133, 362, 263, 168, 6, 1, 98, 327, 234, 454, 127, 356, 152, 10, 61, 291, 50, 280, 172, 397]
/** Points of the hands that rest on the body, with the landmark that tells whether they are visible. */
const HANDS: [place: string, landmark: number, hand: 'l' | 'r'][] = [['hand_l', 15, 'l'], ['middle_01_l', 19, 'l'], ['hand_r', 16, 'r'], ['middle_01_r', 20, 'r']]
/** Places along the arms, which are never inside the trunk: share of the way between two joints, and metres of room they need. */
const ARMS: [from: string, to: string, share: number, room: number][] = (['l', 'r'] as const).flatMap((s): [string, string, number, number][] => [
  [`upperarm_${s}`, `lowerarm_${s}`, 0.65, 0.04],
  [`upperarm_${s}`, `lowerarm_${s}`, 1, 0.036],
  [`lowerarm_${s}`, `hand_${s}`, 0.5, 0.032],
])
/** A hand and the parts of the other arm that it can lie on. */
const CROSSED: [side: 'l' | 'r', place: string, from: string, to: string][] = (['l', 'r'] as const).flatMap((s) => {
  const o = s === 'l' ? 'r' : 'l'
  return [`hand_${s}`, `middle_01_${s}`].flatMap((place): ['l' | 'r', string, string, string][] => [[s, place, `upperarm_${o}`, `lowerarm_${o}`], [s, place, `lowerarm_${o}`, `hand_${o}`]])
})
/** Limbs whose depth direction the landmarks also estimate, with its uncertainty. */
const LIMBS: [from: number, to: number, places: [string, string], sigma: number][] = [
  [24, 23, ['thigh_r', 'thigh_l'], 0.16], [12, 11, ['upperarm_r', 'upperarm_l'], 0.16],
  [11, 13, ['upperarm_l', 'lowerarm_l'], 0.22], [12, 14, ['upperarm_r', 'lowerarm_r'], 0.22],
  [13, 15, ['lowerarm_l', 'hand_l'], 0.24], [14, 16, ['lowerarm_r', 'hand_r'], 0.24],
  [23, 25, ['thigh_l', 'calf_l'], 0.2], [24, 26, ['thigh_r', 'calf_r'], 0.2],
  [25, 27, ['calf_l', 'foot_l'], 0.2], [26, 28, ['calf_r', 'foot_r'], 0.2],
]

/**
 * How far an arm or a leg whose marks are made up may stray within a round from the way it hangs or stands, in radians. More would let
 * the shoulder of a thick coat lift the arm, and balance bend the body at the hips. Thighs count as seen as soon as the hips are.
 */
const UNSEEN: [mark: number, bone: string, spread: number][] = [[13, 'upperarm', 0.1], [15, 'lowerarm', 0.08], [15, 'hand', 0.1], [23, 'thigh', 0.1], [25, 'calf', 0.08]]

/** Metres between the ankles of somebody whose feet the photo does not show, and how far that may be wrong. Balance alone lets such legs swing apart or cross. */
const STANCE = [0.17, 0.05]
/** Lean towards or away from the camera, in radians, that is left to somebody whose feet nobody sees: nothing else keeps them from falling over. */
const BALANCE = 0.05

/** Weight of what the marks say about the upper arm of a hand on the head: seen from the front it looks the same with its elbow before the shoulder and behind it. */
const RAISED = 0.5

/** Share of the body's mass at joints or half way between two of them. */
const MASS: [place: string, other: string, share: number][] = [
  ['head', 'head', 0.08], ['spine_02', 'spine_02', 0.46], ['pelvis', 'pelvis', 0.1],
  ['upperarm_l', 'hand_l', 0.05], ['upperarm_r', 'hand_r', 0.05],
  ['thigh_l', 'calf_l', 0.09], ['thigh_r', 'calf_r', 0.09], ['calf_l', 'foot_l', 0.04], ['calf_r', 'foot_r', 0.04],
]

/**
 * From the middle between the feet to the centre of mass. For someone standing or walking this points
 * straight up, so it also tells how the camera was tilted.
 */
export function uprightOf(state: HumanState): Vec3 {
  const p: Vec3 = [0, 0, 0]
  for (const [a, b, share] of MASS) {
    const from = placeOf(state, a)
    const to = placeOf(state, b)
    for (let c = 0; c < 3; c++) p[c] += (share * (from[c] + to[c])) / 2
  }
  // the middle of the soles lies in front of the ankles
  for (const foot of ['foot_l', 'foot_r', 'ball_l', 'ball_r']) {
    const at = placeOf(state, foot)
    for (let c = 0; c < 3; c++) p[c] -= at[c] / 4
  }
  return p
}

/** Half width and half depth of the trunk at 12 heights between pelvis and neck. */
function trunkOf(rest: Float32Array, state: HumanState): { a: number; b: number }[] {
  const low = state.joints.pelvis
  const high = state.joints.neck_01
  const reach = Math.abs(state.joints.upperarm_l[0]) * 0.95
  const rows = Array.from({ length: 12 }, () => ({ a: 0.05, b: 0.05 }))
  for (let v = 0; v < SKIN_VERTS; v++) {
    const t = (rest[v * 3 + 1] - low[1]) / (high[1] - low[1])
    const k = Math.floor(t * 12)
    if (k < 0 || k > 11 || Math.abs(rest[v * 3]) > reach) continue
    const centre = low[2] + t * (high[2] - low[2])
    rows[k].a = Math.max(rows[k].a, Math.abs(rest[v * 3]))
    rows[k].b = Math.max(rows[k].b, rest[v * 3 + 2] - centre)
  }
  return rows
}

/** Grows linearly beyond c, so that a wrong match cannot pull the whole body. */
const robust = (r: number, c = 1.5) => Math.sign(r) * c * Math.sqrt(2 * (Math.sqrt(1 + (r / c) ** 2) - 1))
/** Stops pulling altogether far away: loose cloth says nothing about the body below it. */
const fading = (r: number) => r / Math.sqrt(1 + r * r)

/** The connected part of the matte that belongs to the person. */
export function personMask(view: View, pose: PosePoint[]): Plane {
  const { size, crop, matte } = view
  const { labels, list } = components(matte, 0.5)
  const votes = new Map<number, number>()
  for (const p of pose) {
    if (p.visibility < 0.5) continue
    const x = Math.floor(((p.x - crop.cx) / crop.half + 1) * 0.5 * size)
    const y = Math.floor(((p.y - crop.cy) / crop.half + 1) * 0.5 * size)
    if (x < 0 || y < 0 || x >= size || y >= size) continue
    const label = labels[y * size + x]
    if (label > 0) votes.set(label, (votes.get(label) ?? 0) + 1)
  }
  const largest = Math.max(...list.map((c) => c.area))
  const keep = new Set(list.filter((c) => c.area === largest || (votes.get(c.id) ?? 0) >= 2).map((c) => c.id))
  return { width: size, height: size, data: matte.data.map((a, i) => (a <= 0.5 || keep.has(labels[i]) ? a : 0)) }
}

interface Rim {
  /** Body view pixels. */
  x: number
  y: number
  /** Outward direction in the image. */
  nx: number
  ny: number
  /** Metres of cloth expected between body and outline. */
  ease: number
  weight: number
}

function outlinePoints({ size, crop, classes }: View, distance: Plane, camera: PhotoCamera): Rim[] {
  const d = distance.data
  const rims: Rim[] = []
  const step = 4
  for (let y = 4; y < size - 4; y++)
    for (let x = 4; x < size - 4; x++) {
      if ((x + y * 3) % step !== 0) continue
      const i = y * size + x
      if (!(d[i] <= 0 && d[i] > -1.01)) continue
      const gx = d[i + 3] - d[i - 3]
      const gy = d[i + 3 * size] - d[i - 3 * size]
      const l = Math.hypot(gx, gy)
      if (l < 2) continue
      const nx = gx / l
      const ny = gy / l
      // the photo's own frame is not an outline of the person
      const px = crop.cx + ((x + 0.5) / size * 2 - 1) * crop.half
      const py = crop.cy + ((y + 0.5) / size * 2 - 1) * crop.half
      if (px < 3 || py < 3 || px > camera.width - 3 || py > camera.height - 3) continue
      const at = (Math.round(y - ny * 5) * size + Math.round(x - nx * 5)) | 0
      const skin = classes.bodySkin.data[at] + classes.faceSkin.data[at]
      const cloth = classes.clothes.data[at]
      const hair = classes.hair.data[at]
      const other = classes.other.data[at]
      if (hair > 0.35) continue
      const bare = skin / (skin + cloth + other + 1e-3)
      rims.push({ x: x + 0.5, y: y + 0.5, nx, ny, ease: (1 - bare) * 0.012, weight: bare > 0.6 ? 1 : other > 0.5 ? 0.25 : 0.5 })
    }
  return rims
}

/** Evenly spread triangles of the skin, two vertices of which are never shared. */
function spreadTriangles(model: BodyModel, positions: Float32Array, spacing: number): Uint32Array {
  const { quads } = model
  const count = quads.length / 4
  const out: number[] = []
  const centres: number[][] = []
  const used = new Map<string, number[]>()
  const cell = (p: number[]) => p.map((v) => Math.floor(v / spacing))
  for (let k = 0; k < count; k++) {
    const q = (k * 7919) % count
    const [a, b, c, d] = [0, 1, 2, 3].map((j) => quads[q * 4 + j])
    const p = [0, 1, 2].map((j) => (positions[a * 3 + j] + positions[b * 3 + j] + positions[c * 3 + j] + positions[d * 3 + j]) / 4)
    const [i, j, l] = cell(p)
    let near = false
    for (let x = -1; x <= 1 && !near; x++)
      for (let y = -1; y <= 1 && !near; y++)
        for (let z = -1; z <= 1 && !near; z++)
          for (const o of used.get(`${i + x},${j + y},${l + z}`) ?? []) if (Math.hypot(centres[o][0] - p[0], centres[o][1] - p[1], centres[o][2] - p[2]) < spacing) near = true
    if (near) continue
    const key = `${i},${j},${l}`
    used.set(key, [...(used.get(key) ?? []), centres.length])
    centres.push(p)
    out.push(a, b, c)
  }
  return Uint32Array.from(out)
}

/** The same body in the same place of the photo, taken through a lens that is `by` times as long. */
function throughLens(human: Human, x: Float64Array, by: number): Float64Array {
  const out = x.slice()
  out[human.at('tx')] /= by
  out[human.at('ty')] /= by
  out[human.at('logDepth')] += Math.log(by)
  return out
}

export function fitBody(model: BodyModel, reading: Reading, { start, frameSpread = 0.12, height, from, rounds, onRound = () => {} }: BodyOptions): BodyFit {
  const { body, width, height: tall } = reading
  const { crop, size } = body
  const ppm0 = pixelsPerMetre(reading.pose)
  const { face, hands } = reading
  const shown = hangUnseen(withoutImagined(elbowsOfHands(reading.pose, hands, body, ppm0), hands, body, ppm0), hands, body, reading, ppm0)
  const standing = standUnseen(shown, reading, ppm0)
  const touches = touchesOf(standing, hands, face, ppm0)
  const pose = handsAtHead(handsInFront(standing, hands, ppm0), touches, ppm0)
  const focal = (reading.focal ?? usualLens(ppm0 / Math.max(width, tall))) * Math.max(width, tall)
  const camera: PhotoCamera = { width, height: tall, focal, cx: width / 2, cy: tall / 2 }
  const toView = (px: number, py: number): [number, number] => [((px - crop.cx) / crop.half + 1) * 0.5 * size, ((py - crop.cy) / crop.half + 1) * 0.5 * size]
  const mask = personMask(body, pose)
  const distance = signedDistance(mask)
  const rims = outlinePoints(body, distance, camera)
  // coarse directions: folds average out and the solver sees smooth values
  const small = size / 4
  const channel = (c: number) => gaussianBlur(resizePlane({ width: size, height: size, data: Float32Array.from({ length: size * size }, (_, i) => body.normals.data[i * 3 + c]) }, small, small), 1.6)
  const observed = [channel(0), channel(1), channel(2)]
  const shrink = (p: Plane) => resizePlane(p, small, small)
  const bare = shrink({ width: size, height: size, data: body.classes.bodySkin.data.map((v, i) => v + body.classes.faceSkin.data[i]) })
  const cloth = shrink(body.classes.clothes)
  const inside = shrink(mask)

  // a photo does not tell the size of a person, only their proportions
  const tallness = height ?? 1.7 + 0.13 * (start.macros.frame - 0.5)

  const human = new Human(model, start, { frame: frameSpread })
  const full = new Float32Array(SKIN_VERTS * 3)
  const triangles = spreadTriangles(model, model.shape(start), 0.045)
  // a gloved hand at the ear is not found as a hand either, but nothing hides it
  const tucked = { l: !touches.l && isTucked(reading, 'l', ppm0), r: !touches.r && isTucked(reading, 'r', ppm0) }
  const behind = { l: !touches.l && !tucked.l && isBehind(reading, 'l'), r: !touches.r && !tucked.r && isBehind(reading, 'r') }
  const hipX = (pose[23].x + pose[24].x) / 2
  const hipY = (pose[23].y + pose[24].y) / 2
  const depth = focal / ppm0
  const hip: Vec3 = [((hipX - camera.cx) / focal) * depth, (-(hipY - camera.cy) / focal) * depth, -depth]
  const first = human.evaluate(Float64Array.from(human.knobs, (k) => k.prior))
  const still = startPose(first.rig, pose, hip)
  const begin = human.encode(still, hip)
  let x = from ? throughLens(human, from.x, focal / from.focal) : begin
  // nothing in the photo tells about an arm or a leg that is not in it
  const unseen = ['l', 'r'].flatMap((s, k) => UNSEEN.filter(([mark]) => pose[mark + k].visibility === MADE_UP).map(([, bone, spread]) => ({ bone: `${bone}_${s}`, spread })))
  const plain = new Map(unseen.map(({ bone }) => [bone, still.q[BONE[bone]]]))

  const seenAt = (i: number) => (i > 12 && i < 23 && pose[i].visibility === MADE_UP ? 0 : pose[i].visibility)
  const handPoints = (['l', 'r'] as const).flatMap((s) => {
    const found = hands[s]
    return found
      ? KNUCKLES.map(([id, place]) => ({ place: `${place}_${s}`, x: found[id * 3], y: found[id * 3 + 1], weight: 0.8, sigma: 0.012 }))
      : HAND_POINTS[s].map(([id, place]) => ({ place, x: pose[id].x, y: pose[id].y, weight: seenAt(id), sigma: 0.025 }))
  })
  const touching = (['l', 'r'] as const).flatMap((s) => {
    const touch = touches[s]
    return touch ? [{ ...touch, place: `${touch.place}_${s}` }] : []
  })
  const footless = [27, 28].every((i) => pose[i].visibility === MADE_UP)
  const raised = new Set((['l', 'r'] as const).filter((s) => touches[s]).map((s) => `upperarm_${s}`))
  const steps = Float64Array.from(human.knobs, (k) => k.step)
  const lower = Float64Array.from(human.knobs, (k) => k.low)
  const upper = Float64Array.from(human.knobs, (k) => k.high)
  const landmarkZ = LIMBS.map(([a, b]) => unit(sub(toCamera(pose[b]), toCamera(pose[a])))[2])
  const visibility = (...ids: number[]) => Math.min(...ids.map(seenAt))
  const ppm = () => focal / Math.exp(x[human.at('logDepth')])

  // Rounds: landmarks only, then with outline and surface directions at growing weight. The network's guess of
  // how limbs point in depth leans people forwards, so it only decides the start.
  const plan = [
    { surface: 0, outline: 0, landmarks: 1, limbs: 1, iterations: 14 },
    { surface: 0.7, outline: 0.5, landmarks: 1, limbs: 0.5, iterations: 6 },
    { surface: 1, outline: 1, landmarks: 0.8, limbs: 0.25, iterations: 6 },
    { surface: 1, outline: 1, landmarks: 0.6, limbs: 0.15, iterations: 6 },
    { surface: 1, outline: 1, landmarks: 0.5, limbs: 0.15, iterations: 6 },
    { surface: 1, outline: 1, landmarks: 0.5, limbs: 0.15, iterations: 6 },
  ].slice(from ? 2 : 0, rounds)
  plan.forEach((round, index) => {
    onRound(index, plan.length)
    // it hangs or stands as plainly as before, although the trunk may have turned in the last round
    if (unseen.length) x = human.turned(x, plain)
    for (const { bone, spread } of unseen)
      human.knobs.forEach((knob, i) => {
        if (knob.name.startsWith(`${bone}.`)) Object.assign(knob, { prior: x[i], sigma: spread })
      })
    const now = human.evaluate(x)
    const scale = ppm()
    let seen: number[] = []
    let links: { rim: Rim; probe: number }[] = []
    if (round.surface > 0) {
      const rest = model.shape(now.shape)
      skinPoints(rest, model.skinBones, model.skinWeights, now.matrices, full)
      const view = projectPoints({ width: size, height: size, focal: (focal * size) / (2 * crop.half), cx: ((camera.cx - crop.cx) / crop.half + 1) * 0.5 * size, cy: ((camera.cy - crop.cy) / crop.half + 1) * 0.5 * size }, full)
      const skinTris = quadTriangles(model.quads)
      const buffer = renderDepth(view, skinTris, size, size)
      // visible triangles for the direction term
      for (let t = 0; t < triangles.length; t += 3) {
        const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]]
        const cx = (view[a * 3] + view[b * 3] + view[c * 3]) / 3
        const cy = (view[a * 3 + 1] + view[b * 3 + 1] + view[c * 3 + 1]) / 3
        const inv = (view[a * 3 + 2] + view[b * 3 + 2] + view[c * 3 + 2]) / 3
        if (cx < 1 || cy < 1 || cx > size - 1 || cy > size - 1) continue
        const front = buffer.inverse.data[Math.floor(cy) * size + Math.floor(cx)]
        if (1 / inv < 1 / front + 0.012) seen.push(t)
      }
      // nearest projected skin vertex for every outline point; only vertices close to the body's own rim count
      const own = signedDistance({ width: size, height: size, data: buffer.inverse.data.map((v) => (v > 0 ? 1 : 0)) })
      const grid = new Map<number, number[]>()
      const cell = 24
      for (let v = 0; v < SKIN_VERTS; v++) {
        const px = view[v * 3]
        const py = view[v * 3 + 1]
        if (px < 0 || py < 0 || px >= size || py >= size) continue
        if (samplePlane(own, px, py) < -6) continue
        const key = Math.floor(py / cell) * 1000 + Math.floor(px / cell)
        const list = grid.get(key)
        if (list) list.push(v)
        else grid.set(key, [v])
      }
      const limit = (index === 1 ? 0.12 : 0.08) * scale * (size / (2 * crop.half))
      links = rims.flatMap((rim) => {
        let best = limit
        let probe = -1
        const gx = Math.floor(rim.x / cell)
        const gy = Math.floor(rim.y / cell)
        const reach = Math.ceil(limit / cell)
        for (let j = gy - reach; j <= gy + reach; j++)
          for (let i = gx - reach; i <= gx + reach; i++)
            for (const v of grid.get(j * 1000 + i) ?? []) {
              const dx = view[v * 3] - rim.x
              const dy = view[v * 3 + 1] - rim.y
              // sideways distance counts more than distance along the outline's normal
              const along = dx * rim.nx + dy * rim.ny
              const across = dx * rim.ny - dy * rim.nx
              const d = Math.hypot(along, across * 1.6)
              if (d < best) {
                best = d
                probe = v
              }
            }
        return probe < 0 ? [] : [{ rim, probe }]
      })
    }
    seen = seen.filter((t) => t >= 0)
    const surfaceCount = seen.length
    const probes: number[] = []
    for (const t of seen) probes.push(triangles[t], triangles[t + 1], triangles[t + 2])
    for (const l of links) probes.push(l.probe)
    const spreadStart = probes.length
    if (round.surface > 0) for (let t = 0; t < triangles.length; t += 6) probes.push(triangles[t])
    const spreadCount = probes.length - spreadStart
    const faceStart = probes.length
    if (face) for (const id of FACE_POINTS) for (let k = 0; k < 3; k++) probes.push(model.faceIds[id * 3 + k])
    human.probe(probes)
    human.linearise(x)
    const trunk = trunkOf(model.shape(now.shape), now)

    const priors = human.knobs.map((k, i) => [i, k] as const).filter(([, k]) => k.sigma < 50)
    const total = priors.length + POINTS.length * 2 + handPoints.length * 2 + (face ? FACE_POINTS.length * 2 : 0) + touching.length + LIMBS.length + 1 + 2 + (footless ? 2 : 0) + HANDS.length + ARMS.length + CROSSED.length + surfaceCount * 3 + links.length + spreadCount
    const surfaceWeight = round.surface * Math.sqrt(90 / Math.max(1, surfaceCount)) / 0.22
    const outlineWeight = round.outline * Math.sqrt(160 / Math.max(1, links.length))
    const spreadWeight = round.outline * Math.sqrt(120 / Math.max(1, spreadCount))

    const residuals = (v: Float64Array, out: Float64Array) => {
      const state = human.evaluate(v)
      // a fixed scale: with the scale of the moment, a smaller person would make every error look smaller
      const pxm = ppm0
      let n = 0
      for (const [i, k] of priors) out[n++] = (v[i] - k.prior) / k.sigma
      for (const [id, place, sigma] of POINTS) {
        const [px, py] = project(camera, placeOf(state, place))
        const w = Math.sqrt(round.landmarks * visibility(id))
        out[n++] = w * robust((px - pose[id].x) / pxm / sigma)
        out[n++] = w * robust((py - pose[id].y) / pxm / sigma)
      }
      for (const h of handPoints) {
        const [px, py] = project(camera, placeOf(state, h.place))
        const w = Math.sqrt(round.landmarks * h.weight)
        out[n++] = w * robust((px - h.x) / pxm / h.sigma)
        out[n++] = w * robust((py - h.y) / pxm / h.sigma)
      }
      const deep: Record<number, number> = {}
      if (face)
        FACE_POINTS.forEach((id, j) => {
          const at: Vec3 = [0, 0, 0]
          for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) at[c] += model.faceWeights[id * 3 + k] * human.points[(faceStart + j * 3 + k) * 3 + c]
          deep[id] = at[2]
          const [px, py] = project(camera, at)
          out[n++] = 0.6 * robust((px - face.points[id * 3]) / pxm / 0.007)
          out[n++] = 0.6 * robust((py - face.points[id * 3 + 1]) / pxm / 0.007)
        })
      // a hand on the head is as far away as the head is there
      for (const { place, ear, share, ahead } of touching) out[n++] = robust((placeOf(state, place)[2] - lerp(deep[NOSE], deep[EAR[ear]], share) - ahead) / 0.015, 2)
      LIMBS.forEach(([a, b, [from, to], sigma], k) => {
        const direction = unit(sub(placeOf(state, to), placeOf(state, from)))
        out[n++] = ((raised.has(from) ? Math.max(RAISED, round.limbs) : round.limbs) * Math.sqrt(visibility(a, b)) * (direction[2] - landmarkZ[k])) / sigma
      })
      out[n++] = (state.joints.head_top[1] - tallness) / (height === null ? 0.03 : 0.004)
      const lean = uprightOf(state)
      out[n++] = Math.atan2(lean[2], lean[1]) / (footless ? BALANCE : 0.12)
      out[n++] = Math.atan2(lean[0], lean[1]) / 0.12
      if (footless) {
        const wide = sub(placeOf(state, 'thigh_l'), placeOf(state, 'thigh_r'))
        const [outwards, onwards] = [unit([wide[0], 0, wide[2]]), unit([-wide[2], 0, wide[0]])]
        const apart = sub(placeOf(state, 'foot_l'), placeOf(state, 'foot_r'))
        out[n++] = robust((dot(apart, outwards) - STANCE[0]) / STANCE[1], 2)
        out[n++] = robust(dot(apart, onwards) / STANCE[1], 2)
      }
      // a hand that can be seen lies in front of an arm that it crosses, not in it or behind it, and a hidden one behind it
      const onArm = { l: 0, r: 0 }
      for (const [hand, place, from, to] of CROSSED) {
        let r = 0
        if (hands[hand] || tucked[hand]) {
          const [h, a, b] = [placeOf(state, place), placeOf(state, from), placeOf(state, to)]
          const [hx, hy, ax, ay, bx, by] = [h, a, b].flatMap((v) => [v[0] / -v[2], v[1] / -v[2]])
          const along = Math.min(1, Math.max(0, ((hx - ax) * (bx - ax) + (hy - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)))
          const off = Math.hypot(hx - ax - along * (bx - ax), hy - ay - along * (by - ay)) * -h[2]
          // hands that hold each other can lie either way
          const over = (1 - (tucked[hand] ? smoothstep(0.1, 0.14, off) : smoothstep(0.075, 0.11, off))) * (to.startsWith('hand') ? 1 - smoothstep(0.7, 0.9, along) : 1)
          const room = Math.sqrt(Math.max(0, ON_ARM ** 2 - off * off))
          // and it rests on that arm instead of floating ahead of it
          const gap = h[2] - (a[2] + along * (b[2] - a[2])) - room
          if (tucked[hand]) r = over * robust(Math.max(0, gap + 2 * room) / 0.02, 2)
          else {
            r = over * robust(gap / (gap < 0 ? 0.02 : 0.04), 2)
            onArm[hand] = Math.max(onArm[hand], over)
          }
        }
        out[n++] = r
      }
      // a visible hand in front of the trunk usually rests on it, or on the other arm, and is never inside it
      const base = placeOf(state, 'pelvis')
      const spine = sub(placeOf(state, 'neck_01'), base)
      const side = unit(sub(placeOf(state, 'upperarm_l'), placeOf(state, 'upperarm_r')))
      const ahead = unit(cross(side, spine))
      for (const [place, wrist, hand] of HANDS) {
        const arm = sub(placeOf(state, place), base)
        const t = dot(arm, spine) / dot(spine, spine)
        const row = trunk[Math.min(11, Math.max(0, Math.floor(t * 12)))]
        const across = (dot(arm, side) - t * dot(spine, side)) / row.a
        let r = 0
        if (t > -0.25 && t < 1.05 && Math.abs(across) < 1) {
          const fade = 1 - across ** 4
          const gap = dot(arm, ahead) - row.b * Math.sqrt(1 - across * across) - 0.035
          if (gap > -0.3) r = fade * Math.sqrt(visibility(wrist)) * (gap > 0 ? (1 - onArm[hand]) * robust(gap / 0.04, 2) : robust(gap / 0.03, 2))
        }
        out[n++] = r
      }
      // the shortest way out of the trunk is to the front or to the side
      for (const [from, to, share, room] of ARMS) {
        const [a, b] = [placeOf(state, from), placeOf(state, to)]
        const arm = sub(add(a, mul(sub(b, a), share)), base)
        const t = dot(arm, spine) / dot(spine, spine)
        const row = trunk[Math.min(11, Math.max(0, Math.floor(t * 12)))]
        const [wide, deep] = [row.a + room, row.b + room]
        const across = Math.abs(dot(arm, side) - t * dot(spine, side)) / wide
        const forth = dot(arm, ahead) / deep
        const within = t > -0.1 && t < 1 && across < 1 && Math.abs(forth) < 1
        out[n++] = within ? robust(Math.max(0, Math.min(deep * (Math.sqrt(1 - across * across) - forth), wide * (Math.sqrt(1 - forth * forth) - across))) / 0.02) : 0
      }
      const p = human.points
      const f = (focal * small) / (2 * crop.half)
      const ox = ((camera.cx - crop.cx) / crop.half + 1) * 0.5 * small
      const oy = ((camera.cy - crop.cy) / crop.half + 1) * 0.5 * small
      for (let s = 0; s < surfaceCount; s++) {
        const o = s * 9
        const ux = p[o + 3] - p[o]
        const uy = p[o + 4] - p[o + 1]
        const uz = p[o + 5] - p[o + 2]
        const vx = p[o + 6] - p[o]
        const vy = p[o + 7] - p[o + 1]
        const vz = p[o + 8] - p[o + 2]
        let nx = uy * vz - uz * vy
        let ny = uz * vx - ux * vz
        let nz = ux * vy - uy * vx
        const l = Math.hypot(nx, ny, nz) || 1
        nx /= l
        ny /= l
        nz /= l
        const cx = (p[o] + p[o + 3] + p[o + 6]) / 3
        const cy = (p[o + 1] + p[o + 4] + p[o + 7]) / 3
        const cz = (p[o + 2] + p[o + 5] + p[o + 8]) / 3
        const sx = ox - (f * cx) / cz
        const sy = oy + (f * cy) / cz
        const known = samplePlane(inside, sx, sy) * (samplePlane(bare, sx, sy) + 0.7 * samplePlane(cloth, sx, sy))
        const w = surfaceWeight * known
        out[n++] = w * robust(nx - samplePlane(observed[0], sx, sy), 0.35)
        out[n++] = w * robust(ny - samplePlane(observed[1], sx, sy), 0.35)
        out[n++] = w * robust(nz - samplePlane(observed[2], sx, sy), 0.35)
      }
      const metre = size / (2 * crop.half) * pxm
      links.forEach(({ rim }, k) => {
        const [px, py] = project(camera, p, (surfaceCount * 3 + k) * 3)
        const [vx, vy] = toView(px, py)
        // positive when the outline lies outside the body
        const gap = ((rim.x - vx) * rim.nx + (rim.y - vy) * rim.ny) / metre - rim.ease
        const loose = gap > 0 && rim.ease > 0.004
        out[n++] = outlineWeight * rim.weight * (loose ? 1.2 * fading(gap / 0.02) : robust(gap / 0.008, 2))
      })
      for (let k = 0; k < spreadCount; k++) {
        const [px, py] = project(camera, p, (spreadStart + k) * 3)
        const [vx, vy] = toView(px, py)
        const out_ = samplePlane(distance, vx, vy) / metre
        // nobody knows what is beyond the edge of the photo
        const within = Math.min(1, Math.min(px, py, width - px, tall - py) / (0.02 * pxm))
        out[n++] = out_ > 0 && within > 0 ? within * spreadWeight * robust(out_ / 0.008, 2) : 0
      }
    }
    x = levenbergMarquardt(residuals, x, total, { steps, lower, upper, maxIterations: round.iterations, damping: 1e-2, tolerance: 1e-4 }).x
  })
  const state = human.evaluate(x)
  if (tucked.l || tucked.r || behind.l || behind.r || hands.l || hands.r) {
    const { rig, shape, world } = state
    const posed = new Float32Array(SKIN_VERTS * 3)
    skinPoints(model.shape(shape), model.skinBones, model.skinWeights, state.matrices, posed)
    const input = { model, reading, camera, mask, rig, posed, triangles: quadTriangles(model.quads), ppm: ppm() }
    for (const side of ['l', 'r'] as const) (tucked[side] || behind[side] ? tuckHand : settleHand)({ ...input, behind: behind[side] }, world, side)
    state.matrices.set(skinMatrices(rig, world))
  }
  return { human, x, state, camera, ppm: ppm(), mask, touches }
}

export function quadTriangles(quads: ArrayLike<number>): Uint32Array {
  const out = new Uint32Array((quads.length / 4) * 6)
  for (let q = 0; q < quads.length / 4; q++) out.set([quads[q * 4], quads[q * 4 + 1], quads[q * 4 + 2], quads[q * 4], quads[q * 4 + 2], quads[q * 4 + 3]], q * 6)
  return out
}
