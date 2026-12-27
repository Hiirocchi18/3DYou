/**
 * Grows strands that look like the hair in one photo. Works in the space of the photo's camera and returns
 * strands at rest.
 *
 * Every strand starts on the scalp and is led by four things: the lines visible in the photo, the way the hair is
 * combed (found from the same lines), gravity, and the outer surface of the hair. Space that the photo shows to be
 * empty stays empty. Hair pixels that no strand has reached get strands of their own, traced back to the scalp.
 * Then strands gather in locks, and the photo colours them.
 */
import type { PhotoHairInput, Strands } from '@/avatar/types'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { behindBody, closeBack } from './behindBody'
import { besideFace, hangBack } from './besideFace'
import { evenHeight } from './evenHeight'
import { BodyField } from './field'
import { finish, pick, thicken } from './finish'
import { Hairline } from './hairline'
import { bundle } from './bundle'
import { readTexture, usualTexture, type HairKind, type Texture } from './kind'
import { gatherLocks, pointed, wave } from './locks'
import { cutStrays, hairNeeded, keepOutline } from './outline'
import { earsOf, overEars } from './overEar'
import { beardFromPhoto } from './photoBeard'
import { paintFromPhoto } from './photoColor'
import { readCut } from './photoCut'
import { PhotoHead } from './photoHead'
import { withHairBehind } from './photoReach'
import { PhotoHair } from './photoView'
import { coil, lockOf, ropeOf, spike, SPIKE } from './regrow'
import { faded, sideburn, hash, MARK, random, Scalp, taper, type Random, type Roots } from './scalp'
import { clearance, hairLevels, poseStrands, restStrands, type HairLevels } from './skin'
import { despike, multiply, orderStrands, POINTS, refine, resample, shorten, shuffled, smoothStrands, strandLength } from './strands'
import { flyaway, softEdge } from './softEdge'
import { addKnot, tiedAt } from './tied'
import { slant, smoothTop, tuck } from './rise'
import { fillGaps, lowerPeaks, MAX_STEPS, strays, Tracer, trim } from './tracer'
import { dropWisps } from './wisps'

/** Share of the strands that start from the scalp. The others close gaps that the photo does not have. */
const ROOTED = 0.62
/** Strands per guide, planned. */
const EACH = 5

export interface PhotoHairOptions {
  /** Strands to aim for. */
  strands?: number
  seed?: number
  /** Kind of hair, when the person says that it was misread. Left out it is read from the photo. */
  kind?: HairKind
}

export interface Scene {
  input: PhotoHairInput
  views: PhotoHair[]
  head: PhotoHead
  field: BodyField
  scalp: Scalp
  /** Metres per pixel of the first view at the head. */
  grain: number
}

export function strandsFromPhoto(photo: PhotoHairInput, options: PhotoHairOptions = {}): { hair: Strands | null; beard: Strands | null } {
  const input = { ...photo, head: withHairBehind(photo, photo.head), body: withHairBehind(photo, photo.body) }
  const scalp = new Scalp(input.model)
  const field = BodyField.build(input.model, input.posed)
  const views = [new PhotoHair(input.head, 384, 0.015, 2), new PhotoHair(input.body, 512, 0.005)]
  const head = new PhotoHead(input)
  const at = input.posed[881 * 3 + 2]
  const scene: Scene = { input, views, head, field, scalp, grain: -at / views[0].camera.focal }
  return { hair: growHair(scene, options), beard: beardFromPhoto(scene, options.seed ?? 1) }
}

/** Strands in camera space, before they are coloured. */
export interface Growth {
  positions: Float32Array
  radii: Float32Array
  /** Index into the roots, and number of the lock with the place in it, per strand. */
  root: Int32Array
  lock: Int32Array
  edge: Float32Array
  /** Strands at rest, when they were laid in both poses. */
  rest?: Float32Array
  /** For braids, share of its colour that each point shows. */
  weave?: Float32Array
  /** Metres that its tufts may stand over the outline of the photo, which is smoother than the hair was. */
  spikes?: number
  /** Whether hair stands on the head or falls over it. Tied hair has no such height. */
  height?: 'short' | 'long'
  /** Strands beside which `thicken` has put the ones at the end. */
  from?: number[]
}

