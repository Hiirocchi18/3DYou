/**
 * Last look at the strands of a photo, one by one. Tufts are laid out as a whole, so some of their hairs start outside the
 * hairline or hang over skin that the photo shows bare. The border of the hair is what a person is recognised by: there
 * hairs get fewer, finer and shorter, and none covers what the photo shows uncovered.
 */
import { samplePlane, type Plane } from '@/core/image'
import type { PhotoHair } from './photoView'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { beforeEar } from './besideFace'
import type { Growth, Scene } from './fromPhoto'
import type { Hairline } from './hairline'
import { hash, onScalp, taper, type Random, type Roots } from './scalp'
import { POINTS, shorten, shuffled, strandLength } from './strands'

/** Share of the hairs that may fly over the outline, and how far. */
const FLY = 0.035
const FAR = 0.009

/** Metres by which long hairs that end at the same line differ. */
const UNEVEN = 0.035

export function finish(scene: Scene, hairline: Hairline, roots: Roots, growth: Growth, rand: Random, most: number): void {
  const { positions, radii, root, spikes = 0 } = growth
  const { head } = scene
  const row = POINTS * 3
  const p: Vec3 = [0, 0, 0]
  const kept: number[] = []
  tuckIn(scene, positions, spikes)
  for (let s = 0; s < radii.length; s++) {
    const o = s * row
    for (let c = 0; c < 3; c++) p[c] = positions[o + c]
    const r = root[s] * 3
    // roots vary by a few millimetres, never on a line
    const full = hairline.density(roots.places.subarray(r, r + 3), p, (rand() - 0.5) * 0.006)
    if (full < 0.6 && rand() > full * 1.6 + 0.03) continue
    const length = strandLength(positions, POINTS, s)
    // short hairs before the ear are a guess on the cheek that the photo does not show, and long ones would cross it
    if (length > 0.05 && !head.knot && beforeEar(scene, p)) continue
    const fine = smoothstep(0, 0.9, full)
    radii[s] *= 0.45 + 0.55 * fine
    if (length < 0.12) {
      const cut = hairline.unknown(p) ? taper(roots.places[r], roots.places[r + 1], roots.places[r + 2]) : 1
      shorten(positions, POINTS, (0.4 + 0.6 * fine) * cut, o)
      radii[s] *= 0.4 + 0.6 * cut
    }
    let free = bareFrom(scene, positions, o, spikes + (rand() < FLY ? FAR * rand() : 0.0022 + 0.0015 * rand()))
    if (free < 0.3) continue
    // ends that all stop at one line look like a brush
    if (free < 1 && length > 0.12) free -= Math.min(0.1, UNEVEN / length) * rand() ** 2
    shorten(positions, POINTS, free, o)
    kept.push(s)
  }
  pick(growth, kept, [])
  thicken(scene, growth, most, rand)
  if (head.height > 0.012) flyaway(scene, growth, rand)
}

/** Metres that hair may stand over the outline of the photo, and most that it is brought back. */
const OVER = 0.001
const BACK = 0.02

/** The outline of the hair is that of the photo: what stands out against the background goes back inside, a strand as a whole. */
function tuckIn({ views, field }: Scene, positions: Float32Array, spikes: number): void {
  const px = [0, 0]
  const move = new Float32Array(POINTS * 3)
  for (let o = 0; o < positions.length; o += POINTS * 3) {
    let any = false
    move.fill(0)
    for (let i = 1; i < POINTS; i++) {
      const a = o + i * 3
      const [x, y, z] = [positions[a], positions[a + 1], positions[a + 2]]
      const view = views.find((v) => v.project(x, y, z, px) > 0 && v.covers(px[0], px[1], 6))
      // beside something else the photo does not tell where the hair ends
      if (!view || view.nearest(view.front, px[0], px[1]) > 0) continue
      const pixel = -z / view.camera.focal
      const out = -samplePlane(view.edge, px[0], px[1]) * pixel - OVER - spikes
      if (out <= 0 || out > BACK) continue
      const gx = samplePlane(view.edge, px[0] + 2, px[1]) - samplePlane(view.edge, px[0] - 2, px[1])
      const gy = samplePlane(view.edge, px[0], px[1] - 2) - samplePlane(view.edge, px[0], px[1] + 2)
      const l = Math.hypot(gx, gy)
      if (l < 1.5) continue
      move[i * 3] = (gx / l) * out
      move[i * 3 + 1] = (gy / l) * out
      any = true
    }
    if (!any) continue
    for (let round = 0; round < 3; round++) for (let i = 3; i < POINTS * 3; i++) move[i] = (move[i - 3] + 2 * move[i] + move[i + 3 < POINTS * 3 ? i + 3 : i]) / 4
    for (let i = 3; i < POINTS * 3; i++) positions[o + i] += move[i]
    for (let i = 1; i < POINTS; i++) field.push(positions, o + i * 3, 0.0015)
  }
}

