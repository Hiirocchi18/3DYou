/**
 * The border of the hair. Whatever came out of the outline of the photo on the way here was moved back to it, and hair that is
 * combed along the forehead runs along the hairline. So dozens of strands end up on one line, which looks like a contour somebody
 * has drawn, hard as that of a helmet. In a photo hair gets thinner towards its border: within a millimetre or two against the
 * background, and within a centimetre where it grows out of the skin. As many strands as that takes stay there, each at a depth
 * of its own that changes along its way, and the others lie further in. Then single hairs come out.
 */
import { gaussianBlur, plane, samplePlane, type Plane } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import type { Scene } from './fromPhoto'
import type { PhotoHair } from './photoView'
import { hash } from './scalp'
import { POINTS, shorten, strandLength } from './strands'

/** Layers of hair at the border itself, metres over which they become 2.7 times as many, and most that a strand is moved for it. */
interface Thinning {
  layers: number
  over: number
  most: number
}
const SKY: Thinning = { layers: 1.1, over: 0.0009, most: 0.006 }
/** Hair that lies over a cheek or behind an ear: skin that comes out beside an ear would look like a gap. */
const FACE: Thinning = { layers: 0.8, over: 0.0013, most: 0.0035 }
/** Where the hair grows out of the skin. The skin has a picture of this first centimetre, see bake/roots.ts. */
const ROOTS: Thinning = { layers: 0.3, over: 0.0034, most: 0.013 }

/** Metres from the border within which strands are looked at, inside and outside. */
const INSIDE = 0.014
const OUTSIDE = 0.012
/** Two neighbouring points of a strand move alike, up to this share of the way between them. */
const ALIKE = 0.35
/** Metres of a strand after which its depth has gone up and down once, and how much it does. */
const TURN = 0.055
const SWAY = 0.6
/**
 * What stays before the others at a hairline are the first centimetres of the hairs that grow there. Hair that has come a longer way,
 * in metres, and runs along the hairline lies further in: this many times as much hair has to lie there.
 */
const COMING = [0.012, 0.035]
const PASSING = 7
/** Strands that stay before the others where the hair grows out of the skin are finer by this, and count as such up to this depth in metres. */
const FINER = 0.65
const FIRST = 0.0035

/** What one view knows about its border. */
interface Border {
  view: PhotoHair
  /** Share of the strands at each pixel that may stay. */
  share: Plane
  /** How far the border next to a pixel is one with the skin that the hair grows from. */
  rooted: Plane
  /** Metres that a strand may be moved there. */
  most: Plane
}

/** Metres behind the face at which hair is hidden by it: measured distances are only good to so much. */
const HIDDEN = 0.012

/** Pixels to the border, positive inside: the distance to the middle of the nearest pixel beyond it is half a pixel too far. */
const depthAt = (edge: Plane, x: number, y: number) => {
  const e = samplePlane(edge, x, y)
  return Math.abs(e) < 1 ? e / 2 : e - Math.sign(e) / 2
}

/** Whether the photo shows something else before hair at this distance. */
function hiddenAt(view: PhotoHair, x: number, y: number, d: number): boolean {
  const front = view.nearest(view.front, x, y)
  return front > 0 && d > front + HIDDEN
}

/** Pixels behind the border from which hair is dense, metres over which the photo has a say, and the least contrast (as a log) at which it has. */
const DENSE = 9
const SAYS = [0.008, 0.012]
const CONTRAST = 0.5

/**
 * Layers of hair that the photo shows at each pixel near its border with skin: its colour lies between that of the skin before the
 * hairline and that of the hair further in. Many where that cannot be told.
 */
