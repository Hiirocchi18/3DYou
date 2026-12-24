/**
 * Last look at the strands of a photo, one by one. Tufts are laid out as a whole, so some of their hairs start outside the
 * hairline or hang over skin that the photo shows bare. The border of the hair is what a person is recognised by: there
 * hairs get fewer, finer and shorter, and none covers what the photo shows uncovered.
 */
import { samplePlane } from '@/core/image'
import type { PhotoHair } from './photoView'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { Growth, Scene } from './fromPhoto'
import type { Hairline } from './hairline'
import { hash, MARK, type Random, type Roots } from './scalp'
import { POINTS, shorten, shuffled, strandLength } from './strands'

/** Share of the hairs that may fly over the outline, and how far. */
const FLY = 0.035
const FAR = 0.009

export function finish(scene: Scene, hairline: Hairline, roots: Roots, growth: Growth, rand: Random, most: number): void {
  const { positions, radii, root } = growth
  const { head } = scene
  const row = POINTS * 3
  const p: Vec3 = [0, 0, 0]
  const kept: number[] = []
  tuckIn(scene, positions)
  for (let s = 0; s < radii.length; s++) {
    const o = s * row
    for (let c = 0; c < 3; c++) p[c] = positions[o + c]
    const r = root[s] * 3
    // roots vary by a few millimetres, never on a line
    const full = hairline.density(roots.places.subarray(r, r + 3), p, (rand() - 0.5) * 0.006)
    if (full < 0.6 && rand() > full * 1.6 + 0.03) continue
    const length = strandLength(positions, POINTS, s)
    const fine = smoothstep(0, 0.9, full)
    radii[s] *= 0.45 + 0.55 * fine
    if (length < 0.12) shorten(positions, POINTS, 0.4 + 0.6 * fine, o)
    const free = bareFrom(scene, positions, o, rand() < FLY ? FAR * rand() : 0.0022 + 0.0015 * rand())
    if (free < 0.3) continue
    shorten(positions, POINTS, free, o)
    kept.push(s)
  }
  pick(growth, kept, [])
  overClothes(scene, growth)
  thicken(scene, growth, most, rand)
  if (head.height > 0.012) flyaway(scene, growth, rand)
}

/** Metres that hair may stand over the outline of the photo, and most that it is brought back. */
const OVER = 0.001
const BACK = 0.02

