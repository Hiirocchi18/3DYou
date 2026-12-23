/**
 * Grows strands that look like the hair in one photo. Works in the space of the photo's camera and returns
 * strands at rest.
 *
 * Every strand starts on the scalp and is led by four things: the lines visible in the photo, the way the hair is
 * combed (found from the same lines), gravity, and the outer surface of the hair. Space that the photo shows to be
 * empty stays empty. Hair pixels that no strand has reached get strands of their own, traced back to the scalp.
 */
import type { PhotoHairInput, Strands } from '@/avatar/types'
import { samplePlane } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { BodyField } from './field'
import { paintFromPhoto } from './photoColor'
import { PhotoHead } from './photoHead'
import { PhotoHair } from './photoView'
import { hash, random, Scalp, type Random, type Roots } from './scalp'
import { hairLevels, restStrands } from './skin'
import { multiply, orderStrands, POINTS, resample, shuffled, smoothStrands, strandLength } from './strands'
import { beardFromPhoto } from './photoBeard'

export interface PhotoHairOptions {
  /** Strands to aim for. */
  strands?: number
  seed?: number
}

const MAX_STEPS = 220

export interface Scene {
  input: PhotoHairInput
  views: PhotoHair[]
  head: PhotoHead
  field: BodyField
  scalp: Scalp
  /** Metres per pixel of the first view at the head. */
  grain: number
}

/** What the photo tells about the cut as a whole. */
interface Cut {
  /** Hair hangs below the jaw somewhere. */
  long: boolean
  /** Height in camera space at which hidden long hair ends. */
  end: number
  /** Whether long hair lies in front of the shoulder, on the avatar's left (+x) and right. */
  ahead: { left: boolean; right: boolean }
  fringe: number
}

export function strandsFromPhoto(input: PhotoHairInput, options: PhotoHairOptions = {}): { hair: Strands | null; beard: Strands | null } {
  const scalp = new Scalp(input.model)
  const field = BodyField.build(input.model, input.posed)
  const views = [new PhotoHair(input.head, 384), new PhotoHair(input.body, 512)]
  const head = new PhotoHead(input)
  const at = input.posed[881 * 3 + 2]
  const scene: Scene = { input, views, head, field, scalp, grain: -at / views[0].camera.focal }
  return { hair: growHair(scene, options), beard: beardFromPhoto(scene, options.seed ?? 1) }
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
  for (const v of views) v.settle(field, height, nearest)
  const cut = readCut(scene)
  const prior = head.readComb(view, field, cut.fringe)
  view.solveFlow(prior)
  const far = new Float32Array(views[1].size ** 2 * 2)
  for (let i = 1; i < far.length; i += 2) far[i] = 0.7
  views[1].solveFlow(far, 40)

  const rand = random(options.seed ?? 1)
  const wanted = options.strands ?? 48000
  const each = 5
  const tracer = new Tracer(scene, cut)
  const roots = scalp.sample(input.posed, Math.round((wanted * (head.cropped ? 1 : 0.72)) / each), options.seed ?? 1, visibleScalp(scene))
  const guides: number[] = []
  const rootOf: number[] = []
  const line = new Float32Array(MAX_STEPS * 2 * 3)
  const row = new Float32Array(POINTS * 3)
  const keep = (count: number, root: number) => {
    if (count < 3 || strays(scene, line, count)) return
    resample(line, count, POINTS, row, 0)
    for (const v of row) guides.push(v)
    rootOf.push(root)
  }
  for (let i = 0; i < roots.count; i++) keep(trim(scene, line, tracer.down(roots, i, rand, line)), i)
  if (!head.cropped) fillGaps(scene, tracer, roots, guides, line, keep, rand, Math.round((wanted * 0.28) / each))

  const positions = Float32Array.from(guides)
  smoothStrands(positions, POINTS, 2)
  if (cut.long) wave(scene, positions)
  else if (head.height > 0.006) curl(scene, positions)
  const thick = clamp(head.height / 0.03, 0.15, 1)
  const strands = multiply(positions, POINTS, { each, root: head.cropped ? 0.0032 : 0.0022, tip: cut.long ? 0.007 : head.cropped ? 0.0032 : 0.003 * thick, ragged: 0.35, frizz: 0.0014 * thick }, rand)
  for (let i = 0; i < strands.length; i += 3) if ((i / 3) % POINTS) field.push(strands, i, 0.0015)
  const count = strands.length / (POINTS * 3)
  const hair: Strands = { count, points: POINTS, positions: strands, colors: new Uint8Array(count * POINTS * 3), radii: new Float32Array(count), roots: new Uint16Array(count * 3) }
  for (let s = 0; s < count; s++) {
    hair.radii[s] = (cut.long ? 0.00009 : 0.00012) * (0.8 + 0.4 * rand())
    const r = rootOf[Math.floor(s / each)]
    for (let c = 0; c < 3; c++) hair.roots[s * 3 + c] = roots.triangles[r * 3 + c]
  }
  paintFromPhoto(scene, hair, rand)
  hair.positions = restStrands(hairLevels(input.model, input.rest), hair.positions, POINTS, input.matrices)
  const settled = BodyField.build(input.model, input.rest)
  for (let i = 0; i < hair.positions.length; i += 3) if ((i / 3) % POINTS) settled.push(hair.positions, i, 0.0015)
  return orderStrands(hair, shuffled(count))
}