function growHair(scene: Scene, options: PhotoHairOptions): Strands | null {
  const { views, head, field, scalp, input } = scene
  const [view] = views
  const joints = input.model.joints(input.posed)
  const nearest = Math.min(-input.posed[237 * 3 + 2], -joints.neck_01[2] - 0.12) - 0.05
  let area = 0
  for (const m of view.mask.data) area += m
  // less than about 6 square centimetres is a misreading, not hair
  if (area * scene.grain ** 2 < 0.0006) return null
  head.measureLift(view, field, nearest - 0.1)
  const q: Vec3 = [0, 0, 0]
  const height = (x: number, y: number, z: number) => {
    const l = head.place(x, y, z, q)
    const on = smoothstep(-0.5, 0, q[1] / l)
    // on the forehead a fringe lies closer than hair on the scalp
    const brow = smoothstep(0.5, 0.75, q[2] / l) * (1 - smoothstep(0.4, 0.65, q[1] / l))
    return on * head.liftAt(q) * (1 - 0.6 * brow) + (1 - on) * 0.01
  }
  for (const v of views) {
    v.settle(field, height, nearest, joints.head[1])
    hangBack(scene, v)
  }
  const rand = random(options.seed ?? 1)
  const wanted = options.strands ?? 48000
  const hairline = new Hairline(scene)
  const roots = scalp.sample(input.posed, head.cropped ? wanted : Math.round((wanted * ROOTED) / EACH), options.seed ?? 1, head.cropped ? (place, vertex, here) => hairline.mask(place, vertex, here) * (0.1 + 0.9 * faded(place[0], place[1], place[2])) : hairline.mask)
  if (!roots.count) return null
  const growth = head.cropped ? cropped(scene, hairline, roots, rand) : styled(scene, hairline, roots, rand, wanted, Math.round((wanted * (1 - ROOTED)) / EACH), options)
  if (!head.cropped && !growth.rest) {
    finish(scene, hairline, roots, growth, rand, wanted)
    // closing gaps at the outline of the photo has raised hair there again
    if (growth.height) evenHeight(growth.positions, head, field, growth.height === 'long')
    if (growth.spikes) spike(growth.positions, growth.lock, field)
    lowerPeaks(scene, growth.positions, 0.0025 + (growth.spikes ?? 0))
    if (growth.height === 'long') {
      slant(growth.positions, head, field)
      tuck(growth.positions, head, field)
    }
    addKnot(scene, roots, growth, rand)
  }
  const { positions } = growth
  const count = growth.radii.length
  let hair: Strands = { count, points: POINTS, positions, colors: new Uint8Array(count * POINTS * 3), radii: growth.radii, roots: new Uint16Array(count * 3) }
  for (let s = 0; s < count; s++) for (let c = 0; c < 3; c++) hair.roots[s * 3 + c] = roots.triangles[growth.root[s] * 3 + c]
  if (growth.rest) {
    const between = paintFromPhoto(scene, hair, growth, rand)
    return orderStrands(refine({ ...hair, positions: growth.rest }, between), shuffled(count))
  }
  const levels = hairLevels(input.model, input.rest)
  const settled = BodyField.build(input.model, input.rest)
  hair.positions = restStrands(levels, positions, POINTS, input.matrices)
  if (!head.cropped) behindBody(scene, positions, hair.positions, settled)
  despike(hair.positions, POINTS)
  const margin = head.cropped ? 0.0004 : 0.0015
  settle(hair, settled, levels, margin)
  if (!head.cropped) {
    const kept = new Set(keepOutline(scene, hair, levels))
    closeBack(scene, poseStrands(levels, hair.positions, POINTS, input.matrices), hair.positions)
    settle(hair, settled, levels, margin)
    const strands = dropWisps(hair.positions, [...cutStrays(scene, hair, levels, kept)], levels.head, levels.ridge)
    // nor do single hairs hang over the temple
    const beside = growth.height === 'long' ? dropWisps(hair.positions, strands, input.rest[MARK.brow * 3 + 1] + TEMPLE, input.rest[MARK.ear * 3 + 2] + TEMPLE, levels.head) : strands
    hair = closeGaps(scene, hair, growth, beside, levels, wanted, rand)
    if (growth.height === 'long') {
      const posed = poseStrands(levels, hair.positions, POINTS, input.matrices)
      const moved = smoothTop(posed, head, field)
      const rest = restStrands(levels, posed, POINTS, input.matrices)
      for (const i of moved) for (let c = 0; c < 3; c++) hair.positions[i * 3 + c] = rest[i * 3 + c]
      despike(hair.positions, POINTS)
    }
  }
  if (!head.cropped) overEars(hair.positions, earsOf(scalp, input.rest))
  if (!head.cropped) hair = soften(scene, hair, growth, levels, (some) => settle(some, settled, levels, margin))
  // colours come from where the strands lie in the end, and count on the shade that they will have there
  const between = paintFromPhoto(scene, { ...hair, positions: poseStrands(levels, hair.positions, POINTS, input.matrices) }, growth, rand, { positions: hair.positions, field: settled, levels })
  return orderStrands(refine(hair, between), shuffled(hair.count))
}