/** The outline of the hair is that of the photo: what stands out against the background goes back inside, a strand as a whole. */
function tuckIn({ views, field }: Scene, positions: Float32Array): void {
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
      const out = -samplePlane(view.edge, px[0], px[1]) * pixel - OVER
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
const LOOSE = 0.008
const WISPS = 0.05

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
    const far = Math.min(0.022, length * 0.16) * (0.2 + own(2) ** 2)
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
function pick(growth: Growth, kept: number[], added: { of: number; way: Float32Array }[]): void {
  const row = POINTS * 3
  const { positions } = growth
  const all = [...kept, ...added.map((a) => a.of)]
  const next = new Float32Array(all.length * row)
  kept.forEach((s, k) => next.set(positions.subarray(s * row, (s + 1) * row), k * row))
  added.forEach(({ way }, k) => next.set(way, (kept.length + k) * row))
  growth.positions = next
  growth.radii = Float32Array.from(all, (s) => growth.radii[s])
  growth.root = Int32Array.from(all, (s) => growth.root[s])
  growth.lock = Int32Array.from(all, (s) => growth.lock[s])
  growth.edge = Float32Array.from(all, (s) => growth.edge[s])
}

/**
 * Hair that the photo shows beside the face may lie anywhere along its ray, and hair on the hidden cheek is a guess. Left
 * there it would cross the face when the avatar turns, so both go back to where long hair hangs, at the ear. What the photo
 * shows in front of the face stays.
 */
export function besideFace({ head, field, input, views }: Scene, positions: Float32Array): void {
  const { posed } = input
  const { axes, skull } = head
  const [q, p, n]: Vec3[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  const px = [0, 0]
  head.place(posed[MARK.ear * 3], posed[MARK.ear * 3 + 1], posed[MARK.ear * 3 + 2], q)
  const ear = q[2]
  const move = new Float32Array(POINTS * 3)
  // from the temple down the border runs to the ear
  const beyond = () => (q[1] > 0.45 ? 0 : q[2] - ear - 0.75 * smoothstep(0.02, 0.45, q[1]))
  for (let o = 0; o < positions.length; o += POINTS * 3) {
    let any = false
    move.fill(0)
    for (let i = 2; i < POINTS; i++) {
      const a = o + i * 3
      const [x, y, z] = [positions[a], positions[a + 1], positions[a + 2]]
      head.place(x, y, z, q)
      const over = beyond()
      if (over <= 0) continue
      const d = views[0].project(x, y, z, px)
      const front = views[0].covers(px[0], px[1]) ? views[0].nearest(views[0].front, px[0], px[1]) : 0
      const hidden = front > 0 && samplePlane(views[0].mask, px[0], px[1]) < 0.5 && d > front + 0.004
      for (let c = 0; c < 3; c++) p[c] = positions[a + c]
      if (hidden) {
        for (let c = 0; c < 3; c++) p[c] -= axes[2][c] * over * skull.radii[2]
        const inside = 0.004 - field.at(p[0], p[1], p[2])
        field.away(p[0], p[1], p[2], n)
        if (inside > 0) for (let c = 0; c < 3; c++) p[c] += n[c] * inside
      } else {
        const far = Math.hypot(x, y, z)
        for (let step = 1; step <= 22; step++) {
          const k = 1 + (step * 0.005) / far
          if (field.at(x * k, y * k, z * k) < 0.002) break
          p[0] = x * k
          p[1] = y * k
          p[2] = z * k
          head.place(p[0], p[1], p[2], q)
          if (beyond() <= 0) break
        }
      }
      for (let c = 0; c < 3; c++) move[i * 3 + c] = p[c] - positions[a + c]
      any = true
    }
    if (!any) continue
    for (let round = 0; round < 3; round++) for (let i = 3; i < POINTS * 3; i++) move[i] = (move[i - 3] + 2 * move[i] + move[i + 3 < POINTS * 3 ? i + 3 : i]) / 4
    for (let i = 3; i < POINTS * 3; i++) positions[o + i] += move[i]
  }
}

/** Hair that the photo shows in front of a collar or a scarf lies on it, however thick that is. */
function overClothes({ views, input }: Scene, { positions, lock }: Growth): void {
  const px = [0, 0]
  const top = input.model.joints(input.posed).neck_01[1] + 0.07
  const need = new Float32Array(POINTS)
  for (let s = 0; s < lock.length; s++) {
    const o = s * POINTS * 3
    if (positions[o + (POINTS - 1) * 3 + 1] > top) continue
    let any = false
    for (let i = 0; i < POINTS; i++) {
      need[i] = 0
      const [x, y, z] = [positions[o + i * 3], positions[o + i * 3 + 1], positions[o + i * 3 + 2]]
      if (y > top) continue
      const view = views.find((v) => v.project(x, y, z, px) > 0 && v.covers(px[0], px[1]))
      if (!view || samplePlane(view.mask, px[0], px[1]) < 0.5) continue
      const front = view.nearest(view.front, px[0], px[1])
      const over = -z - (front - 0.005 - 0.008 * hash(lock[s] * 3 + 1))
      if (front <= 0 || over <= 0 || over > 0.07) continue
      need[i] = over
      any = true
    }
    if (!any) continue
    // a strand comes forward as a whole, not point by point
    for (let round = 0; round < 3; round++) for (let i = 1; i < POINTS; i++) need[i] = Math.max(need[i] * 0.8, (need[i - 1] + need[i] + need[Math.min(POINTS - 1, i + 1)]) / 3)
    for (let i = 1; i < POINTS; i++) {
      const k = 1 - need[i] / -positions[o + i * 3 + 2]
      for (let c = 0; c < 3; c++) positions[o + i * 3 + c] *= k
    }
  }
}

/** Layers of hair that let no light through, and how far behind the outside of the hair they may lie. */
const FULL = 4.5
const DEEP = 0.022

/** Closes places where the photo shows hair and light would still fall through: strands beside them get neighbours. */
function thicken(scene: Scene, growth: Growth, most: number, rand: Random): void {
  const { views, field } = scene
  const { positions, radii } = growth
  const count = radii.length
  const row = POINTS * 3
  const added: { of: number; way: Float32Array }[] = []
  const px = [0, 0]
  const wider = new Float32Array(most).fill(1)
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
    for (const goal of [0.8, 1.8, 3])
      for (const j of shuffled(size * size, 9)) {
        if (count + added.length >= most) break
        if (cover[j] >= goal || mask.data[j] < 0.7 || edge.data[j] < 1) continue
        const [x, y] = [j % size, Math.floor(j / size)]
        const d = view.depth.data[j]
        const p: Vec3 = [((x + 0.5 - camera.cx) / camera.focal) * d, ((camera.cy - y - 0.5) / camera.focal) * d, -d]
        // at the skin the undercoat and the skin itself close them
        if (field.at(p[0], p[1], p[2]) < 0.005) continue
        if (k && views[0].project(p[0], p[1], p[2], px) && views[0].covers(px[0], px[1])) continue
        const s = nearby(view, who, x, y)
        if (s < 0) continue
        const way = neighbour(view, positions.subarray(s * row, (s + 1) * row), x + 0.5, y + 0.5, rand)
        if (!way) continue
        added.push({ of: s, way })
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
  if (added.length) pick(growth, Array.from({ length: count }, (_, s) => s), added)
  for (let s = 0; s < growth.radii.length; s++) growth.radii[s] *= wider[s]
}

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
        if (front > 0 || field.at(x, y, z) > 0.02 || head.place(x, y, z, q) > 1.6 || q[1] < 0) return (i - 0.5) / (POINTS - 1)
      }
      break
    }
  }
  return 1
}