/** Turns short hair with disordered lines into curls, and breaks smoother short hair into uneven locks. */
function curl(scene: Scene, positions: Float32Array): void {
  const { head, field } = scene
  const { mess, height } = head
  const radius = clamp(height * 0.26, 0.0018, 0.0045) * mess
  const n = positions.length / (POINTS * 3)
  const away: Vec3 = [0, 0, 0]
  for (let s = 0; s < n; s++) {
    const a = s * POINTS * 3
    const [x, y, z] = [positions[a], positions[a + 1], positions[a + 2]]
    const length = strandLength(positions, POINTS, s)
    // a lock is about a centimetre wide and leans its own way
    const cell = Math.floor((x + 9) / 0.011) * 7919 + Math.floor((y + 9) / 0.011) * 104729 + Math.floor((z + 9) / 0.011) * 1299709
    const [lean, turn, tight] = [hash(cell) - 0.5, hash(cell + 1) * 6.28, 0.8 + 0.5 * hash(cell + 2)]
    field.away(x, y, z, away)
    // two directions along the skin
    const l = Math.hypot(away[0], away[2]) || 1
    const [ux, uz] = [away[2] / l, -away[0] / l]
    const [wx, wy, wz] = [away[1] * uz, away[2] * ux - away[0] * uz, -away[1] * ux]
    const turns = clamp(length / (6.28 * Math.max(0.0015, radius) * 0.75), 0, 3.2) * tight
    for (let i = 1; i < POINTS; i++) {
      const t = i / (POINTS - 1)
      const o = a + i * 3
      const grow = Math.min(1, t * 2.5) * radius
      const c = Math.cos(turn + t * turns * 6.28) * grow
      const d = Math.sin(turn + t * turns * 6.28) * grow
      const tilt = lean * length * 0.55 * t * t
      positions[o] += ux * (c + tilt) + (away[0] * 0.7 + wx * 0.7) * d
      positions[o + 1] += (away[1] * 0.7 + wy * 0.7) * d
      positions[o + 2] += uz * (c + tilt) + (away[2] * 0.7 + wz * 0.7) * d
      field.push(positions, o, 0.0015)
    }
  }
}

/**
 * Gives hidden long hair the waves of the visible hair: their size and length are measured on the strands that
 * followed the photo.
 */