function shownLayers(view: PhotoHair): Float32Array {
  const { size, edge, bare } = view
  const pixels = [0, 1, 2].map(() => plane(size, size))
  const rgb = new Float32Array(3)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (Math.abs(edge.data[y * size + x]) > 30) continue
      view.shown(x + 0.5, y + 0.5, rgb)
      for (let c = 0; c < 3; c++) pixels[c].data[y * size + x] = rgb[c]
    }
  const mean = (of: (i: number) => boolean) => {
    const known = { ...edge, data: edge.data.map((_, i) => (of(i) ? 1 : 0)) }
    const sum = gaussianBlur(known, 6).data
    return { sum, by: pixels.map((p) => gaussianBlur({ ...p, data: p.data.map((v, i) => v * known.data[i]) }, 6).data) }
  }
  const skin = mean((i) => edge.data[i] < -1 && edge.data[i] > -20 && bare.data[i] > 0.7)
  const hair = mean((i) => edge.data[i] > DENSE && edge.data[i] < DENSE + 14)
  const light = (r: number, g: number, b: number) => Math.log(0.2126 * r + 0.7152 * g + 0.0722 * b + 0.004)
  return edge.data.map((_, i) => {
    if (skin.sum[i] < 1e-3 || hair.sum[i] < 1e-3) return 99
    const [a, b] = [skin, hair].map(({ sum, by }) => by.map((p) => p[i] / sum[i]))
    if (Math.abs(light(a[0], a[1], a[2]) - light(b[0], b[1], b[2])) < CONTRAST) return 99
    let [along, all] = [0, 0]
    for (let c = 0; c < 3; c++) [along, all] = [along + (a[c] - pixels[c].data[i]) * (a[c] - b[c]), all + (a[c] - b[c]) ** 2]
    return -Math.log(1 - 0.98 * clamp(along / all, 0, 1))
  })
}

function borderOf(view: PhotoHair, positions: Float32Array, radii: Float32Array): Border {
  const { size, edge, front, bare, camera } = view
  const [all, seen, roots] = [plane(size, size), plane(size, size), plane(size, size)]
  const px = [0, 0]
  for (let s = 0; s < radii.length; s++)
    for (let i = 0; i < POINTS; i++) {
      const a = (s * POINTS + i) * 3
      const [bx, by] = px
      const d = view.project(positions[a], positions[a + 1], positions[a + 2], px)
      const [ax, ay] = px
      if (!view.covers(ax, ay, 1)) continue
      const before = !hiddenAt(view, ax, ay, d)
      if (!i) {
        if (before) roots.data[Math.floor(ay) * size + Math.floor(ax)]++
        continue
      }
      if (!view.covers(bx, by, 1)) continue
      const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)))
      const wide = ((2 * radii[s] * camera.focal) / d) * (Math.hypot(bx - ax, by - ay) / m)
      for (let e = 0; e < m; e++) {
        const j = Math.floor(ay + ((by - ay) * e) / m) * size + Math.floor(ax + ((bx - ax) * e) / m)
        all.data[j] += wide
        if (before) seen.data[j] += wide
      }
    }
  // what is beside the hair: the skin of the face, or something else
  const beside = (of: (i: number) => boolean) => gaussianBlur({ ...edge, data: edge.data.map((e, i) => (e < 0 && of(i) ? 1 : 0)) }, 3).data
  const [skin, any] = [beside((i) => front.data[i] > 0 && bare.data[i] > 0.4), beside(() => true)]
  const close = gaussianBlur(roots, 4).data
  // a single strand must not count as a crowd, nor a gap between two as empty
  const [crowd, crowded] = [gaussianBlur(all, 1.2).data, gaussianBlur(seen, 1.2).data]
  const layers = shownLayers(view)
  const rooted = plane(size, size)
  const share = plane(size, size, 1)
  const most = plane(size, size)
  const grain = (i: number) => (front.data[i] || view.depth.data[i]) / camera.focal
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const pixel = grain(i)
      const d = depthAt(edge, x + 0.5, y + 0.5) * pixel
      if (d > INSIDE || d < -OUTSIDE || any[i] < 1e-4) continue
      const face = smoothstep(0.3, 0.7, skin[i] / any[i])
      // hairs per square millimetre of the picture
      const grown = face * smoothstep(0.02, 0.08, close[i] / (pixel * 1000) ** 2)
      rooted.data[i] = grown
      most.data[i] = (SKY.most * (1 - face) + FACE.most * face) * (1 - grown) + ROOTS.most * grown
      const wanted = (of: Thinning) => of.layers * Math.exp(d / Math.max(of.over, pixel * 0.5))
      const stay = (goal: number, there: number) => Math.min(1, goal / Math.max(1e-6, there))
      const lying = stay(wanted(SKY), crowd[i]) * (1 - face) + stay(wanted(FACE), crowded[i]) * face
      const goal = wanted(ROOTS)
      const seenThere = Math.min(goal, 0.03 + layers[i])
      const growing = seenThere + (goal - seenThere) * smoothstep(SAYS[0], SAYS[1], d)
      // no root lies before the hairline
      share.data[i] = lying * (1 - grown) + stay(growing, crowded[i]) * smoothstep(-0.002, 0.0005, d) * grown
    }
  return { view, share, rooted, most }
}