/** Share of single hairs and of whole wisps that leave the outline. */
const LOOSE = 0.005
const WISPS = 0.02
/** Metres they come away from it at most. Further out nothing connects them with the hair, and from afar they look like dots. */
const MOST_FLY = 0.006

/** A photo keeps single hairs that stand off the outline, which the measured outline has lost. Without them hair looks cut out. */
function flyaway(scene: Scene, growth: Growth, rand: Random): void {
  const { views } = scene
  const { positions, radii, lock } = growth
  const px = [0, 0]
  for (let s = 0; s < radii.length; s++) {
    const wisp = hash(lock[s] * 7 + 5) < WISPS
    // a few hairs of a wisp stay behind
    if (rand() > (wisp ? 0.6 : LOOSE)) continue
    const own = (n: number) => (wisp ? hash(lock[s] * 13 + n) * 0.85 + 0.15 * rand() : rand())
    const o = s * POINTS * 3
    const at = Math.floor(POINTS * (0.45 + 0.5 * own(1)))
    const a = o + at * 3
    const d = views[0].project(positions[a], positions[a + 1], positions[a + 2], px)
    const view = views[0].covers(px[0], px[1], 4) ? views[0] : views[1]
    if (view !== views[0]) view.project(positions[a], positions[a + 1], positions[a + 2], px)
    if (!view.covers(px[0], px[1], 4)) continue
    const { edge } = view
    const pixel = d / view.camera.focal
    const inside = samplePlane(edge, px[0], px[1]) * pixel
    if (inside > 0.007 || inside < -0.004) continue
    const gx = samplePlane(edge, px[0] - 3, px[1]) - samplePlane(edge, px[0] + 3, px[1])
    const gy = samplePlane(edge, px[0], px[1] + 3) - samplePlane(edge, px[0], px[1] - 3)
    const l = Math.hypot(gx, gy)
    // only against the background, never over the face or the clothes
    if (l < 3 || view.nearest(view.front, px[0] + (gx / l) * 6, px[1] - (gy / l) * 6) > 0) continue
    const length = strandLength(positions, POINTS, s)
    const far = Math.min(MOST_FLY, length * 0.1) * (0.2 + own(2) ** 2)
    const [phase, turns] = [own(3) * 6.28, 3 + 5 * own(4)]
    const rise = length < 0.12 ? far * 0.4 * own(5) : 0
    for (let i = 1; i < POINTS; i++) {
      const t = i / (POINTS - 1)
      const out = far * t * t + Math.sin(phase + t * turns) * far * 0.3 * smoothstep(0, 0.4, t)
      positions[o + i * 3] += (gx / l) * out
      positions[o + i * 3 + 1] += (gy / l) * out + rise * t
      positions[o + i * 3 + 2] += Math.cos(phase + t * turns) * far * 0.4 * t
    }
    if (!wisp) radii[s] *= 0.7
  }
}

/** Keeps some strands and adds others: copies of strands on ways of their own. */
export function pick(growth: Growth, kept: number[], added: { of: number; way: Float32Array }[]): void {
  const row = POINTS * 3
  const { positions } = growth
  const all = [...kept, ...added.map((a) => a.of)]
  const next = new Float32Array(all.length * row)
  kept.forEach((s, k) => next.set(positions.subarray(s * row, (s + 1) * row), k * row))
  added.forEach(({ way }, k) => next.set(way, (kept.length + k) * row))
  growth.positions = next
  growth.from = added.map((a) => a.of)
  growth.radii = Float32Array.from(all, (s) => growth.radii[s])
  growth.root = Int32Array.from(all, (s) => growth.root[s])
  growth.lock = Int32Array.from(all, (s) => growth.lock[s])
  growth.edge = Float32Array.from(all, (s) => growth.edge[s])
}

/** Layers of hair that let no light through, and how far behind the outside of the hair they may lie. */
const FULL = 4.5
const DEEP = 0.022

/** Strands that may be added beyond the number asked for. As many others leave again where hair is crowded. */
const EXTRA = 0.35

/**
 * Closes places where the photo shows hair, or that are `needed`, and light would still fall through: strands beside them get
 * neighbours. Hair at the outline has only air behind it and needs them most. Returns which of the strands that were there stay.
 */