function wave(scene: Scene, positions: Float32Array): void {
  const { views, field } = scene
  const n = positions.length / (POINTS * 3)
  const smooth = positions.slice()
  smoothStrands(smooth, POINTS, 14)
  const seen = new Float32Array(n)
  const px = [0, 0]
  let size = 0
  let turns = 0
  let metres = 0
  let points = 0
  for (let s = 0; s < n; s++) {
    let before = 0
    for (let i = 1; i < POINTS; i++) {
      const o = (s * POINTS + i) * 3
      const view = views.find((v) => v.project(positions[o], positions[o + 1], positions[o + 2], px) > 0 && v.covers(px[0], px[1]))
      if (!view || samplePlane(view.mask, px[0], px[1]) < 0.5 || -positions[o + 2] > samplePlane(view.depth, px[0], px[1]) + 0.012) continue
      seen[s] += 1 / (POINTS - 1)
      const [dx, dy] = [positions[o] - smooth[o], positions[o + 1] - smooth[o + 1]]
      const side = dx - dy * 0.3
      size += dx * dx + dy * dy
      points++
      metres += Math.hypot(positions[o] - positions[o - 3], positions[o + 1] - positions[o - 2], positions[o + 2] - positions[o - 1])
      if (side * before < 0) turns++
      before = side
    }
  }
  if (points < 500 || !turns) return
  const height = clamp(Math.sqrt(size / points) * 1.4, 0, 0.012)
  const length = clamp((2 * metres) / turns, 0.05, 0.16)
  if (height < 0.0012) return
  for (let s = 0; s < n; s++) {
    if (seen[s] > 0.5) continue
    const a = s * POINTS * 3
    // neighbours swing together because the phase follows the place of the root
    const phase = 6 * Math.sin(positions[a] * 38 + positions[a + 2] * 21) + 4 * Math.sin(positions[a + 1] * 33)
    let along = 0
    for (let i = 1; i < POINTS; i++) {
      const o = a + i * 3
      along += Math.hypot(smooth[o] - smooth[o - 3], smooth[o + 1] - smooth[o - 2], smooth[o + 2] - smooth[o - 1])
      const h = height * (1 - seen[s]) * smoothstep(0.05, 0.16, along)
      const turn = phase + (along / length) * Math.PI * 2
      positions[o] += Math.sin(turn) * h
      positions[o + 2] += Math.cos(turn) * h * 0.8
      field.push(positions, o, 0.002)
    }
  }
}

/**
 * Cuts a path where it would lie in front of something that the photo shows uncovered. Returns the new number of
 * points, 0 when little would be left.
 */
function trim(scene: Scene, line: Float32Array, count: number): number {
  const px = [0, 0]
  let along = 0
  let bare = 0
  let last = count
  let gone = 0
  for (let i = 1; i < count; i++) {
    const [x, y, z] = [line[i * 3], line[i * 3 + 1], line[i * 3 + 2]]
    const step = Math.hypot(x - line[i * 3 - 3], y - line[i * 3 - 2], z - line[i * 3 - 1])
    along += step
    if (along < 0.008) continue
    for (const view of scene.views) {
      const d = view.project(x, y, z, px)
      if (!view.covers(px[0], px[1])) continue
      const front = view.nearest(view.front, px[0], px[1])
      if (samplePlane(view.mask, px[0], px[1]) < 0.2 && samplePlane(view.edge, px[0], px[1]) < (front <= 0 ? -9 : -2.5) && (front <= 0 || front > d - 0.004)) {
        if (!bare) last = i
        bare += step
        gone += step
      } else if (bare < 0.012) bare = 0
      break
    }
    if (bare > 0.012) return along - bare > 0.4 * along && last > 3 ? last : 0
  }
  return gone > along * 0.3 ? 0 : count
}

/** Whether a path leaves the head much further than the hair in the photo does. */
function strays(scene: Scene, line: Float32Array, count: number): boolean {
  const { head, field } = scene
  const q: Vec3 = [0, 0, 0]
  for (let i = 0; i < count; i += 3) {
    const [x, y, z] = [line[i * 3], line[i * 3 + 1], line[i * 3 + 2]]
    const l = head.place(x, y, z, q)
    if (q[1] / l > -0.1 && field.at(x, y, z) > head.liftAt(q) * 1.7 + 0.012) return true
  }
  return false
}