/**
 * Thins out the border of posed strands, in place. Returns which strands have moved, and which have to go because they start on
 * bare skin. What moves makes it crowded further in, so there is a second round.
 */
export function softEdge(scene: Pick<Scene, 'views' | 'field'>, positions: Float32Array, radii: Float32Array): { moved: Set<number>; gone: Set<number> } {
  const moved = new Set<number>()
  const gone = new Set<number>()
  const fine = new Set<number>()
  for (let round = 0; round < 2; round++) thinOut(scene, positions, radii, moved, gone, fine)
  return { moved, gone }
}

function thinOut({ views, field }: Pick<Scene, 'views' | 'field'>, positions: Float32Array, radii: Float32Array, moved: Set<number>, gone: Set<number>, fine: Set<number>): void {
  const borders = views.map((view) => borderOf(view, positions, radii))
  const row = POINTS * 3
  const px = [0, 0]
  const move = new Float32Array(row)
  const height = new Float32Array(POINTS)
  for (let s = 0; s < radii.length; s++) {
    if (gone.has(s)) continue
    const o = s * row
    const own = hash(s * 17 + 3)
    const phase = hash(s * 23 + 7) * 6.28
    let along = 0
    let any = false
    let first = 0
    move.fill(0)
    for (let i = 0; i < POINTS; i++) {
      const a = o + i * 3
      const [x, y, z] = [positions[a], positions[a + 1], positions[a + 2]]
      if (i) along += Math.hypot(x - positions[a - 3], y - positions[a - 2], z - positions[a - 1])
      let d = 0
      const border = borders.find(({ view }) => (d = view.project(x, y, z, px)) > 0 && view.covers(px[0], px[1], 4))
      if (!border) continue
      const { view, share, rooted, most } = border
      const pixel = d / view.camera.focal
      const here = depthAt(view.edge, px[0], px[1]) * pixel
      if (here > INSIDE || here < -OUTSIDE) continue
      if (here < 0 && hiddenAt(view, px[0], px[1], d)) continue
      const grown = samplePlane(rooted, px[0], px[1])
      const passing = 1 + (PASSING - 1) * grown * smoothstep(COMING[0], COMING[1], along)
      const wants = clamp(own * passing * Math.exp(SWAY * Math.sin(phase + (along / TURN) * 6.28)), 0.001 * passing, 0.999)
      if (samplePlane(share, px[0], px[1]) >= wants) {
        if (i && grown > 0.5 && here < FIRST) first++
        continue
      }
      if (!i) {
        if (here < 0.001 && grown > 0.5) gone.add(s)
        continue
      }
      let [u, v, far] = [px[0], px[1], 0]
      const limit = samplePlane(most, px[0], px[1]) / pixel
      while (far < limit && samplePlane(share, u, v) < wants) {
        const gx = samplePlane(view.edge, u + 2, v) - samplePlane(view.edge, u - 2, v)
        const gy = samplePlane(view.edge, u, v + 2) - samplePlane(view.edge, u, v - 2)
        const l = Math.hypot(gx, gy)
        if (l < 1) break
        u += (gx / l) * 0.5
        v += (gy / l) * 0.5
        far += 0.5
      }
      if (!far) continue
      move[i * 3] = (u - px[0]) * pixel
      move[i * 3 + 1] = (px[1] - v) * pixel
      any = true
    }
    if (gone.has(s)) continue
    if (first > 1 && !fine.has(s)) {
      radii[s] *= FINER
      fine.add(s)
    }
    if (!any) continue
    for (let round = 0; round < 2; round++) for (let i = 3; i < row; i++) move[i] = (move[i - 3] + 2 * move[i] + move[i + 3 < row ? i + 3 : i]) / 4
    // or a strand between two borders would go to and fro
    for (const turn of [1, -1])
      for (let i = turn > 0 ? 1 : POINTS - 2; i > 0 && i < POINTS; i += turn) {
        const [a, b] = [i * 3, (i - turn) * 3]
        const [dx, dy] = [move[a] - move[b], move[a + 1] - move[b + 1]]
        const limit = ALIKE * Math.hypot(positions[o + a] - positions[o + b], positions[o + a + 1] - positions[o + b + 1], positions[o + a + 2] - positions[o + b + 2])
        const l = Math.hypot(dx, dy)
        if (l <= limit) continue
        move[a] = move[b] + (dx / l) * limit
        move[a + 1] = move[b + 1] + (dy / l) * limit
      }
    for (let i = 1; i < POINTS; i++) {
      const a = o + i * 3
      height[i] = field.at(positions[a], positions[a + 1], positions[a + 2])
      for (let c = 0; c < 3; c++) positions[a + c] += move[i * 3 + c]
      if (height[i] > 0.03) continue
      // the head falls back behind its hairline, and the hair lies on it as before
      const n = [0, 1, 2].map((c) => field.at(positions[a] + (c === 0 ? 0.004 : 0), positions[a + 1] + (c === 1 ? 0.004 : 0), positions[a + 2] + (c === 2 ? 0.004 : 0)))
      const now = field.at(positions[a], positions[a + 1], positions[a + 2])
      const l = Math.hypot(n[0] - now, n[1] - now, n[2] - now)
      const off = now - Math.max(0.0015, height[i])
      if (l > 0.001 && off > 0) for (let c = 0; c < 3; c++) positions[a + c] -= ((n[c] - now) / l) * Math.min(off, ROOTS.most)
      field.push(positions, a, 0.0015)
    }
    moved.add(s)
  }
}