/** Thins out the border of the hair as the camera of the photo sees it, and lets single hairs come out there. */
function soften(scene: Scene, hair: Strands, growth: Growth, levels: HairLevels, settled: (some: Strands) => void): Strands {
  const { matrices } = scene.input
  const row = POINTS * 3
  const posed = poseStrands(levels, hair.positions, POINTS, matrices)
  const { moved, gone } = softEdge(scene, posed, hair.radii)
  if (scene.head.height > 0.012) for (const s of flyaway(scene, posed, hair.radii)) moved.add(s)
  const list = [...moved].filter((s) => !gone.has(s))
  const some = orderStrands({ ...hair, positions: restStrands(levels, posed, POINTS, matrices) }, list)
  settled(some)
  list.forEach((s, k) => hair.positions.set(some.positions.subarray(k * row, (k + 1) * row), s * row))
  if (!gone.size) return hair
  const kept = Array.from({ length: hair.count }, (_, s) => s).filter((s) => !gone.has(s))
  pick(growth, kept, [])
  return orderStrands(hair, kept)
}

/** What has been moved out of the way or cut leaves gaps in the hair that the photo shows. The strands beside them get neighbours. */
function closeGaps(scene: Scene, hair: Strands, growth: Growth, kept: number[], levels: HairLevels, most: number, rand: Random): Strands {
  const { matrices } = scene.input
  const row = POINTS * 3
  growth.positions = poseStrands(levels, hair.positions, POINTS, matrices)
  pick(growth, kept, [])
  const stay = thicken(scene, growth, most, rand, hairNeeded(scene)).map((k) => kept[k])
  const count = growth.radii.length
  const positions = new Float32Array(count * row)
  stay.forEach((s, k) => positions.set(hair.positions.subarray(s * row, (s + 1) * row), k * row))
  positions.set(restStrands(levels, growth.positions.subarray(stay.length * row), POINTS, matrices), stay.length * row)
  const roots = new Uint16Array(count * 3)
  for (let k = 0; k < count; k++) {
    // the new ones stand beside a strand that is there
    const s = k < stay.length ? stay[k] : kept[growth.from![k - stay.length]]
    roots.set(hair.roots.subarray(s * 3, s * 3 + 3), k * 3)
  }
  return { count, points: POINTS, positions, colors: new Uint8Array(count * row), radii: growth.radii, roots }
}

/** Keeps strands at rest out of the body. */
function settle({ positions }: Strands, field: BodyField, levels: HairLevels, margin: number): void {
  let along = 0
  for (let i = 0; i < positions.length; i += 3) {
    if ((i / 3) % POINTS === 0) {
      along = 0
      continue
    }
    along += Math.hypot(positions[i] - positions[i - 3], positions[i + 1] - positions[i - 2], positions[i + 2] - positions[i - 1])
    const y = positions[i + 1]
    const goal = clearance(levels, y, along, margin)
    if (y < levels.neck - 0.03) field.pushBack(positions, i, goal, levels.ridge)
    else field.push(positions, i, goal)
  }
}