export function thicken(scene: Scene, growth: Growth, most: number, rand: Random, needed?: Plane[]): number[] {
  const { views, field } = scene
  const { positions, radii } = growth
  const count = radii.length
  const row = POINTS * 3
  const added: { of: number; way: Float32Array }[] = []
  const px = [0, 0]
  const limit = Math.max(count, Math.round(most * (1 + EXTRA)))
  const wider = new Float32Array(limit).fill(1)
  const company = new Uint8Array(count)
  for (const [k, view] of views.entries()) {
    const { size, mask, edge, camera } = view
    const cover = new Float32Array(size * size)
    const who = new Int32Array(size * size).fill(-1)
    const draw = (way: Float32Array, s: number) => {
      for (let i = 1; i < POINTS; i++) {
        const a = i * 3
        const d = view.project(way[a], way[a + 1], way[a + 2], px)
        const [ax, ay] = px
        view.project(way[a - 3], way[a - 2], way[a - 1], px)
        if (!view.covers(ax, ay, 1) || !view.covers(px[0], px[1], 1) || d > samplePlane(view.depth, ax, ay) + DEEP) continue
        const m = Math.max(1, Math.ceil(Math.hypot(px[0] - ax, px[1] - ay)))
        const wide = (2 * radii[s] * camera.focal * Math.min(1, ((POINTS - i) / POINTS) * 3)) / d
        for (let e = 0; e < m; e++) {
          const j = Math.floor(ay + ((px[1] - ay) * e) / m) * size + Math.floor(ax + ((px[0] - ax) * e) / m)
          cover[j] += wide
          who[j] = s
        }
      }
    }
    for (let s = 0; s < count; s++) draw(positions.subarray(s * row, (s + 1) * row), s)
    for (const { of, way } of added) draw(way, of)
    for (const goal of [0.8, 1.8, 3, FULL])
      for (const j of shuffled(size * size, 9)) {
        if (count + added.length >= limit) break
        if (cover[j] >= goal || (needed ? !needed[k].data[j] : mask.data[j] < 0.7 || edge.data[j] < 1)) continue
        const [x, y] = [j % size, Math.floor(j / size)]
        const d = view.depth.data[j]
        const p: Vec3 = [((x + 0.5 - camera.cx) / camera.focal) * d, ((camera.cy - y - 0.5) / camera.focal) * d, -d]
        // at the skin the undercoat and the skin itself close them
        if (field.at(p[0], p[1], p[2]) < 0.005) continue
        if (k && views[0].project(p[0], p[1], p[2], px) && views[0].covers(px[0], px[1])) continue
        const s = nearby(view, who, x, y)
        // a single short strand must not become a thick tuft of its own
        if (s < 0 || company[s] >= COMPANY) continue
        const way = neighbour(view, positions.subarray(s * row, (s + 1) * row), x + 0.5, y + 0.5, rand)
        if (!way) continue
        added.push({ of: s, way })
        company[s]++
        draw(way, s)
      }
    // what is still thin after that gets broader hairs
    const broaden = (way: Float32Array, s: number) => {
      let sum = 0
      let seen = 0
      for (let i = 2; i < POINTS - 1; i++) {
        const d = view.project(way[i * 3], way[i * 3 + 1], way[i * 3 + 2], px)
        const j = Math.floor(px[1]) * size + Math.floor(px[0])
        if (!view.covers(px[0], px[1], 1) || mask.data[j] < 0.7 || edge.data[j] < 1.5 || d > view.depth.data[j] + DEEP) continue
        sum += clamp(FULL / Math.max(0.1, cover[j]), 1, 2.4)
        seen++
      }
      if (seen > 4) wider[s] = Math.max(wider[s], sum / seen)
    }
    for (let s = 0; s < count; s++) broaden(positions.subarray(s * row, (s + 1) * row), s)
    added.forEach(({ way }, i) => broaden(way, count + i))
  }
  for (let s = 0; s < count; s++) radii[s] *= wider[s]
  const stay = leastCrowded(positions, count, added.map((a) => a.way), Math.min(count, most - added.length))
  pick(growth, stay, added)
  for (let k = 0; k < added.length; k++) growth.radii[stay.length + k] *= wider[count + k] / wider[added[k].of]
  return stay
}

/** Neighbours that one strand may get at most. */
const COMPANY = 16

/** Metres of a cell in which strands are counted. */
const CELL = 0.008

/**
 * Picks `goal` of the first `count` strands. Those go that run through crowded hair on their whole way, evenly, so that the densest
 * parts all end up equally dense and nobody sees that some are missing.
 */