/** Scalp mask: the usual hairline, moved where the photo clearly shows hair or skin. */
function visibleScalp(scene: Scene) {
  const { scalp, views, input, field } = scene
  const [view] = views
  const usual = scalp.hairMask()
  // read the photo once per head vertex and blend across triangles by nearest vertex
  const px = [0, 0]
  const seen = new Float32Array(scalp.average.length / 3).fill(-1)
  const used = new Set(scalp.triangles)
  const n: Vec3 = [0, 0, 0]
  for (const v of used) {
    const [x, y, z] = [input.posed[v * 3], input.posed[v * 3 + 1], input.posed[v * 3 + 2]]
    const d = view.project(x, y, z, px)
    if (!view.covers(px[0], px[1])) continue
    field.away(x, y, z, n)
    const l = Math.hypot(x, y, z)
    const facing = -(n[0] * x + n[1] * y + n[2] * z) / l
    const front = view.nearest(view.front, px[0], px[1])
    if (facing < 0.3 || front <= 0 || front < d - 0.05) continue
    seen[v] = samplePlane(view.mask, px[0], px[1])
  }
  const { average, triangles } = scalp
  const cells: { x: number; y: number; z: number; m: number }[] = []
  for (const v of new Set(triangles)) if (seen[v] >= 0) cells.push({ x: average[v * 3], y: average[v * 3 + 1], z: average[v * 3 + 2], m: seen[v] })
  return (q: Vec3, p: Vec3) => {
    const base = usual(q, p)
    if (!cells.length || q[2] < -0.2) return base
    let sum = 0
    let weight = 0
    for (const c of cells) {
      const d = (c.x - p[0]) ** 2 + (c.y - p[1]) ** 2 + (c.z - p[2]) ** 2
      if (d > 0.0004) continue
      const w = Math.exp(-d / 0.00005)
      sum += w * c.m
      weight += w
    }
    if (weight < 0.05) return base
    const m = sum / weight
    // Hair over the forehead does not grow there, so the photo may only move the line back, and a little forward.
    return base * smoothstep(0.1, 0.5, m)
  }
}

function readCut(scene: Scene): Cut {
  const { views, head, field, input } = scene
  const joints = input.model.joints(input.posed)
  const q: Vec3 = [0, 0, 0]
  const lows: number[] = []
  const ahead = { left: 0, right: 0 }
  let hidden = 0
  let edges = 0
  let forehead = 0
  let covered = 0
  views.forEach((view, k) => {
    const { size, camera, mask, depth, front } = view
    const cell = (joints.head[2] / camera.focal) ** 2
    for (let y = 0; y < size - 3; y++)
      for (let x = 0; x < size; x++) {
        const i = y * size + x
        const m = mask.data[i]
        const d = m > 0.5 ? depth.data[i] : front.data[i]
        if (d <= 0) continue
        const p = [((x + 0.5 - camera.cx) / camera.focal) * d, ((camera.cy - y - 0.5) / camera.focal) * d, -d]
        if (k === 0) {
          const l = head.place(p[0], p[1], p[2], q)
          if (l < 1.5 && q[2] / l > 0.6 && Math.abs(q[0] / l) < 0.45 && q[1] / l > 0.22 && q[1] / l < 0.5) {
            forehead++
            covered += m
          }
        }
        if (m < 0.5) continue
        // the body view only counts below the head view
        if (k === 1 && views[0].project(p[0], p[1], p[2], q) && views[0].covers(q[0], q[1])) continue
        if (p[1] < joints.head[1] - 0.05) {
          lows.push(p[1])
          if (p[1] < joints.neck_01[1] + 0.03 && field.at(p[0], p[1], p[2]) < 0.09 && p[2] > joints.neck_01[2] - 0.02) ahead[p[0] > joints.neck_01[0] ? 'left' : 'right'] += cell
          const under = i + size * 3
          if (mask.data[under] < 0.3) {
            edges++
            if (front.data[under] > 0 && front.data[under] < d - 0.02) hidden++
          }
        }
      }
  })
  lows.sort((a, b) => a - b)
  const long = lows.length > 250
  const lowest = long ? lows[Math.floor(lows.length * 0.03)] : 0
  return {
    long,
    end: lowest - (edges && hidden / edges > 0.35 ? 0.12 : 0),
    ahead: { left: ahead.left > 0.0012, right: ahead.right > 0.0012 },
    fringe: forehead ? covered / forehead : 0,
  }
}