/** Hair with a shape of its own. */
function styled(scene: Scene, hairline: Hairline, roots: Roots, rand: Random, wanted: number, extra: number, options: PhotoHairOptions): Growth {
  const { views, head, field, input } = scene
  const cut = readCut(scene)
  // the kind shows in lines that the coarser grid of the first view has lost
  const sharp = options.kind ? null : new PhotoHair(input.head, input.head.view.size)
  const texture = options.kind ? usualTexture(options.kind) : readTexture(sharp!, -input.posed[881 * 3 + 2] / sharp!.camera.focal, cut.long, head.height)
  const ropes = texture.kind === 'braids' || texture.kind === 'locs'
  const prior = head.readComb(views[0], field, cut.fringe, ropes)
  // the clearest lines of braids are their knots, which run across them
  if (ropes) for (const view of views) for (let i = 0; i < view.lines.data.length; i++) view.lines.data[i] *= KNOTS
  views[0].solveFlow(prior)
  if (!cut.long) head.knot = tiedAt(scene)
  const free = cut.long || !!head.knot
  const far = new Float32Array(views[1].size ** 2 * 2)
  for (let i = 1; i < far.length; i += 2) far[i] = 0.7
  views[1].solveFlow(far, 40)

  const tracer = new Tracer(scene, cut, texture.kind === 'coily' ? 1 : texture.kind === 'curly' ? 0.5 : 0)
  const guides: number[] = []
  const rootOf: number[] = []
  const line = new Float32Array(MAX_STEPS * 2 * 3)
  const row = new Float32Array(POINTS * 3)
  const keep = (count: number, root: number) => {
    if (count < 3 || strays(scene, line, count)) return
    resample(line, count, POINTS, row, 0)
    lowerPeaks(scene, row)
    for (const v of row) guides.push(v)
    rootOf.push(root)
  }
  if (ropes) {
    cut.ragged = 0.03
    const few: Roots = { ...roots, count: Math.min(roots.count, ROPES) }
    for (let i = 0; i < few.count; i++) keep(trim(scene, line, tracer.down(few, i, rand, line), cut.long), i)
    closeHoles(few, guides, rootOf, field, 0.016)
    fillGaps(scene, tracer, few, guides, line, keep, rand, ROPES * 0.4, [1], texture.size * 0.8)
    return roped(scene, roots, Float32Array.from(guides), rootOf, texture, options.seed ?? 1)
  }
  for (let i = 0; i < roots.count; i++) keep(trim(scene, line, tracer.down(roots, i, rand, line), cut.long), i)
  closeHoles(roots, guides, rootOf, field, 0.004)
  // curls close their gaps themselves, loose hairs between them would only blur them
  const curls = texture.kind === 'curly' || texture.kind === 'coily'
  fillGaps(scene, tracer, roots, guides, line, keep, rand, Math.round(extra * (curls ? 1.1 : 0.4)), cut.long ? [1, 2, 4] : [1, 2, 4, 7])

  let guided = Float32Array.from(guides)
  smoothStrands(guided, POINTS, 2)
  if (cut.long) {
    wave(scene, guided)
    besideFace(scene, guided)
  }
  despike(guided, POINTS)
  // how dense the hair is around the root of a guide
  const richness = (g: number) => {
    const r = rootOf[g] * 3
    const [x, y, z] = roots.places.subarray(r, r + 3)
    return hairline.density([x, y, z], [roots.positions[r], roots.positions[r + 1], roots.positions[r + 2]]) * (1 - 0.85 * sideburn(x, y, z))
  }
  // at a thin hairline tight locks would be dark scribbles on the skin
  const locks = gatherLocks(guided, field, lockOf(texture, head.height, cut.long), cut.long ? undefined : richness)
  lowerPeaks(scene, guided, curls ? 0.001 + texture.size * 0.4 : 0.001)
  // locks leave openings between them; where the photo shows hair there, a few loose strands close them
  const before = guided.length / (POINTS * 3)
  if (!curls) {
    for (let i = 0; i < guided.length; i++) guides[i] = guided[i]
    fillGaps(scene, tracer, roots, guides, line, keep, rand, Math.round(extra * 0.7), [1, 2, 3], 0)
    guided = Float32Array.from(guides)
  }
  if (cut.long) besideFace(scene, guided)
  const total = guided.length / (POINTS * 3)
  // guides that led nowhere leave strands for the others
  const each = clamp(Math.ceil(wanted / total), 4, 7)
  const lockOfGuide = Int32Array.from({ length: total }, (_, g) => (g < before ? locks.of[g] : 100000 + g))
  const thick = clamp(head.height / 0.03, 0.15, 1)
  let positions = multiply(guided, POINTS, { each, root: 0.0024, tip: cut.long ? 0.005 : curls ? 0.0014 : 0.0024 * thick, ragged: head.knot ? 0.03 : cut.long ? 0.14 : 0.5, point: free ? 0.45 : 0, frizz: (curls ? 0.0008 : 0.0014) * thick, loose: 0.035 }, rand)
  // tufts have a whole number of hairs, so some are left out evenly to get the number that was asked for
  const chosen = Array.from({ length: total * each }, (_, s) => s).filter((s) => hash(s * 3 + 11) * total * each < wanted)
  const every = positions
  positions = new Float32Array(chosen.length * POINTS * 3)
  chosen.forEach((s, k) => positions.set(every.subarray(s * POINTS * 3, (s + 1) * POINTS * 3), k * POINTS * 3))
  const of = (list: ArrayLike<number>) => Int32Array.from(chosen, (s) => list[Math.floor(s / each)])
  const lock = of(lockOfGuide)
  const spiky = curls && !cut.long
  // the first hairs of a hairline are short; long ones there would lie on the temple as single curls
  if (spiky) chosen.forEach((s, k) => shorten(positions, POINTS, 0.5 + 0.5 * smoothstep(0.1, 0.9, richness(Math.floor(s / each))), k * POINTS * 3))
  if (texture.kind === 'coily') coil(positions, field, texture.size, rand, (s) => richness(Math.floor(chosen[s] / each)))
  const edge = Float32Array.from(chosen, (s) => clamp((locks.edge[Math.floor(s / each)] ?? 0.8) + (rand() - 0.5) * 0.3, 0, 1))
  if (cut.long && !curls) pointed(positions, lock, edge)
  // tied hair lies the way it is led, and long hair where it hangs
  if (!head.knot) evenHeight(positions, head, field, cut.long)
  for (let i = 0; i < positions.length; i += 3) if ((i / 3) % POINTS) field.push(positions, i, 0.0015)
  const count = positions.length / (POINTS * 3)
  return {
    positions,
    spikes: spiky ? SPIKE : 0,
    height: head.knot ? undefined : cut.long ? 'long' : 'short',
    radii: Float32Array.from({ length: count }, () => (cut.long ? 0.000102 : 0.0001) * (0.8 + 0.4 * rand())),
    root: of(rootOf),
    lock,
    edge,
  }
}