export function leastCrowded(positions: Float32Array, count: number, others: readonly Float32Array[], goal: number): number[] {
  const all = Array.from({ length: count }, (_, s) => s)
  if (goal >= count) return all
  const cells = new Map<number, number>()
  const cell = (p: Float32Array, o: number) => (Math.floor(p[o] / CELL) + 512) * 1048576 + (Math.floor(p[o + 1] / CELL) + 512) * 1024 + Math.floor(p[o + 2] / CELL) + 512
  const visit = (p: Float32Array, o: number) => {
    // metres of hair per cell, because points of short hair are closer together
    for (let i = 1; i < POINTS; i++) {
      const a = o + i * 3
      const at = cell(p, a)
      cells.set(at, (cells.get(at) ?? 0) + Math.hypot(p[a] - p[a - 3], p[a + 1] - p[a - 2], p[a + 2] - p[a - 1]))
    }
  }
  for (const s of all) visit(positions, s * POINTS * 3)
  for (const way of others) visit(way, 0)
  const ways = new Float32Array(POINTS - 1)
  const crowd = all.map((s) => {
    for (let i = 1; i < POINTS; i++) ways[i - 1] = cells.get(cell(positions, (s * POINTS + i) * 3)) ?? 0
    return ways.sort()[3]
  })
  let [low, high] = [0, Math.max(...sample(crowd))]
  const share = (s: number, level: number) => Math.min(1, level / Math.max(1e-6, crowd[s]))
  for (let round = 0; round < 24; round++) {
    const level = (low + high) / 2
    let sum = 0
    for (const s of all) sum += share(s, level)
    if (sum > goal) high = level
    else low = level
  }
  return all.filter((s) => hash(s * 5 + 3) < share(s, low))
}

/** Enough of a long list to know its largest value about. */
const sample = (list: number[]): number[] => list.filter((_, i) => i % (1 + Math.floor(list.length / 5000)) === 0)

function nearby({ size }: PhotoHair, who: Int32Array, x: number, y: number): number {
  for (let r = 0; r < 7; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || x + dx < 0 || y + dy < 0 || x + dx >= size || y + dy >= size) continue
        const s = who[(y + dy) * size + x + dx]
        if (s >= 0) return s
      }
  return -1
}

/** The same way moved sideways so that it passes through a pixel, from a root that stays. */
function neighbour(view: PhotoHair, way: Float32Array, x: number, y: number, rand: Random): Float32Array | null {
  const px = [0, 0]
  let [at, least, mx, my] = [0, Infinity, 0, 0]
  for (let i = 1; i < POINTS; i++) {
    const d = view.project(way[i * 3], way[i * 3 + 1], way[i * 3 + 2], px)
    const far = Math.hypot(px[0] - x, px[1] - y)
    if (far < least) [at, least, mx, my] = [i, far, ((x - px[0]) * d) / view.camera.focal, ((px[1] - y) * d) / view.camera.focal]
  }
  if (Math.hypot(mx, my) > 0.02) return null
  const out = way.slice()
  const deep = (rand() - 0.3) * 0.004
  for (let i = 1; i < POINTS; i++) {
    const k = smoothstep(0, Math.max(1, at * 0.8), i)
    out[i * 3] += mx * k
    out[i * 3 + 1] += my * k
    out[i * 3 + 2] -= deep * k
  }
  return out
}

/** Share of a strand after which it lies in front of something that the photo shows without hair. `far` in metres. */
function bareFrom({ views, grain, head, field }: Scene, positions: Float32Array, o: number, far: number): number {
  const px = [0, 0]
  const [q, n]: Vec3[] = [[0, 0, 0], [0, 0, 0]]
  for (let i = 1; i < POINTS; i++) {
    const [x, y, z] = [positions[o + i * 3], positions[o + i * 3 + 1], positions[o + i * 3 + 2]]
    for (const view of views) {
      const d = view.project(x, y, z, px)
      if (!view.covers(px[0], px[1])) continue
      const front = view.nearest(view.front, px[0], px[1])
      if (front > 0 && front < d - 0.004) {
        // skin that turns to the camera is seen, even where the measured distance says otherwise by a little
        if (front < d - 0.05 || field.at(x, y, z) > 0.02) break
        field.away(x, y, z, n)
        if (n[0] * x + n[1] * y + n[2] * z > -0.35 * Math.hypot(x, y, z)) break
      }
      const pixel = view === views[0] ? grain : d / view.camera.focal
      if (samplePlane(view.mask, px[0], px[1]) < 0.3 && samplePlane(view.edge, px[0], px[1]) * pixel < -far) {
        // where the head itself is a little wider than in the photo its hair stays
        if (onScalp(head, field, x, y, z, q)) break
        if (front > 0 || field.at(x, y, z) > 0.02 || head.place(x, y, z, q) > 1.6 || q[1] < 0) return (i - 0.5) / (POINTS - 1)
      }
      break
    }
  }
  return 1
}