/** Leads single strands through space. */
class Tracer {
  private readonly q: Vec3 = [0, 0, 0]
  private readonly n: Vec3 = [0, 0, 0]
  private readonly t: Vec3 = [0, 0, 0]
  private readonly px = [0, 0]
  private readonly scene: Scene
  readonly cut: Cut
  private readonly shoulder: number

  constructor(scene: Scene, cut: Cut) {
    this.scene = scene
    this.cut = cut
    const joints = scene.input.model.joints(scene.input.posed)
    this.shoulder = joints.neck_01[1] + 0.05
  }

  /** The view that shows a point best; writes its pixel to px. */
  private look(x: number, y: number, z: number): { view: PhotoHair; d: number } | null {
    for (const view of this.scene.views) {
      const d = view.project(x, y, z, this.px)
      if (view.covers(this.px[0], this.px[1])) return { view, d }
    }
    return null
  }

  /** From a root to the tip. Returns the number of points written to `line`. */
  down(roots: Roots, i: number, rand: Random, line: Float32Array): number {
    const { head, field } = this.scene
    const p: Vec3 = [roots.positions[i * 3], roots.positions[i * 3 + 1], roots.positions[i * 3 + 2]]
    const n: Vec3 = [roots.normals[i * 3], roots.normals[i * 3 + 1], roots.normals[i * 3 + 2]]
    head.place(p[0], p[1], p[2], this.q)
    const lift = head.liftAt(this.q)
    const layer = 0.35 + 0.65 * Math.sqrt(rand())
    const length = this.cut.long ? 1.2 : clamp(lift * 2.8 + 0.002, 0.004, 0.16) * (0.7 + 0.5 * rand()) * (0.45 + 0.55 * smoothstep(0.05, 0.6, this.q[1]))
    const exit = clamp(lift / 0.03, 0.1, 1)
    head.fall(this.q, n, head.comb, this.t)
    const l = Math.hypot(this.t[0], this.t[1], this.t[2]) || 1
    const v: Vec3 = [0, 1, 2].map((c) => n[c] * exit + this.t[c] / l) as Vec3
    if (head.cropped) {
      const stub = clamp(lift * 1.4, 0.0025, 0.007) * (0.7 + 0.6 * rand())
      for (let k = 0; k < 6; k++) for (let c = 0; c < 3; c++) line[k * 3 + c] = p[c] + (n[c] * (0.75 - 0.05 * k) + (this.t[c] / l) * (0.35 + 0.07 * k) + (hash(i * 3 + c) - 0.5) * 0.3) * stub * (k / 5)
      return 6
    }
    const start = field.at(p[0], p[1], p[2])
    for (let c = 0; c < 3; c++) p[c] += n[c] * Math.max(0, 0.0004 - start)
    return this.walk(p, v, 1, layer, length, this.cut.end + rand() * rand() * 0.11 - 0.015 + 0.02 * Math.sin(p[0] * 140 + roots.positions[i * 3 + 1] * 60), rand, line, roots.places[i * 3 + 2])
  }