/** Metres to the next strand that may stand in for one that found no way. */
const STAND_IN = 0.045

/** Roots whose strands all went astray would leave a bare spot. There strands go the way of the nearest that arrived. */
function closeHoles({ count, positions }: Roots, guides: number[], rootOf: number[], field: BodyField, gap: number): void {
  const row = POINTS * 3
  const arrived = rootOf.length
  const taken = new Set(rootOf)
  const p = new Float32Array(3)
  const own: number[] = []
  const away = (i: number, j: number) => Math.hypot(positions[i * 3] - positions[j * 3], positions[i * 3 + 1] - positions[j * 3 + 1], positions[i * 3 + 2] - positions[j * 3 + 2])
  for (let i = 0; i < count; i++) {
    if (taken.has(i)) continue
    let [best, least] = [-1, STAND_IN]
    for (let g = 0; g < arrived; g++) {
      const d = away(i, rootOf[g])
      if (d < least) [best, least] = [g, d]
    }
    if (best < 0 || least < gap) continue
    const from = best * row
    const off = [0, 1, 2].map((c) => positions[i * 3 + c] - guides[from + c])
    for (let k = 0; k < POINTS; k++) {
      const near = 1 - 0.8 * smoothstep(0, 0.6, k / (POINTS - 1))
      for (let c = 0; c < 3; c++) p[c] = guides[from + k * 3 + c] + off[c] * near
      if (k) field.push(p, 0, Math.min(0.003, k * 0.001))
      own.push(p[0], p[1], p[2])
    }
    rootOf.push(i)
  }
  for (const v of own) guides.push(v)
}

/** Braids of a usual thickness on one head. */
const ROPES = 115
/** How far their lines in the photo are believed. */
const KNOTS = 0.3
/** How far away the root of a hair may lie that is drawn into a braid, in metres. */
const DRAWN = 0.045