/** Share of the hairs that come out of the outline, metres that they do at most, and metres of the hair that are bent for it, to each side. */
const LOOSE = 0.007
const FAR = 0.0035
const BOW = [0.015, 0.05]
/** A bow takes at least this many points to each side, or it has corners. */
const ROUND = 2.6
/** This many of them end there. */
const BROKEN = 0.4

/**
 * A photo keeps single hairs that stand off the outline, which the measured outline has lost. Without them hair looks cut out. Each
 * goes its own way: it leaves the others for a few centimetres in a bow, or ends out there. Hairs that ran beside the outline all
 * along looked like wires.
 */
export function flyaway({ views }: Pick<Scene, 'views'>, positions: Float32Array, radii: Float32Array): Set<number> {
  const px = [0, 0]
  const row = POINTS * 3
  const moved = new Set<number>()
  for (let s = 0; s < radii.length; s++) {
    if (hash(s * 29 + 11) > LOOSE) continue
    const own = (n: number) => hash(s * 31 + n * 7 + 1)
    const o = s * row
    const at = Math.floor(POINTS * (0.3 + 0.68 * own(1)))
    const a = o + at * 3
    let d = 0
    const view = views.find((v) => (d = v.project(positions[a], positions[a + 1], positions[a + 2], px)) > 0 && v.covers(px[0], px[1], 4))
    if (!view) continue
    const { edge } = view
    const pixel = d / view.camera.focal
    const inside = depthAt(edge, px[0], px[1]) * pixel
    if (inside > 0.006 || inside < -0.003) continue
    const gx = samplePlane(edge, px[0] - 3, px[1]) - samplePlane(edge, px[0] + 3, px[1])
    const gy = samplePlane(edge, px[0], px[1] + 3) - samplePlane(edge, px[0], px[1] - 3)
    const l = Math.hypot(gx, gy)
    // only against the background, never over the face or the clothes
    if (l < 3 || view.nearest(view.front, px[0] + (gx / l) * 8, px[1] - (gy / l) * 8) > 0) continue
    const length = strandLength(positions, POINTS, s)
    const step = length / (POINTS - 1)
    const half = Math.max(ROUND, Math.min(length * 0.4, BOW[0] + (BOW[1] - BOW[0]) * own(2)) / step)
    const out = Math.min(FAR, length * 0.1) * (0.2 + 0.8 * own(3) ** 2)
    const [phase, turns, deep] = [own(4) * 6.28, 2 + 4 * own(5), (own(6) - 0.5) * 0.012]
    for (let i = 1; i < POINTS; i++) {
      const t = (i - at) / half
      if (Math.abs(t) >= 1) continue
      const bow = (1 - t * t) ** 2
      const far = (inside + out * (1 + 0.3 * Math.sin(phase + t * turns))) * bow
      positions[o + i * 3] += (gx / l) * far
      positions[o + i * 3 + 1] += (gy / l) * far
      positions[o + i * 3 + 2] += deep * bow
    }
    if (own(7) < BROKEN && at > POINTS * 0.4) shorten(positions, POINTS, (at + 0.3 * half) / (POINTS - 1), o)
    radii[s] *= 0.75
    moved.add(s)
  }
  return moved
}