  /** From a visible hair pixel both ways. Returns the number of points, first the scalp end. */
  through(seed: Vec3, roots: Roots, rand: Random, line: Float32Array): { count: number; root: number } {
    const { head } = this.scene
    const up = new Float32Array(MAX_STEPS * 3)
    const back = this.walk([...seed], [0, 0, 0], -1, 1, this.cut.long ? 1 : 0.12, -Infinity, rand, up, 1)
    // nearest root to where the way back ends, preferably above it so that the strand comes out from under others
    const e = (back - 1) * 3
    let root = 0
    let least = Infinity
    for (let k = 0; k < roots.count; k++) {
      const [dx, dy, dz] = [roots.positions[k * 3] - up[e], roots.positions[k * 3 + 1] - up[e + 1], roots.positions[k * 3 + 2] - up[e + 2]]
      const d = dx * dx + dy * dy + dz * dz + (dy < 0 ? 3 * dy * dy : 0)
      if (d < least) {
        least = d
        root = k
      }
    }
    const from: Vec3 = [roots.positions[root * 3], roots.positions[root * 3 + 1], roots.positions[root * 3 + 2]]
    const to: Vec3 = [up[e], up[e + 1], up[e + 2]]
    const reach = Math.sqrt(least)
    // a way back that got lost would need a long detour to the scalp
    if (reach > (this.cut.long ? 0.055 : 0.03)) return { count: 0, root }
    let n = 0
    const put = (x: number, y: number, z: number) => {
      line[n * 3] = x
      line[n * 3 + 1] = y
      line[n * 3 + 2] = z
      n++
    }
    // a bow from the root to the strand, leaving along the way hair falls there
    head.place(from[0], from[1], from[2], this.q)
    const normal: Vec3 = [roots.normals[root * 3], roots.normals[root * 3 + 1], roots.normals[root * 3 + 2]]
    head.fall(this.q, normal, head.comb, this.t)
    const l = Math.hypot(this.t[0], this.t[1], this.t[2]) || 1
    const leave = [0, 1, 2].map((c) => (this.t[c] / l) * 0.35 + normal[c] * 0.3)
    const k = Math.max(0, back - 4) * 3
    const arrive = [0, 1, 2].map((c) => to[c] - up[k + c])
    const m = Math.hypot(arrive[0], arrive[1], arrive[2]) || 1
    const steps = Math.min(40, Math.max(2, Math.ceil(reach / 0.004)))
    for (let s = 0; s < steps; s++) {
      const t = s / steps
      const [a, b, c, d] = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3]
      const at = [0, 1, 2].map((j) => a * from[j] + b * (from[j] + leave[j] * reach) + c * (to[j] + (arrive[j] / m) * reach * 0.35) + d * to[j])
      put(at[0], at[1], at[2])
    }
    for (let j = back - 1; j > 0; j--) put(up[j * 3], up[j * 3 + 1], up[j * 3 + 2])
    const rest = new Float32Array(MAX_STEPS * 3)
    const down = this.walk([...seed], [0, 0, 0], 1, 1, this.cut.long ? 1 : 0.05, -Infinity, rand, rest, 1)
    for (let j = 0; j < down && n < MAX_STEPS * 2; j++) put(rest[j * 3], rest[j * 3 + 1], rest[j * 3 + 2])
    return { count: n, root }
  }

  /**
   * Follows the hair from p. `way` is 1 towards the tip and -1 towards the root. `layer` is the share of the
   * hair's height this strand likes to keep, `end` the height at which a hidden strand stops, `front` tells
   * whether the root lies on the front half of the head.
   */
  private walk(p: Vec3, v: Vec3, way: 1 | -1, layer: number, length: number, end: number, rand: Random, line: Float32Array, front: number): number {
    const { scene, q, n, t, px, cut } = this
    const { head, field } = scene
    const step = cut.long ? 0.006 : clamp(length / 26, 0.0004, 0.004)
    const margin = 0.0015
    const drift = rand() * 6.28
    let count = 0
    let inside = 1
    let travelled = 0
    const point = new Float32Array(3)
    while (count < MAX_STEPS) {
      line[count * 3] = p[0]
      line[count * 3 + 1] = p[1]
      line[count * 3 + 2] = p[2]
      count++
      if (travelled >= length) break
      const h = field.at(p[0], p[1], p[2])
      field.away(p[0], p[1], p[2], n)
      const l = head.place(p[0], p[1], p[2], q)
      const lift = head.liftAt(q)
      const onHead = smoothstep(-0.75, -0.25, q[1] / l) * (1 - smoothstep(1.5, 2, l))
      if (way < 0 && h < 0.004 && l < 1.35 && q[1] > -0.5) break

      // 1. the way hair falls when nothing else is known
      if (onHead > 0) {
        head.fall(q, n, head.comb, t)
        const m = Math.hypot(t[0], t[1], t[2]) || 1
        for (let c = 0; c < 3; c++) t[c] = (t[c] / m) * onHead * way
      } else t[0] = t[1] = t[2] = 0
      t[1] -= (1 - onHead) * way
      if (onHead < 0.5 && p[1] < this.shoulder + 0.06) {
        // hair that reaches the shoulders goes to the front or to the back, not onto them
        const side = p[0] > this.shoulderX() ? cut.ahead.left : cut.ahead.right
        t[2] += (side && front > 0.1 ? 0.35 : -0.5) * way * (1 - onHead)
      }

      // 2. what the photo shows
      const seen = this.look(p[0], p[1], p[2])
      if (seen) {
        const { view, d } = seen
        const [u, w] = px
        const mask = samplePlane(view.mask, u, w)
        const surface = view.nearest(view.front, u, w)
        const covered = surface > 0 && surface < d - 0.008 && mask < 0.4
        if (!covered) {
          const depth = samplePlane(view.depth, u, w)
          const behind = d - depth
          const s = 1 / view.size
          const trust = Math.exp(-((Math.max(0, behind) / 0.018) ** 2)) * smoothstep(0.2, 0.6, mask)
          if (trust > 0.02) {
            const i = Math.min(view.size - 1, w | 0) * view.size + Math.min(view.size - 1, u | 0)
            const fx = view.flow.data[i * 2]
            const fy = view.flow.data[i * 2 + 1]
            const m = Math.hypot(fx, fy)
            if (m > 0.1) {
              const [ax, ay] = [fx / m, fy / m]
              // slope of the measured surface along the line, limited because depth jumps at edges
              const slope = clamp(((samplePlane(view.depth, u + ax * 3, w + ay * 3) - samplePlane(view.depth, u - ax * 3, w - ay * 3)) / 6) * (view.camera.focal / depth), -0.7, 0.7)
              const k = trust * 1.6 * way * Math.min(1, m * 1.5)
              for (let c = 0; c < 3; c++) t[c] *= 1 - 0.75 * trust
              t[0] += ax * k
              t[1] -= ay * k
              t[2] -= slope * k
            }
          }
          // stay behind the visible surface, and near it on the outside
          const deep = behind - (1 - layer) * 0.02
          if (deep < 0) t[2] -= clamp(-deep / 0.006, 0, 2.5)
          else if (trust > 0.3 && layer > 0.8) t[2] += clamp(deep / 0.02, 0, 0.6)
          // come back when leaving the outline
          const e = samplePlane(view.edge, u, w) * s * 384
          inside = e
          if (e < 1.5 && mask < 0.95) {
            const gx = samplePlane(view.edge, u + 2, w) - samplePlane(view.edge, u - 2, w)
            const gy = samplePlane(view.edge, u, w + 2) - samplePlane(view.edge, u, w - 2)
            const g = Math.hypot(gx, gy) || 1
            const k = clamp((1.5 - e) / 4, 0, 1.6)
            t[0] += (gx / g) * k
            t[1] -= (gy / g) * k
          }
          if (way > 0 && e < -3 && cut.long && p[1] < this.shoulder + 0.12) break
          if (way > 0 && e < -4 && !cut.long && travelled > length * 0.3) break
          if (way < 0 && e < -5) break
        } else inside = 1
      }

      // 3. the outer surface of the hair
      if (onHead > 0) {
        const goal = way > 0 ? lift * layer * (1 - Math.exp(-(travelled + 0.004) / clamp(lift, 0.004, 0.03))) : Math.max(0, h - 0.004)
        const k = clamp((goal - h) / Math.max(0.003, lift * 0.3), -1.2, 1.2) * onHead
        for (let c = 0; c < 3; c++) t[c] += n[c] * k
      }
      // 4. a little life of its own
      const wander = 0.06
      t[0] += Math.sin(drift + travelled * 55) * wander
      t[2] += Math.cos(drift * 1.7 + travelled * 43) * wander

      const keep = count === 1 && way < 0 ? 0 : cut.long ? 1.5 : 2.2
      let size = 0
      for (let c = 0; c < 3; c++) {
        v[c] = v[c] * keep + t[c]
        size += v[c] * v[c]
      }
      size = Math.sqrt(size) || 1
      for (let c = 0; c < 3; c++) {
        v[c] /= size
        point[c] = p[c] + v[c] * step
      }
      field.push(point, 0, Math.min(margin, 0.0004 + travelled * 0.2))
      for (let c = 0; c < 3; c++) p[c] = point[c]
      travelled += step
      // a natural edge is a shallow bow, lower in the middle
      if (cut.long && travelled > 0.03 && p[1] < end + 2.2 * (p[0] - this.shoulderX()) ** 2) break
    }
    void inside
    return count
  }

  private shoulderX(): number {
    return this.scene.head.skull.center[0] + this.neckX
  }
  private get neckX(): number {
    return this.neck ??= this.scene.input.model.joints(this.scene.input.posed).neck_01[0]
  }
  private neck: number | undefined
}