/** Lays braids or locs along the guides, in the pose of the photo for their colours and at rest for the avatar. */
function roped(scene: Scene, roots: Roots, guides: Float32Array, rootOf: number[], texture: Texture, seed: number): Growth {
  const { input, field } = scene
  smoothStrands(guides, POINTS, 4)
  besideFace(scene, guides)
  despike(guides, POINTS)
  const levels = hairLevels(input.model, input.rest)
  const settled = BodyField.build(input.model, input.rest)
  const laid = restStrands(levels, guides, POINTS, input.matrices)
  behindBody(scene, guides, laid, settled)
  const kept = keepOutline(scene, { count: rootOf.length, positions: laid }, levels)
  closeBack(scene, poseStrands(levels, laid, POINTS, input.matrices), laid)
  const count = kept.length
  const hung = new Float32Array(count * POINTS * 3)
  kept.forEach((g, k) => hung.set(laid.subarray(g * POINTS * 3, (g + 1) * POINTS * 3), k * POINTS * 3))
  const lengths = Float32Array.from({ length: count }, (_, g) => strandLength(hung, POINTS, g))
  const rope = ropeOf(texture, count, lengths.reduce((a, b) => a + b, 0))
  const tags = Uint16Array.from({ length: count * 3 }, (_, i) => Math.floor(i / 3))
  const weave: number[] = []
  const posed = poseStrands(levels, hung, POINTS, input.matrices)
  // every hair of the scalp is drawn into the braid next to it, so that no bare places are left where braids are far apart
  const near = Int32Array.from({ length: roots.count }, (_, i) => {
    let [best, least] = [-1, DRAWN]
    for (let g = 0; g < count; g++) {
      const d = Math.hypot(...[0, 1, 2].map((c) => roots.positions[i * 3 + c] - posed[g * POINTS * 3 + c]))
      if (d < least) [best, least] = [g, d]
    }
    return best
  })
  const shown = bundle(posed, tags, rope, field, random(seed), { lengths, weave, scalp: { places: roots.positions, of: near } })
  const rest = bundle(hung, tags, rope, settled, random(seed), { lengths, scalp: { places: restStrands(levels, roots.positions.subarray(0, roots.count * 3), 1, input.matrices), of: near } })
  const of = Int32Array.from({ length: shown.count }, (_, s) => shown.roots[s * 3])
  return { positions: shown.positions, rest: rest.positions, radii: shown.radii, root: of.map((g) => rootOf[kept[g]]), lock: of, edge: new Float32Array(shown.count), weave: Float32Array.from(weave) }
}

/** Metres above the brows up to which the temple reaches. */
const TEMPLE = 0.02

/** Metres that a fade needs from its line to full hair, on top of what every hairline needs. */
const SOFT_FADE = 0.01

/** Clipped hair: single short hairs that stand up and lean the way the hair is combed. */
function cropped(scene: Scene, hairline: Hairline, roots: Roots, rand: Random): Growth {
  const { head } = scene
  const { count } = roots
  const positions = new Float32Array(count * POINTS * 3)
  const radii = new Float32Array(count)
  const q: Vec3 = [0, 0, 0]
  const t: Vec3 = [0, 0, 0]
  for (let i = 0; i < count; i++) {
    const p: Vec3 = [roots.positions[i * 3], roots.positions[i * 3 + 1], roots.positions[i * 3 + 2]]
    const n: Vec3 = [roots.normals[i * 3], roots.normals[i * 3 + 1], roots.normals[i * 3 + 2]]
    head.place(p[0], p[1], p[2], q)
    head.fall(q, n, head.comb, t)
    const l = Math.hypot(t[0], t[1], t[2]) || 1
    // the same hairs cover the whole head, seen by the photo or not: skin and strands side by side would show a border.
    // Only the first of them at the hairline are fine, there the skin keeps the picture of the photo.
    const place: Vec3 = [roots.places[i * 3], roots.places[i * 3 + 1], roots.places[i * 3 + 2]]
    // and where it is faded they get fewer, finer and shorter over several centimetres
    const fade = faded(place[0], place[1], place[2])
    const full = smoothstep(0.1, 0.85, lerp(hairline.density(place, p, -SOFT_FADE), hairline.density(place, p), fade))
    const cut = taper(place[0], place[1], place[2]) * (0.55 + 0.45 * fade)
    radii[i] = (0.00004 + 0.00016 * full) * (0.8 + 0.4 * rand()) * cut
    const length = (0.6 + 0.4 * full) * cut * clamp(head.liftAt(q) * 1.25, 0.0018, 0.0065) * (0.65 + 0.5 * rand())
    const lean = [0, 1, 2].map((c) => n[c] * 0.62 + (t[c] / l) * 0.5 + (rand() - 0.5) * 0.55)
    for (let j = 0; j < POINTS; j++) {
      const f = j / (POINTS - 1)
      for (let c = 0; c < 3; c++) positions[(i * POINTS + j) * 3 + c] = p[c] + (lean[c] + (t[c] / l) * 0.18 * f) * length * f
    }
  }
  return {
    positions,
    radii,
    root: Int32Array.from({ length: count }, (_, i) => i),
    lock: Int32Array.from({ length: count }, (_, i) => i),
    edge: new Float32Array(count),
  }
}