/** Finds hair pixels that no strand covers and grows strands through them. */
function fillGaps(scene: Scene, tracer: Tracer, roots: Roots, guides: number[], line: Float32Array, keep: (count: number, root: number) => void, rand: Random, most: number): void {
  const px = [0, 0]
  let budget = most
  for (const [k, view] of scene.views.entries()) {
    const { size, mask, depth, camera } = view
    const paint = new Float32Array(size * size)
    // one tuft paints a disc of about its own width
    const brush = Math.max(1, Math.round((0.0014 * camera.focal) / depthOf(scene)))
    const draw = (from: number) => {
      for (let s = from; s < guides.length / (POINTS * 3); s++)
        for (let j = 1; j < POINTS; j++) {
          const a = (s * POINTS + j) * 3
          const da = view.project(guides[a], guides[a + 1], guides[a + 2], px)
          const [ax, ay] = px
          view.project(guides[a - 3], guides[a - 2], guides[a - 1], px)
          if (!view.covers(ax, ay, 1) || da > samplePlane(depth, ax, ay) + 0.03) continue
          const m = Math.max(1, Math.ceil(Math.hypot(px[0] - ax, px[1] - ay)))
          for (let e = 0; e < m; e++) {
            const x = Math.round(ax + ((px[0] - ax) * e) / m)
            const y = Math.round(ay + ((px[1] - ay) * e) / m)
            for (let dy = -brush; dy <= brush; dy++) for (let dx = -brush; dx <= brush; dx++) if (view.covers(x + dx, y + dy, 0)) paint[(y + dy) * size + x + dx] += 1
          }
        }
    }
    draw(0)
    const order = shuffled(size * size, 5)
    for (const goal of [1, 2, 4]) {
      for (const i of order) {
        if (budget <= 0) return
        if (mask.data[i] < 0.5 || paint[i] >= goal) continue
        const x = i % size
        const y = (i - x) / size
        const d = depth.data[i]
        const seed: Vec3 = [((x + 0.5 - camera.cx) / camera.focal) * d, ((camera.cy - y - 0.5) / camera.focal) * d, -d - 0.002 * rand()]
        if (k === 1) {
          scene.views[0].project(seed[0], seed[1], seed[2], px)
          if (scene.views[0].covers(px[0], px[1])) continue
        }
        const before = guides.length / (POINTS * 3)
        const { count, root } = tracer.through(seed, roots, rand, line)
        keep(trim(scene, line, count), root)
        draw(before)
        budget--
      }
    }
  }
}


const depthOf = (scene: Scene) => -scene.input.posed[881 * 3 + 2]

export { strandLength }
